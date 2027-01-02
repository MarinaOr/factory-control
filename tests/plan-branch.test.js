// PB-1..PB-6: the live plan on its own branch (CEO decision 2027-01-02). The project manager refreshes
// company/plan.json on the Factory repo's `factory-plan` branch (no pull request, no CI); main keeps a baseline copy.
//
// API contract (ASSUMPTION, chosen by the test engineer): readPlan moves from js/app.js into js/plan.js, exported:
//   readPlan(gh) → Promise of { plan, source } | { problem, source } | { missing: true }
//     gh.file(path, ref) → { text, sha }, or throws an error with .status (js/github.js's GitHubError).
//     1. gh.file('company/plan.json', 'factory-plan') first;
//     2. on a 404 there (no branch, or no file on it): gh.file('company/plan.json') or gh.file('company/plan.json', 'main');
//     3. any other error from factory-plan is raised (not replaced by main's copy);
//     4. a copy on factory-plan that doesn't parse is the problem (source 'factory-plan'); main is not read;
//     5. source says which copy was used: 'factory-plan' or 'main'.
//   PLAN_BRANCH = 'factory-plan' is exported too.
//   PB-6 (the Plan intro "Updated <date> by the project manager", from `updated`, else `as_of`) is in tests/e2e.mjs.
// Invented plans only (Tidy Tasks, Budget Buddy).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const planMod = await import('../js/plan.js').catch(e => ({ missing: e }));
const { GitHubError } = await import('../js/github.js');
const readPlan = (...args) => {
  if (planMod.missing) throw new Error(`js/plan.js could not be loaded: ${planMod.missing.message}`);
  if (typeof planMod.readPlan !== 'function') throw new Error('js/plan.js does not export readPlan()');
  return planMod.readPlan(...args);
};
const PATH = 'company/plan.json';

const planText = (as_of, g3, extra = {}) => JSON.stringify({ as_of, ...extra, budget: { included_minutes: 3000, target_minutes: 2700, monthly_usd_limit: 4 },
  assumptions: ['Invented.'],
  apps: [{ slug: 'tidy-tasks', name: 'Tidy Tasks', scenario: 'fast',
    milestones: [{ gate: 'G3', scenario: 'fast', date: g3, earliest: g3, latest: g3 }],
    tasks: [{ id: 'tt-build', label: 'Build', kind: 'build', start: '2027-01-04', end: g3, depends_on: [], minutes: 100 }] }],
  minutes_by_month: [{ month: '2027-01', scenario: 'fast', events: [], total: 100 }] });
const LIVE = planText('2027-01-02', '2027-02-10', { updated: '2027-01-02' });
const BASELINE = planText('2026-12-31', '2027-02-24');
const notFound = () => new GitHubError(404, 'Not Found', { message: 'Not Found' });

// A fake gh: answers[ref] is { text } or an Error; main may be asked as undefined, 'main' or the default branch.
function fakeGh(answers) {
  const calls = [];
  return {
    calls,
    async file(path, ref) {
      calls.push([path, ref]);
      const key = ref === undefined ? 'main' : ref;
      const a = answers[key];
      if (a === undefined) throw notFound();
      if (a instanceof Error) throw a;
      return { text: a, sha: `sha-${key}` };
    }
  };
}
const isMain = ref => ref === undefined || ref === 'main';

test('PB-1 / PB-5: the plan comes from the factory-plan branch first', async () => {
  const gh = fakeGh({ 'factory-plan': LIVE, main: BASELINE });
  const r = await readPlan(gh);
  assert.equal(r.source, 'factory-plan');
  assert.equal(r.plan.as_of, '2027-01-02');
  assert.equal(r.plan.apps[0].milestones[0].date, '2027-02-10', 'the live copy, not the baseline');
  assert.deepEqual(gh.calls, [[PATH, 'factory-plan']], 'main is not read');
  assert.equal(planMod.PLAN_BRANCH, 'factory-plan');
});

test('PB-2 / PB-5: no factory-plan branch, or no plan on it (404): main\'s baseline copy', async () => {
  const gh = fakeGh({ main: BASELINE });
  const r = await readPlan(gh);
  assert.equal(r.source, 'main');
  assert.equal(r.plan.as_of, '2026-12-31');
  assert.equal(gh.calls.length, 2);
  assert.deepEqual(gh.calls[0], [PATH, 'factory-plan']);
  assert.equal(gh.calls[1][0], PATH);
  assert.ok(isMain(gh.calls[1][1]), `then the default branch, not ${gh.calls[1][1]}`);
});

test('PB-2: no plan anywhere is "missing", as before', async () => {
  const r = await readPlan(fakeGh({}));
  assert.equal(r.missing, true);
  assert.equal(r.plan, undefined);
});

test('PB-3: any other error from factory-plan is raised, not replaced by main\'s copy', async () => {
  for (const status of [401, 403, 500, 502]) {
    const gh = fakeGh({ 'factory-plan': new GitHubError(status, 'Nope', {}), main: BASELINE });
    await assert.rejects(readPlan(gh), e => e.status === status, `status ${status}`);
    assert.deepEqual(gh.calls, [[PATH, 'factory-plan']], `${status}: main is not read`);
  }
  const lost = fakeGh({ 'factory-plan': new TypeError('Failed to fetch'), main: BASELINE });
  await assert.rejects(readPlan(lost), /Failed to fetch/, 'a network error too');
});

test('PB-3: after a 404 on factory-plan, an error reading main is raised too', async () => {
  await assert.rejects(readPlan(fakeGh({ main: new GitHubError(500, 'Server Error', {}) })), e => e.status === 500);
});

test('PB-4 / PB-5: a factory-plan copy that doesn\'t parse is the problem; it does not fall back to main', async () => {
  for (const text of ['{ not json', JSON.stringify({ apps: [] }), planText('2027-13-40', '2027-02-10')]) {
    const gh = fakeGh({ 'factory-plan': text, main: BASELINE });
    const r = await readPlan(gh);
    assert.equal(r.source, 'factory-plan', text);
    assert.equal(typeof r.problem, 'string', text);
    assert.ok(r.problem.length > 0);
    assert.equal(r.plan, undefined, 'no plan shown from the broken copy or main\'s');
    assert.deepEqual(gh.calls, [[PATH, 'factory-plan']], 'main is not read');
  }
});

test('PB-4 / PB-5: main\'s copy that doesn\'t parse (no factory-plan) is main\'s problem', async () => {
  const r = await readPlan(fakeGh({ main: '{ not json' }));
  assert.deepEqual([r.source, typeof r.problem, r.plan], ['main', 'string', undefined]);
});

test('PB-1: js/app.js uses readPlan from js/plan.js and no longer reads the plan from main alone', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /async function readPlan\(/, 'one readPlan, in js/plan.js');
  assert.match(app, /readPlan\(/);
});
