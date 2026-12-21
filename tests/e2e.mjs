// End-to-end check: runs the app in Chromium against an in-memory fake of the GitHub API seeded with a Factory checkout.
// Run: FACTORY_DIR=../factory node tests/e2e.mjs   (screenshots go to SHOTS_DIR, default tests/screenshots)
import { createRequire } from 'node:module';
import { TT_AUDIT_1, TT_REVIEW_1, TT_AUDIT_2, TT_REVIEW_2, BB_AUDIT_1, BB_REVIEW_1 } from './quality-fixtures.mjs';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { runsJsonl } from './runs-fixture.mjs';
import { kpiData, XSS_TITLE } from './kpi-data.mjs';
// Playwright comes from the machine (global install) or node_modules; ES imports can't see a global one, require can.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const FACTORY = resolve(process.env.FACTORY_DIR || join(ROOT, '../factory'));
const SHOTS = resolve(process.env.SHOTS_DIR || join(ROOT, 'tests/screenshots'));
mkdirSync(SHOTS, { recursive: true });

// ---------- fake git ----------
const sha1 = s => createHash('sha1').update(s).digest('hex');
const blobs = new Map(), trees = new Map(), commits = new Map(), refs = new Map();
const putBlob = text => { const s = sha1('blob' + text); blobs.set(s, text); return s; };
function putTree(map) { const s = sha1('tree' + JSON.stringify([...map].sort())); trees.set(s, new Map(map)); return s; }
function putCommit(tree, parents, message) { const s = sha1('commit' + tree + parents.join() + message + Math.random()); commits.set(s, { tree, parents, message }); return s; }
const treeOf = ref => { const c = refs.get(ref) || ref; return commits.get(c)?.tree || (trees.has(ref) ? ref : null); };
const filesAt = ref => trees.get(treeOf(ref));
const textAt = (ref, path) => blobs.get(filesAt(ref).get(path));
function branchFrom(base, name, files, message) {
  const map = new Map(filesAt(base));
  for (const [p, t] of Object.entries(files)) t === null ? map.delete(p) : map.set(p, putBlob(t));
  refs.set(name, putCommit(putTree(map), [refs.get(base)].filter(Boolean), message));
}

// Seed main from the Factory checkout (tracked files, as on GitHub).
const tracked = execFileSync('git', ['ls-files'], { cwd: FACTORY, encoding: 'utf8' }).split('\n').filter(Boolean);
const main = new Map();
for (const p of tracked) { try { main.set(p, putBlob(readFileSync(join(FACTORY, p), 'utf8'))); } catch { /* binary or missing */ } }
refs.set('main', putCommit(putTree(main), [], 'seed'));

const render = (dir, dest, values) => Object.fromEntries([...filesAt('main')].filter(([p]) => p.startsWith(dir + '/'))
  .map(([p, s]) => [dest + p.slice(dir.length), Object.entries(values).reduce((t, [k, v]) => t.split(`{{${k}}}`).join(v), blobs.get(s))]));
const NAMES = { 'tidy-tasks': 'Tidy Tasks', 'recipe-planner': 'Recipe Planner', 'budget-buddy': 'Budget Buddy' };
const product = (slug, idea, stage, type, stories = []) => {
  const f = render('templates/app', `apps/${slug}`, { APP_SLUG: slug, APP_IDEA: idea, DATE: '2026-12-10' });
  f[`apps/${slug}/docs/status.md`] = f[`apps/${slug}/docs/status.md`].replace('- **Stage:** discover', `- **Stage:** ${stage}`);
  const fj = JSON.parse(f[`apps/${slug}/factory.json`]); Object.assign(fj, { name: NAMES[slug], type, domain: 'consumer' });
  f[`apps/${slug}/factory.json`] = JSON.stringify(fj, null, 2);
  stories.forEach((st, i) => { f[`apps/${slug}/docs/stories/STORY-00${i + 1}.md`] = `# STORY-00${i + 1}\n- **Status:** ${st}\n`; });
  return f;
};
const video = (slug, idea, stage, files = {}) => {
  const f = render('templates/video', `studio/${slug}`, { VIDEO_SLUG: slug, VIDEO_IDEA: idea, DATE: '2026-12-11' });
  f[`studio/${slug}/status.md`] = f[`studio/${slug}/status.md`].replace('- **Stage:** brief', `- **Stage:** ${stage}`);
  for (const [name, edit] of Object.entries(files)) f[`studio/${slug}/${name}`] = edit(f[`studio/${slug}/${name}`]);
  return f;
};
const summary = (text, s) => text.replace(/## Summary\n[^\n]*\n/, `## Summary\n${s}\n`);
// Tidy Tasks (a made-up demo product): an older copy on main, the live copy on a session branch.
// Budget Buddy: a new product in Discover, on main only. Recipe Planner waits for gate G1.
// Videos: launch-teaser waits for the final cut; how-to-share has its script written and waits for the CEO to approve it.
branchFrom('main', 'main', { ...product('tidy-tasks', 'A shared to-do list for small households', 'discover', 'mobile app'),
  ...product('budget-buddy', 'Split shared bills between flatmates', 'discover', 'CLI'),
  ...render('templates/video', 'studio/launch-teaser', { VIDEO_SLUG: 'launch-teaser', VIDEO_IDEA: 'A teaser for Tidy Tasks', DATE: '2026-12-11' }),
  ...video('how-to-share', 'How to share a list with your flatmates', 'script', {
    'status.md': t => t.replace('| Brief | pending | | |', '| Brief | approved | 2026-12-12 | |'),
    'brief.md': t => t.replace('- **Objective (one):**', '- **Objective (one):** Show how to share a list in 20 seconds').replace('- **Audience:**', '- **Audience:** Flatmates'),
    'script.md': t => t.replace('1.\n2.\n3.', '1. Who took the bins out?\n2. One list, no arguments.\n3. Chores, shared fairly.')
      .replace('| 0–2 s | | | |', '| 0–2 s | A full bin | Who took the bins out? | One list for the whole flat |') }),
  'company/proposals.md': textAt('main', 'company/proposals.md').trimEnd() + '\n\n## P-001 · finance · Keep CI on the free tier\n- Status: pending\n- Proposed by: finance-controller · 2026-12-12\n- Proposal: stay within 2,000 free minutes\n- Decision: _CEO, YYYY-MM-DD, and any conditions_\n' }, 'seed products');
{ const s = textAt('main', 'studio/launch-teaser/status.md').replace('- **Stage:** brief', '- **Stage:** awaiting-approval'); branchFrom('main', 'main', { 'studio/launch-teaser/status.md': s }, 'video'); }
// KPI-5-2: the project manager's resource plan (Tidy Tasks: 20,000 tokens and 20 minutes saved; Budget Buddy: 5,000 and 10).
const decisions = (text, rows) => summary(text, 'Small stories, so the optional reviews are skipped.').replace(/(\| Date \| Step skipped or shrunk[^\n]*\n\|[-| ]+\|\n)/, `$1${rows}`);
// Budget Buddy (main, before any branch copies it): one done feature, a bug found after it (a defect after completion), and a bug no done story covers.
if (filesAt('main').has('apps/budget-buddy/docs/resources.md')) {
  branchFrom('main', 'main', { 'apps/budget-buddy/docs/resources.md': decisions(textAt('main', 'apps/budget-buddy/docs/resources.md'), '| 2026-12-14 | Market deep-dive shrunk to the Summary | A CLI for two users | 5000 | 10 |\n'),
    'apps/budget-buddy/docs/stories/STORY-001.md': '# STORY-001: Split a bill\n\n- **Status:** done\n- **Type:** feature\n- **Size:** S\n- **Build rounds:** 1\n',
    'apps/budget-buddy/docs/stories/STORY-002.md': '# STORY-002: Fix rounding\n\n- **Status:** done\n- **Type:** bug\n- **Found after:** STORY-001 (done)\n- **Found in:** build\n- **Size:** S\n- **Build rounds:** 2\n',
    'apps/budget-buddy/docs/stories/STORY-003.md': '# STORY-003: Fix the help text\n\n- **Status:** done\n- **Type:** bug\n- **Found after:** none\n- **Size:** S\n- **Build rounds:** 1\n' }, 'budget buddy stories');
}
// QS / QL: Budget Buddy has one recorded decision and no open question; its STORY-001 passed the test audit in round 2,
// but its code review asked for changes (2 open findings, one a blocker). Tidy Tasks' reports are added in the Quality steps,
// after MF-2-3 has checked that its audits/ folder holds only .gitkeep.
const BB_REPORTS = { 'apps/budget-buddy/docs/audits/STORY-001.md': BB_AUDIT_1, 'apps/budget-buddy/docs/reviews/STORY-001.md': BB_REVIEW_1 };
const TT_REPORTS = { 'apps/tidy-tasks/docs/audits/STORY-001.md': TT_AUDIT_1, 'apps/tidy-tasks/docs/reviews/STORY-001.md': TT_REVIEW_1,
  'apps/tidy-tasks/docs/audits/STORY-002.md': TT_AUDIT_2, 'apps/tidy-tasks/docs/reviews/STORY-002.md': TT_REVIEW_2 };
const REPORT_BLOBS = new Set(Object.values({ ...BB_REPORTS, ...TT_REPORTS }).map(t => sha1('blob' + t)));
branchFrom('main', 'main', { ...BB_REPORTS, 'apps/budget-buddy/docs/decisions.md': textAt('main', 'apps/budget-buddy/docs/decisions.md').trimEnd() +
  '\n\n- Q-001 (2026-12-14, CEO): Amounts in euros only for now.\n' }, 'budget buddy decision and reports');
branchFrom('main', 'claude/kind-ritchie', product('tidy-tasks', 'A shared to-do list for small households', 'plan', 'mobile app', ['done', 'ready', 'draft']), 'tidy-tasks plan');
// The live Tidy Tasks copy has a written PRD, backlog and stories, as the product owner and project manager would leave them.
// Its ux.md and architecture.md are still the templates (a process breach the cockpit must show).
branchFrom('claude/kind-ritchie', 'claude/kind-ritchie', {
  'apps/tidy-tasks/docs/prd.md': summary(textAt('claude/kind-ritchie', 'apps/tidy-tasks/docs/prd.md'),
    'Tidy Tasks helps **small households** share one to-do list. Must scope: a shared list and due dates. See [the market](market.md) and [requirements](#5-functional-requirements).')
    .replace('| FR-1 | The system shall … | E1 | Must |', '| FR-1 | The user can add a task with a due date | E1 | Must |\n| FR-2 | The user can share the list <img src=x onerror="window.__pwned=1"> | E1 | Must |'),
  'apps/tidy-tasks/docs/open-questions.md': textAt('claude/kind-ritchie', 'apps/tidy-tasks/docs/open-questions.md').trimEnd() +
    '\n\n## Q-001 [blocking] Should the alpha include reminders?\n- Asked by: Product Owner · Stage: plan · Affects: STORY-003\n' +
    '- Options: (a) yes, with one daily reminder; it needs notification consent (b) no reminders in the alpha (recommended)\n- Answer: _pending_\n' +
    // QS-1-1 / QS-1-2: answered in place, so it is not open (not waiting, not on the product page), but it is on the Questions screen.
    '\n## Q-002 [answered] Which ways to sign in at launch?\n- Asked by: Architect · Stage: discover\n- Answer: Email links only, no passwords. (2026-12-11)\n',
  // QS-1-3: a decision recorded by the Chief of Staff.
  'apps/tidy-tasks/docs/decisions.md': textAt('claude/kind-ritchie', 'apps/tidy-tasks/docs/decisions.md').trimEnd() +
    '\n\n- Q-003 (2026-12-12, CEO): One shared list per household in the alpha. → prd FR-2\n',
  'apps/tidy-tasks/docs/backlog.md': textAt('claude/kind-ritchie', 'apps/tidy-tasks/docs/backlog.md').replace('|---|---|---|---|---|---|\n',
    '|---|---|---|---|---|---|\n| 1 | STORY-001 Add a task | S | done | ok | ok |\n| 2 | STORY-002 Share the list | M | ready | | |\n| 3 | STORY-003 Due dates | S | draft | | |\n'),
  'apps/tidy-tasks/docs/stories/STORY-001.md': '# STORY-001: Add a task\n\n- **Status:** done\n- **Size:** S\n- **Covers:** FR-1\n- **Build rounds:** 1\n\n## Acceptance criteria\n- **AC-001-1:** Given an empty list, when I add "Buy milk", then it is listed with today\'s date.\n- **AC-001-2:** Given a task, when I set a due date, then it is saved.\n'
}, 'tidy-tasks prd');
const RESOURCES = 'apps/tidy-tasks/docs/resources.md';
if (filesAt('claude/kind-ritchie').has(RESOURCES)) {
  branchFrom('claude/kind-ritchie', 'claude/kind-ritchie', { [RESOURCES]: decisions(textAt('claude/kind-ritchie', RESOURCES),
    '| 2026-12-12 | Scope review skipped | 3 stories only | 12,000 | 15 |\n| 2026-12-13 | Re-plan round shrunk | Small change | 8 000 | 5 |\n| 2026-12-14 | Market deep-dive shrunk | Known market | n/a | – |\n'),
    'apps/tidy-tasks/docs/stories/STORY-002.md': '# STORY-002: Share the list\n\n- **Status:** ready\n- **Type:** feature\n- **Size:** M\n' }, 'resource plan');
}
// KPI-5-2: runs.jsonl on the factory-metrics branch (no history in common with main), made by Factory's run-metrics.py.
// Over 1 MB (blank lines pad it), so the contents API can't send it: the app must read it through the tree and blob.
const KPI = kpiData(Date.now());
const RUNS_PATH = 'metrics/runs.jsonl';
const runsText = runsJsonl(KPI.runSpecs) + 'not json\n{"schema":2,"issue_number":201}\n' + '\n'.repeat(1_050_000);
const putMetrics = () => refs.set('factory-metrics', putCommit(putTree(new Map([[RUNS_PATH, putBlob(runsText)]])), [], 'chore(metrics): record a factory-command run'));
putMetrics();
const runsBlob = putBlob(runsText);
branchFrom('main', 'app/recipe-planner', product('recipe-planner', 'Plan weekly meals from what is in the fridge', 'awaiting-G1', 'web app'), 'recipe');
branchFrom('main', 'feature/ignored', { 'apps/ghost/docs/status.md': '- **Stage:** build\n' }, 'not scanned');

// ---------- fake GitHub API ----------
const labels = new Set(), issues = [], comments = new Map(), merged = [];
issues.push({ number: 3, title: '[factory] Next step for tidy-tasks', body: 'Run the /factory skill for tidy-tasks.', state: 'open', labels: [{ name: 'factory-command' }],
  user: { login: 'ceo' }, comments: 1, created_at: '2026-12-15T09:00:00Z', updated_at: '2026-12-15T09:20:00Z', html_url: 'https://github.com/o/Factory/issues/3' });
comments.set(3, [{ user: { login: 'claude[bot]' }, body: 'Question 1: should the alpha include reminders? (a) yes (b) no. Recommendation: (b).', updated_at: '2026-12-15T09:20:00Z' }]);
labels.add('factory-command');
// KPI-2-2: 105 old, closed commands and 105 closed pull requests come first, so the KPI changes are on page 2.
for (let k = 0; k < 105; k++) {
  issues.push({ number: 400 + k, title: '[factory] Company status report', body: 'Old.', state: 'closed', labels: [{ name: 'factory-command' }], user: { login: 'ceo' },
    comments: 0, created_at: '2026-01-05T09:00:00Z', updated_at: '2026-01-05T10:00:00Z', closed_at: '2026-01-05T10:00:00Z', html_url: `https://github.com/o/Factory/issues/${400 + k}` });
}
issues.push(...KPI.issues);
const pulls = [{ number: 5, title: 'feat(tidy-tasks): plan stage', state: 'open', mergeable: true, head: { ref: 'claude/kind-ritchie', sha: 'abc' }, base: { ref: 'main' },
  user: { login: 'claude[bot]' }, html_url: 'https://github.com/o/Factory/pull/5' }];
for (let k = 0; k < 105; k++) {
  pulls.push({ number: 600 + k, title: `chore: old change ${k}`, state: 'closed', mergeable: null, head: { ref: `chore/old-${k}`, sha: `o${k}` }, base: { ref: 'main' },
    user: { login: 'claude[bot]' }, created_at: '2026-01-05T09:00:00Z', closed_at: '2026-01-05T10:00:00Z', merged_at: null, html_url: `https://github.com/o/Factory/pull/${600 + k}` });
}
pulls.push(...KPI.pulls);
const b64 = t => Buffer.from(t, 'utf8').toString('base64');
const calls = [];
// Test controls: blobs that answer 500, and a delay on reading branch trees (to load slowly on purpose).
const failBlobs = new Set(), slow = { trees: 0, metrics: 0, reports: 0 };
const reportReads = { served: 0 }; // QL-2-1: blob reads of test audits and code reviews
// KPI-2-4: when the runs file was sent (how many times).
const metricsReads = { served: 0 };
// MODEL-2-1: reads of the agent files on main (.claude/agents/<id>.md), as blobs or through the contents API.
const agentReads = { blobs: 0, contents: 0 };

// A list as GitHub pages it (MF-9-6): per_page (default 30, at most 100) and page (from 1), oldest first, with a Link header
// naming the next, last, first and prev pages.
function paginate(list, query, path) {
  const per = Math.min(100, Math.max(1, Number(query.get('per_page')) || 30)), page = Math.max(1, Number(query.get('page')) || 1);
  const last = Math.max(1, Math.ceil(list.length / per));
  const link = n => `<https://api.github.com${path}?per_page=${per}&page=${n}>`;
  const rels = [];
  if (page < last) rels.push(`${link(page + 1)}; rel="next"`, `${link(last)}; rel="last"`);
  if (page > 1) rels.push(`${link(1)}; rel="first"`, `${link(Math.min(page - 1, last))}; rel="prev"`);
  return [200, list.slice((page - 1) * per, page * per), rels.length ? { link: rels.join(', ') } : {}];
}

// Answers [status, json] or [status, json, headers].
function api(method, path, query, body) {
  const R = '/repos/o/Factory';
  if (path === '/user') return [200, { login: 'ceo' }];
  if (!path.startsWith(R)) return [404, { message: 'Not Found' }];
  const p = decodeURIComponent(path.slice(R.length)); let m;
  if (p === '') return [200, { full_name: 'o/Factory', private: true, default_branch: 'main', permissions: { push: true } }];
  if (p === '/branches') return [200, query.get('page') === '1' ? [...refs].map(([name, sha]) => ({ name, commit: { sha } })) : []];
  if ((m = /^\/git\/trees\/(.+)$/.exec(p)) && method === 'GET') {
    const t = treeOf(m[1]); if (!t) return [404, { message: 'Not Found' }];
    return [200, { sha: t, tree: [...trees.get(t)].map(([path, sha]) => ({ path, sha, type: 'blob', mode: '100644' })) }];
  }
  if ((m = /^\/git\/blobs\/(\w+)$/.exec(p)) && failBlobs.has(m[1])) return [500, { message: 'Server Error' }];
  if ((m = /^\/git\/blobs\/(\w+)$/.exec(p))) return blobs.has(m[1]) ? [200, { content: b64(blobs.get(m[1])), encoding: 'base64' }] : [404, {}];
  if ((m = /^\/contents\/(.+)$/.exec(p))) {
    const files = treeOf(query.get('ref') || 'main') ? filesAt(query.get('ref') || 'main') : new Map();
    const s = files.get(m[1]);
    if (s && blobs.get(s).length > 1e6) return [200, { content: '', encoding: 'none', sha: s, path: m[1], size: blobs.get(s).length }]; // as GitHub: over 1 MB, use the blob API
    return s ? [200, { content: b64(blobs.get(s)), sha: s, path: m[1] }] : [404, { message: 'Not Found' }];
  }
  if ((m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) return refs.has(m[1]) ? [200, { object: { sha: refs.get(m[1]) } }] : [404, {}];
  if ((m = /^\/git\/commits\/(\w+)$/.exec(p))) return [200, { sha: m[1], tree: { sha: commits.get(m[1]).tree } }];
  if (p === '/git/trees' && method === 'POST') {
    const map = new Map(trees.get(body.base_tree));
    for (const it of body.tree) it.sha === null ? map.delete(it.path) : map.set(it.path, putBlob(it.content));
    return [201, { sha: putTree(map) }];
  }
  if (p === '/git/commits' && method === 'POST') return [201, { sha: putCommit(body.tree, body.parents, body.message) }];
  if ((m = /^\/git\/refs\/heads\/(.+)$/.exec(p)) && method === 'PATCH') {
    if (commits.get(body.sha).parents[0] !== refs.get(m[1])) return [422, { message: 'Update is not a fast forward' }];
    refs.set(m[1], body.sha); calls.push(['commit', m[1], commits.get(body.sha).message]); return [200, {}];
  }
  if (p === '/issues' && method === 'GET') {
    const state = query.get('state') || 'open';
    return paginate(issues.filter(i => i.labels.some(l => l.name === query.get('labels')) && (state === 'all' || i.state === state)), query, `${R}/issues`);
  }
  if (p === '/issues' && method === 'POST') {
    const i = { number: 10 + issues.length, title: body.title, body: body.body, state: 'open', labels: body.labels.map(name => ({ name })), user: { login: 'ceo' },
      comments: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), html_url: 'https://github.com/o/Factory/issues/x' };
    issues.unshift(i); calls.push(['issue', i.title, i.body]); return [201, i];
  }
  if ((m = /^\/issues\/(\d+)$/.exec(p))) {
    const i = issues.find(x => x.number === +m[1]); if (!i) return [404, {}];
    if (method === 'PATCH') { Object.assign(i, body); calls.push(['issue-state', i.number, body.state]); }
    return [200, i];
  }
  if ((m = /^\/issues\/(\d+)\/comments$/.exec(p))) {
    const n = +m[1], list = comments.get(n) || [];
    if (method === 'POST') {
      const c = { user: { login: 'ceo' }, body: body.body, updated_at: new Date().toISOString() };
      list.push(c); comments.set(n, list); calls.push(['comment', n, body.body]);
      const i = issues.find(x => x.number === n); if (i) { i.comments = list.length; i.updated_at = c.updated_at; } // as GitHub counts them
      return [201, c];
    }
    return paginate(list, query, `${R}/issues/${n}/comments`);
  }
  if ((m = /^\/labels\/(.+)$/.exec(p))) return labels.has(m[1]) ? [200, { name: m[1] }] : [404, { message: 'Not Found' }];
  if (p === '/labels') { labels.add(body.name); return [201, body]; }
  if (p === '/pulls') { const state = query.get('state') || 'open'; return paginate(pulls.filter(x => state === 'all' || x.state === state), query, `${R}/pulls`); }
  if ((m = /^\/pulls\/(\d+)$/.exec(p))) return [200, pulls.find(x => x.number === +m[1])];
  if ((m = /^\/pulls\/(\d+)\/merge$/.exec(p))) { const pr = pulls.find(x => x.number === +m[1]); pr.state = 'closed'; merged.push(pr.number); return [200, { merged: true }]; }
  if (p === '/actions/runs') return [200, { workflow_runs: [] }];
  return [404, { message: `fake: no route for ${method} ${p}` }];
}

// ---------- static server for the app ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  try { res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'text/plain' }).end(readFileSync(join(ROOT, path))); }
  catch { res.writeHead(404).end(); }
}).listen(0);
const URL0 = `http://127.0.0.1:${server.address().port}/`;

// ---------- the scenario ----------
const browser = await chromium.launch();
const errors = [];
async function newPage(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    assert.equal(req.headers().authorization, 'Bearer github_pat_TEST');
    if (slow.trees && /\/git\/trees\//.test(u.pathname)) await new Promise(r => setTimeout(r, slow.trees));
    const metrics = /factory-metrics/.test(decodeURIComponent(u.pathname)) || u.pathname.endsWith(`/git/blobs/${runsBlob}`);
    if (slow.metrics && metrics) await new Promise(r => setTimeout(r, slow.metrics));
    if (u.pathname.endsWith(`/git/blobs/${runsBlob}`)) metricsReads.served++;
    const report = REPORT_BLOBS.has(/\/git\/blobs\/([0-9a-f]+)$/.exec(u.pathname)?.[1]);
    if (report && slow.reports) await new Promise(r => setTimeout(r, slow.reports));
    if (report) reportReads.served++;
    if (decodeURIComponent(u.pathname).includes('/contents/.claude/agents/')) agentReads.contents++;
    const blob = /\/git\/blobs\/([0-9a-f]+)$/.exec(u.pathname)?.[1];
    if (blob && [...filesAt('main')].some(([p, s]) => s === blob && p.startsWith('.claude/agents/'))) agentReads.blobs++;
    const [status, json, headers = {}] = api(req.method(), u.pathname, u.searchParams, req.postData() ? JSON.parse(req.postData()) : null);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json),
      headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag, Link, X-GitHub-Request-Id', ...headers } });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Fine by me' : undefined));
  return page;
}
const step = async (name, fn) => { process.stdout.write(`- ${name} … `); await fn(); console.log('ok'); };
// The items of the Overview's "Waiting for you" section.
const waitingList = pg => pg.locator('section.section', { has: pg.getByRole('heading', { name: /^(Waiting for you: \d+|Nothing is waiting for you)$/ }) }).locator('.item');
// A product page section by its heading ("Now", "Departments on it", "This stage, step by step").
const section = (pg, name) => pg.locator('section.section', { has: pg.getByRole('heading', { name, exact: true, level: 2 }) });
const deptCard = (pg, name) => pg.locator('.card.dept', { has: pg.getByRole('heading', { name, exact: true }) });
const until = async (fn, what, ms = 10000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise(r => setTimeout(r, 50)); } };

const page = await newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await page.goto(URL0);

await step('first run asks to connect', async () => {
  await page.getByRole('heading', { name: 'Connect your company' }).waitFor();
  await page.getByRole('button', { name: 'Open Settings' }).click();
  await page.locator('#s-token').fill('github_pat_TEST');
  await page.getByRole('button', { name: 'Save and test' }).click(); // owner left empty, as a CEO once did
  await page.getByText('Fill in Owner: your GitHub user name').waitFor();
  await page.locator('#s-owner').fill('o');
  await page.locator('#s-token').fill('github_pat_TEST');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await page.getByText('Connected to o/Factory as ceo.').waitFor(); // replaces the earlier warning
  await page.getByText('Command workflow installed.').waitFor();
  await page.getByText('Factory company files found.').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('factory-control:config')).login), 'ceo');
  await page.screenshot({ path: join(SHOTS, 'settings.png'), fullPage: true });
});

await step('overview shows stage, waiting items, PRs and threads', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
  await page.getByText('Recipe Planner: approve gate G1').waitFor();
  await page.getByText('Video launch-teaser: approve the final cut').waitFor();
  await page.getByText('P-001 (finance): Keep CI on the free tier').waitFor();
  await page.getByText('feat(tidy-tasks): plan stage').waitFor();
  await page.locator('a.item', { hasText: 'Next step for tidy-tasks' }).waitFor();
  assert.equal(await page.getByText('ghost', { exact: true }).count(), 0, 'feature/ branches are not scanned');
  await page.screenshot({ path: join(SHOTS, 'overview.png'), fullPage: true });
});

await step('MF-5-1: "Waiting for you" lists everything that waits for the CEO, and counts it', async () => {
  const items = waitingList(page);
  await items.filter({ hasText: /^Tidy Tasks: 1 question for you \(1 blocks the work\)/ }).waitFor(); // (a), TH-2-27; Q-002 is answered (QS-1-2)
  await items.filter({ hasText: 'how-to-share' }).filter({ hasText: /script/i }).waitFor(); // (b) the script is written, its approval pending
  await items.filter({ hasText: /^Approve the backlog for Tidy Tasks/ }).waitFor(); // (c)
  await items.filter({ hasText: /^Reply to the team: (\[factory\] )?Next step for tidy-tasks/ }).waitFor(); // (d) Claude asked a question on #3
  assert.equal(await items.filter({ hasText: 'launch-teaser' }).count(), 1, 'launch-teaser waits only for its final cut, not its brief or script');
  assert.equal(await items.filter({ hasText: /Budget Buddy|Recipe Planner: answer/ }).count(), 0, 'nothing to answer for products without questions');
  const heading = await page.getByRole('heading', { name: /^Waiting for you: \d+$/ }).textContent();
  const n = Number(/\d+$/.exec(heading)[0]);
  assert.equal(n, await items.count(), 'the count equals the list');
  assert.equal(n, 7, 'gate G1, final cut, P-001, questions, backlog, script and the reply to #3');
  const row = items.filter({ hasText: /^Tidy Tasks: 1 question for you/ });
  const href = await row.evaluate(n => (n.matches('a[href]') ? n : n.querySelector('a[href]'))?.getAttribute('href'));
  assert.equal(href, '#questions?product=tidy-tasks', 'QS-3-1 / TH-2-27: the questions link to the Questions screen, filtered to the product');
  assert.match(await row.innerText(), /Answer(…|\.\.\.)/, 'TH-2-27: its action reads "Answer…"');
});

await step('projects grouped by type, newest copy of each product', async () => {
  await page.getByRole('link', { name: 'Projects' }).click();
  await page.getByRole('heading', { name: 'mobile app' }).waitFor();
  await page.getByRole('heading', { name: 'web app' }).waitFor();
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Tidy Tasks' }) });
  await card.getByText('Stage: plan · 1/3 stories done').waitFor();
  await card.getByText(/Branch: claude\/kind-ritchie \(also on main, app\/recipe-planner\)/).waitFor();
  await page.getByRole('button', { name: 'web app (1)' }).click();
  assert.equal(await page.getByRole('heading', { name: 'Tidy Tasks' }).count(), 0);
  await page.getByRole('button', { name: /^All/ }).click();
  await page.screenshot({ path: join(SHOTS, 'projects.png'), fullPage: true });
});

// ---------- KPI screen (KPI-2, KPI-3, KPI-5-2) ----------
// DOM contract chosen for these steps: the screen is #kpis with an h1 "KPIs"; a <select> labelled "Period"; each headline
// tile is an element with class "tile" holding its title as an element of its own (exact text); "By product", "By kind of command" and "Recent changes" are
// section.section with that h2 and a <table>; the Overview's card has a heading "Performance".
const tile = (pg, name) => pg.locator('.tile').filter({ has: pg.getByText(name, { exact: true }) }); // its title is an element of its own
const rowOf = (pg, sectionName, text) => section(pg, sectionName).locator('tr', { hasText: text });
const H_ = n => new RegExp(`\\b${n}(\\.0)?\\s*(h|hrs?|hours?)\\b`); // a duration in hours: "4 h", "4.0 hours"
const K_ = (n, d) => new RegExp(`\\b${n}${d ? `(\\.${d})?` : '(\\.0)?'}\\s*k\\b`, 'i'); // 61300 → "61k" or "61.3k"
const synced = pg => pg.waitForFunction(() => /^Updated/.test(document.getElementById('sync').textContent), null, { timeout: 30000 });

await step('KPI-3-7 / KPI-2-4: the Overview shows first; its Performance card fills in afterwards', async () => {
  slow.metrics = 4000;
  const before = metricsReads.served;
  try {
    await page.goto(URL0 + '#overview'); await page.reload();
    await page.getByRole('heading', { name: /^Waiting for you: \d+$/ }).waitFor();
    await synced(page);
    assert.equal(metricsReads.served, before, 'KPI-2-4: the Overview is ready before the run data has been read (load() does not wait for it)');
    const card = page.getByRole('heading', { name: 'Performance' }).locator('xpath=ancestor::*[self::section or contains(concat(" ", @class, " "), " card ")][1]');
    await card.waitFor();
    await card.getByText(K_(61, 3)).first().waitFor({ timeout: 15000 }); // tokens per change, last 30 days
    const text = await card.innerText();
    assert.match(text, H_(4), `time per change (median, last 30 days):\n${text}`);
    assert.match(text, /\b50\s?%/, `defect rate:\n${text}`);
    assert.equal(await card.locator('a[href="#kpis"]').count() > 0, true, 'a link to KPIs');
  } finally { slow.metrics = 0; }
});

await step('KPI-3: the KPI screen shows the headline tiles, both tables and the recent changes', async () => {
  const served = metricsReads.served;
  await page.locator('#tabs').getByRole('link', { name: 'KPIs', exact: true }).click();
  await page.getByRole('heading', { name: 'KPIs', level: 1 }).waitFor();
  assert.equal(new URL(page.url()).hash, '#kpis');
  const period = page.getByLabel('Period');
  assert.equal(await period.evaluate(sel => sel.options[sel.selectedIndex].text), 'Last 30 days', 'KPI-3-2: the default period');
  assert.deepEqual(await period.evaluate(sel => [...sel.options].map(o => o.text)), ['Last 30 days', 'Last 90 days', 'All time']);
  await tile(page, 'Tokens per change').getByText(K_(61, 3)).first().waitFor({ timeout: 15000 });
  assert.ok(metricsReads.served >= served, 'fixture check');
  const t = async name => (await tile(page, name).innerText()).replace(/\s+/g, ' ');
  // KPI-3-3, last 30 days: merged in 1, 4 and 10 hours; agent time 12, 20 and 5 minutes; 61,300, 115,000 and 10,000 tokens.
  assert.match(await t('Time per change'), H_(4), await t('Time per change'));
  assert.match(await t('Time per change'), /average/i);
  assert.match(await t('Time per change'), H_(5), 'the average below the median');
  assert.match(await t('Agent time per change'), /\b12(\.0)?\s*min/, await t('Agent time per change'));
  assert.match(await t('Tokens per change'), K_(186, 3), `the total below the median: ${await t('Tokens per change')}`);
  assert.match(await t('Defects after completion'), /\b50\s?%/, await t('Defects after completion'));
  assert.match(await t('Defects after completion'), /\b1 bugs? in 2 done stories\b/);
  assert.match(await t('First-pass yield'), /\b75\s?%/, await t('First-pass yield'));
  assert.match(await t('First-pass yield'), /\b3 of 4\b/);
  assert.match(await t('PM savings'), /≈\s*25(\.0)?\s*k tokens, 30 min/i, await t('PM savings'));
  assert.match(await t('PM savings'), /estimate/i, 'savings are labelled as estimates');
  for (const name of ['Time per change', 'Agent time per change', 'Tokens per change', 'Defects after completion', 'First-pass yield', 'PM savings']) {
    assert.ok((await t(name)).length > name.length + 25, `${name}: the tile explains itself in a line: "${await t(name)}"`);
  }
  // KPI-3-4: by product (changes in the period; stories and savings all-time).
  const tidy = (await rowOf(page, 'By product', 'Tidy Tasks').innerText()).replace(/\s+/g, ' ');
  assert.match(tidy, /\b2\.5\s*(h|hours?)\b|\b2 h 30 min\b/, `Tidy Tasks: median of 1 and 4 hours: ${tidy}`);
  assert.match(tidy, K_(61, 3), tidy); assert.match(tidy, /\b100\s?%/, `first-pass yield 1 of 1: ${tidy}`); assert.match(tidy, K_(20), `saved 20,000 tokens: ${tidy}`);
  const budget = (await rowOf(page, 'By product', 'Budget Buddy').innerText()).replace(/\s+/g, ' ');
  assert.match(budget, H_(10), budget); assert.match(budget, K_(115), budget); assert.match(budget, /\b67\s?%/, `first-pass yield 2 of 3: ${budget}`);
  assert.match(await rowOf(page, 'By product', 'Recipe Planner').innerText(), /—/, 'Recipe Planner: no merged change, no time');
  await rowOf(page, 'By product', 'Company').waitFor();
  // KPI-3-5: by kind of command, with the cost caption.
  await section(page, 'By kind of command').getByText('Cost at API prices. Runs on your subscription are not billed per token.').waitFor();
  const next = (await section(page, 'By kind of command').locator('tr', { hasText: /next[- ]step/i }).innerText()).replace(/\s+/g, ' ');
  assert.match(next, K_(176, 3), next); assert.match(next, /\b1\.75\b/, `cost equivalent: ${next}`); assert.match(next, /\b32(\.0)?\b/, `agent minutes: ${next}`);
  // KPI-3-6: recent changes, linking to the conversation.
  const r201 = section(page, 'Recent changes').locator('tr', { has: page.locator('a[href="#thread-201"]') });
  const r201text = (await r201.innerText()).replace(/\s+/g, ' ');
  assert.match(r201text, /Next step for tidy-tasks/); assert.match(r201text, /merged/i); assert.match(r201text, H_(4)); assert.match(r201text, K_(61, 3));
  assert.match(await section(page, 'Recent changes').locator('tr', { has: page.locator('a[href="#thread-204"]') }).innerText(), /abandoned/i);
  assert.match(await section(page, 'Recent changes').locator('tr', { has: page.locator('a[href="#thread-203"]') }).innerText(), /open/i);
  // KPI-3-9: titles are text.
  await section(page, 'Recent changes').getByText('<img src=x onerror=', { exact: false }).first().waitFor();
  assert.equal(await page.evaluate(() => window.__kpiPwned), undefined, 'an issue title never runs as HTML');
  // KPI-3-8: plain words.
  const screen = await page.locator('main').innerText();
  for (const raw of ['duration_ms', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'input_tokens', 'output_tokens', 'cost_usd_equivalent', 'issue_number']) {
    assert.ok(!screen.includes(raw), `no raw field name "${raw}" on screen`);
  }
  for (const kind of ['Input', 'Output', 'Cache read', 'Cache write']) assert.ok(screen.includes(kind), `token kind "${kind}" is named`);
  await page.screenshot({ path: join(SHOTS, 'kpis.png'), fullPage: true });

  // KPI-3-2: the period switch. 90 days adds #205 (48 h, 200,000 tokens); all time adds #206 (2 h) and 105 old commands.
  await period.selectOption({ label: 'Last 90 days' });
  await tile(page, 'Time per change').getByText(H_(7)).first().waitFor();
  assert.match(await t('Tokens per change'), K_(386, 3), await t('Tokens per change'));
  assert.match(await t('Defects after completion'), /\b50\s?%/, 'story KPIs do not depend on the period');
  assert.match(await t('Defects after completion'), /all[- ]time/i, 'and say they are all-time');
  assert.match(await t('PM savings'), /all[- ]time/i);
  await period.selectOption({ label: 'All time' });
  await tile(page, 'Time per change').getByText(H_(13)).first().waitFor(); // the average of 1, 2, 4, 10 and 48 hours
  assert.equal(await section(page, 'Recent changes').locator('tbody tr').count(), 20, 'the 20 newest changes');
  // From a change to its conversation, and from there to its pull request.
  await section(page, 'Recent changes').locator('a[href="#thread-201"]').first().click();
  await page.locator('a[href="https://github.com/o/Factory/pull/301"]').first().waitFor();
});

await step('KPI-2-3 / KPI-2-1: a product that cannot be read says so, and without run data the screen explains why', async () => {
  // A new Budget Buddy resource plan that GitHub fails to send, on a fresh page (so no blob is cached). Only the KPI screen
  // reads it (load() does not), so the rest of the app works. Every copy of Budget Buddy gets it (the app reads the live one).
  const PLAN = 'apps/budget-buddy/docs/resources.md';
  const copies = [...refs.keys()].filter(r => filesAt(r)?.has('apps/budget-buddy/docs/status.md'));
  const oldPlan = Object.fromEntries(copies.map(r => [r, textAt(r, PLAN)]));
  for (const r of copies) branchFrom(r, r, { [PLAN]: `${textAt(r, PLAN).trimEnd()}\n| 2026-12-16 | Second opinion skipped | Clear case | 1000 | 2 |\n` }, 'plan');
  for (const r of copies) failBlobs.add(filesAt(r).get(PLAN));
  const p2 = await newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await p2.goto(URL0);
    await p2.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await p2.goto(URL0 + '#kpis'); await p2.reload();
    await rowOf(p2, 'By product', 'Budget Buddy').getByText(/Could not read/).waitFor({ timeout: 15000 });
    assert.match(await rowOf(p2, 'By product', 'Tidy Tasks').innerText(), /\b100\s?%/, 'the other products still show');
  } finally {
    await p2.context().close();
    failBlobs.clear();
    for (const r of copies) branchFrom(r, r, { [PLAN]: oldPlan[r] }, 'plan back');
  }
  // No factory-metrics branch: Refresh drops the data read before (KPI-2-4), and the screen says there is none yet.
  refs.delete('factory-metrics');
  try {
    await page.goto(URL0 + '#kpis');
    await page.locator('#refresh').click();
    await synced(page);
    await page.getByText('No run data yet').first().waitFor({ timeout: 15000 });
    const main = await page.locator('main').innerText();
    assert.match(main, /PR #6|first command/i, 'it says when the data starts');
    assert.match(await tile(page, 'Tokens per change').innerText(), /—/, 'tokens can\'t be computed: "—"');
    assert.equal(errors.filter(e => !/Failed to load resource/.test(e)).length, 0, `a missing branch is not an error: ${errors.join('\n')}`);
    assert.equal(await page.locator('.toast.bad, .toast.error, .error').count(), 0, 'no error shown');
    await page.screenshot({ path: join(SHOTS, 'kpis-no-data.png'), fullPage: true });
  } finally {
    putMetrics();
    await page.locator('#refresh').click();
    await synced(page);
  }
});

await step('KPI-3-1: the KPIs tab fits on a phone', async () => {
  const phone = await newPage({ ...devices['Pixel 7'] });
  try {
    await phone.goto(URL0);
    await phone.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await phone.goto(URL0 + '#kpis'); await phone.reload();
    await phone.getByRole('heading', { name: 'KPIs', level: 1 }).waitFor();
    // TH-2-12: below 900px KPIs sits behind More, which is marked current on the KPI screen.
    const more = phone.locator('#tabs').getByRole('button', { name: 'More', exact: true });
    assert.equal(await more.getAttribute('aria-current'), 'page', 'More is current on the KPI screen');
    await more.click();
    assert.ok(await phone.locator('#more-menu').getByRole('link', { name: /^KPIs\b/ }).isVisible(), 'the KPIs link is in the More menu');
    await phone.keyboard.press('Escape');
    await tile(phone, 'Tokens per change').getByText(K_(61, 3)).first().waitFor({ timeout: 15000 });
    const tabs = await phone.evaluate(() => { const t = document.getElementById('tabs'); return t.scrollWidth - t.clientWidth; });
    assert.ok(tabs <= 0, `the tab bar fits (overflow ${tabs}px)`);
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 0, `no sideways scrolling (overflow ${wide}px)`);
    await phone.screenshot({ path: join(SHOTS, 'phone-kpis.png'), fullPage: true });
  } finally { await phone.context().close(); }
  // Back where the next step starts: the Projects page.
  await page.getByRole('link', { name: 'Projects' }).click();
  await page.getByRole('heading', { name: 'Projects' }).waitFor();
});

await step('read the requirements and the documents (MF-7-2: an injected handler never runs)', async () => {
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Tidy Tasks' }) });
  await card.getByRole('link', { name: 'Requirements and documents' }).click();
  await page.getByRole('heading', { name: 'Tidy Tasks', level: 1 }).waitFor();
  await page.locator('.card .md').getByText('helps small households share one to-do list', { exact: false }).waitFor();
  await page.getByText('Stories (3)').waitFor();
  await page.getByText('AC-001-1', { exact: true }).waitFor({ state: 'attached' });
  await page.locator('details.story', { hasText: 'Add a task' }).locator('summary').click();
  await page.getByText('then it is listed with today\'s date.', { exact: false }).waitFor();
  const market = page.locator('a.docrow', { hasText: 'docs/market.md' });
  await market.getByText('Not written yet').waitFor();
  await page.screenshot({ path: join(SHOTS, 'product.png'), fullPage: true });
  await page.getByRole('link', { name: 'Read the full PRD' }).click();
  await page.getByRole('cell', { name: 'The user can add a task with a due date' }).waitFor();
  // MF-7-2: this <img> would run its onerror handler if the renderer let raw HTML through.
  await page.getByText('<img src=x onerror="window.__pwned=1">', { exact: false }).waitFor();
  await page.waitForTimeout(300); // give a broken image time to fire onerror
  assert.equal(await page.evaluate(() => window.__pwned), undefined, 'the injected handler did not run');
  assert.equal(await page.locator('.md img').count(), 0, 'no image element was created');
  assert.match(page.url(), /#doc\?b=claude%2Fkind-ritchie&p=apps%2Ftidy-tasks%2Fdocs%2Fprd\.md$/);
  await page.screenshot({ path: join(SHOTS, 'doc.png'), fullPage: true });
  await page.locator('.md').getByRole('link', { name: 'the market' }).click();
  await page.waitForURL(/p=apps%2Ftidy-tasks%2Fdocs%2Fmarket\.md/);
  await page.getByText('apps/tidy-tasks/docs/market.md · branch claude/kind-ritchie', { exact: false }).waitFor();
  await page.getByRole('link', { name: '← Tidy Tasks' }).click();
  await page.getByText('Requirements at a glance').waitFor();
  await page.getByRole('link', { name: '← Projects' }).click();
  await page.locator('.card', { has: page.getByRole('heading', { name: 'launch-teaser' }) }).getByRole('link', { name: 'Brief, script and storyboard' }).click();
  await page.locator('a.docrow', { hasText: 'brief.md' }).waitFor();
  await page.getByRole('link', { name: '← Projects' }).click();
  await page.getByRole('link', { name: /Proposals, growth and finance reports/ }).click();
  await page.getByRole('heading', { name: 'Decisions for you' }).waitFor();
  await page.locator('a.docrow', { hasText: 'company/proposals.md' }).click();
  await page.getByText('Keep CI on the free tier', { exact: false }).first().waitFor();
});

await step('portfolio, product cockpit and department board', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('heading', { name: 'Your software' }).waitFor();
  const tidy = page.locator('a.prow', { hasText: 'Tidy Tasks' }), recipe = page.locator('a.prow', { hasText: 'Recipe Planner' });
  await tidy.getByText('Needs you').waitFor();
  await recipe.getByText('Waiting for you: approve gate G1').waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll('a.prow')].some(r => r.textContent.includes('Reading…')));
  // MF-5-2: every product or video flagged "Needs you" is in "Waiting for you".
  const flagged = await page.evaluate(() => [...document.querySelectorAll('a.prow')]
    .filter(r => [...r.querySelectorAll('.pill')].some(p => p.textContent.trim() === 'Needs you')).map(r => r.querySelector('b').textContent.trim()));
  assert.ok(flagged.includes('Tidy Tasks') && flagged.includes('Recipe Planner'), `flagged: ${flagged.join(', ')}`);
  const waiting = await waitingList(page).allTextContents();
  for (const name of flagged) assert.ok(waiting.some(t => t.includes(name)), `MF-5-2: "${name}" needs you, so it is in Waiting for you:\n${waiting.join('\n')}`);
  await page.screenshot({ path: join(SHOTS, 'portfolio.png'), fullPage: true });
  await tidy.click();
  await page.locator('.nowcard').getByText('answer 1 open question (1 blocking)', { exact: false }).first().waitFor(); // QS-1-2: not the answered Q-002
  const product = deptCard(page, 'Product');
  await product.getByText('Done so far').waitFor();
  await product.locator('a.doc-chip', { hasText: 'prd.md' }).waitFor();
  assert.match(await product.locator('a.doc-chip', { hasText: 'prd.md' }).getAttribute('class'), /\bok\b/, 'the written PRD is marked written');
  assert.match(await product.locator('a.doc-chip', { hasText: 'backlog.md' }).getAttribute('class'), /\bok\b/, 'the backlog lists stories, so it is written');
  const marketing = deptCard(page, 'Marketing');
  assert.doesNotMatch(await marketing.locator('a.doc-chip', { hasText: 'market.md' }).first().getAttribute('class'), /\bok\b/, 'the template market.md is not written');
  // MF-2-1 / MF-2-3: folders holding only template files, and template documents, are not written.
  const engineering = deptCard(page, 'Engineering');
  assert.doesNotMatch(await engineering.locator('a.doc-chip', { hasText: 'adr/' }).getAttribute('class'), /\bok\b/, 'adr/ holds only 0000-template.md');
  assert.doesNotMatch(await engineering.locator('a.doc-chip', { hasText: 'CHANGELOG.md' }).getAttribute('class'), /\bok\b/, 'CHANGELOG.md has no released version');
  assert.doesNotMatch(await deptCard(page, 'Quality & Compliance').locator('a.doc-chip', { hasText: 'audits/' }).getAttribute('class'), /\bok\b/, 'audits/ holds only .gitkeep');
  // MF-4-1: in Plan, Design's ux.md is still the template: Design shows it as missing, as a warning.
  const design = deptCard(page, 'Design');
  const missing = design.getByText(/Missing: ux\.md/);
  await missing.waitFor();
  assert.ok(await missing.evaluate(n => Boolean(n.closest('.bad, .warn'))), '"Missing: ux.md" is a warning (class bad or warn)');
  assert.equal(await design.getByText('Done so far').count(), 0, 'Design is not "Done so far"');
  // MF-8-4: the timeline shows which step is active: the stories are written, the CEO approves the backlog.
  const timeline = page.locator('ol.timeline');
  const storiesStep = JSON.parse(textAt('main', 'company/workflows.json')).workflows.find(w => w.id === 'plan').steps.find(x => x.id === 'stories').name;
  assert.match(await timeline.locator('li', { hasText: storiesStep }).getAttribute('class'), /\bst-done\b/);
  assert.match(await timeline.locator('li', { hasText: 'Approve the backlog' }).getAttribute('class'), /\bst-active\b/);
  await page.screenshot({ path: join(SHOTS, 'cockpit.png'), fullPage: true });
  await product.locator('a.doc-chip', { hasText: 'prd.md' }).click();
  await page.getByRole('cell', { name: 'The user can add a task with a due date' }).waitFor();

  await page.goto(URL0 + '#board');
  const ceo = page.locator('.bcol', { has: page.getByRole('heading', { name: /You \(CEO\)/ }) });
  await ceo.locator('a.bcard', { hasText: 'Approve gate G1' }).waitFor();
  await ceo.locator('a.bcard', { hasText: 'Answer 1 open question (1 blocking)' }).waitFor();
  await ceo.locator('a.bcard', { hasText: 'Approve the final cut' }).waitFor(); // the video awaits approval
  await page.screenshot({ path: join(SHOTS, 'board.png'), fullPage: true });
  await page.locator('#board-filter').selectOption('recipe-planner');
  await ceo.locator('a.bcard', { hasText: 'Approve gate G1' }).waitFor();
  assert.equal(await page.locator('a.bcard', { hasText: 'open question' }).count(), 0);
  // MF-8-4: "Include what comes next" shows the next tasks only while it is checked.
  await page.locator('#board-filter').selectOption('all');
  await ceo.locator('a.bcard', { hasText: 'Answer 1 open question (1 blocking)' }).waitFor();
  const nextCards = page.locator('a.bcard').filter({ has: page.locator('.tstate', { hasText: /^Next$/ }) });
  const update = page.locator('a.bcard', { hasText: 'Budget Buddy' }).filter({ hasText: 'Update the PRD' });
  assert.equal(await nextCards.count(), 0, 'next tasks are hidden');
  assert.equal(await update.count(), 0, 'Budget Buddy\'s next step is hidden');
  await page.locator('#board-next').check();
  await update.waitFor();
  assert.ok(await nextCards.count() > 0, 'next tasks are shown');
  await page.locator('#board-next').uncheck();
  await update.waitFor({ state: 'detached' });
  assert.equal(await nextCards.count(), 0, 'and hidden again');
});

// ---------- Questions screen (QS-2, QS-3, TH-2-14..2-19) ----------
// DOM contract chosen for these steps: the screen is #questions with an h1 "Questions". Each group is a <section> (or an
// element with class "group") holding its h2 "<group name> (n)". The product filter is a <select> labelled "Product", the
// search an input labelled "Search"; the "Showing n of m" line has role="status". The Questions tab is a link in #tabs
// whose accessible name starts with "Questions"; its badge is aria-hidden.
const OPEN = 'Open — waiting for you', SENT = 'Answer sent — the team will record it', DONE = 'Answered';
const groupHeading = (pg, name) => pg.locator('main').getByRole('heading', { level: 2, name: new RegExp(`^${name} \\(\\d+\\)$`) });
const qGroup = (pg, name) => groupHeading(pg, name).locator('xpath=ancestor::*[self::section or contains(concat(" ", @class, " "), " group ")][1]');
const qCount = async (pg, name) => Number(/\((\d+)\)$/.exec((await groupHeading(pg, name).textContent()).trim())[1]);
const qTab = pg => pg.locator('#tabs').getByRole('link', { name: /^Questions\b/ });
const hashIs = (pg, h) => pg.waitForFunction(h => location.hash === h, h, { timeout: 5000 });
const showingIs = (pg, t) => pg.waitForFunction(t => [...document.querySelectorAll('main [role="status"]')].some(n => n.textContent.trim() === t), t, { timeout: 5000 });

await step('QS-3-1 / QS-3-2 / TH-2-14..2-17: the Questions screen: open (blocking first), sent and answered, with a counted tab', async () => {
  await page.goto(URL0 + '#overview');
  const row = waitingList(page).filter({ hasText: /^Tidy Tasks: 1 question for you/ });
  await row.waitFor();
  const rowIsLink = await row.evaluate(n => n.matches('a[href]'));
  await (rowIsLink ? row : row.locator('a[href="#questions?product=tidy-tasks"]').first()).click();
  await page.getByRole('heading', { name: 'Questions', level: 1 }).waitFor();
  assert.equal(new URL(page.url()).hash, '#questions?product=tidy-tasks', 'QS-3-1: the waiting item opens the Questions screen for the product');
  // TH-2-14: the tab counts open items (Q-001 and the reply awaited on #3); one of them blocks the work.
  const tab = qTab(page);
  await page.locator('#tabs').getByRole('link', { name: /^Questions, 2 open, 1 blocks? the work$/ }).waitFor();
  assert.equal((await tab.locator('[aria-hidden="true"]').first().textContent()).trim(), '2', 'the badge shows the count and is aria-hidden');
  await tab.click();
  await hashIs(page, '#questions');
  await qGroup(page, OPEN).waitFor();
  assert.equal(await qCount(page, OPEN), 2, 'Q-001 and the conversation on #3');
  assert.equal(await qCount(page, SENT), 0);
  assert.equal(await qCount(page, DONE), 3, 'Q-002 answered in place; Q-003 and Budget Buddy\'s Q-001 in decisions.md');
  // TH-2-15: the lead and summary lines, and "Showing n of m".
  await page.getByText('What the team asked you, and what you decided. Answer the open ones to keep the work moving.').waitFor();
  assert.match(await page.locator('main').innerText(), /\b2 open\s*·[^\n]*·\s*3 answered\b/, 'the summary line');
  await showingIs(page, 'Showing 5 of 5');
  // QS-3-2 / TH-2-17: open items, the blocking one first, then the conversation with "Reply".
  const open = qGroup(page, OPEN), openText = await open.innerText();
  assert.ok(openText.includes('Q-001') && openText.indexOf('Q-001') < openText.indexOf('Next step for tidy-tasks'), `blocking first:\n${openText}`);
  for (const t of ['Should the alpha include reminders?', 'Blocks the work', 'Asked by Product Owner', 'Affects STORY-003', 'Conversation', 'Tidy Tasks'])
    assert.ok(openText.includes(t), `the open group shows "${t}":\n${openText}`);
  await open.getByText('The team can\'t decide these without you. Questions that block the work come first.').waitFor();
  assert.equal(await open.getByRole('button', { name: /^Answer(…|\.\.\.)$/ }).count(), 1, 'one Answer… button; the conversation has Reply');
  assert.ok(await open.locator('a[href="#thread-3"]').count() >= 1, '"Reply" goes to #thread-3');
  const full = open.locator('details', { hasText: 'Read the full question' }).first();
  await full.locator('summary').click();
  await full.getByText(/notification consent/).waitFor();
  await qGroup(page, SENT).getByText('No answers on their way.').waitFor();
  // Answered, newest first: Budget Buddy Q-001 (14 Dec), Tidy Tasks Q-003 (12 Dec), Q-002 (11 Dec).
  const done = qGroup(page, DONE), doneText = await done.innerText();
  const at = s => { const i = doneText.indexOf(s); assert.ok(i >= 0, `"${s}" is answered:\n${doneText}`); return i; };
  assert.ok(at('Amounts in euros only') < at('One shared list per household') && at('One shared list per household') < at('Email links only'), `newest first:\n${doneText}`);
  for (const t of ['14 Dec 2026', '12 Dec 2026', '11 Dec 2026', 'Q-002', 'Which ways to sign in at launch?', 'Budget Buddy'])
    assert.ok(doneText.includes(t), `the answered group shows "${t}":\n${doneText}`);
  assert.equal(await done.getByRole('button', { name: /^Answer(…|\.\.\.)$/ }).count(), 0, 'no Answer… button for answered questions');
  await page.screenshot({ path: join(SHOTS, 'questions.png'), fullPage: true });
});

await step('QS-3-3 / TH-2-15 / TH-2-19: filter by product (kept in the hash) and search in place', async () => {
  const product = page.getByLabel('Product', { exact: true });
  const options = await product.evaluate(s => [...s.options].map(o => o.text.trim()));
  assert.equal(options[0], 'All products', options.join(' | '));
  assert.ok(options.some(o => /^Tidy Tasks\b/.test(o)) && options.some(o => /^Budget Buddy\b/.test(o)), options.join(' | '));
  await product.selectOption({ label: options.find(o => /^Budget Buddy\b/.test(o)) });
  await hashIs(page, '#questions?product=budget-buddy');
  await qGroup(page, OPEN).getByText('No open questions for Budget Buddy.').waitFor();
  const done = await qGroup(page, DONE).innerText();
  assert.ok(done.includes('Amounts in euros only') && !done.includes('Email links only'), `only Budget Buddy:\n${done}`);
  await showingIs(page, 'Showing 1 of 5');
  await page.locator('main').getByText('Clear', { exact: true }).waitFor(); // shown while a filter is on
  // From a link, as the product page and the Overview do.
  await page.goto(URL0 + '#questions?product=tidy-tasks');
  await qGroup(page, OPEN).getByText('Should the alpha include reminders?').waitFor();
  assert.match(await product.evaluate(s => s.options[s.selectedIndex].text), /^Tidy Tasks\b/);
  await showingIs(page, 'Showing 4 of 5');
  // Search: over id, title and answer; typing filters in place and keeps the focus; only the product is in the hash.
  const search = page.getByLabel('Search', { exact: true });
  assert.equal(await search.getAttribute('placeholder'), 'Q-number or words in the question or answer');
  await search.click();
  await search.pressSequentially('sign in');
  await showingIs(page, 'Showing 1 of 5');
  assert.equal(await page.evaluate(() => document.activeElement?.value), 'sign in', 'the focus stays in the search box');
  assert.equal(new URL(page.url()).hash, '#questions?product=tidy-tasks', 'the search is not in the hash');
  assert.ok((await qGroup(page, DONE).innerText()).includes('Which ways to sign in at launch?'));
  await search.fill('Q-003');
  await showingIs(page, 'Showing 1 of 5');
  assert.ok((await qGroup(page, DONE).innerText()).includes('One shared list per household'), 'by Q-number');
  await search.fill('reminderz');
  await page.getByText('No question matches “reminderz”.').waitFor();
  await page.getByRole('button', { name: 'Clear the search' }).click();
  assert.equal(await search.inputValue(), '');
  await showingIs(page, 'Showing 4 of 5');
  await product.selectOption({ label: 'All products' });
  await hashIs(page, '#questions');
  await search.fill('euros'); // an answer's words
  await showingIs(page, 'Showing 1 of 5');
  await search.fill('');
});

await step('QQ-R2-6: after the filter rewrites the hash, typing the old hash again still draws its page', async () => {
  const product = page.getByLabel('Product', { exact: true });
  await page.goto(URL0 + '#questions?product=budget-buddy');
  await showingIs(page, 'Showing 1 of 5');
  await product.selectOption({ label: 'All products' }); // history.replaceState → #questions
  await hashIs(page, '#questions');
  await showingIs(page, 'Showing 5 of 5');
  await page.evaluate(() => { location.hash = '#questions?product=budget-buddy'; }); // as if typed in the address bar
  await showingIs(page, 'Showing 1 of 5');
  assert.match(await product.evaluate(sel => sel.options[sel.selectedIndex].text), /^Budget Buddy\b/);
  // The same after "Clear".
  await page.locator('main').getByText('Clear', { exact: true }).click();
  await hashIs(page, '#questions');
  await showingIs(page, 'Showing 5 of 5');
  await page.evaluate(() => { location.hash = '#questions?product=budget-buddy'; });
  await showingIs(page, 'Showing 1 of 5');
  await page.goto(URL0 + '#questions');
  await showingIs(page, 'Showing 5 of 5');
});

await step('QS-3-4 / TH-2-18: the answer dialog offers the options as quick picks, and checks the answer inline', async () => {
  await page.goto(URL0 + '#questions');
  const before = issues.length;
  await qGroup(page, OPEN).getByRole('button', { name: /^Answer(…|\.\.\.)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Answer Q-001', level: 2 }).waitFor();
  await dialog.getByText('Tidy Tasks · asked by Product Owner').waitFor();
  assert.equal(await dialog.locator('details', { hasText: 'Read the full question' }).first().evaluate(d => d.open), true, 'short details start open');
  const pick = dialog.getByRole('group', { name: 'Pick an option' });
  assert.equal(await pick.getByRole('button').count(), 2, 'one button per option');
  const a = pick.getByRole('button', { name: /^\(a\) yes, with one daily reminder/ }), b = pick.getByRole('button', { name: /^\(b\) no reminders in the alpha/ });
  await b.getByText('Recommended', { exact: true }).waitFor();
  assert.equal(await a.getByText('Recommended', { exact: true }).count(), 0, 'only the recommended option is marked');
  assert.ok(!/notification consent/.test(await a.innerText()), 'the label stops at the first ";"');
  const box = dialog.getByLabel('Your answer — pick an option above or write your own; you can add a reason.');
  await b.click();
  assert.equal(await b.getAttribute('aria-pressed'), 'true');
  assert.equal((await box.inputValue()).trim().replace(/…$/, ''), '(b) no reminders in the alpha');
  await a.click();
  assert.deepEqual([await a.getAttribute('aria-pressed'), await b.getAttribute('aria-pressed')], ['true', 'false'], 'a pick replaces the earlier one');
  assert.equal((await box.inputValue()).trim().replace(/…$/, ''), '(a) yes, with one daily reminder');
  await box.fill('(a) yes, with one daily reminder at 9 am'); // the CEO can still write freely
  assert.equal(await box.inputValue(), '(a) yes, with one daily reminder at 9 am');
  // An empty answer: an inline error, not a toast behind the dialog.
  await box.fill('');
  await dialog.getByRole('button', { name: 'Send answer', exact: true }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await box.getAttribute('aria-invalid'), 'true');
  assert.equal(issues.length, before, 'nothing is sent');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(issues.length, before, 'Cancel sends nothing');
});

await step('QS-2-1 / TH-2-19: a product whose questions cannot be read says so; the others still show', async () => {
  const RP = 'apps/recipe-planner/docs/open-questions.md';
  failBlobs.add(filesAt('app/recipe-planner').get(RP));
  const p2 = await newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await p2.goto(URL0);
    await p2.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await p2.goto(URL0 + '#questions'); await p2.reload();
    await p2.getByText('Recipe Planner: its questions could not be read. Press Refresh.').waitFor({ timeout: 15000 });
    await qGroup(p2, OPEN).getByText('Should the alpha include reminders?').waitFor();
    await p2.goto(URL0 + '#overview');
    await waitingList(p2).filter({ hasText: /^Tidy Tasks: 1 question for you/ }).waitFor(); // the Overview still loads
  } finally {
    await p2.context().close();
    failBlobs.clear();
  }
});

await step('MF-5-3: answer an open question from the product page', async () => {
  await page.goto(URL0 + '#product-tidy-tasks');
  const now = section(page, 'Now');
  await now.getByText('Should the alpha include reminders?', { exact: false }).first().waitFor();
  // QS-3-5: only open questions, and a link to all of them.
  await now.getByRole('heading', { name: 'The team asks you (1)' }).waitFor();
  assert.equal(await now.getByText('Which ways to sign in at launch?').count(), 0, 'QS-1-2: the answered Q-002 is not asked again');
  assert.equal(await now.getByRole('link', { name: 'See all questions, answered too' }).getAttribute('href'), '#questions?product=tidy-tasks');
  const buttons = now.getByRole('button', { name: /^Answer(…|\.\.\.)$/ });
  await buttons.first().waitFor();
  assert.equal(await buttons.count(), 1, 'one "Answer…" button per open question');
  await buttons.first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Should the alpha include reminders?', { exact: false }).first().waitFor();
  await dialog.getByRole('textbox').fill('No reminders in the alpha.');
  const before = issues.length;
  await dialog.getByRole('button', { name: /^Send/ }).click();
  await until(() => issues.length > before, 'the answer is sent as an issue');
  const made = issues.find(i => i.title === '[factory] Answer Q-001 for tidy-tasks');
  await page.getByText(`Answer sent to the team (#${made.number}).`).waitFor(); // TH-2-18
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Answer Q-001 for tidy-tasks');
  assert.match(body, /Q-001/);
  assert.match(body, /Should the alpha include reminders\?/);
  assert.match(body, /No reminders in the alpha\./);
  assert.match(body, /Chief of Staff/);
  assert.match(body, /decisions\.md/);
  assert.match(body, /one line/i);
  assert.match(body, /continue/i);
  assert.match(body, /_Sent from Factory Control by the CEO on \d{4}-\d{2}-\d{2}\._$/, 'sent through sendCommand');
  assert.deepEqual(issues[0].labels.map(l => l.name), ['factory-command']);
});

await step('MF-9-5: the answer sent quotes the team\'s question and keeps the CEO\'s answer unquoted', async () => {
  const [, , body] = calls.findLast(c => c[0] === 'issue' && c[1] === '[factory] Answer Q-001 for tidy-tasks');
  const lines = body.split('\n');
  const title = lines.find(l => l.includes('Should the alpha include reminders?'));
  assert.match(title, /^> /, `the team's question is quoted:\n${body}`);
  assert.ok(lines.includes('No reminders in the alpha.'), `the CEO's answer is not quoted:\n${body}`);
});

await step('MF-9-3: an answered question says "Answer sent" with a link, and is no longer waiting', async () => {
  const sent = issues.find(i => i.title === '[factory] Answer Q-001 for tidy-tasks');
  await page.goto(URL0 + '#product-tidy-tasks'); await page.reload();
  const now = section(page, 'Now');
  await now.getByText('Should the alpha include reminders?', { exact: false }).first().waitFor();
  const link = now.locator('a', { hasText: `#${sent.number}` });
  await now.getByText(`Answer sent (#${sent.number})`, { exact: false }).first().waitFor({ timeout: 10000 });
  assert.equal(await link.count(), 1, `"Answer sent (#${sent.number})" links to the issue`);
  assert.ok([`#thread-${sent.number}`, sent.html_url].includes(await link.getAttribute('href')), `the link opens #${sent.number}: ${await link.getAttribute('href')}`);
  assert.equal(await now.getByRole('button', { name: /^Answer(…|\.\.\.)$/ }).count(), 0, 'no "Answer…" button for a question already answered');
  await page.goto(URL0 + '#overview');
  const items = waitingList(page);
  await items.filter({ hasText: /^Reply to the team: (\[factory\] )?Next step for tidy-tasks/ }).waitFor(); // the list is loaded
  assert.equal(await items.filter({ hasText: /^Tidy Tasks: \d+ questions? for you/ }).count(), 0, `the only open question has its answer sent:\n${(await items.allTextContents()).join('\n')}`);
  const heading = await page.getByRole('heading', { name: /^Waiting for you: \d+$/ }).textContent();
  assert.equal(Number(/\d+$/.exec(heading)[0]), await items.count(), 'the count equals the list');
});

await step('QS-3-2 / TH-2-17 / TH-2-14: an answer sent moves to "Answer sent", with the answer and the conversation', async () => {
  const sent = issues.find(i => i.title === '[factory] Answer Q-001 for tidy-tasks');
  await page.goto(URL0 + '#questions');
  await qGroup(page, SENT).waitFor();
  assert.equal(await qCount(page, SENT), 1);
  assert.equal(await qCount(page, OPEN), 1, 'only the conversation on #3 is open');
  const g = qGroup(page, SENT), text = await g.innerText();
  for (const t of ['Q-001', 'Answer sent', 'Your answer:', 'No reminders in the alpha.']) assert.ok(text.includes(t), `"${t}" in:\n${text}`);
  await g.getByText('You answered. The Chief of Staff writes it into the product\'s decisions on its next run.').waitFor();
  const link = g.getByRole('link', { name: `See the conversation (#${sent.number})` });
  assert.ok([`#thread-${sent.number}`, sent.html_url].includes(await link.getAttribute('href')), await link.getAttribute('href'));
  assert.equal(await g.getByRole('button', { name: /^Answer(…|\.\.\.)$/ }).count(), 0, 'a question is never answered twice');
  await page.locator('#tabs').getByRole('link', { name: /^Questions, 1 open$/ }).waitFor(); // the conversation, which blocks nothing
});

await step('MF-9-2 / MF-9-6: "Reply to the team" only once a run has ended, judged on the latest of many comments', async () => {
  const bot = body => ({ user: { login: 'claude[bot]' }, body, updated_at: '2026-12-16T10:00:00Z' });
  const ceo = body => ({ user: { login: 'ceo' }, body, updated_at: '2026-12-16T10:00:00Z' });
  const finished = text => `**Claude finished @ceo's task in 1m 32s** —— [View job](https://github.com/o/Factory/actions/runs/1)\n\n---\n${text}`;
  const add = (number, title, list) => { // just updated: GitHub lists it first (sort=updated)
    issues.unshift({ number, title, body: 'Run the /company skill.', state: 'open', labels: [{ name: 'factory-command' }], user: { login: 'ceo' },
      comments: list.length, created_at: '2026-12-16T09:00:00Z', updated_at: '2026-12-16T10:00:00Z', html_url: `https://github.com/o/Factory/issues/${number}` });
    comments.set(number, list);
  };
  // #90: the Chief of Staff's run has just started: the action's tracking comment says it is working.
  add(90, '[factory] Company status report', [bot('**Claude Code is working…** <img src="https://github.com/user-attachments/assets/spinner.gif" width="14px" height="14px" />\n\nI\'ll analyze this and get back to you.\n\n[View job run](https://github.com/o/Factory/actions/runs/2)')]);
  // #91: 120 comments; the 100th is the team's, the latest is the CEO's.
  add(91, '[factory] Next step for budget-buddy', [...Array.from({ length: 119 }, (_, k) => bot(finished(`Round ${k + 1}: done. Question: go on? (a) yes (b) no`))), ceo('@claude (a) yes, go on.')]);
  // #92: 105 comments; the 100th is the CEO's, the latest is a finished run with a question.
  add(92, '[factory] Weekly finance review', [...Array.from({ length: 104 }, (_, k) => ceo(`@claude note ${k + 1}`)), bot(finished('Question 1: keep CI on the free tier? (a) yes (b) no. Recommendation: (a).'))]);
  try {
    await page.goto(URL0 + '#overview'); await page.reload();
    const items = waitingList(page);
    await items.filter({ hasText: /^Reply to the team: (\[factory\] )?Next step for tidy-tasks/ }).waitFor(); // the list is loaded
    const all = (await items.allTextContents()).join('\n');
    assert.equal(await items.filter({ hasText: 'Company status report' }).count(), 0, `MF-9-2: a run in progress waits for no one:\n${all}`);
    assert.equal(await items.filter({ hasText: 'Next step for budget-buddy' }).count(), 0, `MF-9-6: the latest of 120 comments is the CEO's:\n${all}`);
    assert.equal(await items.filter({ hasText: /^Reply to the team: (\[factory\] )?Weekly finance review/ }).count(), 1, `MF-9-6: the latest of 105 comments is the team's finished question:\n${all}`);
    const heading = await page.getByRole('heading', { name: /^Waiting for you: \d+$/ }).textContent();
    assert.equal(Number(/\d+$/.exec(heading)[0]), await items.count(), 'the count equals the list');
  } finally {
    for (const n of [90, 91, 92]) { issues.splice(issues.findIndex(i => i.number === n), 1); comments.delete(n); }
  }
});

await step('MF-6-1: a refresh during a visit shows the new activity, not the old', async () => {
  await page.goto(URL0 + '#product-tidy-tasks');
  const uxChip = deptCard(page, 'Design').locator('a.doc-chip', { hasText: 'ux.md' });
  await uxChip.waitFor();
  assert.doesNotMatch(await uxChip.getAttribute('class'), /\bok\b/, 'before: ux.md is the template');
  // The UX designer writes ux.md on the live branch while the CEO looks around.
  branchFrom('claude/kind-ritchie', 'claude/kind-ritchie', { 'apps/tidy-tasks/docs/ux.md':
    summary(textAt('claude/kind-ritchie', 'apps/tidy-tasks/docs/ux.md'), 'Two screens: the shared list and a task. FLOW-1 adds a task.') }, 'ux');
  slow.trees = 3000;
  await page.locator('#refresh').click();
  await page.waitForFunction(() => !/^Updated/.test(document.getElementById('sync').textContent));
  await page.evaluate(() => { location.hash = '#board'; }); // rendered from the old data while the new data loads
  await page.locator('.bcol a.bcard').first().waitFor();
  await page.waitForFunction(() => /^Updated/.test(document.getElementById('sync').textContent), null, { timeout: 30000 });
  slow.trees = 0;
  await page.evaluate(() => { location.hash = '#product-tidy-tasks'; });
  await uxChip.waitFor();
  await page.waitForTimeout(300);
  assert.match(await uxChip.getAttribute('class'), /\bok\b/, 'after the load: the new ux.md is shown as written');
  assert.equal(await deptCard(page, 'Design').getByText(/Missing: ux\.md/).count(), 0, 'and Design no longer misses it');
});

await step('silence a department and an agent, add an agent, save as one commit', async () => {
  await page.getByRole('link', { name: 'Organisation' }).click();
  await page.getByRole('switch', { name: 'Department Marketing active', exact: true }).click();
  await page.getByRole('switch', { name: 'Developer active', exact: true }).click();
  await page.getByRole('button', { name: 'Add agent' }).click();
  await page.locator('#a-title').fill('Data Analyst');
  await page.locator('#a-dept').selectOption('product');
  await page.locator('#a-desc').fill('Use to analyse usage metrics of internal alphas.');
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  await page.getByText('Unsaved changes to the organisation').waitFor();
  await page.screenshot({ path: join(SHOTS, 'organisation-unsaved.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // Wait for the request itself (it follows "Organisation saved."): an earlier "Sent to the team" toast may still be showing.
  await until(() => calls.some(c => c[0] === 'issue' && c[1] === "[factory] Change the setup: complete the new Data Analyst's instructions"), 'the organisation is saved');
  const org = JSON.parse(textAt('main', 'company/org.json'));
  const dept = id => org.departments.find(d => d.id === id);
  assert.equal(dept('marketing').active, false);
  assert.equal(org.departments.flatMap(d => d.members).find(m => m.id === 'developer').active, false);
  assert.ok(dept('product').members.some(m => m.id === 'data-analyst'));
  assert.match(textAt('main', '.claude/agents/data-analyst.md'), /^---\nname: data-analyst\n/);
  const ask = calls.findLast(c => c[0] === 'issue');
  assert.equal(ask[1], "[factory] Change the setup: complete the new Data Analyst's instructions");
  assert.match(ask[2], /\/change-setup[\s\S]*- Agent: Data Analyst \(`data-analyst`\)/);
  await page.locator('.card.off', { has: page.getByRole('heading', { name: 'Marketing' }) }).waitFor();
  await page.screenshot({ path: join(SHOTS, 'organisation.png'), fullPage: true });
});

await step('MF-4-2 / MF-4-3: silenced staff are blocked, not working', async () => {
  // Marketing is now silenced. Budget Buddy is in Discover, where Marketing drafts the market view.
  await page.waitForFunction(() => /^Updated/.test(document.getElementById('sync').textContent)); // the refresh after saving is done
  await page.goto(URL0 + '#overview');
  const row = page.locator('a.prow', { hasText: 'Budget Buddy' });
  await row.waitFor();
  await page.waitForFunction(() => ![...document.querySelectorAll('a.prow')].some(r => r.textContent.includes('Reading…')));
  assert.doesNotMatch(await row.textContent(), /Marketing/, 'Marketing is not counted in Now');
  await page.goto(URL0 + '#product-budget-buddy');
  const marketing = deptCard(page, 'Marketing');
  await marketing.waitFor();
  await marketing.getByText(/Silenced: .*Market Analyst/).waitFor();
  assert.match(await marketing.getAttribute('class'), /\bs-silenced\b/, 'MF-4-3: the silenced department shows "silenced"');
  assert.equal(await marketing.getByText('Doing', { exact: true }).count(), 0, 'not "Working on it"');
  assert.doesNotMatch(await section(page, 'Now').textContent(), /Marketing/, 'Now does not count Marketing');
  await page.goto(URL0 + '#board');
  const ceo = page.locator('.bcol', { has: page.getByRole('heading', { name: /You \(CEO\)/ }) });
  await ceo.locator('a.bcard', { hasText: 'Budget Buddy' }).filter({ hasText: /Blocked: .*Market Analyst.* (is|are) silenced/ }).waitFor();
  const marketingCol = page.locator('.bcol', { has: page.getByRole('heading', { name: /^Marketing/ }) });
  assert.equal(await marketingCol.locator('a.bcard', { hasText: 'Budget Buddy' }).filter({ hasText: 'Doing' }).count(), 0, 'not shown as Doing for Marketing');
  await page.screenshot({ path: join(SHOTS, 'board-silenced.png'), fullPage: true });
});

await step('a stale org.json is refused, changes stay', async () => {
  await page.getByRole('link', { name: 'Organisation' }).click();
  branchFrom('main', 'main', { 'company/org.json': textAt('main', 'company/org.json').replace('"active": false', '"active": true') }, 'someone else');
  await page.getByRole('switch', { name: /^Finance Controller/ }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Someone changed the organisation/).waitFor();
  await page.getByText('Unsaved changes to the organisation').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
});

await step('workflows: architecture, swimlanes and who works with whom', async () => {
  await page.getByRole('link', { name: 'Workflows' }).click();
  await page.getByRole('heading', { name: 'How the company works' }).waitFor();
  await page.locator('.abox', { hasText: 'Chief of Staff' }).waitFor();
  await page.getByRole('button', { name: 'Discover', exact: true }).click();
  const swim = page.locator('.swim');
  await swim.locator('.shead', { hasText: 'Marketing' }).waitFor();
  await swim.locator('.cell').getByText('Market Analyst (silenced)').waitFor();
  await swim.locator('.cell').getByText('Approves G1').waitFor();
  await page.locator('#w-agent').selectOption('developer');
  const from = page.locator('.card', { has: page.getByRole('heading', { name: 'Gets work from' }) });
  await from.getByText('Test Engineer').waitFor();
  await page.screenshot({ path: join(SHOTS, 'workflows.png'), fullPage: true });
});

await step('edit a workflow: change agents, add a step; rules block a bad change', async () => {
  await page.getByText('How to read and change a workflow').click();
  // MF-8-4: the guide explains each kind of step in plain words (this assertion used to be a bare count()).
  await page.locator('details.guide').getByText('The team waits for you.', { exact: false }).waitFor();
  assert.ok(await page.locator('details.guide').getByText('You approve a gate.', { exact: false }).isVisible(), 'the guide explains gates');
  await page.locator('details.guide').getByText('Nothing goes further until you say yes.').waitFor();
  await page.getByRole('button', { name: 'Edit workflows' }).click();
  const row = name => page.locator('.srow', { has: page.locator('.sname', { hasText: name }) });
  await row('Draft the PRD and market view').getByText('Product Owner, Market Analyst and Pricing Strategist work on it at the same time', { exact: false }).waitFor();
  assert.ok(await row('Gate G1: PRD approved').getByRole('button', { name: 'Delete' }).isDisabled(), 'gates cannot be deleted');
  await row('Draft the PRD and market view').getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByLabel('Pricing Strategist').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await row('Draft the PRD and market view').getByRole('button', { name: '+ Step after' }).click();
  await page.locator('#st-name').fill('Quick UX sketch');
  await page.getByRole('dialog').getByLabel('UX Designer').check();
  await page.locator('#st-does').fill('Two screens to test the idea with the CEO.');
  await page.locator('.previewbox').getByText('UX Designer does it: two screens to test the idea with the CEO.').waitFor();
  assert.equal(await page.getByText('Which workflow runs here?').isVisible(), false, 'fields of other kinds of step stay hidden');
  await page.screenshot({ path: join(SHOTS, 'workflow-step-dialog.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Add step' }).click();
  await row('Quick UX sketch').waitFor();
  await page.getByText('Unsaved changes to the workflows').waitFor();
  // A change that breaks a rule: code before tests.
  await page.getByRole('button', { name: 'Build one story (TDD loop)', exact: true }).click();
  await row('Red: failing tests').getByRole('button', { name: 'Move Red: failing tests down' }).click();
  await page.getByText(/keep red → green → checks → audit → review in this order/).waitFor();
  assert.ok(await page.locator('.unsaved').getByRole('button', { name: 'Save' }).isDisabled(), 'cannot save while a rule is broken');
  await page.screenshot({ path: join(SHOTS, 'workflow-rule-broken.png') });
  await row('Red: failing tests').getByRole('button', { name: 'Move Red: failing tests up' }).click();
  await page.getByText('Unsaved changes to the workflows').waitFor();
  await page.locator('.unsaved').getByRole('button', { name: 'Save' }).click();
  await page.locator('.unsaved').waitFor({ state: 'detached' });
  await page.getByText('Workflows saved.', { exact: false }).waitFor();
  const saved = JSON.parse(textAt('main', 'company/workflows.json'));
  const discover = saved.workflows.find(w => w.id === 'discover');
  assert.deepEqual(discover.steps[0].agents, ['product-owner', 'market-analyst']);
  assert.deepEqual([discover.steps[1].id, discover.steps[1].agents], ['quick-ux-sketch', ['ux-designer']]);
  assert.deepEqual(saved.workflows.find(w => w.id === 'build-story').steps.map(s => s.id).slice(0, 2), ['red', 'green']);
});

await step('KPI-4-2: the step editor explains why a never-skipped step cannot have a condition', async () => {
  await page.goto(URL0 + '#workflows');
  await page.getByRole('button', { name: /^(Edit workflows|Done editing)$/ }).waitFor();
  const entered = await page.getByRole('button', { name: 'Edit workflows' }).isVisible();
  if (entered) await page.getByRole('button', { name: 'Edit workflows' }).click();
  const dialog = page.getByRole('dialog');
  try {
    await page.getByRole('button', { name: 'Build one story (TDD loop)', exact: true }).click();
    const row = name => page.locator('.srow', { has: page.locator('.sname', { hasText: name }) });
    await row('Red: failing tests').getByRole('button', { name: 'Edit' }).click();
    await dialog.getByLabel(/^Only do it if/).fill('the story is tiny');
    await dialog.getByText(/The project manager may skip steps that have a condition/i).first().waitFor({ timeout: 10000 });
    await dialog.getByText(/This step is never skipped/i).first().waitFor();
    await page.screenshot({ path: join(SHOTS, 'workflow-never-skipped.png') });
  } finally {
    // Leave the page as the next step expects it.
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Cancel' }).click();
    if (await page.getByText('Unsaved changes to the workflows').isVisible()) await page.locator('.unsaved').getByRole('button', { name: 'Discard' }).click();
    if (entered) await page.getByRole('button', { name: 'Done editing' }).click();
  }
});

await step('create a workflow from a copy and run it', async () => {
  await page.getByRole('button', { name: 'Done editing' }).waitFor(); // still editing after a save
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.locator('#nw-name').fill('Weekly video');
  await page.locator('#nw-trigger').fill('Every Monday');
  await page.locator('#nw-copy').selectOption('video');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.locator('.wpanel').getByRole('heading', { name: 'Weekly video' }).waitFor();
  await page.locator('.unsaved').getByRole('button', { name: 'Save' }).click();
  await page.locator('.unsaved').waitFor({ state: 'detached' });
  await page.getByText('Workflows saved.', { exact: false }).waitFor();
  const saved = JSON.parse(textAt('main', 'company/workflows.json'));
  const weekly = saved.workflows.find(w => w.id === 'weekly-video');
  assert.equal(weekly.group, 'custom'); assert.equal(weekly.steps.length, 9);
  await page.getByRole('button', { name: 'Weekly video', exact: true }).click();
  await page.locator('.wpanel').getByRole('button', { name: 'Run…' }).click();
  await page.locator('#run-notes').fill('Topic: three chores nobody likes.');
  await page.getByRole('dialog').getByRole('button', { name: 'Send to the team' }).click();
  await page.getByRole('heading', { name: 'Run workflow weekly-video' }).waitFor();
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Run workflow weekly-video');
  assert.match(body, /Run the `\/workflow` skill \(\.claude\/skills\/workflow\/SKILL\.md\) for workflow `weekly-video`\. Topic: three chores nobody likes\./);
});

await step('MF-8-1: a stale workflows.json is refused, and the other change is kept', async () => {
  await page.waitForFunction(() => /^Updated/.test(document.getElementById('sync').textContent));
  await page.getByRole('link', { name: 'Workflows' }).click();
  await page.getByRole('heading', { name: 'How the company works' }).waitFor();
  if (await page.getByRole('button', { name: 'Edit workflows' }).isVisible()) await page.getByRole('button', { name: 'Edit workflows' }).click();
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.locator('#nw-name').fill('Monthly recap');
  await page.locator('#nw-copy').selectOption('video');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.getByText('Unsaved changes to the workflows').waitFor();
  // Someone else changes the workflows on main meanwhile.
  const theirs = JSON.parse(textAt('main', 'company/workflows.json'));
  theirs.workflows.find(w => w.id === 'weekly-video').trigger = 'Every Tuesday';
  branchFrom('main', 'main', { 'company/workflows.json': JSON.stringify(theirs, null, 2) + '\n' }, 'someone else');
  const head = refs.get('main');
  await page.locator('.unsaved').getByRole('button', { name: 'Save' }).click();
  await page.getByText(/Someone changed the workflows/).waitFor();
  await page.getByText('Unsaved changes to the workflows').waitFor();
  assert.equal(refs.get('main'), head, 'nothing was committed');
  const saved = JSON.parse(textAt('main', 'company/workflows.json'));
  assert.equal(saved.workflows.find(w => w.id === 'weekly-video').trigger, 'Every Tuesday', 'their change is kept');
  assert.ok(!saved.workflows.some(w => w.id === 'monthly-recap'), 'ours was not written over it');
  await page.locator('.unsaved').getByRole('button', { name: 'Discard' }).click();
  await page.locator('.unsaved').waitFor({ state: 'detached' });
});

await step('an agent still used in a workflow cannot be removed', async () => {
  await page.getByRole('link', { name: 'Organisation' }).click();
  await page.locator('.member', { hasText: 'Scriptwriter' }).getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Take these agents out of the workflows first/).waitFor();
  assert.ok(JSON.parse(textAt('main', 'company/org.json')).departments.some(d => d.members.some(m => m.id === 'scriptwriter')));
  await page.getByRole('button', { name: 'Discard' }).click();
});

await step('MF-8-2: deciding a proposal after proposals.md changed on main loses nothing', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.locator('.item', { hasText: 'P-001' }).getByRole('button', { name: 'Accept' }).waitFor();
  // Someone else adds a proposal on main after the CEO loaded the page.
  branchFrom('main', 'main', { 'company/proposals.md': textAt('main', 'company/proposals.md').trimEnd() +
    '\n\n## P-002 · growth · Try a weekly digest\n- Status: pending\n- Proposed by: org-designer · 2026-12-14\n- Proposal: one email a week\n' }, 'someone else');
  const before = await page.locator('#toast').textContent();
  await page.locator('.item', { hasText: 'P-001' }).getByRole('button', { name: 'Accept' }).click();
  await page.waitForFunction(prev => document.getElementById('toast').textContent !== prev, before);
  const text = textAt('main', 'company/proposals.md');
  assert.match(text, /## P-002 · growth · Try a weekly digest\n- Status: pending/, 'their proposal is kept');
  if (/## P-001[^]*?- Status: accepted/.test(text)) {
    await page.getByText('P-001 accepted.').waitFor();
    assert.match(text, /## P-001[^]*- Status: accepted[^]*- Decision: CEO, \d{4}-\d{2}-\d{2}, accepted: Fine by me[^]*## P-002/, 'both edits are kept');
  } else {
    assert.match(await page.locator('#toast').getAttribute('class'), /\bbad\b/, 'or the conflict is shown');
    assert.match(text, /## P-001[^]*?- Status: pending/);
    await page.locator('#refresh').click();
  }
});

await step('approve a gate sends a command', async () => {
  await page.locator('.item', { hasText: 'Recipe Planner' }).getByRole('button', { name: 'Approve G1' }).click();
  await page.getByText(/Sent to the team as #/).waitFor();
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Approve G1 for recipe-planner');
  assert.match(body, /I, the CEO, approve gate G1 for product `recipe-planner`/);
});

await step('merge a pull request', async () => {
  await page.locator('.item', { hasText: 'feat(tidy-tasks)' }).getByRole('button', { name: 'Merge' }).click();
  await page.getByText('Merged #5.').waitFor();
  assert.deepEqual(merged, [5]);
});

await step('create a product from the template', async () => {
  await page.getByRole('link', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New product' }).click();
  await page.locator('#p-name').fill('Habit Coach');
  await page.locator('#p-idea').fill('A coach that keeps\nyou on track.');
  await page.locator('#p-who').fill('Busy people who drop habits');
  await page.locator('#p-type').selectOption('mobile app');
  await page.locator('#p-domain').fill('health');
  await page.locator('#p-reg').check();
  await page.screenshot({ path: join(SHOTS, 'new-product.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.locator('.card', { has: page.getByRole('heading', { name: 'Habit Coach' }) }).waitFor();
  const fj = JSON.parse(textAt('main', 'apps/habit-coach/factory.json'));
  assert.deepEqual([fj.name, fj.type, fj.domain, fj.regulated, fj.personal_data], ['Habit Coach', 'mobile app', 'health', true, true]);
  assert.match(textAt('main', 'apps/habit-coach/docs/status.md'), /- \*\*Idea:\*\* A coach that keeps you on track\./);
  assert.match(textAt('main', 'apps/habit-coach/docs/decisions.md'), /Q-001 \(\d{4}-\d{2}-\d{2}, CEO\): Who it is for and the problem: Busy people who drop habits/);
  assert.ok(![...filesAt('main').keys()].some(p => p.startsWith('apps/habit-coach/') && /\{\{\w+\}\}/.test(textAt('main', p))), 'no placeholders left');
  assert.equal(calls.findLast(c => c[0] === 'issue')[1], '[factory] Start discovery for habit-coach');
});

await step('refuse to create over an existing product', async () => {
  await page.getByRole('button', { name: 'New product' }).click();
  await page.locator('#p-name').fill('Habit Coach');
  await page.locator('#p-idea').fill('again');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.getByText('apps/habit-coach already exists.').waitFor();
  assert.ok(await page.getByRole('dialog').isVisible(), 'the dialog stays open');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
});

await step('create a video', async () => {
  await page.getByRole('button', { name: 'New video' }).click();
  await page.locator('#v-slug').fill('habit-tips');
  await page.locator('#v-idea').fill('Three tips to keep a habit');
  await page.locator('#v-platform').selectOption('TikTok');
  await page.locator('#v-product').selectOption('tidy-tasks');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.locator('.card', { has: page.getByRole('heading', { name: 'habit-tips' }) }).waitFor();
  const s = textAt('main', 'studio/habit-tips/status.md');
  assert.match(s, /- \*\*Platform:\*\* TikTok/); assert.match(s, /- \*\*Product:\*\* tidy-tasks/);
});

await step('send a command and reply in its thread', async () => {
  await page.getByRole('link', { name: 'Team' }).click();
  await page.locator('#t-cmd').selectOption('free');
  await page.locator('#t-text').fill('Ask Growth for free tools that would help the studio.');
  await page.getByRole('button', { name: 'Send to the team' }).click();
  await page.getByRole('heading', { name: 'Ask Growth for free tools that would help the studio.' }).waitFor();
  await page.goto(URL0 + '#thread-3');
  await page.getByText(/Question 1: should the alpha include reminders/).waitFor();
  await page.locator('#reply').fill('(b), no reminders in the alpha.');
  await page.screenshot({ path: join(SHOTS, 'thread.png'), fullPage: true });
  await page.getByRole('button', { name: 'Send reply' }).click();
  await page.getByText('@claude (b), no reminders in the alpha.').waitFor();
  assert.deepEqual(calls.findLast(c => c[0] === 'comment'), ['comment', 3, '@claude (b), no reminders in the alpha.']);
  // MF-5-1 (d): the CEO has replied, so #3 no longer waits for a reply.
  await page.goto(URL0 + '#overview'); await page.reload();
  await page.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
  await waitingList(page).first().waitFor();
  assert.equal(await waitingList(page).filter({ hasText: /Reply to the team: .*Next step for tidy-tasks/ }).count(), 0, 'replied: nothing to reply to');
});

await step('ask Claude to change a workflow and the organisation', async () => {
  await page.getByRole('link', { name: 'Workflows' }).click();
  await page.locator('#wf-panel').getByRole('button', { name: 'Ask Claude…' }).waitFor();
  const wfName = await page.locator('#wf-panel h3').first().textContent();
  await page.locator('#wf-panel').getByRole('button', { name: 'Ask Claude…' }).click();
  await page.getByRole('dialog').getByRole('heading', { name: `Ask Claude to change “${wfName}”` }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Send to Claude' }).click();
  await page.getByText('Describe the change first.').waitFor();
  await page.locator('#ask-text').fill('Have the compliance officer review every story that touches personal data.');
  await page.screenshot({ path: join(SHOTS, 'ask-claude.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Send to Claude' }).click();
  await page.getByRole('heading', { name: 'Change the setup: Have the compliance officer review every story that touches…' }).waitFor();
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Change the setup: Have the compliance officer review every story that touches…');
  assert.match(body, /^Run the `\/change-setup` skill/);
  assert.match(body, /> Have the compliance officer review every story that touches personal data\./);
  assert.match(body, /- Workflow: /);

  await page.getByRole('link', { name: 'Organisation' }).click();
  await page.getByRole('switch', { name: 'Developer active', exact: true }).click();
  await page.getByRole('button', { name: 'Ask Claude', exact: true }).click();
  await page.getByText('Save or discard your changes first').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('button', { name: 'Ask Claude', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Split the developer/ }).click();
  assert.equal(await page.locator('#ask-text').inputValue(), 'Split the developer into a frontend developer and a backend developer');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('link', { name: 'Team' }).click();
  await page.locator('#t-cmd').selectOption('setup');
  await page.locator('#t-text').fill('Add a Legal team that checks contracts before each release');
  await page.getByRole('button', { name: 'Send to the team' }).click();
  await page.getByRole('heading', { name: 'Change the setup: Add a Legal team that checks contracts before each release' }).waitFor();
  assert.match(calls.findLast(c => c[0] === 'issue')[2], /\/change-setup[\s\S]*> Add a Legal team/);
});

await step('MF-6-2: when a product cannot be read, every section and the board say so', async () => {
  // A new market.md on Tidy Tasks' live branch that GitHub fails to send (only the product activity reads it).
  branchFrom('claude/kind-ritchie', 'claude/kind-ritchie', { 'apps/tidy-tasks/docs/market.md':
    summary(textAt('claude/kind-ritchie', 'apps/tidy-tasks/docs/market.md'), 'Flatmates and couples who share chores.') }, 'market');
  failBlobs.add(filesAt('claude/kind-ritchie').get('apps/tidy-tasks/docs/market.md'));
  const p2 = await newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await p2.goto(URL0);
    await p2.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await p2.goto(URL0 + '#product-tidy-tasks'); await p2.reload();
    await p2.getByRole('heading', { name: 'Tidy Tasks', level: 1 }).waitFor();
    for (const name of ['Now', 'Departments on it', 'This stage, step by step']) {
      await section(p2, name).getByText(/Could not read/).first().waitFor({ timeout: 10000 });
      assert.equal(await section(p2, name).getByText(/^(Reading…|Working out who is on it…)$/).count(), 0, `${name}: not stuck on reading`);
    }
    await p2.screenshot({ path: join(SHOTS, 'product-unreadable.png'), fullPage: true });
    await p2.goto(URL0 + '#board');
    await p2.locator('.board').getByText(/Could not read/).first().waitFor({ timeout: 10000 });
    assert.equal(await p2.getByText('Reading every product…').count(), 0, 'the board is not stuck on reading');
  } finally {
    await p2.context().close();
    failBlobs.clear();
  }
});

// ---------- Quality screen (QL-2, QL-3, TH-2-20..2-28) ----------
// The fixtures are the reports of tests/quality-fixtures.mjs: Tidy Tasks STORY-001 and STORY-002, Budget Buddy STORY-001
// (3 stories audited and reviewed, 9 rounds, 13 findings: 2 open, both Budget Buddy's, one a blocker; 1 of 3 stories through
// quality first time; 7 ACs checked; median mutation 95.13 %).
// DOM contract chosen for these steps: the screen is #quality with an h1 "Quality" and a <select> labelled "Product". The
// headline tiles are .tile elements holding their title as an element of its own (as on the KPI screen). "Findings by type",
// "Not through quality yet", "Tests done" and "All findings" each sit in a <section> under an h2 starting with that name; each
// "Findings by type" row is a <button aria-pressed>; the All findings filters are selects labelled "Type" and "Severity" and
// buttons (or radios) "All", "Open", "Fixed", "Accepted"; its "Showing n of m findings" line has role="status".
// Binding decision 3: the first-pass tile is labelled "Stories through quality first time".
const qlSection = (pg, start) => pg.locator('main').getByRole('heading', { level: 2, name: new RegExp(`^${start}`) }).locator('xpath=ancestor::section[1]');
const findingsShow = (pg, t) => pg.waitForFunction(t => [...document.querySelectorAll('main [role="status"]')].some(n => n.textContent.trim() === t), t, { timeout: 5000 });
const colourOf = (pg, v) => pg.evaluate(v => { const d = document.createElement('div'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }, v);
const ghFile = (slug, path) => new RegExp(`^https://github\\.com/o/Factory/blob/[^/]+(/[^/]+)?/apps/${slug}/docs/${path.replace('.', '\\.')}$`);
const FIRST_TIME = 'Stories through quality first time';
let qp; // a fresh page for the Quality steps (no report read or cached before)

await step('QL-2-1 / TH-2-27 / TH-2-28: the Overview draws first; its Quality card fills in afterwards, reading each report once', async () => {
  branchFrom('claude/kind-ritchie', 'claude/kind-ritchie', TT_REPORTS, 'test audits and code reviews for STORY-001 and STORY-002');
  qp = await newPage({ viewport: { width: 1280, height: 900 } });
  await qp.goto(URL0);
  await qp.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
  const before = reportReads.served;
  slow.reports = 3000;
  try {
    await qp.goto(URL0 + '#overview'); await qp.reload();
    await qp.getByRole('heading', { name: /^Waiting for you: \d+$/ }).waitFor();
    await synced(qp);
    assert.equal(reportReads.served, before, 'the Overview does not wait for the reports');
    const card = qp.getByRole('heading', { name: 'Quality', exact: true }).locator('xpath=ancestor::*[self::section or contains(concat(" ", @class, " "), " card ")][1]');
    await card.getByText('Reading test results…').waitFor();
    await card.getByText(/open findings/).waitFor({ timeout: 30000 });
    const text = (await card.innerText()).replace(/\s+/g, ' ');
    assert.match(text, /\b2 open findings · 1 blocks the work\b/, text);
    assert.match(text, /\b33(\.\d)?\s?%/, `1 of 3 stories through quality first time: ${text}`);
    assert.equal(await card.getByRole('link', { name: 'See tests and findings' }).getAttribute('href'), '#quality');
    assert.equal(await card.evaluate(n => getComputedStyle(n).borderLeftColor), await colourOf(qp, '--bad'), 'the card has the --bad edge: something blocks the work');
    // TH-2-27: Waiting for you, then Your software, then the Performance and Quality cards side by side.
    const y = async h => (await h.first().boundingBox()).y;
    const yWait = await y(qp.getByRole('heading', { name: /^Waiting for you: \d+$/ })), ySoft = await y(qp.getByRole('heading', { name: 'Your software', exact: true }));
    const yPerf = await y(qp.getByRole('heading', { name: 'Performance', exact: true })), yQual = await y(qp.getByRole('heading', { name: 'Quality', exact: true }));
    assert.ok(yWait < ySoft && ySoft < yPerf, `order: waiting ${yWait}, software ${ySoft}, performance ${yPerf}`);
    assert.ok(Math.abs(yPerf - yQual) < 4, `Performance and Quality side by side (${yPerf}, ${yQual})`);
  } finally { slow.reports = 0; }
  assert.equal(reportReads.served - before, 6, 'each of the six reports read once, from the live copy');
  await qp.screenshot({ path: join(SHOTS, 'overview-quality.png'), fullPage: true });
  // Opening Quality uses the reports already read.
  await qp.locator('#tabs').getByRole('link', { name: 'Quality', exact: true }).click();
  await qp.getByRole('heading', { name: 'Quality', level: 1 }).waitFor();
  await tile(qp, 'Stories checked').waitFor();
  assert.equal(reportReads.served - before, 6, 'the blob cache is reused');
});

await step('QL-3-1 / TH-2-20 / TH-2-21: the Quality screen\'s headline numbers, in plain words', async () => {
  await qp.getByText('What the independent checks found before work was called done. Every story\'s tests are audited and its code is reviewed.').waitFor();
  await tile(qp, 'Stories checked').getByText('3 test audits, 3 code reviews').waitFor({ timeout: 15000 });
  const t = async name => (await tile(qp, name).innerText()).replace(/\s+/g, ' ');
  assert.match(await t('Stories checked'), /\b3\b/);
  assert.match(await t(FIRST_TIME), /\b33(\.\d)?\s?%/, await t(FIRST_TIME));
  assert.match(await t('Promises checked'), /\b7\b/, await t('Promises checked'));
  assert.match(await t('Promises checked'), /Acceptance criteria tested/);
  assert.match(await t('Planted bugs caught'), /\b95(\.\d+)?\s?%/, `the median of 100, 95.13 and 91.5: ${await t('Planted bugs caught')}`);
  assert.match(await t('Planted bugs caught'), /80% or more is good/);
  assert.match(await t('Open findings'), /\b2\b/, await t('Open findings'));
  assert.match(await t('Open findings'), /\b1 blocks the work\b/);
  assert.equal(await tile(qp, 'Open findings').evaluate(n => getComputedStyle(n).borderLeftColor), await colourOf(qp, '--bad'), 'the Open findings tile has the --bad edge');
  const guide = qp.locator('details.guide');
  assert.equal(await guide.evaluate(d => d.open), false, '"What the words mean" starts collapsed');
  await guide.locator('summary').click();
  for (const word of ['Test audit:', 'Code review:', 'Round:', 'Mutation score:', 'Finding:', 'Severity:', 'Status:']) await guide.getByText(word).first().waitFor();
  const screen = await qp.locator('main').innerText();
  for (const raw of ['parseReport', 'unrated', 'byCategory']) assert.ok(!screen.includes(raw), `QL-3-6: no raw word "${raw}" on screen`);
  await qp.screenshot({ path: join(SHOTS, 'quality.png'), fullPage: true });
});

await step('QL-3-2 / TH-2-22: findings by type, sorted by open count; tapping a row filters the list', async () => {
  const quality = await import('../js/quality.js'); // the plain-words explanations
  const types = qlSection(qp, 'Findings by type');
  const rows = types.locator('button[aria-pressed]');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 7, 'one row per type that has a finding (not Compliance & privacy, not Other)');
  const names = await rows.evaluateAll(bs => bs.map(b => b.textContent.trim()));
  ['Correctness', 'Maintainability', 'Weak or missing tests', 'UX & accessibility'].forEach((n, i) => assert.ok(names[i].startsWith(n), `row ${i + 1} is ${n}: ${names.join(' | ')}`));
  const corr = rows.filter({ hasText: /^\s*Correctness/ });
  const ct = (await corr.innerText()).replace(/\s+/g, ' ');
  assert.match(ct, /\b3 · 1 open\b/, ct);
  assert.match(ct, /\b1 blocker · 2 minor\b/, ct);
  assert.ok(ct.includes(quality.FINDING_CATEGORIES.find(c => c.name === 'Correctness').about), `the explanation: ${ct}`);
  for (const w of ['Blocker', 'Major', 'Minor', 'Nit']) await types.getByText(w, { exact: true }).first().waitFor(); // the legend
  assert.equal(await types.locator('[aria-hidden="true"]').count() > 0, true, 'the bars are aria-hidden');
  const all = qlSection(qp, 'All findings');
  await findingsShow(qp, 'Showing 13 of 13 findings');
  await corr.click();
  assert.equal(await corr.getAttribute('aria-pressed'), 'true');
  await all.getByText('Only Correctness').waitFor();
  await findingsShow(qp, 'Showing 3 of 13 findings');
  assert.ok(await all.evaluate(n => n.getBoundingClientRect().top < innerHeight), 'the list is scrolled into view');
  await corr.click();
  assert.equal(await corr.getAttribute('aria-pressed'), 'false');
  await findingsShow(qp, 'Showing 13 of 13 findings');
  await corr.click();
  await all.getByText('Show all', { exact: true }).click();
  await findingsShow(qp, 'Showing 13 of 13 findings');
  assert.equal(await corr.getAttribute('aria-pressed'), 'false', '"Show all" clears the type');
});

await step('QL-3-3 / QL-1-5 / TH-2-23 / TH-2-24: tests done per product and story, and what is not through quality yet', async () => {
  const nt = qlSection(qp, 'Not through quality yet');
  await nt.getByText('Budget Buddy · STORY-001 — code review asked for changes in round 1 (2 open findings)').waitFor();
  assert.match(await nt.getByRole('link', { name: 'Read the review' }).getAttribute('href'), ghFile('budget-buddy', 'reviews/STORY-001.md'));
  assert.equal(await nt.getByText(/Tidy Tasks/).count(), 0, 'Tidy Tasks is through');
  const done = qlSection(qp, 'Tests done');
  await done.getByRole('heading', { level: 3, name: 'Tidy Tasks — 2 stories' }).waitFor();
  await done.getByRole('heading', { level: 3, name: 'Budget Buddy — 1 story' }).waitFor();
  await done.getByText('No tests audited yet').first().waitFor(); // Recipe Planner
  const s2 = done.locator('tr', { hasText: 'STORY-002' });
  const s2t = (await s2.innerText()).replace(/\s+/g, ' ');
  for (const re of [/✓ Passed/, /round 2/, /✓ Approved/, /\b3 of 3 passed\b/, /\b95(\.\d+)?\s?%/]) assert.match(s2t, re, s2t);
  const audit = s2.getByRole('link', { name: 'Test audit of STORY-002 on GitHub' }), review = s2.getByRole('link', { name: 'Code review of STORY-002 on GitHub' });
  assert.match(await audit.getAttribute('href'), ghFile('tidy-tasks', 'audits/STORY-002.md'));
  assert.match(await review.getAttribute('href'), ghFile('tidy-tasks', 'reviews/STORY-002.md'));
  assert.equal(await audit.getAttribute('target'), '_blank');
  const bb = done.locator('tr', { hasText: 'STORY-001' }).filter({ hasText: 'Changes asked' });
  const bbt = (await bb.innerText()).replace(/\s+/g, ' ');
  for (const re of [/✓ Passed/, /round 2/, /Changes asked/, /round 1/, /\b2 of 2 passed\b/, /\b9(1\.5|2)\s?%/]) assert.match(bbt, re, bbt);
});

await step('QL-3-4 / TH-2-25 / TH-2-26: all findings, open first, with filters and an empty state', async () => {
  const all = qlSection(qp, 'All findings');
  await findingsShow(qp, 'Showing 13 of 13 findings');
  const text = (await all.innerText()).replace(/[ \t]+/g, ' ');
  const at = s => { const i = text.indexOf(s); assert.ok(i >= 0, `"${s}" in:\n${text}`); return i; };
  assert.ok(Math.max(at('R-1'), at('R-2')) < Math.min(at('F-1'), at('M-1'), at('A-1')), `open first:\n${text}`);
  assert.match(text, /Budget Buddy · STORY-001 · code review, round 1 · R-1 · fix by: Developer · src\/split\.ts:40/, 'line 3 of a finding');
  assert.ok(text.includes('fix by: Test Engineer') && !text.includes('fix by: test-engineer'), 'owners show as agent titles');
  assert.ok(await all.locator('code', { hasText: 'src/split.ts:40' }).count() >= 1, 'the file path is code');
  assert.equal(await all.getByRole('link', { name: 'Read the report' }).count(), 13);
  const chip = name => all.getByRole('button', { name, exact: true }).or(all.getByRole('radio', { name, exact: true }));
  await all.getByLabel('Severity').selectOption({ label: 'Blocker' });
  await findingsShow(qp, 'Showing 2 of 13 findings'); // F-1 and R-1
  await all.getByLabel('Severity').selectOption({ label: 'All' });
  await chip('Fixed').click();
  await findingsShow(qp, 'Showing 5 of 13 findings');
  await chip('Open').click();
  await findingsShow(qp, 'Showing 2 of 13 findings');
  const type = all.getByLabel('Type');
  const security = await type.evaluate(s => [...s.options].map(o => o.text.trim()).find(t => t.startsWith('Security')));
  await type.selectOption({ label: security });
  await all.getByText('No findings match these filters.').waitFor();
  await all.getByRole('button', { name: 'Clear filters' }).click();
  await findingsShow(qp, 'Showing 13 of 13 findings');
  // The page's Product filter applies to everything.
  const product = qp.getByLabel('Product', { exact: true });
  await product.selectOption({ label: (await product.evaluate(s => [...s.options].map(o => o.text.trim()))).find(o => o.startsWith('Budget Buddy')) });
  await tile(qp, 'Stories checked').getByText(/\b1 test audit/).waitFor();
  await qp.waitForFunction(() => [...document.querySelectorAll('main [role="status"]')].some(n => /^Showing 4 of (4|13) findings$/.test(n.textContent.trim())), null, { timeout: 5000 });
  assert.equal(await qlSection(qp, 'Tests done').getByRole('heading', { level: 3, name: /^Tidy Tasks/ }).count(), 0);
  await product.selectOption({ label: 'All products' });
  // QL-3-5: the KPI screen's "Defects after completion" links here.
  await qp.locator('#tabs').getByRole('link', { name: 'KPIs', exact: true }).click();
  await tile(qp, 'Defects after completion').locator('a[href="#quality"]').first().waitFor({ timeout: 15000 });
  await qp.context().close();
});

await step('QL-2-1 / TH-2-26: a product whose reports cannot be read says so; the rest still shows', async () => {
  failBlobs.add(sha1('blob' + BB_AUDIT_1));
  const p2 = await newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await p2.goto(URL0);
    await p2.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    slow.reports = 1500;
    await p2.goto(URL0 + '#quality'); await p2.reload();
    await p2.getByRole('status').filter({ hasText: 'Reading test audits and reviews…' }).first().waitFor({ timeout: 15000 });
    assert.ok(await p2.locator('main [aria-busy="true"]').count() >= 1, 'aria-busy while reading');
    await p2.getByText('Budget Buddy: its test reports could not be read. Press Refresh.').waitFor({ timeout: 30000 });
    await qlSection(p2, 'Tests done').getByRole('heading', { level: 3, name: 'Tidy Tasks — 2 stories' }).waitFor();
    // Refresh tries again: the report is read this time.
    slow.reports = 0; failBlobs.clear();
    await p2.locator('#refresh').click();
    await qlSection(p2, 'Tests done').getByRole('heading', { level: 3, name: 'Budget Buddy — 1 story' }).waitFor({ timeout: 30000 });
    assert.equal(await p2.getByText('Budget Buddy: its test reports could not be read. Press Refresh.').count(), 0);
  } finally {
    slow.reports = 0;
    await p2.context().close();
    failBlobs.clear();
  }
});

// MODE-3 / MODE-4-2: department modes on the Organisation page, starting without company/modes.json: the built-in
// modes are offered. Locators: the "Modes" section is a <section> with the h2 "Modes"; each mode is a .card with its
// name as h3 and a "Switch to this mode" button; the current mode reads "Current mode: <name>" (or "Custom").
// The mode editor ("Edit modes") has, per mode in order, inputs labelled "Name" and "About", one switch or checkbox per
// department labelled with its name, and a button starting "Delete"; then "Add mode" and a button starting "Save".
const modesSection = pg => pg.locator('section', { has: pg.getByRole('heading', { name: 'Modes', exact: true, level: 2 }) });
const modeCard = (pg, name) => modesSection(pg).locator('.card', { has: pg.getByRole('heading', { name, exact: true, level: 3 }) });
const BUILD_MSG = 'chore(company): CEO switches to mode Just build software (Factory Control)';
const OFF = ['marketing', 'studio', 'finance', 'bizdev'];
const notes = []; // window.alert / window.confirm messages, if the app uses them for MODE-3-3
const onDialog = d => notes.push(d.message());

await step('MODE-3-1: the Organisation page shows the modes and the current one', async () => {
  const { BUILT_IN_MODES } = await import('../js/modes.js');
  // MODE-1-2: a Factory without company/modes.json is offered the built-in modes (Factory itself has had one since MODE-5).
  if (filesAt('main').has('company/modes.json')) branchFrom('main', 'main', { 'company/modes.json': null }, 'a Factory without modes.json');
  await page.goto(URL0 + '#organisation'); await page.reload();
  const modes = modesSection(page);
  await modes.waitFor();
  await modes.getByText(/Current mode:\s*Full company/).waitFor(); // only member flags differ from all-on: departments decide
  const org = JSON.parse(textAt('main', 'company/org.json'));
  const name = id => org.departments.find(d => d.id === id).name;
  for (const m of BUILT_IN_MODES) {
    const card = modeCard(page, m.name);
    await card.waitFor();
    const text = await card.innerText();
    assert.ok(text.includes(m.about), `${m.name} shows its about text`);
    for (const id of Object.keys(m.departments).filter(id => id !== 'executive')) assert.ok(text.includes(name(id)), `${m.name} names ${name(id)}`);
    await card.getByRole('button', { name: 'Switch to this mode' }).waitFor();
  }
  assert.match(await modeCard(page, 'Just build software').innerText(), /\boff\b/i, 'says which departments are off');
  const h = await modes.locator('.card h3').allInnerTexts();
  assert.deepEqual(h.slice(0, 3), ['Full company', 'Just build software', 'Launch']);
  await page.screenshot({ path: join(SHOTS, 'modes.png'), fullPage: true });
});

await step('MODE-3-3: unsaved organisation edits block switching', async () => {
  const commits = calls.length;
  page.on('dialog', onDialog);
  try {
    await page.getByRole('switch', { name: 'Developer active', exact: true }).click();
    await page.getByText('Unsaved changes to the organisation').waitFor();
    await modeCard(page, 'Just build software').getByRole('button', { name: 'Switch to this mode' }).click();
    const said = /\b(save|discard)\b[^.]{0,40}\b(or|and)\b[^.]{0,10}\b(save|discard)\b/i; // "save or discard them first"
    await page.waitForTimeout(300);
    if (!notes.some(n => said.test(n))) await page.getByText(said).first().waitFor();
    assert.equal(await page.getByRole('dialog').getByRole('button', { name: 'Switch', exact: true }).count(), 0, 'no switch is offered');
    await page.waitForTimeout(300);
    assert.equal(calls.slice(commits).filter(c => c[0] === 'commit').length, 0, 'nothing committed');
  } finally { page.off('dialog', onDialog); }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard' }).click();
  assert.equal(await page.getByText('Unsaved changes to the organisation').count(), 0);
});

await step('MODE-3-2: switching to a mode refuses a stale org.json', async () => {
  const theirs = textAt('main', 'company/org.json').replace(/\n$/, '\n\n'); // someone else saved org.json since the page loaded
  branchFrom('main', 'main', { 'company/org.json': theirs }, 'someone else');
  await modeCard(page, 'Just build software').getByRole('button', { name: 'Switch to this mode' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Switch', exact: true }).click();
  await page.getByText(/Someone changed the organisation/).first().waitFor();
  assert.equal(textAt('main', 'company/org.json'), theirs, 'theirs is kept');
  assert.ok(!calls.some(c => c[0] === 'commit' && c[2] === BUILD_MSG), 'not switched');
  if (await dlg.isVisible()) await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
});

let orgBefore;
await step('MODE-3-2 / MODE-4-2: "Just build software" previews what stops, then switches in one commit', async () => {
  await page.goto(URL0 + '#organisation'); await page.reload();
  await modesSection(page).waitFor();
  orgBefore = textAt('main', 'company/org.json');
  const before = JSON.parse(orgBefore), name = id => before.departments.find(d => d.id === id).name;
  const open = async () => { await modeCard(page, 'Just build software').getByRole('button', { name: 'Switch to this mode' }).click(); await page.getByRole('dialog').waitFor(); };
  await open();
  const dlg = page.getByRole('dialog');
  await dlg.getByText('Videos pause').waitFor();
  const text = await dlg.innerText();
  for (const s of [...OFF.map(name), 'No cost notes: anything that costs money waits for you without one (rule 10)', 'The monthly KPI review stops before its proposals',
    'Ask Claude changes that need a design stop and tell you', 'Videos pause', 'Monthly KPI review', 'Propose fixes', 'Discover', 'Draft the PRD and market view', 'skipped and reported']) {
    assert.ok(text.includes(s), `the preview says "${s}":\n${text}`);
  }
  assert.doesNotMatch(text, /stops here/, 'nothing protected stops: Quality & Compliance stays on');
  assert.doesNotMatch(text, /Building stops/);
  await page.screenshot({ path: join(SHOTS, 'modes-preview.png'), fullPage: true });
  await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(300);
  assert.equal(textAt('main', 'company/org.json'), orgBefore, 'Cancel changes nothing');
  await open();
  const commits = calls.length;
  await page.getByRole('dialog').getByRole('button', { name: 'Switch', exact: true }).click();
  await until(() => calls.some(c => c[0] === 'commit' && c[1] === 'main' && c[2] === BUILD_MSG), 'the switch is committed');
  assert.equal(calls.slice(commits).filter(c => c[0] === 'commit').length, 1, 'one commit');
  const after = JSON.parse(textAt('main', 'company/org.json'));
  const { departments: dBefore, ...restBefore } = before, { departments: dAfter, ...restAfter } = after;
  assert.deepEqual(restAfter, restBefore, 'the rest of org.json is unchanged');
  assert.deepEqual(dAfter.map(d => d.id), dBefore.map(d => d.id));
  for (const d of dBefore) {
    const a = dAfter.find(x => x.id === d.id);
    if (OFF.includes(d.id)) {
      assert.equal(a.active, false, `${d.id} is off`);
      const { active: _a, ...ra } = a, { active: _b, ...rb } = d;
      assert.deepEqual(ra, rb, `${d.id}: only active changed (members keep their flags)`);
    } else assert.deepEqual(a, d, `${d.id} is unchanged`);
  }
  await modesSection(page).getByText(/Current mode:\s*Just build software/).waitFor({ timeout: 10000 });
  await page.locator('.card.off', { has: page.getByRole('heading', { name: name('studio'), exact: true }) }).waitFor();
});

await step('MODE-3-5: the Overview shows the mode next to the stage, linking to the modes', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
  const pill = page.getByRole('link', { name: 'Mode: Just build software', exact: true });
  await pill.waitFor();
  assert.match(await pill.getAttribute('href'), /^#organisation/);
  await page.screenshot({ path: join(SHOTS, 'overview-mode.png') });
  await pill.click();
  await modesSection(page).waitFor();
});

let modesScope;
const openEditor = async () => {
  if (!(await page.getByLabel('Name', { exact: true }).count())) await page.getByRole('button', { name: 'Edit modes' }).click();
  await page.getByLabel('Name', { exact: true }).first().waitFor();
  modesScope = (await page.getByRole('dialog').isVisible()) ? page.getByRole('dialog') : modesSection(page);
  return modesScope;
};
await step('MODE-3-4 / MODE-4-2: edit modes: rename, about text, a department, add and delete; an empty name is refused', async () => {
  const { BUILT_IN_MODES } = await import('../js/modes.js');
  const { validateModes } = await import('../js/model.js');
  const ed = await openEditor();
  const names = ed.getByLabel('Name', { exact: true }), abouts = ed.getByLabel('About', { exact: true });
  assert.deepEqual(await Promise.all([0, 1, 2].map(i => names.nth(i).inputValue())), ['Full company', 'Just build software', 'Launch']);
  await names.nth(2).fill('Launch week');
  await abouts.nth(2).fill('Ship the release and tell people about it.');
  await ed.getByLabel('Design', { exact: true }).nth(2).click(); // Launch: design was off
  await ed.getByRole('button', { name: 'Add mode' }).click();
  assert.equal(await names.count(), 4, 'a new mode');
  const commits = calls.length;
  await ed.getByRole('button', { name: /^Save/ }).click(); // its name is still empty
  await page.getByText(/\bname\b.{3,}|.{3,}\bname\b/i).first().waitFor();
  await page.waitForTimeout(300);
  assert.equal(calls.slice(commits).filter(c => c[0] === 'commit').length, 0, 'an empty name is not saved');
  assert.ok(!filesAt('main').has('company/modes.json'));
  await names.last().fill('Release only');
  await abouts.last().fill('Engineering and quality ship; nobody else runs.');
  await ed.getByRole('button', { name: 'Add mode' }).click();
  await names.last().fill('Scratch');
  await ed.getByRole('button', { name: /^Delete/ }).last().click(); // deletes Scratch
  assert.equal(await names.count(), 4, 'Scratch is deleted');
  await ed.getByRole('button', { name: /^Save/ }).click();
  await until(() => filesAt('main').has('company/modes.json'), 'company/modes.json is committed');
  const saved = JSON.parse(textAt('main', 'company/modes.json'));
  assert.deepEqual(saved.modes.map(m => m.name), ['Full company', 'Just build software', 'Launch week', 'Release only']);
  const launch = saved.modes[2], built = BUILT_IN_MODES.find(m => m.id === 'launch');
  assert.equal(launch.id, 'launch', 'renaming keeps the id');
  assert.equal(launch.about, 'Ship the release and tell people about it.');
  assert.deepEqual(launch.departments, { ...built.departments, design: true });
  assert.deepEqual(saved.modes.slice(0, 2), JSON.parse(JSON.stringify(BUILT_IN_MODES.slice(0, 2))), 'the others are the built-in ones');
  assert.match(saved.modes[3].id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.equal(new Set(saved.modes.map(m => m.id)).size, 4);
  assert.deepEqual(validateModes(saved, JSON.parse(textAt('main', 'company/org.json'))), []);
  assert.equal(calls.slice(commits).filter(c => c[0] === 'commit').length, 1, 'one commit');
  await page.screenshot({ path: join(SHOTS, 'modes-edit.png'), fullPage: true });
});

await step('MODE-3-4 / MODE-4-2: a stale modes.json is refused, and the edit is kept', async () => {
  await page.waitForFunction(() => /^Updated/.test(document.getElementById('sync').textContent));
  const mine = JSON.parse(textAt('main', 'company/modes.json'));
  mine.modes[0].about = 'Everyone works (changed by someone else).';
  const theirs = JSON.stringify(mine, null, 2) + '\n';
  branchFrom('main', 'main', { 'company/modes.json': theirs }, 'someone else');
  const ed = await openEditor();
  const names = ed.getByLabel('Name', { exact: true });
  await names.last().fill('Release');
  await ed.getByRole('button', { name: /^Save/ }).click();
  await page.getByText(/Someone changed/).first().waitFor();
  assert.equal(textAt('main', 'company/modes.json'), theirs, 'theirs is kept');
  assert.equal(await names.last().inputValue(), 'Release', 'the CEO\'s edit is kept');
  // Leave the company as the later steps expect it: the organisation as before the switch.
  branchFrom('main', 'main', { 'company/org.json': orgBefore }, 'restore');
  await page.goto(URL0 + '#overview'); await page.reload();
  await page.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
});

// MODEL-2 / MODEL-4-1: each agent's model on the Organisation page, read lazily from .claude/agents/<id>.md.
// A member row is the .member of its title; the Chief of Staff is in the executive card.
const memberRow = (pg, title) => pg.locator('.member', { has: pg.getByText(title, { exact: true }) });
const execCard = pg => pg.locator('.card', { has: pg.getByRole('heading', { name: 'Executive Office', exact: true, level: 3 }) });
const freshPage = async hash => {
  const p = await newPage({ viewport: { width: 1280, height: 900 } });
  await p.goto(URL0);
  await p.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
  await p.goto(URL0 + hash); await p.reload();
  await p.waitForFunction(() => /^Updated/.test(document.getElementById('sync').textContent));
  return p;
};

await step('MODEL-2-1: loading the company reads no agent file; the Organisation page reads them once, through the blob cache', async () => {
  Object.assign(agentReads, { blobs: 0, contents: 0 }); // count from here: the other page is idle on the Overview
  const p = await freshPage('#overview');
  try {
    await p.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
    await p.waitForTimeout(500);
    assert.deepEqual(agentReads, { blobs: 0, contents: 0 }, 'load() reads no agent file');
    await p.getByRole('link', { name: 'Organisation' }).click();
    await memberRow(p, 'Test Engineer').getByText('Opus (strongest)').waitFor();
    assert.equal(agentReads.contents, 0, 'read as blobs (the blob cache), not through the contents API');
    assert.ok(agentReads.blobs > 0);
    const n = agentReads.blobs;
    await p.getByRole('link', { name: 'Overview' }).click();
    await p.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
    await p.getByRole('link', { name: 'Organisation' }).click();
    await memberRow(p, 'Developer').getByText('Sonnet', { exact: true }).waitFor();
    await p.waitForTimeout(300);
    assert.equal(agentReads.blobs, n, 'the second visit reads them from the cache');
  } finally { await p.context().close(); }
});

await step('MODEL-4-1 / MODEL-2-2: the Organisation page shows the real models, and the Chief of Staff runs on your session\'s', async () => {
  await page.goto(URL0 + '#organisation'); await page.reload();
  await page.getByRole('heading', { name: 'Organisation', level: 1 }).waitFor();
  for (const [title, label] of [['Test Engineer', 'Opus (strongest)'], ['Developer', 'Sonnet'], ['Tools & Open-Source Scout', 'Haiku (light)'],
    ['Software Architect', 'Opus (strongest)'], ['Product Owner', 'Sonnet']]) {
    const row = memberRow(page, title);
    await row.getByText(label, { exact: true }).waitFor({ timeout: 10000 });
    for (const other of ['Opus (strongest)', 'Sonnet', 'Haiku (light)'].filter(x => x !== label)) assert.equal(await row.getByText(other, { exact: true }).count(), 0, `${title}: only ${label}`);
  }
  await execCard(page).getByText("Your session's model").waitFor();
  // MODEL-3-1: the agent added earlier in this run (Data Analyst) was written with model: sonnet.
  assert.match(textAt('main', '.claude/agents/data-analyst.md'), /^---\n[\s\S]*?\nmodel: sonnet\n[\s\S]*?---\n/);
  await page.screenshot({ path: join(SHOTS, 'organisation-models.png'), fullPage: true });
});

await step('MODEL-2-2: a missing agent file shows "—", and inherit shows "Same as your session"', async () => {
  const keep = { brand: textAt('main', '.claude/agents/brand-reviewer.md'), script: textAt('main', '.claude/agents/scriptwriter.md') };
  branchFrom('main', 'main', { '.claude/agents/brand-reviewer.md': null,
    '.claude/agents/scriptwriter.md': keep.script.replace(/^model: .*$/m, 'model: inherit') }, 'someone else');
  const p = await freshPage('#organisation');
  try {
    await memberRow(p, 'Scriptwriter').getByText('Same as your session', { exact: true }).waitFor({ timeout: 10000 });
    await memberRow(p, 'Brand & Content Reviewer').getByText('—', { exact: true }).waitFor({ timeout: 10000 });
    await memberRow(p, 'Video Producer').getByText('Sonnet', { exact: true }).waitFor();
  } finally {
    await p.context().close();
    branchFrom('main', 'main', { '.claude/agents/brand-reviewer.md': keep.brand, '.claude/agents/scriptwriter.md': keep.script }, 'restore');
  }
});

await step('MODEL-2-3: "Why these models" opens the Models section of docs/process.md in the app', async () => {
  await page.goto(URL0 + '#organisation'); await page.reload();
  const link = page.getByRole('link', { name: 'Why these models', exact: true });
  await link.waitFor();
  const href = await link.getAttribute('href');
  assert.match(href, /^#doc\?/, 'opens in the app\'s document reader');
  const q = new URLSearchParams(href.slice(5));
  assert.equal(q.get('p'), 'docs/process.md');
  assert.equal((q.get('b') || 'main'), 'main');
  assert.match(q.get('h') || '', /^models$/i);
  await link.click();
  const h = page.getByRole('heading', { name: 'Models', exact: true, level: 2 });
  await h.waitFor();
  await page.waitForTimeout(300);
  const top = await h.evaluate(n => n.getBoundingClientRect().top);
  assert.ok(top >= -5 && top < 900, `scrolled to the Models section (top ${top}px)`);
});

// MODE-5-2: a company/modes.json that can't be used is reported, the built-in modes are shown, and saving asks before
// replacing it. window.confirm is answered per case here (Cancel, then OK), so this page drops the usual "accept all".
await step('MODE-5-2: an unreadable modes.json is reported, the built-in modes are shown, and replacing it asks first', async () => {
  const { BUILT_IN_MODES } = await import('../js/modes.js');
  const { validateModes } = await import('../js/model.js');
  const broken = '{ "modes": [ { "id": "full", "name": "Full company"\n'; // not JSON
  const invalid = JSON.stringify({ modes: [{ id: 'full', name: 'Fully on', about: 'Everyone.', departments: { executive: false, product: true } }] }, null, 2) + '\n'; // fails validateModes
  for (const [what, text, answer] of [['not JSON', broken, 'dismiss'], ['fails the checks', invalid, 'accept']]) {
    branchFrom('main', 'main', { 'company/modes.json': text }, `someone else: modes.json ${what}`);
    const p = await freshPage('#organisation');
    const asked = [];
    p.removeAllListeners('dialog');
    p.on('dialog', d => { asked.push(d.message()); return answer === 'accept' ? d.accept() : d.dismiss(); });
    try {
      const modes = modesSection(p);
      await modes.waitFor();
      await modes.getByText(/company\/modes\.json (can't|cannot|could not) be (read|used)/i).first().waitFor({ timeout: 10000 });
      for (const m of BUILT_IN_MODES) {
        const card = modeCard(p, m.name);
        await card.waitFor();
        assert.ok((await card.innerText()).includes(m.about), `${what}: the built-in ${m.name} is shown`);
      }
      assert.equal(await modeCard(p, 'Fully on').count(), 0, `${what}: the unusable file's modes are not offered`);
      await p.getByRole('button', { name: 'Edit modes' }).click();
      await p.getByLabel('Name', { exact: true }).first().waitFor();
      const ed = (await p.getByRole('dialog').isVisible()) ? p.getByRole('dialog') : modes;
      const commits = calls.length;
      await ed.getByRole('button', { name: /^Save/ }).click();
      await until(() => asked.length > 0, `${what}: saving asks before replacing the file`);
      assert.match(asked[0], /modes\.json/, asked[0]);
      assert.match(asked[0], /replace|overwrite/i, asked[0]);
      if (answer === 'dismiss') {
        await p.waitForTimeout(500);
        assert.equal(calls.slice(commits).filter(c => c[0] === 'commit').length, 0, 'Cancel commits nothing');
        assert.equal(textAt('main', 'company/modes.json'), text, 'the team\'s file is kept');
      } else {
        await until(() => textAt('main', 'company/modes.json') !== text, 'OK replaces the file');
        const saved = JSON.parse(textAt('main', 'company/modes.json'));
        assert.deepEqual(saved.modes.map(m => m.name), BUILT_IN_MODES.map(m => m.name), 'with the built-in modes');
        assert.deepEqual(validateModes(saved, JSON.parse(textAt('main', 'company/org.json'))), []);
      }
    } finally { await p.context().close(); }
  }
});

await step('MODE-5-3: mode names without Latin letters get valid, unique ids', async () => {
  const { validateModes } = await import('../js/model.js');
  const p = await freshPage('#organisation');
  try {
    await modesSection(p).waitFor();
    await p.getByRole('button', { name: 'Edit modes' }).click();
    await p.getByLabel('Name', { exact: true }).first().waitFor();
    const ed = (await p.getByRole('dialog').isVisible()) ? p.getByRole('dialog') : modesSection(p);
    const names = ed.getByLabel('Name', { exact: true });
    for (const n of ['変更', 'Изменение']) {
      await ed.getByRole('button', { name: 'Add mode' }).click();
      await names.last().fill(n);
    }
    const before = textAt('main', 'company/modes.json');
    await ed.getByRole('button', { name: /^Save/ }).click();
    await until(() => textAt('main', 'company/modes.json') !== before, 'the modes are saved');
    const saved = JSON.parse(textAt('main', 'company/modes.json'));
    const added = saved.modes.slice(-2);
    assert.deepEqual(added.map(m => m.name), ['変更', 'Изменение']);
    for (const m of added) assert.match(m.id, /^mode(-[0-9]+)?$/, `${m.name}: a generic mode id, not "${m.id}"`);
    assert.equal(new Set(saved.modes.map(m => m.id)).size, saved.modes.length, 'ids are unique');
    assert.deepEqual(validateModes(saved, JSON.parse(textAt('main', 'company/org.json'))), []);
  } finally { await p.context().close(); }
});

// ---------- Navigation (TH-2-11..2-14) ----------
await step('QQ-R2-4: a question the team went ahead on by assumption is open, marked "Assumed — please confirm"', async () => {
  // Recipe Planner gets one blocking question and one the team answered by assumption (a real shape: the default was shown
  // to the CEO and not objected to). By now nothing else is open (Q-001's answer is sent; #3 has the CEO's reply).
  const RP = 'apps/recipe-planner/docs/open-questions.md', old = textAt('app/recipe-planner', RP);
  branchFrom('app/recipe-planner', 'app/recipe-planner', { [RP]: old.trimEnd() +
    '\n\n## Q-004 [blocking] Which shops do we compare prices with?\n- Asked by: Product Owner · Stage: discover\n- Options: (a) the two big chains (b) every shop nearby\n- Answer: _pending_\n' +
    '\n## Q-005 Should a week start on Monday?\n- Asked by: UX Designer · Stage: discover\n- Options: (a) Monday (recommended) (b) Sunday\n' +
    '- Answer: **ASSUMPTION** (a): Monday, the usual default; shown to the CEO on 2026-12-16 and not objected to.\n' }, 'recipe planner questions');
  const p2 = await newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await p2.goto(URL0);
    await p2.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await p2.goto(URL0 + '#overview'); await p2.reload();
    await waitingList(p2).filter({ hasText: /^Recipe Planner: 2 questions for you \(1 blocks the work\)/ }).waitFor({ timeout: 15000 }); // it counts
    await p2.locator('#tabs').getByRole('link', { name: /^Questions, 2 open, 1 blocks? the work$/ }).waitFor();
    await p2.goto(URL0 + '#questions?product=recipe-planner');
    await qGroup(p2, OPEN).waitFor();
    assert.equal(await qCount(p2, OPEN), 2, 'the assumed question is open');
    const open = qGroup(p2, OPEN), text = await open.innerText();
    assert.ok(text.indexOf('Q-004') >= 0 && text.indexOf('Q-004') < text.indexOf('Q-005'), `after the blocking one:\n${text}`);
    await open.getByText('Assumed — please confirm', { exact: true }).waitFor();
    assert.equal(await open.getByText('Assumed — please confirm', { exact: true }).count(), 1, 'only the assumed question has the pill');
    assert.ok(text.includes('Monday, the usual default'), `the team's assumed answer is shown:\n${text}`);
    assert.ok(!(await qGroup(p2, DONE).innerText()).includes('Should a week start on Monday?'), 'it is not in Answered');
    assert.equal(await open.getByRole('button', { name: /^Answer(…|\.\.\.)$/ }).count(), 1, 'Answer… for Q-004 only');
    const confirm = open.getByRole('button', { name: /^Confirm or change(…|\.\.\.)$/ });
    assert.equal(await confirm.count(), 1);
    await confirm.click();
    const dialog = p2.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Answer Q-005', level: 2 }).waitFor();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await p2.screenshot({ path: join(SHOTS, 'questions-assumed.png'), fullPage: true });
  } finally {
    await p2.context().close();
    branchFrom('app/recipe-planner', 'app/recipe-planner', { [RP]: old }, 'recipe planner questions back');
  }
});

await step('TH-2-13: from 900px all nine sections show in one row, with no More', async () => {
  const wide = await newPage({ viewport: { width: 900, height: 800 } });
  try {
    await wide.goto(URL0);
    await wide.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await wide.goto(URL0 + '#overview'); await wide.reload();
    await wide.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
    const tabs = await wide.evaluate(() => [...document.querySelectorAll('#tabs a, #tabs button')].filter(n => !n.closest('#more-menu') && n.checkVisibility())
      .map(n => /^[A-Za-z]+/.exec(n.textContent.trim())[0]));
    assert.deepEqual(tabs, ['Overview', 'Questions', 'Projects', 'Team', 'Quality', 'KPIs', 'Organisation', 'Workflows', 'Settings']);
    const over = await wide.evaluate(() => { const t = document.getElementById('tabs'); return t.scrollWidth - t.clientWidth; });
    assert.ok(over <= 0, `the tab row fits at 900px (overflow ${over}px)`);
    const tops = await wide.evaluate(() => new Set([...document.querySelectorAll('#tabs a')].filter(n => !n.closest('#more-menu')).filter(n => n.checkVisibility()).map(n => Math.round(n.getBoundingClientRect().top))).size);
    assert.equal(tops, 1, 'one row');
  } finally { await wide.context().close(); }
});

await step('TH-2-12 / TH-2-14 / QS-3-1: on a phone, five equal tabs and a More menu; nothing scrolls sideways', async () => {
  const phone = await newPage({ ...devices['Pixel 7'], viewport: { width: 360, height: 780 } });
  try {
    await phone.goto(URL0);
    await phone.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
    await phone.goto(URL0 + '#overview'); await phone.reload();
    await phone.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
    await synced(phone);
    // TH-2-14: by now every open item is answered or replied to (Q-001's answer is sent, #3 has the CEO's reply): no badge.
    const plain = phone.locator('#tabs').getByRole('link', { name: 'Questions', exact: true });
    assert.ok(await plain.isVisible(), 'nothing open: the tab is named just "Questions"');
    assert.equal(await plain.locator('[aria-hidden="true"]').evaluateAll(ns => ns.filter(n => n.checkVisibility()).length), 0, 'and shows no badge');
    // One conversation that waits for the CEO, so the badge shows.
    issues.unshift({ number: 96, title: '[factory] Next step for budget-buddy', body: 'Run the /factory skill for budget-buddy.', state: 'open', labels: [{ name: 'factory-command' }],
      user: { login: 'ceo' }, comments: 1, created_at: '2026-12-17T09:00:00Z', updated_at: '2026-12-17T09:20:00Z', html_url: 'https://github.com/o/Factory/issues/96' });
    comments.set(96, [{ user: { login: 'claude[bot]' }, body: 'Question 1: split by income or equally? (a) by income (b) equally. Recommendation: (b).', updated_at: '2026-12-17T09:20:00Z' }]);
    await phone.reload();
    await phone.locator('#tabs').getByRole('link', { name: 'Questions, 1 open', exact: true }).waitFor({ timeout: 15000 });
    const tabs = await phone.evaluate(() => [...document.querySelectorAll('#tabs a, #tabs button')].filter(n => !n.closest('#more-menu') && n.checkVisibility())
      .map(n => ({ name: /^[A-Za-z]+/.exec(n.textContent.trim())[0], w: n.getBoundingClientRect().width })));
    assert.deepEqual(tabs.map(t => t.name), ['Overview', 'Questions', 'Projects', 'Team', 'More']);
    const ws = tabs.map(t => t.w);
    assert.ok(Math.max(...ws) - Math.min(...ws) <= 1, `equal tabs: ${ws.join(', ')}`);
    const questions = phone.locator('#tabs').getByRole('link', { name: /^Questions, \d+ open/ });
    assert.ok(await questions.isVisible(), 'the Questions tab, with its count in the name');
    assert.equal(await questions.locator('[aria-hidden="true"]').first().evaluate(n => getComputedStyle(n).position), 'absolute', 'the phone badge does not widen the tab');
    const more = phone.locator('#tabs').getByRole('button', { name: 'More', exact: true });
    assert.equal(await more.getAttribute('aria-haspopup'), 'true');
    assert.notEqual(await more.getAttribute('aria-current'), 'page', 'More is not current on the Overview');
    const menu = phone.locator('#more-menu');
    const isOpen = () => menu.evaluate(n => n.matches(':popover-open'));
    await more.click();
    assert.equal(await isOpen(), true, 'More opens the menu');
    const links = menu.getByRole('link');
    assert.equal(await links.count(), 5);
    const help = { Quality: 'Tests done and problems found', KPIs: 'Speed, cost and savings', Organisation: 'Departments and agents, on or off',
      Workflows: 'Who does what, and when', Settings: 'GitHub connection' };
    for (const [name, line] of Object.entries(help)) {
      const l = menu.getByRole('link', { name: new RegExp(`^${name}\\b`) });
      assert.ok((await l.innerText()).includes(line), `${name}: "${line}"`);
      assert.ok((await l.boundingBox()).height >= 48, `${name} is at least 48px tall`);
    }
    await phone.keyboard.press('Escape');
    assert.equal(await isOpen(), false, 'Escape closes it');
    await more.click();
    await menu.getByRole('link', { name: /^Quality\b/ }).click();
    await phone.getByRole('heading', { name: 'Quality', level: 1 }).waitFor();
    assert.equal(new URL(phone.url()).hash, '#quality');
    assert.equal(await isOpen(), false, 'navigating closes the menu');
    assert.equal(await more.getAttribute('aria-current'), 'page', 'More is current on a More page');
    assert.equal(await menu.locator('a[href="#quality"]').getAttribute('aria-current'), 'page', 'and so is Quality in the menu');
    // TH-2-24: below 640px each story of "Tests done" is a card, not a wide table.
    const cell = phone.locator('td[data-label]').first();
    await cell.waitFor({ timeout: 15000 });
    assert.notEqual(await cell.evaluate(n => getComputedStyle(n).display), 'table-cell', 'cells are label–value lines');
    assert.ok((await phone.locator('td[data-label]').evaluateAll(ns => ns.map(n => n.dataset.label))).includes('Test audit'));
    let wide = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 0, `Quality: no sideways scrolling (overflow ${wide}px)`);
    await phone.screenshot({ path: join(SHOTS, 'phone-quality.png'), fullPage: true });
    await questions.click();
    await phone.getByRole('heading', { name: 'Questions', level: 1 }).waitFor();
    assert.notEqual(await more.getAttribute('aria-current'), 'page');
    wide = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 0, `Questions: no sideways scrolling (overflow ${wide}px)`);
    await phone.screenshot({ path: join(SHOTS, 'phone-questions.png'), fullPage: true });
  } finally {
    await phone.context().close();
    const i = issues.findIndex(x => x.number === 96); if (i >= 0) issues.splice(i, 1);
    comments.delete(96);
  }
});

await step('phone layout', async () => {
  const phone = await newPage({ ...devices['Pixel 7'] });
  await phone.goto(URL0);
  await phone.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
  await phone.goto(URL0 + '#overview'); await phone.reload();
  await phone.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `no sideways scrolling (overflow ${overflow}px)`);
  await phone.screenshot({ path: join(SHOTS, 'phone-overview.png'), fullPage: true });
  await phone.locator('#tabs').getByRole('button', { name: 'More', exact: true }).click(); // UX note 8: behind More below 900px
  await phone.locator('#more-menu').getByRole('link', { name: /^Organisation\b/ }).click();
  await phone.getByRole('heading', { name: 'Organisation' }).waitFor();
  await phone.screenshot({ path: join(SHOTS, 'phone-organisation.png') });
  await phone.getByRole('link', { name: 'Projects' }).click();
  await phone.getByRole('heading', { name: 'Projects' }).waitFor();
  await phone.screenshot({ path: join(SHOTS, 'phone-projects.png') });
  await phone.locator('#tabs').getByRole('button', { name: 'More', exact: true }).click();
  await phone.locator('#more-menu').getByRole('link', { name: /^Workflows\b/ }).click();
  await phone.getByRole('button', { name: 'Build one story (TDD loop)', exact: true }).click();
  await phone.locator('.who-inline', { hasText: 'Test Engineer' }).first().waitFor();
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(wide <= 0, `workflows: no sideways scrolling (overflow ${wide}px)`);
  await phone.screenshot({ path: join(SHOTS, 'phone-workflows.png'), fullPage: true });
});

await step('manifest and icons load', async () => {
  const man = await (await fetch(URL0 + 'manifest.webmanifest')).json();
  for (const i of man.icons) assert.equal((await fetch(URL0 + i.src)).status, 200, i.src);
});

await browser.close(); server.close();
const real = errors.filter(e => !/Failed to load resource/.test(e));
assert.deepEqual(real, [], 'no console errors');
console.log(`\nAll e2e steps passed. Screenshots: ${SHOTS}`);
