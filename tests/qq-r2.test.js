// QQ-R2: the six fixes from the code review of the Questions and Quality screens (SPEC-QQ.md, "Round 2 — Chief of Staff
// decisions on code review"). Fixtures are invented for the demo products, in the shapes the reviewer found in real reports.
//
// Signatures chosen for these tests:
//   js/quality.js
//     parseReport(text, kind, file): numbered findings "1. **minor — `path`, title.**" get the id "#1" (QQ-R2-1).
//     ownerIds(owner, agents) → the agent ids named in an owner text, in order, without repeats. agents: org.json's
//       members, [{ id, title }]; an id or a title (any case) counts, any other word is dropped (QQ-R2-5).
//     qualitySummary(reports, { agents }) → byOwner counts known agent ids only; a finding with none is "unassigned".
//   js/model.js
//     parseQuestions(text): an Answer starting with ASSUMPTION gives status 'assumed' (QQ-R2-4), the answer as written.
//     openQuestions(text): the open and the assumed ones; an assumed one has assumed: true.
//     questionBoard(…): an assumed question is state 'open' (or 'sent') with assumed: true.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../js/model.js';
import { TT_REVIEW_3 } from './quality-fixtures.mjs';

const q = await import('../js/quality.js').catch(e => ({ missing: e }));
const qfn = name => (...args) => {
  if (typeof q[name] !== 'function') throw new Error(`js/quality.js has no function ${name}${q.missing ? ` (${q.missing.code || q.missing.message})` : ''}`);
  return q[name](...args);
};
const mfn = name => (...args) => {
  if (typeof model[name] !== 'function') throw new Error(`js/model.js has no function ${name}`);
  return model[name](...args);
};
const parseReport = qfn('parseReport'), ownerIds = qfn('ownerIds'), qualitySummary = qfn('qualitySummary');
const parseQuestions = mfn('parseQuestions'), questionBoard = mfn('questionBoard');
const { openQuestions, waitingItems, answerTitle, answerRequest } = model;
const pick = (x, keys) => Object.fromEntries(keys.map(k => [k, x[k]]));
const ids = r => r.findings.map(f => f.id);
const find = (r, id) => { const hit = r.findings.filter(f => f.id === id); assert.equal(hit.length, 1, `${id} is one finding: ${JSON.stringify(ids(r))}`); return hit[0]; };

// ---------- QQ-R2-1 numbered findings ----------

test('QQ-R2-1: numbered findings with the severity first in the bold part are findings #1, #2…; numbered check lines are not', () => {
  const r = parseReport(TT_REVIEW_3, 'review', 'apps/tidy-tasks/docs/reviews/STORY-003.md');
  assert.deepEqual(pick(r, ['story', 'rounds', 'verdict', 'passed']), { story: 'STORY-003', rounds: 2, verdict: 'APPROVE', passed: true });
  assert.deepEqual(ids(r), ['#1', '#2', '#3', '#4', 'R2-1'], '"1. **Unit tests:** 48 pass." has no severity, so it is no finding');
  const one = find(r, '#1');
  assert.deepEqual(pick(one, ['round', 'severity', 'blocking', 'file', 'category']),
    { round: 1, severity: 'minor', blocking: false, file: 'src/share/link.ts:18-22', category: 'Security' });
  assert.match(one.title, /^share links sign the visitor in\.?$/, one.title);
  assert.deepEqual(r.findings.map(f => f.severity), ['minor', 'minor', 'nit', 'nit', 'nit']);
  assert.equal(find(r, '#2').file, 'docs/architecture.md:40');
  assert.equal(find(r, '#4').round, 1);
});

test('QQ-R2-1: a later round\'s table row "| 1 title | **Fixed** |" marks numbered finding #1 fixed', () => {
  const r = parseReport(TT_REVIEW_3, 'review', 'apps/tidy-tasks/docs/reviews/STORY-003.md');
  assert.deepEqual(r.findings.map(f => [f.id, f.status]),
    [['#1', 'fixed'], ['#2', 'fixed'], ['#3', 'accepted'], ['#4', 'accepted'], ['R2-1', 'accepted']],
    '"Fixed (docs)" is fixed; "Open (nit, optional)" and no row at all are accepted, as the review passed');
});

test('QQ-R2-1: in a report that still asks for changes, numbered findings are open until a later row fixes them', () => {
  const text = '# Review STORY-009 — Verdict: CHANGES\n\n### Major\n1. **major — `src/a.ts:3`, the total is wrong.** It adds the tax twice.\n\n' +
    '### Nit\n2. **nit — `src/b.ts:9`, a stray log line.** Remove it.\n\n# Round 2 — Verdict: CHANGES\n\n| # | Status | Notes |\n|---|---|---|\n' +
    '| 2 stray log | **Resolved** | Removed. |\n| 12 unrelated | **Fixed** | Not one of ours. |\n';
  const r = parseReport(text, 'review', 'apps/tidy-tasks/docs/reviews/STORY-009.md');
  assert.deepEqual(r.findings.map(f => [f.id, f.severity, f.blocking, f.status]), [['#1', 'major', true, 'open'], ['#2', 'nit', false, 'fixed']],
    'a row for 12 does not fix #1');
});

// ---------- QQ-R2-2 resolution rows with a title ----------

test('QQ-R2-2: a resolution row matches when its first cell starts with the id, followed by any title', () => {
  const text = '# Review STORY-004 — Verdict: CHANGES\n\n### Minor\n**m-1 — approval dates can be in the future.**\nA rule can be approved tomorrow.\n\n' +
    '**m-2 — stray files are read.**\nA .bak file is parsed.\n\n### Nit\n**n-1 — the hint lacks quotes.**\nSay how to quote a number.\n\n' +
    '**n-2 — the draft wording.**\nFor the editor.\n\n# Review STORY-004 round 2 — Verdict: APPROVE\n\n| ID | Status | Evidence |\n|---|---|---|\n' +
    '| m-1 approval dates | **Closed** | Future dates are refused. |\n| m-2 stray files | Deferred to STORY-005 | Accepted. |\n' +
    '| **n-1** quoting hint | **Resolved** | The hint is added. |\n| n-12 other wording | **Closed** | Not n-2. |\n';
  const r = parseReport(text, 'review', 'apps/tidy-tasks/docs/reviews/STORY-004.md');
  assert.deepEqual(r.findings.map(f => [f.id, f.status]), [['m-1', 'fixed'], ['m-2', 'accepted'], ['n-1', 'fixed'], ['n-2', 'accepted']]);
});

// ---------- QQ-R2-3 AC ranges ----------

const AUDIT_RANGES = `# Test audit STORY-005 — Verdict: FAIL (round 1)

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-005-1 | \`tests/a.test.ts\` | FAIL (F-1) | Not awaited. |
| AC-005-2 | \`tests/b.test.ts\` | PASS | |
| AC-005-3 | \`tests/b.test.ts\` | PASS | |
| AC-005-4 | \`tests/c.test.ts\` | PASS | |
| AC-005-5 | \`tests/c.test.ts\` | PASS | |
| AC-005-6 | \`tests/d.test.ts\` | PASS | |

**F-1 — major — owner: test-engineer**
\`tests/a.test.ts:10\`. The invite is not awaited.

# Test audit STORY-005 round 2 — Verdict: PASS

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-005-1 | as round 1, plus \`tests/a2.test.ts\` | PASS | F-1 closed. |
| AC-005-2 … AC-005-4 | unchanged | PASS | No change in round 2. |
| AC-005-5..AC-005-6 | unchanged | PASS | |

# Test audit STORY-005 round 3 — Verdict: PASS

| Area | Verdict | Notes |
|---|---|---|
| All ACs | PASS | Unchanged since round 2. |
`;

test('QQ-R2-3: AC range rows (…, .., –) expand to every id in the range, in the latest table that has AC rows', () => {
  const r = parseReport(AUDIT_RANGES, 'audit', 'apps/tidy-tasks/docs/audits/STORY-005.md');
  assert.deepEqual(r.acs, ['1', '2', '3', '4', '5', '6'].map(n => ({ id: `AC-005-${n}`, verdict: 'PASS' })),
    'round 3\'s table has no AC rows of its own, so round 2\'s is used, its ranges expanded');
  const dash = parseReport('# Test audit STORY-007 — Verdict: PASS\n\n| AC | Tests | Verdict |\n|---|---|---|\n| AC-007-1 | x | PASS |\n| AC-007-2 – AC-007-4 | y | FAIL (F-1) |\n',
    'audit', 'apps/tidy-tasks/docs/audits/STORY-007.md');
  assert.deepEqual(dash.acs, [{ id: 'AC-007-1', verdict: 'PASS' }, { id: 'AC-007-2', verdict: 'FAIL' }, { id: 'AC-007-3', verdict: 'FAIL' }, { id: 'AC-007-4', verdict: 'FAIL' }]);
});

test('QQ-R2-3: the summary counts every AC of a range', () => {
  const r = { ...parseReport(AUDIT_RANGES, 'audit', 'apps/tidy-tasks/docs/audits/STORY-005.md'), product: 'Tidy Tasks', kind: 'audit' };
  assert.deepEqual(qualitySummary([r]).acs, { checked: 6, failed: 0 });
});

// ---------- QQ-R2-4 assumed answers ----------

const OQ_ASSUMED = `# Open questions — tidy-tasks

## Q-020 Who writes the starter templates?
- Asked by: project-manager · Stage: plan
- Options: (a) an agent drafts them in batches (recommended) (b) the CEO writes them
- Answer: ASSUMPTION (a): the recommended default was shown to the CEO on 2026-12-16 as "no answer needed if fine" and was not objected to; an agent drafts them.

## Q-021 [blocking] Which login methods at launch?
- Asked by: architect · Stage: design
- Answer: _pending_

## Q-022 Should a week start on Monday?
- Asked by: ux-designer · Stage: design
- Answer: **ASSUMPTION:** Monday, the usual default.

## Q-023 Do we need a paid domain?
- Asked by: architect · Stage: design
- Answer: (a) for now — no paid domain, use the free URL (CEO, 2026-12-13); revisit later.

## Q-024 How long do we keep deleted lists?
- Asked by: compliance-officer · Stage: plan
- Answer: assumption — 30 days, as in the privacy notice draft.
`;

test('QQ-R2-4: an Answer that starts with ASSUMPTION (any case, optional **) is "assumed", not answered', () => {
  const qs = parseQuestions(OQ_ASSUMED);
  assert.deepEqual(qs.map(x => [x.id, x.status]), [['Q-020', 'assumed'], ['Q-021', 'open'], ['Q-022', 'assumed'], ['Q-023', 'answered'], ['Q-024', 'assumed']],
    'a real answer from the CEO (Q-023) is still answered');
  const q20 = qs.find(x => x.id === 'Q-020');
  assert.match(q20.answer, /an agent drafts them/, 'the team\'s assumed answer is kept, to show');
  assert.match(qs.find(x => x.id === 'Q-022').answer, /Monday, the usual default/);
});

test('QQ-R2-4: openQuestions returns the assumed questions too, marked assumed: true', () => {
  const open = openQuestions(OQ_ASSUMED);
  assert.deepEqual(open.map(x => x.id), ['Q-020', 'Q-021', 'Q-022', 'Q-024']);
  assert.deepEqual(open.map(x => Boolean(x.assumed)), [true, false, true, true]);
});

test('QQ-R2-4: assumed questions count on the Overview', () => {
  const p = { slug: 'tidy-tasks', name: 'Tidy Tasks', stage: 'design', questions: openQuestions(OQ_ASSUMED), backlogWritten: false };
  const [item] = waitingItems([p], [], []);
  assert.match(item.text, /^Tidy Tasks: 4 questions for you \(1 blocks the work\)/, item.text);
});

test('QQ-R2-4: on the board an assumed question stays open (or sent) with assumed: true, after the blocking ones', () => {
  const qs = parseQuestions(OQ_ASSUMED);
  const products = [
    { slug: 'tidy-tasks', name: 'Tidy Tasks', questions: qs, decisions: [] },
    { slug: 'budget-buddy', name: 'Budget Buddy', questions: parseQuestions('## Q-002 [blocking] Round to the cent?\n- Answer: _pending_\n'), decisions: [] }
  ];
  const q24 = qs.find(x => x.id === 'Q-024');
  const commands = [{ number: 31, title: answerTitle('tidy-tasks', q24), state: 'open', user: { login: 'ceo' }, labels: [{ name: 'factory-command' }],
    html_url: 'https://github.com/o/Factory/issues/31', comments: 0, lastComment: null, body: answerRequest('tidy-tasks', q24, 'Yes, 30 days.') }];
  const items = questionBoard({ products, commands, login: 'ceo' }).filter(i => i.kind !== 'reply');
  const at = id => items.find(i => i.id === id);
  assert.deepEqual(['Q-020', 'Q-022', 'Q-024', 'Q-021', 'Q-023'].map(id => [id, at(id)?.state, Boolean(at(id)?.assumed)]),
    [['Q-020', 'open', true], ['Q-022', 'open', true], ['Q-024', 'sent', true], ['Q-021', 'open', false], ['Q-023', 'answered', false]]);
  const open = items.filter(i => i.state === 'open');
  const lastBlocking = open.map(i => i.blocking).lastIndexOf(true), firstAssumed = open.findIndex(i => i.assumed);
  assert.ok(lastBlocking < firstAssumed, `blocking ones first: ${open.map(i => i.id).join(', ')}`);
});

// ---------- QQ-R2-5 paragraphs and owners ----------

test('QQ-R2-5: a finding\'s paragraph ends at a blank line and an unindented line that is not a list item', () => {
  const text = '# Review STORY-006 — Verdict: CHANGES\n\n### Minor\n**m-1 — the list header wraps on small phones.**\nIt wraps below 360px.\n\n' +
    '- Fix: shorten the label to one word.\n\nNo security regressions found. The new code adds no secrets.\n';
  const r = parseReport(text, 'review', 'apps/tidy-tasks/docs/reviews/STORY-006.md');
  assert.equal(find(r, 'm-1').category, 'UX & accessibility', 'the "- Fix:" list item belongs to the finding ("label"); the closing line does not ("security")');
  const r3 = parseReport(TT_REVIEW_3, 'review', 'apps/tidy-tasks/docs/reviews/STORY-003.md');
  assert.equal(find(r3, 'R2-1').category, 'UX & accessibility', 'the review\'s last finding ("contrast") does not take the closing "No security … found"');
});

const AGENTS = [
  { id: 'developer', title: 'Developer' }, { id: 'test-engineer', title: 'Test Engineer' }, { id: 'architect', title: 'Architect' },
  { id: 'ux-designer', title: 'UX Designer' }, { id: 'product-owner', title: 'Product Owner' }
];

test('QQ-R2-5: owners split on , / and then +, and keep only agents (by id or title)', () => {
  const cases = [
    ['test-engineer (contract case), developer (unit case)', ['test-engineer', 'developer']],
    ['developer, or the architect', ['developer', 'architect']],
    ['Test Engineer + Developer', ['test-engineer', 'developer']],
    ['architect then developer', ['architect', 'developer']],
    ['ux-designer / developer', ['ux-designer', 'developer']],
    ['Product Owner and Architect', ['product-owner', 'architect']],
    ['developer (contract or unit case)', ['developer']],
    ['release-manager', []],
    ['', []]
  ];
  for (const [owner, want] of cases) assert.deepEqual(ownerIds(owner, AGENTS), want, `"${owner}"`);
});

test('QQ-R2-5: by owner counts agents only, and a finding with none is "unassigned"', () => {
  const finding = (id, owner) => ({ id, round: 1, severity: 'minor', blocking: false, owner, file: '', title: id, category: 'Other', status: 'open' });
  const report = { product: 'Tidy Tasks', kind: 'review', story: 'STORY-008', rounds: 1, verdict: 'CHANGES', passed: false, mutation: null, acs: [],
    findings: [finding('m-1', 'developer (contract or unit case)'), finding('m-2', 'Test Engineer + Developer'), finding('m-3', ''), finding('m-4', 'release-manager')] };
  assert.deepEqual(qualitySummary([report], { agents: AGENTS }).byOwner, { developer: 2, 'test-engineer': 1, unassigned: 2 });
});

// ---------- QQ-R3-1 keywords joined by a hyphen ----------

const categorise = qfn('categorise');
const reviewType = text => categorise(text, { kind: 'review' });

test('QQ-R3-1: a keyword joined to another word by a hyphen still counts: "login-CSRF" and "XSS-safe" are Security', () => {
  assert.equal(reviewType('With these defaults any link would sign the browser in. That is a login-CSRF path once accounts exist.'), 'Security');
  assert.equal(reviewType('The preview is XSS-safe only by luck: the title is not escaped.'), 'Security');
});

test('QQ-R3-1: "session fixation", with a space or a hyphen, is Security', () => {
  assert.equal(reviewType('A forwarded share link allows session fixation.'), 'Security');
  assert.equal(reviewType('A forwarded share link is a session-fixation path.'), 'Security');
  assert.equal(reviewType('That is a login-CSRF / session-fixation path once auth exists, where a visitor could add tasks to someone else\'s list.'), 'Security');
});

test('QQ-R3-1: whole words still hold: "copyright", "nullable" and "assertive" do not match copy, null or assert', () => {
  assert.notEqual(reviewType('The copyright line in the footer is a year out.'), 'UX & accessibility');
  assert.notEqual(reviewType('The due date field is nullable in the schema.'), 'Correctness');
  assert.notEqual(reviewType('The empty-state message has an assertive tone.'), 'Weak or missing tests');
});
