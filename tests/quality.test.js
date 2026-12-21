// QL-1: reading test audits (docs/audits/STORY-*.md) and code reviews (docs/reviews/STORY-*.md), and the quality summary.
// Fixtures (tests/quality-fixtures.mjs) are invented for the demo products, in the shapes real reports take.
//
// Signatures chosen for these tests (js/quality.js, new, pure: no DOM, no network):
//   parseReport(text, kind, file) → { story, rounds, verdict, passed, mutation, acs, findings }
//     kind: 'audit' | 'review'; file: its path, for the story id when no heading names one.
//     verdict: upper case ('PASS', 'FAIL', 'APPROVE', 'CHANGES'); acs: [{ id, verdict }] from the last AC table;
//     mutation: a number or null.
//     findings: [{ id, round, severity, blocking, owner, file, title, category, status }]
//       round: 1-based; severity: 'blocker' | 'major' | 'minor' | 'nit' | 'unrated'; owner, file: '' (or null) when none;
//       category: a FINDING_CATEGORIES name; status: 'open' | 'fixed' | 'accepted'.
//       New format `**A-1 — major — Category: X — owner: Y** — path:line`: the path after the bold part is the file.
//   categorise(text, { kind = 'review', owner = '' } = {}) → a category name (QL-1-3 and the binding decision 2:
//     `Category:` wins; else an audit finding is "Weak or missing tests", or "Architecture & design" when its owner is
//     only the architect; else, for reviews, the keyword rules on whole words).
//   FINDING_CATEGORIES → [{ name, about }] in QL-1-3's order; about: one line in plain words.
//   qualitySummary(reports) → {
//     storiesAudited, storiesReviewed, rounds,
//     firstPass: { stories, passed, rate },   per story: audit and review both passed in round 1, among stories with
//                                             both (decision 3); rate 0..1, or null with no such story
//     acs: { checked, failed },               from each report's latest AC table
//     mutation: { median, latest },           over the reports with a score
//     byCategory: { [name]: { total, open, blocker, major, minor, nit, unrated } },
//     byStatus: { open, fixed, accepted }, byOwner: { [owner]: n }, byProduct: { [product]: { total, open } },
//     notThrough: [{ product, story, kind, verdict }]  stories whose latest audit or review does not pass
//   }  reports: parseReport results, each with `product` (its name) and `kind` added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TT_AUDIT_1, TT_REVIEW_1, TT_AUDIT_2, TT_REVIEW_2, BB_AUDIT_1, BB_REVIEW_1 } from './quality-fixtures.mjs';

const q = await import('../js/quality.js').catch(e => ({ missing: e }));
const fn = name => (...args) => {
  if (typeof q[name] !== 'function') throw new Error(`js/quality.js has no function ${name}${q.missing ? ` (${q.missing.code || q.missing.message})` : ''}`);
  return q[name](...args);
};
const parseReport = fn('parseReport'), categorise = fn('categorise'), qualitySummary = fn('qualitySummary');
const categories = () => {
  if (!Array.isArray(q.FINDING_CATEGORIES)) throw new Error(`js/quality.js has no FINDING_CATEGORIES${q.missing ? ` (${q.missing.code})` : ''}`);
  return q.FINDING_CATEGORIES;
};
const NAMES = ['Security', 'Compliance & privacy', 'Weak or missing tests', 'Correctness', 'UX & accessibility', 'Architecture & design', 'Documentation', 'Maintainability', 'Other'];

const audit = (text, story) => parseReport(text, 'audit', `apps/x/docs/audits/${story}.md`);
const review = (text, story) => parseReport(text, 'review', `apps/x/docs/reviews/${story}.md`);
const f = (report, id, round) => {
  const hit = report.findings.filter(x => x.id === id && (round === undefined || x.round === round));
  assert.equal(hit.length, 1, `${id}${round ? ` in round ${round}` : ''} is one finding: ${JSON.stringify(report.findings.map(x => [x.id, x.round]))}`);
  return hit[0];
};
const pick = (x, keys) => Object.fromEntries(keys.map(k => [k, x[k]]));

// ---------- QL-1-1 parseReport ----------

test('QL-1-1: a two-round audit: story, rounds, the last verdict, the last mutation score and the last AC table', () => {
  const r = audit(TT_AUDIT_2, 'STORY-002');
  assert.deepEqual(pick(r, ['story', 'rounds', 'verdict', 'passed', 'mutation']), { story: 'STORY-002', rounds: 2, verdict: 'PASS', passed: true, mutation: 95.13 });
  assert.deepEqual(r.acs, [{ id: 'AC-002-1', verdict: 'PASS' }, { id: 'AC-002-2', verdict: 'PASS' }, { id: 'AC-002-3', verdict: 'PASS' }]);
});

test('QL-1-1: a two-round review: CHANGES then APPROVE passes; without an AC table there are no ACs', () => {
  const r = review(TT_REVIEW_2, 'STORY-002');
  assert.deepEqual(pick(r, ['story', 'rounds', 'verdict', 'passed', 'mutation']), { story: 'STORY-002', rounds: 2, verdict: 'APPROVE', passed: true, mutation: null });
  assert.deepEqual(r.acs, [], 'the round-2 status table has no AC ids');
});

test('QL-1-1: one round, failing; "mutation summary … score n %"; the story from the file name; a verdict with no h1', () => {
  const r = review(BB_REVIEW_1, 'STORY-001');
  assert.deepEqual(pick(r, ['story', 'rounds', 'verdict', 'passed']), { story: 'STORY-001', rounds: 1, verdict: 'CHANGES', passed: false });
  assert.equal(audit(BB_AUDIT_1, 'STORY-001').mutation, 91.5);
  const named = parseReport('# Round 1 — Verdict: pass\n\nAll good.\n', 'audit', 'apps/tidy-tasks/docs/audits/STORY-007.md');
  assert.deepEqual(pick(named, ['story', 'rounds', 'verdict', 'passed']), { story: 'STORY-007', rounds: 1, verdict: 'PASS', passed: true });
  const flat = parseReport('Review notes\n\nVerdict: APPROVE\n', 'review', 'apps/tidy-tasks/docs/reviews/STORY-008.md');
  assert.deepEqual(pick(flat, ['story', 'rounds', 'verdict', 'passed']), { story: 'STORY-008', rounds: 1, verdict: 'APPROVE', passed: true });
  assert.deepEqual(audit(TT_AUDIT_1, 'STORY-001').findings, [], '"None." is no finding');
});

// ---------- QL-1-2 findings ----------

test('QL-1-2: audit findings: severity words, (blocking), owners and files; summary bullets do not count twice', () => {
  const r = audit(TT_AUDIT_2, 'STORY-002');
  assert.deepEqual(r.findings.map(x => `${x.id}/${x.round}`), ['F-1/1', 'F-2/1', 'F-3/1', 'F-4/1'],
    'not the "FAIL reasons" bullets, not the round-2 resolutions');
  assert.deepEqual(pick(f(r, 'F-1'), ['severity', 'blocking', 'owner', 'file']), { severity: 'blocker', blocking: true, owner: 'test-engineer', file: 'tests/share.test.ts:40' });
  const f2 = f(r, 'F-2');
  assert.deepEqual([f2.severity, f2.blocking, f2.file], ['major', false, 'src/share.ts:12'], 'a major audit finding is not blocking');
  assert.match(f2.owner, /^test-engineer\b/);
  assert.match(f2.owner, /\bdeveloper\b/);
  assert.deepEqual(pick(f(r, 'F-3'), ['severity', 'blocking', 'owner', 'file']), { severity: 'minor', blocking: false, owner: 'architect', file: 'docs/architecture.md:30' });
  assert.deepEqual(pick(f(r, 'F-4'), ['severity', 'blocking', 'owner', 'file']), { severity: 'nit', blocking: false, owner: 'developer', file: 'tests/share.test.ts:10' });
});

test('QL-1-2: review findings under ### headings; a major review finding blocks; the bold heading is the title', () => {
  const r = review(TT_REVIEW_2, 'STORY-002');
  assert.deepEqual(r.findings.map(x => `${x.id}/${x.severity}`), ['M-1/major', 'm-1/minor', 'm-2/minor', 'n-1/nit']);
  const m1 = f(r, 'M-1');
  assert.deepEqual(pick(m1, ['blocking', 'file', 'title', 'round']), { blocking: true, file: 'src/share.ts:20', title: 'the invite link can be guessed, so anyone can join a list', round: 1 });
  assert.ok(!m1.owner, 'no owner named');
  assert.equal(f(r, 'm-1').title, 'An empty list name makes the share screen crash');
  assert.equal(f(r, 'm-1').blocking, false);
  assert.equal(f(r, 'n-1').file, 'src/ui/share.tsx:30');
});

test('QL-1-2: the new format: severity, category, owner and the path after the bold part; the title is the next sentence', () => {
  const a = audit(BB_AUDIT_1, 'STORY-001');
  assert.deepEqual(a.findings.map(x => x.id), ['A-1', 'A-2'], '"- **A-1 fixed.**" is a resolution');
  assert.deepEqual(pick(f(a, 'A-1'), ['severity', 'category', 'owner', 'file', 'title', 'blocking']),
    { severity: 'major', category: 'Weak or missing tests', owner: 'test-engineer', file: 'tests/split.test.ts:18', title: 'The rounding test compares two constants, so it cannot fail.', blocking: false });
  const r = review(BB_REVIEW_1, 'STORY-001');
  assert.deepEqual(pick(f(r, 'R-1'), ['severity', 'category', 'owner', 'file', 'title', 'blocking']),
    { severity: 'blocker', category: 'Correctness', owner: 'developer', file: 'src/split.ts:40', title: 'Splitting 10.00 between three people loses a cent; this is not a security issue.', blocking: true });
  assert.deepEqual(pick(f(r, 'R-2'), ['severity', 'category', 'blocking']), { severity: 'nit', category: 'Maintainability', blocking: false });
});

test('QL-1-2: severity words after a separator make a finding; so does a ### Blocker|Major|Minor|Nit heading', () => {
  const one = rest => review(`# Review STORY-009 — Verdict: CHANGES\n\n## Findings\n\n**F-1 — ${rest}**\n\`src/a.ts:1\`. Something to fix.\n`, 'STORY-009').findings.map(x => x.severity);
  assert.deepEqual(one('critical: the list is lost'), ['blocker']);
  assert.deepEqual(one('medium — the list is slow'), ['major']);
  assert.deepEqual(one('low: a typo'), ['minor']);
  assert.deepEqual(one('info: a remark'), ['nit']);
  assert.deepEqual(one('a thing to look at'), [], 'no severity word and no severity heading: not a finding');
  const under = (id, heading) => review(`# Review STORY-009 — Verdict: CHANGES\n\n### ${heading}\n\n**${id} — a thing**\n\`src/a.ts:1\`.\n`, 'STORY-009').findings.map(x => x.severity);
  assert.deepEqual(under('B-1', 'Major'), ['major'], 'the heading comes before the ID letter');
  assert.deepEqual(under('M-1', 'Nit'), ['nit']);
  assert.deepEqual(under('M-1', 'Findings'), [], 'a heading that is no severity does not make a finding');
});

// ---------- QL-1-3 categorise ----------

test('QL-1-3: FINDING_CATEGORIES names the nine types in order, each with a plain-words line', () => {
  const list = categories();
  assert.deepEqual(list.map(c => c.name), NAMES);
  for (const c of list) assert.ok(typeof c.about === 'string' && c.about.trim().length > 10 && !c.about.includes('\n'), `${c.name}: ${c.about}`);
});

test('QL-1-3: "Category:" wins, in any case, when it names a type', () => {
  assert.equal(categorise('Category: Compliance & privacy — the list is wrong'), 'Compliance & privacy');
  assert.equal(categorise('**R-3 — minor — category: ux & accessibility — owner: developer** — a.ts:1\nAn XSS-like crash.'), 'UX & accessibility');
  assert.equal(categorise('Category: Performance — the app may crash on a long list'), 'Correctness', 'an unknown type falls through to the rules');
  assert.equal(categorise('Category: Security — owner: test-engineer', { kind: 'audit', owner: 'test-engineer' }), 'Security', 'in audits too');
});

test('QL-1-3: review findings: the first matching rule, on whole words', () => {
  const cases = [
    ['XSS in the list title, and the title is wrong', 'Security'],
    ['The invite token leak lets others read the list', 'Security'],
    ['Photos are personal data and need consent', 'Compliance & privacy'],
    ['The check for control C-08 is missing', 'Compliance & privacy'],
    ['The mutation score hides a fake test', 'Weak or missing tests'],
    ['This branch is untested', 'Weak or missing tests'],
    ['Off-by-one in the page count', 'Correctness'],
    ['The import fails open when the file is empty', 'Correctness'],
    ['The contrast of the hint text is too low (WCAG)', 'UX & accessibility'],
    ['A new ADR is needed for the sync boundary', 'Architecture & design'],
    ['The documentation of the CLI flags is out of date', 'Documentation'],
    ['Two helpers repeat the rounding: duplication', 'Maintainability'],
    ['Rename `isNullish` for readability', 'Maintainability'],
    ['Nothing in particular to say', 'Other']
  ];
  for (const [text, want] of cases) assert.equal(categorise(text, { kind: 'review' }), want, text);
  assert.equal(categorise('Rename `isNullish` for readability'), 'Maintainability', 'kind defaults to review; "null" is not a word in isNullish');
});

test('QL-1-3: old audit findings without "Category:" are about tests, unless only the architect owns them', () => {
  assert.equal(categorise('Mutants survive in the security definer function', { kind: 'audit', owner: 'test-engineer' }), 'Weak or missing tests', 'no keyword rules for audits');
  assert.equal(categorise('I ran it on a copy of the app outside the repo', { kind: 'audit', owner: 'developer' }), 'Weak or missing tests');
  assert.equal(categorise('The fact space has a design gap', { kind: 'audit', owner: 'architect' }), 'Architecture & design');
  assert.equal(categorise('The fact space has a design gap', { kind: 'audit', owner: 'architect, test-engineer' }), 'Weak or missing tests');
});

test('QL-1-3: the categories of the fixture reports', () => {
  const cat = (r, id) => f(r, id).category;
  const a = audit(TT_AUDIT_2, 'STORY-002');
  assert.deepEqual(['F-1', 'F-2', 'F-3', 'F-4'].map(id => cat(a, id)), ['Weak or missing tests', 'Weak or missing tests', 'Architecture & design', 'Weak or missing tests']);
  const r = review(TT_REVIEW_2, 'STORY-002');
  assert.deepEqual(['M-1', 'm-1', 'm-2', 'n-1'].map(id => cat(r, id)), ['Security', 'Correctness', 'Documentation', 'UX & accessibility']);
  assert.equal(cat(review(TT_REVIEW_1, 'STORY-001'), 'n-1'), 'UX & accessibility');
  assert.equal(cat(audit(BB_AUDIT_1, 'STORY-001'), 'A-2'), 'Correctness');
});

// ---------- QL-1-4 status ----------

test('QL-1-4: fixed by a later round\'s resolution, or when blocking and the report passes; else open or accepted', () => {
  const st = (r, ids) => ids.map(id => f(r, id).status);
  assert.deepEqual(st(audit(TT_AUDIT_2, 'STORY-002'), ['F-1', 'F-2', 'F-3', 'F-4']), ['fixed', 'fixed', 'accepted', 'fixed'],
    'resolved, closed and addressed by design are fixes; F-3 stays as it is');
  assert.deepEqual(st(review(TT_REVIEW_2, 'STORY-002'), ['M-1', 'm-1', 'm-2', 'n-1']), ['fixed', 'accepted', 'accepted', 'accepted'],
    'M-1 blocked and the review now approves');
  assert.deepEqual(st(audit(BB_AUDIT_1, 'STORY-001'), ['A-1', 'A-2']), ['fixed', 'accepted']);
  assert.deepEqual(st(review(BB_REVIEW_1, 'STORY-001'), ['R-1', 'R-2']), ['open', 'open'], 'the review still asks for changes');
});

test('QL-1-4: a resolution in the same round does not fix a finding', () => {
  const text = '# Test audit STORY-009 — Verdict: FAIL\n\n**F-1 — major — owner: developer**\n`a.ts:1`. A problem.\n\n- **F-1 resolved.** Not yet, really.\n';
  assert.equal(f(audit(text, 'STORY-009'), 'F-1').status, 'open');
});

// ---------- QL-1-5 qualitySummary ----------

const reports = () => [
  ['Tidy Tasks', 'audit', TT_AUDIT_1, 'STORY-001'], ['Tidy Tasks', 'review', TT_REVIEW_1, 'STORY-001'],
  ['Tidy Tasks', 'audit', TT_AUDIT_2, 'STORY-002'], ['Tidy Tasks', 'review', TT_REVIEW_2, 'STORY-002'],
  ['Budget Buddy', 'audit', BB_AUDIT_1, 'STORY-001'], ['Budget Buddy', 'review', BB_REVIEW_1, 'STORY-001']
].map(([product, kind, text, story]) => ({ ...parseReport(text, kind, `apps/x/docs/${kind === 'audit' ? 'audits' : 'reviews'}/${story}.md`), product, kind }));

test('QL-1-5: stories checked, rounds, stories through quality first time, ACs and the median mutation score', () => {
  const s = qualitySummary(reports());
  assert.deepEqual([s.storiesAudited, s.storiesReviewed, s.rounds], [3, 3, 9]);
  assert.deepEqual(pick(s.firstPass, ['stories', 'passed']), { stories: 3, passed: 1 }, 'only Tidy Tasks STORY-001 passed both checks in round 1');
  assert.ok(Math.abs(s.firstPass.rate - 1 / 3) < 1e-9, `rate ${s.firstPass.rate}`);
  assert.deepEqual(s.acs, { checked: 7, failed: 0 });
  assert.equal(s.mutation.median, 95.13);
  assert.ok([100, 95.13, 91.5].includes(s.mutation.latest), `latest ${s.mutation.latest}`);
});

test('QL-1-5: findings by type and severity, by status, by owner and by product', () => {
  // QQ-R2-5: owners are the agents org.json names.
  const s = qualitySummary(reports(), { agents: [{ id: 'developer', title: 'Developer' }, { id: 'test-engineer', title: 'Test Engineer' }, { id: 'architect', title: 'Architect' }] });
  const row = name => ({ total: 0, open: 0, blocker: 0, major: 0, minor: 0, nit: 0, unrated: 0, ...(s.byCategory[name] || {}) });
  assert.deepEqual(row('Weak or missing tests'), { total: 4, open: 0, blocker: 1, major: 2, minor: 0, nit: 1, unrated: 0 });
  assert.deepEqual(row('Correctness'), { total: 3, open: 1, blocker: 1, major: 0, minor: 2, nit: 0, unrated: 0 });
  assert.deepEqual(row('UX & accessibility'), { total: 2, open: 0, blocker: 0, major: 0, minor: 0, nit: 2, unrated: 0 });
  for (const [name, total] of [['Security', 1], ['Architecture & design', 1], ['Documentation', 1], ['Maintainability', 1]]) assert.equal(row(name).total, total, name);
  assert.equal(row('Maintainability').open, 1);
  assert.equal(Object.values(s.byCategory).reduce((n, c) => n + c.total, 0), 13);
  assert.deepEqual(s.byStatus, { open: 2, fixed: 5, accepted: 6 });
  assert.equal(s.byOwner.architect, 1);
  assert.ok([4, 5].includes(s.byOwner.developer), `developer: ${s.byOwner.developer}`);
  assert.deepEqual(pick(s.byProduct['Tidy Tasks'], ['total', 'open']), { total: 9, open: 0 });
  assert.deepEqual(pick(s.byProduct['Budget Buddy'], ['total', 'open']), { total: 4, open: 2 });
});

test('QL-1-5: stories whose latest audit or review does not pass are "not through quality yet"', () => {
  const s = qualitySummary(reports());
  assert.deepEqual(s.notThrough.map(x => pick(x, ['product', 'story', 'kind', 'verdict'])), [{ product: 'Budget Buddy', story: 'STORY-001', kind: 'review', verdict: 'CHANGES' }]);
});

test('QL-1-5: no reports give zeros and no rate', () => {
  const s = qualitySummary([]);
  assert.deepEqual([s.storiesAudited, s.storiesReviewed, s.rounds, s.firstPass.rate, s.mutation.median], [0, 0, 0, null, null]);
  assert.deepEqual(s.notThrough, []);
});
