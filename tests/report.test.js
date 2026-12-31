// RP-2..RP-4: "Report a problem" (CEO decision 2026-12-31). Pure functions in js/model.js; the dialog, the canvas
// downscale and the upload are DOM parts (see SPEC RP). Invented demo products only: Tidy Tasks, Budget Buddy,
// Recipe Planner.
//
// API contract (ASSUMPTIONS):
//   reportTitle({ product, wrong }) → string. product is the app's name. The summary is the first non-blank line of
//     `wrong`, trimmed; over 60 characters it is cut to 59 and "…" is added (60 in all).
//   reportLabels({ slug, severity }) → ['alpha-report', 'app:<slug>', 'severity:<severity>']. An unknown severity
//     (anything but critical, major, minor, exactly) throws: a report is never filed under a guessed severity.
//   reportBody({ product, slug, version, doing, wrong, severity, screenshotUrl, date }) → markdown; date is 'YYYY-MM-DD'.
//   screenshotPath(slug, date, rand) → 'reports/<slug>/<date>-<rand>.jpg'; throws unless slug is a product slug,
//     date is YYYY-MM-DD and rand is 6 base36 characters (lowercase), so nothing can point outside reports/<slug>/.
//   screenshotUrl(owner, repo, path) → 'https://github.com/<owner>/<repo>/blob/factory-reports/<path>?raw=true'.
//   parseReports(issues, slug, comments = {}) → [{ number, title, severity, state, fixedIn, date, url }]. issues are
//     GitHub's issue objects (labels as [{ name }], state, created_at, html_url); comments maps an issue number to
//     GitHub's comment objects ([{ body }]) for the issues whose comments were read. title loses its
//     "[report] <name>: " prefix; date is created_at's YYYY-MM-DD; url is html_url.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const model = await import('../js/model.js');
const fn = name => (...args) => {
  if (typeof model[name] !== 'function') throw new Error(`js/model.js does not export ${name}()`);
  return model[name](...args);
};
const reportTitle = fn('reportTitle'), reportLabels = fn('reportLabels'), reportBody = fn('reportBody');
const screenshotPath = fn('screenshotPath'), screenshotUrl = fn('screenshotUrl'), parseReports = fn('parseReports');

// ---------- RP-2 title ----------

test('RP-2: the title is "[report] <app>: <first line of what went wrong>"', () => {
  assert.equal(reportTitle({ product: 'Tidy Tasks', wrong: 'The task list is empty after saving' }), '[report] Tidy Tasks: The task list is empty after saving');
});

test('RP-2: only the first line, trimmed', () => {
  assert.equal(reportTitle({ product: 'Budget Buddy', wrong: '  Totals are wrong  \nThe March total adds up to 0.\nSee the screenshot.' }), '[report] Budget Buddy: Totals are wrong');
  assert.equal(reportTitle({ product: 'Budget Buddy', wrong: '\n\n   \r\nTotals are wrong\r\nmore' }), '[report] Budget Buddy: Totals are wrong', 'the first line with text');
});

test('RP-2: the summary is at most 60 characters; a longer one is cut with "…"', () => {
  const sixty = 'Recipes with more than ten ingredients cannot be saved at all'.slice(0, 60);
  assert.equal(sixty.length, 60, 'fixture check');
  assert.equal(reportTitle({ product: 'Recipe Planner', wrong: sixty }), `[report] Recipe Planner: ${sixty}`, 'exactly 60: kept whole');
  const long = 'Recipes with more than ten ingredients cannot be saved at all, the button just spins';
  const title = reportTitle({ product: 'Recipe Planner', wrong: long });
  const summary = title.slice('[report] Recipe Planner: '.length);
  assert.equal(summary, `${long.slice(0, 59)}…`);
  assert.equal(summary.length, 60);
});

// ---------- RP-2 labels ----------

test('RP-2: the labels are alpha-report, app:<slug> and severity:<severity>', () => {
  for (const severity of ['critical', 'major', 'minor']) {
    assert.deepEqual(reportLabels({ slug: 'tidy-tasks', severity }), ['alpha-report', 'app:tidy-tasks', `severity:${severity}`]);
  }
  assert.deepEqual(reportLabels({ slug: 'budget-buddy', severity: 'minor' }), ['alpha-report', 'app:budget-buddy', 'severity:minor']);
});

test('RP-2: an unknown severity throws (no report under a guessed severity)', () => {
  assert.deepEqual(reportLabels({ slug: 'tidy-tasks', severity: 'major' }), ['alpha-report', 'app:tidy-tasks', 'severity:major'], 'a known one works');
  for (const severity of ['blocker', 'Major', '', undefined, null, 'major ']) {
    assert.throws(() => reportLabels({ slug: 'tidy-tasks', severity }), undefined, `severity ${JSON.stringify(severity)}`);
  }
});

test('RP-2: the labels never include factory-command (that label starts a paid run on GitHub Actions)', () => {
  for (const slug of ['tidy-tasks', 'budget-buddy', 'recipe-planner']) {
    for (const severity of ['critical', 'major', 'minor']) {
      const labels = reportLabels({ slug, severity });
      assert.ok(!labels.includes('factory-command'), labels.join(', '));
      assert.ok(labels.every(l => !/command/.test(l)), labels.join(', '));
    }
  }
});

// ---------- RP-2 body ----------

const BODY = { product: 'Tidy Tasks', slug: 'tidy-tasks', version: '0.3.0-preview.12', doing: 'Adding a task with a due date.\nThen I pressed Save.',
  wrong: 'The task disappeared.\nIt came back after a reload.', severity: 'major', screenshotUrl: 'https://github.com/o/Factory/blob/factory-reports/reports/tidy-tasks/2026-12-31-a1b2c3.jpg?raw=true',
  date: '2026-12-31' };

test('RP-2: the body has the app, version, severity, both texts, the screenshot and the footer, in this order', () => {
  const body = reportBody(BODY);
  const parts = ['**App:** Tidy Tasks (`tidy-tasks`)', '**Preview version:** 0.3.0-preview.12', '**Severity:** major', '### What I was doing',
    'Adding a task with a due date.\nThen I pressed Save.', '### What went wrong', 'The task disappeared.\nIt came back after a reload.', '### Screenshot',
    `![screenshot](${BODY.screenshotUrl})`, '_Reported from Factory Control by the CEO on 2026-12-31._'];
  let at = -1;
  for (const p of parts) {
    const i = body.indexOf(p, at + 1);
    assert.ok(i > at, `"${p}" comes next:\n${body}`);
    at = i;
  }
  assert.ok(body.trimStart().startsWith('**App:** Tidy Tasks (`tidy-tasks`)'), 'it starts with the app');
  assert.ok(body.trimEnd().endsWith('_Reported from Factory Control by the CEO on 2026-12-31._'), 'it ends with the footer');
  for (const h of ['### What I was doing', '### What went wrong', '### Screenshot']) assert.match(body, new RegExp(`^${h}$`, 'm'), `${h} is a heading of its own`);
});

test('RP-2: no screenshot section without a screenshot URL', () => {
  for (const screenshotUrl of [undefined, null, '']) {
    const body = reportBody({ ...BODY, screenshotUrl });
    assert.doesNotMatch(body, /### Screenshot|!\[screenshot\]/, `screenshotUrl ${JSON.stringify(screenshotUrl)}`);
    assert.ok(body.indexOf('### What went wrong') < body.indexOf('_Reported from Factory Control by the CEO on 2026-12-31._'));
  }
});

test('RP-2: a missing preview version says "not given"', () => {
  for (const version of [undefined, '', '   ']) assert.match(reportBody({ ...BODY, version }), /^\*\*Preview version:\*\* not given$/m, JSON.stringify(version));
  assert.match(reportBody({ ...BODY, version: '  0.3.0-preview.12 ' }), /^\*\*Preview version:\*\* 0\.3\.0-preview\.12$/m, 'trimmed');
});

test('RP-2: the CEO\'s text is kept verbatim', () => {
  const doing = 'Typed <b>bold</b> & `code` in the title\n\n- a list\n- **stars**';
  const wrong = 'It showed "<b>bold</b>" literally | and a pipe';
  const body = reportBody({ ...BODY, doing, wrong, severity: 'critical', product: 'Budget Buddy', slug: 'budget-buddy' });
  assert.ok(body.includes(doing), body);
  assert.ok(body.includes(wrong), body);
  assert.match(body, /^\*\*Severity:\*\* critical$/m);
  assert.match(body, /^\*\*App:\*\* Budget Buddy \(`budget-buddy`\)$/m);
});

// ---------- RP-3 screenshot helpers ----------

test('RP-3: the screenshot path is reports/<slug>/<date>-<6 base36 chars>.jpg', () => {
  assert.equal(screenshotPath('tidy-tasks', '2026-12-31', 'a1b2c3'), 'reports/tidy-tasks/2026-12-31-a1b2c3.jpg');
  assert.equal(screenshotPath('recipe-planner', '2027-01-02', 'zz0099'), 'reports/recipe-planner/2027-01-02-zz0099.jpg');
});

test('RP-3: the path can\'t point outside reports/<slug>/', () => {
  const bad = [['../main', '2026-12-31', 'a1b2c3'], ['tidy-tasks/x', '2026-12-31', 'a1b2c3'], ['Tidy Tasks', '2026-12-31', 'a1b2c3'],
    ['tidy-tasks', '2026-12-31/../x', 'a1b2c3'], ['tidy-tasks', '31-12-2026', 'a1b2c3'], ['tidy-tasks', '2026-12-31', 'a1b2'], ['tidy-tasks', '2026-12-31', 'A1B2C3'],
    ['tidy-tasks', '2026-12-31', 'a1/..c']];
  assert.equal(screenshotPath('tidy-tasks', '2026-12-31', 'a1b2c3'), 'reports/tidy-tasks/2026-12-31-a1b2c3.jpg', 'a good one works');
  for (const args of bad) assert.throws(() => screenshotPath(...args), undefined, JSON.stringify(args));
});

test('RP-3: the screenshot URL is the file on the factory-reports branch, raw', () => {
  assert.equal(screenshotUrl('o', 'Factory', 'reports/tidy-tasks/2026-12-31-a1b2c3.jpg'),
    'https://github.com/o/Factory/blob/factory-reports/reports/tidy-tasks/2026-12-31-a1b2c3.jpg?raw=true');
  const url = screenshotUrl('some-owner', 'Factory', screenshotPath('budget-buddy', '2026-12-31', '0k9x2m'));
  assert.equal(url, 'https://github.com/some-owner/Factory/blob/factory-reports/reports/budget-buddy/2026-12-31-0k9x2m.jpg?raw=true');
  assert.doesNotMatch(url, /\/blob\/main\//, 'never main');
});

// ---------- RP-4 parseReports ----------

const issue = (number, { slug = 'tidy-tasks', name = 'Tidy Tasks', severity = 'major', state = 'open', created = '2026-12-20', what = `Problem ${number}`, labels = null } = {}) => ({
  number, title: `[report] ${name}: ${what}`, state, created_at: `${created}T10:00:00Z`, closed_at: state === 'closed' ? '2026-12-30T12:00:00Z' : null,
  html_url: `https://github.com/o/Factory/issues/${number}`,
  labels: (labels || ['alpha-report', `app:${slug}`, severity && `severity:${severity}`].filter(Boolean)).map(n => ({ name: n })), comments: 0
});

test('RP-4: only issues with both alpha-report and app:<slug>', () => {
  const issues = [
    issue(1),
    issue(2, { slug: 'budget-buddy', name: 'Budget Buddy' }),
    issue(3, { labels: ['app:tidy-tasks', 'severity:minor'] }),
    issue(4, { labels: ['alpha-report', 'severity:minor'] }),
    issue(5, { labels: ['alpha-report', 'app:tidy-tasks-pro', 'severity:minor'] }),
    issue(6, { labels: ['factory-command'] })
  ];
  assert.deepEqual(parseReports(issues, 'tidy-tasks').map(r => r.number), [1]);
  assert.deepEqual(parseReports(issues, 'budget-buddy').map(r => r.number), [2]);
  assert.deepEqual(parseReports([], 'tidy-tasks'), []);
});

test('RP-4: each report has its number, title without the prefix, severity, state, date and link', () => {
  const [r] = parseReports([issue(12, { what: 'Saving fails: the button spins', severity: 'critical', created: '2026-12-28' })], 'tidy-tasks');
  assert.deepEqual(r, { number: 12, title: 'Saving fails: the button spins', severity: 'critical', state: 'open', fixedIn: null, date: '2026-12-28',
    url: 'https://github.com/o/Factory/issues/12' });
});

test('RP-4: no severity label means major', () => {
  const [r] = parseReports([issue(7, { severity: null })], 'tidy-tasks');
  assert.equal(r.severity, 'major');
});

test('RP-4: a closed report with "Fixed in <version>" in a comment is fixed in that version', () => {
  const comments = { 8: [{ body: 'Logged in docs/alpha-log.md.' }, { body: 'Fixed in 0.4.1-preview.3 (the save now waits for the list).' }] };
  const [r] = parseReports([issue(8, { state: 'closed' })], 'tidy-tasks', comments);
  assert.equal(r.state, 'fixed');
  assert.equal(r.fixedIn, '0.4.1-preview.3');
});

test('RP-4: closed without "Fixed in" is closed; open stays open even with "Fixed in"', () => {
  const comments = { 9: [{ body: 'Not a bug: the list is filtered.' }], 10: [{ body: 'Fixed in 0.4.2-preview.1' }] };
  const reports = parseReports([issue(9, { state: 'closed' }), issue(10, { state: 'open' }), issue(11, { state: 'closed' })], 'tidy-tasks', comments);
  const by = Object.fromEntries(reports.map(r => [r.number, r]));
  assert.deepEqual([by[9].state, by[9].fixedIn], ['closed', null]);
  assert.deepEqual([by[10].state, by[10].fixedIn], ['open', null], 'fixed only once closed');
  assert.deepEqual([by[11].state, by[11].fixedIn], ['closed', null], 'no comments read');
});

test('RP-4: open first (critical, major, minor; newest first within one), then closed ones, newest first', () => {
  const issues = [
    issue(1, { severity: 'minor', created: '2026-12-29' }),
    issue(2, { severity: 'critical', created: '2026-12-10' }),
    issue(3, { state: 'closed', severity: 'critical', created: '2026-12-01' }),
    issue(4, { severity: 'major', created: '2026-12-15' }),
    issue(5, { state: 'closed', severity: 'minor', created: '2026-12-25' }),
    issue(6, { severity: 'major', created: '2026-12-27' }),
    issue(7, { state: 'closed', severity: 'major', created: '2026-12-12' }),
    issue(8, { severity: 'critical', created: '2026-12-30' })
  ];
  const comments = { 7: [{ body: 'Fixed in 0.4.0-preview.9' }] };
  assert.deepEqual(parseReports(issues, 'tidy-tasks', comments).map(r => r.number), [8, 2, 6, 4, 1, 5, 7, 3]);
  assert.deepEqual(parseReports([...issues].reverse(), 'tidy-tasks', comments).map(r => r.number), [8, 2, 6, 4, 1, 5, 7, 3], 'whatever order GitHub gives');
});

test('RP-4: the input is not changed', () => {
  const issues = [issue(1), issue(2, { state: 'closed' })];
  const before = JSON.stringify(issues);
  parseReports(issues, 'tidy-tasks', { 2: [{ body: 'Fixed in 0.1.0-preview.1' }] });
  assert.equal(JSON.stringify(issues), before);
});

// ---------- R-3 (review): openReportCounts, and the screenshot branch (js/github.js) ----------
// openReportCounts(issues) → Map of slug → the number of open reports (alpha-report and app:<slug>; pull requests and
// closed issues don't count). GitHub.ensureBranch(name, from = 'main') and GitHub.putFile(path, base64, message, branch),
// checked with a recording fake of the GitHub API behind fetch (fetch is not the unit under test).
const openReportCounts = fn('openReportCounts');

test('R-3 / RP-4: openReportCounts counts only open reports, per app', () => {
  const issues = [
    issue(1), issue(2, { severity: 'critical' }), issue(3, { state: 'closed' }),
    issue(4, { slug: 'budget-buddy', name: 'Budget Buddy' }), issue(5, { slug: 'budget-buddy', name: 'Budget Buddy', state: 'closed' }),
    issue(6, { slug: 'recipe-planner', name: 'Recipe Planner', state: 'closed' }),
    issue(7, { labels: ['app:tidy-tasks', 'severity:major'] }), // not a report
    issue(8, { labels: ['factory-command'] }),
    { ...issue(9), pull_request: { url: 'https://api.github.com/repos/o/Factory/pulls/9' } } // a pull request is not a report
  ];
  const counts = openReportCounts(issues);
  assert.ok(counts instanceof Map);
  assert.deepEqual([...counts].sort(), [['budget-buddy', 1], ['tidy-tasks', 2]], 'only open ones; an app with only closed reports has none');
  assert.equal(counts.get('recipe-planner') ?? 0, 0);
  assert.equal(openReportCounts([]).size, 0);
  assert.equal(openReportCounts([issue(1, { state: 'closed' }), issue(2, { state: 'closed', slug: 'budget-buddy' })]).size, 0, 'all fixed or closed: nothing to show');
});

const { GitHub } = await import('../js/github.js');
const REPORTS = 'factory-reports';
// A recording fake: routes[`${method} ${path}`] → [status, json] or a list of them (one per call, the last repeats).
function fakeApi(routes) {
  const calls = [], seen = {};
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/repos/o/Factory', ''), method = init.method || 'GET', key = `${method} ${decodeURIComponent(path)}`;
    calls.push({ method, path: decodeURIComponent(path), body: init.body ? JSON.parse(init.body) : null });
    let r = routes[key] || [404, { message: `no route ${key}` }];
    if (Array.isArray(r[0])) { const n = seen[key] = (seen[key] || 0) + 1; r = r[Math.min(n, r.length) - 1]; }
    return new Response(JSON.stringify(r[1]), { status: r[0], headers: { 'Content-Type': 'application/json' } });
  };
  return calls;
}
const gh = () => new GitHub({ token: 'github_pat_TEST', owner: 'o', repo: 'Factory' });
async function withFetch(fn) { const saved = globalThis.fetch; try { return await fn(); } finally { globalThis.fetch = saved; } }
const writes = calls => calls.filter(c => c.method !== 'GET');

test('R-3 / RP-3: ensureBranch leaves an existing factory-reports branch alone', () => withFetch(async () => {
  const calls = fakeApi({ [`GET /git/ref/heads/${REPORTS}`]: [200, { object: { sha: 'r1' } }] });
  await gh().ensureBranch(REPORTS);
  assert.deepEqual(writes(calls), [], 'nothing is written');
}));

test('R-3 / RP-3: a missing factory-reports branch (404) is created from main\'s head', () => withFetch(async () => {
  const calls = fakeApi({ [`GET /git/ref/heads/${REPORTS}`]: [404, { message: 'Not Found' }], 'GET /git/ref/heads/main': [200, { object: { sha: 'm1' } }],
    'POST /git/refs': [201, { ref: `refs/heads/${REPORTS}`, object: { sha: 'm1' } }] });
  await gh().ensureBranch(REPORTS);
  assert.deepEqual(writes(calls), [{ method: 'POST', path: '/git/refs', body: { ref: `refs/heads/${REPORTS}`, sha: 'm1' } }]);
  assert.ok(!writes(calls).some(c => /main/.test(c.path) || /main/.test(c.body?.ref || '')), 'main is only read');
}));

test('R-3 / RP-3: when someone else creates the branch at the same moment (422), ensureBranch is fine with it', () => withFetch(async () => {
  const calls = fakeApi({ [`GET /git/ref/heads/${REPORTS}`]: [404, { message: 'Not Found' }], 'GET /git/ref/heads/main': [200, { object: { sha: 'm1' } }],
    'POST /git/refs': [422, { message: 'Reference already exists' }] });
  await gh().ensureBranch(REPORTS);
  assert.equal(writes(calls).length, 1, 'one try');
}));

test('R-3 / RP-3: other errors are not hidden', () => withFetch(async () => {
  fakeApi({ [`GET /git/ref/heads/${REPORTS}`]: [403, { message: 'Resource not accessible by personal access token' }] });
  await assert.rejects(gh().ensureBranch(REPORTS), e => e.status === 403);
  fakeApi({ [`GET /git/ref/heads/${REPORTS}`]: [404, { message: 'Not Found' }], 'GET /git/ref/heads/main': [200, { object: { sha: 'm1' } }],
    'POST /git/refs': [403, { message: 'Resource not accessible by personal access token' }] });
  await assert.rejects(gh().ensureBranch(REPORTS), e => e.status === 403);
}));

test('R-3 / RP-3: putFile writes the screenshot with the contents API on factory-reports', () => withFetch(async () => {
  const path = screenshotPath('tidy-tasks', '2026-12-31', 'a1b2c3');
  const calls = fakeApi({ [`PUT /contents/${path}`]: [201, { content: { path }, commit: { sha: 'r2' } }] });
  await gh().putFile(path, 'AAEC', 'report screenshot for tidy-tasks', REPORTS);
  assert.deepEqual(calls, [{ method: 'PUT', path: `/contents/${path}`, body: { message: 'report screenshot for tidy-tasks', content: 'AAEC', branch: REPORTS } }]);
}));

test('R-3 / RP-3: the app stores report screenshots on factory-reports, never main', () => {
  assert.equal(model.REPORTS_BRANCH, REPORTS);
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const ensures = [...app.matchAll(/\.ensureBranch\(([^)]*)\)/g)].map(m => m[1].trim()), puts = [...app.matchAll(/\.putFile\(([^;]*)\);/g)].map(m => m[1]);
  assert.ok(ensures.length && puts.length, 'fixture check: the app calls both');
  assert.deepEqual([...new Set(ensures)], ['REPORTS_BRANCH'], 'ensureBranch only for the reports branch');
  for (const p of puts) assert.match(p, /,\s*REPORTS_BRANCH\s*\)?\s*$/, `putFile on the reports branch: ${p}`);
});
