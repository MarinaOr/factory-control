// AM-1, AM-2: the GitHub Actions minutes actually used (SPEC AM, CEO request 2027-01-01), js/minutes.js.
// Invented figures, products and owner only (AM-6): Tidy Tasks, Budget Buddy, owner "example-co".
//
// API contract (ASSUMPTIONS beyond the spec's words; ask the test engineer before changing them):
//   billingMinutes(usageItems) → { minutes, gross, discount, net, byRepo: { repo: minutes } }   (as the spec)
//   recordMinutesByMonth(jsonlText) → { months: { 'YYYY-MM': minutes }, byApp: { 'YYYY-MM': { app: minutes } }, bad: n }
//     The spec gives { 'YYYY-MM': minutes } and "bad lines skipped and counted"; the count (and the per-app split the
//     Plan's per-app table needs) sit beside the months. Blank lines are not bad lines.
//   jobMinutes(job), appOfJob(name), runsMinutes(runsWithJobs) → { minutes, byApp, inProgress }   (as the spec)
//     runsWithJobs: [{ id, run_attempt, status, jobs: [job] }]; a run whose status is not "completed" counts 0.
//   usageSummary({ used, included, target, today }) → { used, left, pct, projected, over, near }   (as the spec)
//     today: a Date; the month and the day of the month are UTC. pct is a percentage (10.4 or 10 for 312 of 3,000).
//   minutesUsed(gh, { today, storage }) → Promise of { month: 'YYYY-MM', source: 'billing' | 'runs', used,
//     billingRefused, billing: billingMinutes(…) or null, byApp (runs: runsMinutes' byApp; billing: null),
//     inProgress, months: { 'YYYY-MM': minutes } } — the current UTC month from billing, else counted from the runs;
//     past months from the team's record. storage: a localStorage-like object (getItem, setItem) for the run cache.
//     gh is js/github.js's client; these tests fake fetch under it, so any of its methods may be used.
process.env.TZ = 'Pacific/Kiritimati'; // UTC+14: local dates differ from UTC ones, and the month must be UTC's
import { test } from 'node:test';
import assert from 'node:assert/strict';

const minutes = await import('../js/minutes.js').catch(e => ({ missing: e }));
const fn = name => (...args) => {
  if (minutes.missing) throw new Error(`js/minutes.js could not be loaded: ${minutes.missing.message}`);
  if (typeof minutes[name] !== 'function') throw new Error(`js/minutes.js does not export ${name}()`);
  return minutes[name](...args);
};
const billingMinutes = fn('billingMinutes'), recordMinutesByMonth = fn('recordMinutesByMonth'), jobMinutes = fn('jobMinutes'),
  appOfJob = fn('appOfJob'), runsMinutes = fn('runsMinutes'), usageSummary = fn('usageSummary'), minutesUsed = fn('minutesUsed');
const { GitHub } = await import('../js/github.js');
const cents = x => Math.round(x * 100) / 100;

// ---------- AM-2 billingMinutes ----------
const ITEMS = [
  { date: '2027-01-03', product: 'actions', sku: 'Actions Linux', quantity: 120, unitType: 'Minutes', pricePerUnit: 0.008, grossAmount: 0.96, discountAmount: 0.96, netAmount: 0, repositoryName: 'example-co/Factory' },
  { date: '2027-01-04', product: 'ACTIONS', sku: 'Actions Linux', quantity: 30, unitType: 'Minutes', pricePerUnit: 0.008, grossAmount: 0.24, discountAmount: 0.24, netAmount: 0, repositoryName: 'example-co/tidy-tasks' },
  { date: '2027-01-05', product: 'Actions', sku: 'Actions Linux', quantity: 2.5, unitType: 'Minutes', pricePerUnit: 0.008, grossAmount: 0.02, discountAmount: 0, netAmount: 0.02, repositoryName: 'example-co/Factory' },
  { date: '2027-01-05', product: 'actions', sku: 'Actions storage', quantity: 5, unitType: 'GigabyteHours', pricePerUnit: 0.0003, grossAmount: 0.01, discountAmount: 0.01, netAmount: 0, repositoryName: 'example-co/Factory' },
  { date: '2027-01-05', product: 'packages', sku: 'Packages transfer', quantity: 40, unitType: 'Minutes', pricePerUnit: 0.5, grossAmount: 20, discountAmount: 0, netAmount: 20, repositoryName: 'example-co/Factory' },
  { date: '2027-01-01', product: 'copilot', sku: 'Copilot', quantity: 1, unitType: 'UserMonths', pricePerUnit: 10, grossAmount: 10, discountAmount: 0, netAmount: 10 }
];

test('AM-2: billingMinutes sums the Actions minutes only (product "actions" in any case, unit "Minutes")', () => {
  const b = billingMinutes(ITEMS);
  assert.equal(b.minutes, 152.5, 'storage, packages and Copilot are left out');
  assert.deepEqual([cents(b.gross), cents(b.discount), cents(b.net)], [1.22, 1.2, 0.02]);
  assert.deepEqual(b.byRepo, { 'example-co/Factory': 122.5, 'example-co/tidy-tasks': 30 });
});

test('AM-2: billingMinutes of no items is zero', () => {
  const b = billingMinutes([]);
  assert.deepEqual([b.minutes, b.gross, b.discount, b.net, b.byRepo], [0, 0, 0, 0, {}]);
  assert.equal(billingMinutes(ITEMS.slice(3)).minutes, 0, 'only other products and units: nothing');
});

// ---------- AM-2 recordMinutesByMonth ----------
const line = o => JSON.stringify(o);
const RECORD = [
  line({ month: '2026-11', minutes: 30, billed: 'yes', app: 'tidy-tasks', workflow: 'ci', job_id: 11 }),
  line({ month: '2026-11', minutes: 12, billed: 'no', app: 'company', workflow: 'ci', job_id: 12 }), // the public repo: not billed
  line({ month: '2026-12', minutes: 40, billed: 'yes', app: 'tidy-tasks', workflow: 'ci', job_id: 21 }),
  line({ month: '2026-12', minutes: 25, billed: 'yes', app: 'company', workflow: 'factory-command', job_id: 22 }),
  line({ month: '2026-12', minutes: 40, billed: 'yes', app: 'tidy-tasks', workflow: 'ci', job_id: 21 }), // written twice
  line({ month: '2026-12', minutes: 7, billed: 'yes', app: 'budget-buddy', workflow: 'ci', job_id: 23 }),
  'not json',
  '',
  line([1, 2]),
  line({ month: '2026-12', minutes: 'lots', billed: 'yes', app: 'tidy-tasks', job_id: 24 }),
  '   '
].join('\n') + '\n';

test('AM-2: recordMinutesByMonth sums the billed minutes per month, each job once', () => {
  const r = recordMinutesByMonth(RECORD);
  assert.deepEqual(r.months, { '2026-11': 30, '2026-12': 72 });
  assert.deepEqual(r.byApp, { '2026-11': { 'tidy-tasks': 30 }, '2026-12': { 'tidy-tasks': 40, company: 25, 'budget-buddy': 7 } });
});

test('AM-2: recordMinutesByMonth skips and counts bad lines (not JSON, not an object, minutes not a number); blank lines are not bad', () => {
  assert.equal(recordMinutesByMonth(RECORD).bad, 3);
  const empty = recordMinutesByMonth('');
  assert.deepEqual([empty.months, empty.bad], [{}, 0]);
});

// ---------- AM-2 jobMinutes, appOfJob ----------
const T0 = Date.parse('2027-01-05T10:00:00Z');
const job = (seconds, over = {}) => ({ id: 1, name: 'Unit tests', status: 'completed', conclusion: 'success',
  started_at: new Date(T0).toISOString(), completed_at: new Date(T0 + seconds * 1000).toISOString(), ...over });

test('AM-2: jobMinutes rounds each job up to a whole minute, at least 1 (as GitHub bills)', () => {
  for (const [s, m] of [[59, 1], [60, 1], [61, 2], [0, 1], [1, 1], [3600, 60], [3601, 61]]) assert.equal(jobMinutes(job(s)), m, `${s} s`);
  assert.equal(jobMinutes(job(61, { conclusion: 'failure' })), 2, 'a failed job is billed too');
});

test('AM-2: a skipped job, or one that never started or has not finished, is 0 minutes', () => {
  assert.equal(jobMinutes(job(61, { conclusion: 'skipped' })), 0);
  assert.equal(jobMinutes(job(61, { started_at: null })), 0);
  assert.equal(jobMinutes(job(61, { status: 'in_progress', conclusion: null, completed_at: null })), 0);
});

test('AM-2: appOfJob reads the app from Gates (…), Mutation (…, …) and Root readers (…); anything else is "company"', () => {
  assert.equal(appOfJob('Gates (tidy-tasks)'), 'tidy-tasks');
  assert.equal(appOfJob('Mutation (budget-buddy, 2/4)'), 'budget-buddy');
  assert.equal(appOfJob('Mutation (tidy-tasks, shard 1)'), 'tidy-tasks');
  assert.equal(appOfJob('Root readers (budget-buddy)'), 'budget-buddy');
  for (const name of ['Unit tests', 'Gates', 'Lint (tidy-tasks)', 'factory-command', '', undefined]) assert.equal(appOfJob(name), 'company', String(name));
});

// ---------- AM-2 runsMinutes ----------
const named = (name, seconds, over) => job(seconds, { name, ...over });
const RUNS = () => [
  { id: 501, run_attempt: 1, status: 'completed', jobs: [named('Gates (tidy-tasks)', 150), named('Mutation (budget-buddy, 1/2)', 61), named('Unit tests', 59),
    named('Root readers (tidy-tasks)', 30, { conclusion: 'skipped' })] },
  { id: 502, run_attempt: 2, status: 'completed', jobs: [named('Root readers (tidy-tasks)', 30)] },
  { id: 503, run_attempt: 1, status: 'in_progress', jobs: [named('Gates (budget-buddy)', 120)] }
];

test('AM-2: runsMinutes adds the jobs of completed runs per app; runs still going count 0 and are counted', () => {
  assert.deepEqual(runsMinutes(RUNS()), { minutes: 7, byApp: { 'tidy-tasks': 4, 'budget-buddy': 2, company: 1 }, inProgress: 1 });
  assert.deepEqual(runsMinutes([]), { minutes: 0, byApp: {}, inProgress: 0 });
});

// ---------- AM-2 usageSummary ----------
const at = iso => new Date(iso);
const summary = (used, today, included = 3000, target = 2700) => usageSummary({ used, included, target, today: at(today) });

test('AM-2: usageSummary: used, left, percentage and the month\'s pace (31 days)', () => {
  const s = summary(312, '2027-01-10T12:00:00Z');
  assert.deepEqual([s.used, s.left], [312, 2688]);
  assert.equal(Math.round(s.pct), 10);
  assert.ok(Math.abs(s.projected - 312 / 10 * 31) < 1, `projected ${s.projected}`);
  assert.deepEqual([s.over, s.near], [false, false]);
});

test('AM-2: the pace uses the length of the month: 28, 29 and 30 days', () => {
  const feb = summary(1400, '2027-02-14T09:00:00Z');
  assert.ok(Math.abs(feb.projected - 2800) < 1, `February 2027: ${feb.projected}`);
  assert.deepEqual([feb.over, feb.near], [false, true], 'over the target, within the included minutes');
  const leap = summary(1000, '2028-02-10T09:00:00Z');
  assert.ok(Math.abs(leap.projected - 2900) < 1, `February 2028 (29 days): ${leap.projected}`);
  assert.deepEqual([leap.over, leap.near], [false, true]);
  const apr = summary(1350, '2027-04-15T09:00:00Z');
  assert.ok(Math.abs(apr.projected - 2700) < 1, `April (30 days): ${apr.projected}`);
  assert.equal(apr.near, false, 'exactly the target is not over it');
  const over = summary(1100, '2027-04-10T09:00:00Z');
  assert.deepEqual([over.over, over.near], [true, true], `3,300 projected: ${over.projected}`);
});

test('AM-2: the day and the month are UTC\'s, whatever the local time zone', () => {
  // 23:30 UTC on 31 January is already 1 February here (UTC+14): still day 31 of 31, so the pace is what is used.
  const end = summary(900, '2027-01-31T23:30:00Z');
  assert.ok(Math.abs(end.projected - 900) < 1, `31 January: ${end.projected}`);
  // 05:00 on 1 March here is 15:00 UTC on 28 February: day 28 of 28.
  const feb = summary(700, '2027-03-01T05:00:00+14:00');
  assert.ok(Math.abs(feb.projected - 700) < 1, `28 February: ${feb.projected}`);
  // 10:00 on 1 January here is 20:00 UTC on 31 December.
  const dec = summary(310, '2027-01-01T10:00:00+14:00');
  assert.ok(Math.abs(dec.projected - 310) < 1, `31 December: ${dec.projected}`);
});

// ---------- AM-1 minutesUsed: the sources, best first ----------
const enc = s => Buffer.from(s, 'utf8').toString('base64');
const RECORD_PATH = 'metrics/ci-minutes.jsonl';
// A fake GitHub under js/github.js: billing, the factory-metrics branch (tree, blob or contents), runs and jobs.
function fakeGitHub({ billing = [403, { message: 'Resource not accessible by personal access token' }], record = RECORD, runs = RUNS(), runsStatus = 200, jobsFor } = {}) {
  const calls = [];
  const runList = runs.map(({ jobs, ...r }) => ({ created_at: '2027-01-05T10:00:00Z', ...r }));
  const jobs = jobsFor || (id => runs.find(r => r.id === id)?.jobs);
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname), q = u.searchParams, method = init.method || 'GET';
    calls.push({ method, path, query: Object.fromEntries(q) });
    const R = '/repos/example-co/Factory';
    const reply = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
    if (path === '/user') return reply(200, { login: 'example-co' });
    if (path === '/users/example-co/settings/billing/usage') return reply(billing[0], typeof billing[1] === 'function' ? billing[1](q) : billing[1]);
    if (!path.startsWith(R)) return reply(404, { message: 'Not Found' });
    const p = path.slice(R.length);
    const recordSha = 'a1b2c3';
    if (/^\/git\/trees\/factory-metrics$/.test(p) || /^\/git\/trees\/mtree$/.test(p))
      return record === null ? reply(404, { message: 'Not Found' }) : reply(200, { sha: 'mtree', tree: [{ path: RECORD_PATH, type: 'blob', sha: recordSha }] });
    if (/^\/git\/ref\/heads\/factory-metrics$/.test(p) || /^\/branches\/factory-metrics$/.test(p))
      return record === null ? reply(404, { message: 'Not Found' }) : reply(200, { object: { sha: 'mcommit' }, commit: { sha: 'mcommit', commit: { tree: { sha: 'mtree' } } } });
    if (p === '/git/commits/mcommit') return reply(200, { sha: 'mcommit', tree: { sha: 'mtree' } });
    if (p === `/git/blobs/${recordSha}`) return reply(200, { content: enc(record), encoding: 'base64' });
    if (p === `/contents/${RECORD_PATH}`) return record === null || q.get('ref') !== 'factory-metrics' ? reply(404, { message: 'Not Found' }) : reply(200, { content: enc(record), sha: recordSha, path: RECORD_PATH });
    if (p === '/actions/runs') {
      if (runsStatus !== 200) return reply(runsStatus, { message: 'Server Error' });
      const from = (q.get('created') || '').replace(/^>=/, '');
      const list = runList.filter(r => !from || r.created_at.slice(0, 10) >= from);
      const per = Number(q.get('per_page')) || 30, page = Number(q.get('page')) || 1;
      return reply(200, { total_count: list.length, workflow_runs: list.slice((page - 1) * per, page * per) });
    }
    let m;
    if ((m = /^\/actions\/runs\/(\d+)\/jobs$/.exec(p))) { const j = jobs(+m[1]); return j ? reply(200, { total_count: j.length, jobs: j }) : reply(404, { message: 'Not Found' }); }
    return reply(404, { message: `fake: no route for ${method} ${p}` });
  };
  return calls;
}
const gh = () => new GitHub({ token: 'github_pat_TEST', owner: 'example-co', repo: 'Factory', api: 'https://api.github.com' });
const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), size: () => m.size }; };
async function withFetch(fn) { const saved = globalThis.fetch; try { return await fn(); } finally { globalThis.fetch = saved; } }
const TODAY = at('2027-01-10T12:00:00Z');
const runsCalls = calls => calls.filter(c => c.path.endsWith('/actions/runs'));
const jobCalls = (calls, id) => calls.filter(c => id === undefined ? /\/actions\/runs\/\d+\/jobs$/.test(c.path) : c.path.endsWith(`/actions/runs/${id}/jobs`));

test('AM-1: billing refused (403): this month is counted from the runs, past months come from the team\'s record', () => withFetch(async () => {
  const calls = fakeGitHub();
  const u = await minutesUsed(gh(), { today: TODAY, storage: memory() });
  assert.equal(u.month, '2027-01');
  assert.equal(u.source, 'runs');
  assert.equal(u.billingRefused, true, 'so the screen can say how to grant Plan: read (AM-5)');
  assert.equal(u.used, 7);
  assert.deepEqual(u.byApp, { 'tidy-tasks': 4, 'budget-buddy': 2, company: 1 });
  assert.equal(u.inProgress, 1);
  assert.equal(u.months['2026-12'], 72, 'December from the record');
  assert.equal(u.months['2026-11'], 30);
  assert.equal(u.months['2027-01'], 7, 'January counted');
  const billing = calls.find(c => c.path.endsWith('/settings/billing/usage'));
  assert.ok(billing, 'billing was asked first');
  assert.deepEqual([Number(billing.query.year), Number(billing.query.month)], [2027, 1]);
  const list = runsCalls(calls)[0];
  assert.ok(list, 'the runs were listed');
  assert.equal(list.query.created, '>=2027-01-01', 'this month\'s runs only');
  assert.equal(list.query.per_page, '100');
  assert.equal(jobCalls(calls, 503).length, 0, 'a run still going is not read job by job');
  assert.ok(calls.every(c => c.method === 'GET'), 'nothing is written');
}));

test('AM-1: billing not found (404) falls back the same way', () => withFetch(async () => {
  fakeGitHub({ billing: [404, { message: 'Not Found' }] });
  const u = await minutesUsed(gh(), { today: TODAY, storage: memory() });
  assert.deepEqual([u.source, u.billingRefused, u.used], ['runs', true, 7]);
}));

test('AM-1: billing available: this month is GitHub\'s billing figure, and the runs are not counted', () => withFetch(async () => {
  const calls = fakeGitHub({ billing: [200, q => ({ usageItems: Number(q.get('month')) === 1 && Number(q.get('year')) === 2027 ? ITEMS : [] })] });
  const u = await minutesUsed(gh(), { today: TODAY, storage: memory() });
  assert.deepEqual([u.month, u.source, u.billingRefused, u.used], ['2027-01', 'billing', false, 152.5]);
  assert.equal(cents(u.billing.gross), 1.22);
  assert.equal(cents(u.billing.net), 0.02);
  assert.equal(u.months['2027-01'], 152.5);
  assert.equal(runsCalls(calls).length, 0, 'no runs listed');
  assert.equal(jobCalls(calls).length, 0, 'no jobs read');
}));

test('AM-1: the month is UTC\'s: late on 31 January UTC (1 February here) asks for January', () => withFetch(async () => {
  const calls = fakeGitHub();
  const u = await minutesUsed(gh(), { today: at('2027-01-31T20:00:00Z'), storage: memory() });
  assert.equal(u.month, '2027-01');
  const billing = calls.find(c => c.path.endsWith('/settings/billing/usage'));
  assert.deepEqual([Number(billing.query.year), Number(billing.query.month)], [2027, 1]);
  assert.equal(runsCalls(calls)[0].query.created, '>=2027-01-01');
}));

test('AM-1: completed runs are cached by run id and attempt; a new attempt is read again', () => withFetch(async () => {
  const storage = memory();
  let calls = fakeGitHub();
  await minutesUsed(gh(), { today: TODAY, storage });
  assert.deepEqual([jobCalls(calls, 501).length, jobCalls(calls, 502).length], [1, 1]);
  calls = fakeGitHub();
  const again = await minutesUsed(gh(), { today: TODAY, storage });
  assert.equal(again.used, 7);
  assert.equal(jobCalls(calls).length, 0, 'completed runs never change: their totals come from the cache');
  const runs = RUNS(); runs[0].run_attempt = 2; runs[0].jobs = [named('Gates (tidy-tasks)', 600)];
  calls = fakeGitHub({ runs });
  const rerun = await minutesUsed(gh(), { today: TODAY, storage });
  assert.equal(jobCalls(calls, 501).length, 1, 'run 501 attempt 2 is read');
  assert.equal(jobCalls(calls, 502).length, 0);
  assert.equal(rerun.used, 11, 'attempt 2 (10) + run 502 (1)');
}));

test('AM-1: at most 10 pages of runs are listed', () => withFetch(async () => {
  const many = Array.from({ length: 1500 }, (_, i) => ({ id: 10000 + i, run_attempt: 1, status: 'queued', jobs: [] }));
  const calls = fakeGitHub({ runs: many });
  const u = await minutesUsed(gh(), { today: TODAY, storage: memory() });
  const n = runsCalls(calls).length;
  assert.ok(n >= 2 && n <= 10, `${n} pages`);
  assert.equal(u.used, 0);
}));

test('AM-1: no factory-metrics branch: no past months, and no error', () => withFetch(async () => {
  fakeGitHub({ record: null });
  const u = await minutesUsed(gh(), { today: TODAY, storage: memory() });
  assert.deepEqual(u.months, { '2027-01': 7 });
}));

test('AM-6: the runs can\'t be read: the promise fails (an error is shown, never a silent 0)', () => withFetch(async () => {
  fakeGitHub({ runsStatus: 500 });
  await assert.rejects(minutesUsed(gh(), { today: TODAY, storage: memory() }));
}));
