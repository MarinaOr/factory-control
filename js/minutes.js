// The GitHub Actions minutes actually used (SPEC AM): shown on the Plan beside the estimates, and on the Overview.
// Reading them costs GitHub API calls only, never Actions minutes. The token never leaves the device.
//
// Sources, best first:
//   1. GitHub billing (exact): /users/<login>/settings/billing/usage. Needs the token's account permission "Plan: read";
//      a 403 or 404 falls back to 2 and 3.
//   2. The team's record: metrics/ci-minutes.jsonl on the factory-metrics branch, written monthly (past months).
//   3. This month's runs of the Factory repo, each job rounded up to a whole minute, as GitHub bills.

export const METRICS_BRANCH = 'factory-metrics';
export const RECORD_PATH = 'metrics/ci-minutes.jsonl';
export const RUN_CACHE_KEY = 'factory-control:minutes-runs';
const MAX_RUN_PAGES = 10;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const add = (o, k, n) => { o[k] = (o[k] || 0) + n; };

// ---------- billing ----------
// The Actions minutes of GitHub's usage items: product "actions" (any case) in the unit "Minutes".
export function billingMinutes(usageItems) {
  const b = { minutes: 0, gross: 0, discount: 0, net: 0, byRepo: {} };
  for (const i of Array.isArray(usageItems) ? usageItems : []) {
    if (String(i?.product || '').toLowerCase() !== 'actions' || i.unitType !== 'Minutes') continue;
    const q = num(i.quantity);
    b.minutes += q; b.gross += num(i.grossAmount); b.discount += num(i.discountAmount); b.net += num(i.netAmount);
    if (i.repositoryName) add(b.byRepo, i.repositoryName, q);
  }
  return b;
}

// ---------- the team's record ----------
// Billed minutes per month (and per app), each job once. Lines that are not a JSON object with a month and a number of
// minutes are skipped and counted; blank lines are not bad.
export function recordMinutesByMonth(jsonlText) {
  const months = {}, byApp = {}, seen = new Set();
  let bad = 0;
  for (const raw of String(jsonlText || '').split('\n')) {
    if (!raw.trim()) continue;
    let o;
    try { o = JSON.parse(raw); } catch { bad++; continue; }
    if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.minutes !== 'number' || !Number.isFinite(o.minutes)
      || typeof o.month !== 'string' || !/^\d{4}-\d{2}$/.test(o.month)) { bad++; continue; }
    if (o.billed !== 'yes') continue;
    if (o.job_id !== undefined && o.job_id !== null) {
      const key = String(o.job_id);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    add(months, o.month, o.minutes);
    add(byApp[o.month] ||= {}, o.app || 'company', o.minutes);
  }
  return { months, byApp, bad };
}

// ---------- counted from the runs ----------
// A job's billed minutes: rounded up to a whole minute, at least 1; 0 when skipped, never started or not finished, or
// when it never got a runner (runner_name present but empty or null: cancelled while queued), as scripts/cost-watch.py.
export function jobMinutes(job) {
  if (!job || job.conclusion === 'skipped' || !job.started_at || !job.completed_at) return 0;
  if ('runner_name' in job && !job.runner_name) return 0;
  const seconds = (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000;
  if (!Number.isFinite(seconds)) return 0;
  return Math.max(1, Math.ceil(seconds / 60));
}

// The app a CI job works on, from its name: "Gates (<app>)", "Mutation (<app>, …)", "Root readers (<app>)".
export function appOfJob(name) {
  const m = /^(?:Gates|Root readers) \(([^,()]+)\)$/.exec(name || '') || /^Mutation \(([^,()]+)(?:,[^()]*)?\)$/.exec(name || '');
  return m && m[1].trim() ? m[1].trim() : 'company';
}

// runsWithJobs: [{ id, run_attempt, status, jobs }]. A run still going counts 0 and is counted in inProgress.
export function runsMinutes(runsWithJobs) {
  const r = { minutes: 0, byApp: {}, inProgress: 0 };
  for (const run of runsWithJobs || []) {
    if (run.status !== 'completed') { r.inProgress++; continue; }
    for (const j of run.jobs || []) {
      const m = jobMinutes(j);
      if (!m) continue;
      r.minutes += m;
      add(r.byApp, appOfJob(j.name), m);
    }
  }
  return r;
}

// ---------- the month's pace ----------
// The month is UTC's (GitHub's billing months). projected: what is used so far ÷ the elapsed part of the month (to the
// millisecond). Under one day into the month the pace says too little: early is true and there is no warning.
export function usageSummary({ used, included, target, today }) {
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1), end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1);
  const elapsed = today.getTime() - start, fraction = elapsed / (end - start);
  const projected = fraction > 0 ? used / fraction : used;
  const early = elapsed < 86400000;
  return { used, left: included - used, pct: included > 0 ? (used / included) * 100 : 0, projected,
    over: !early && projected > included, near: !early && projected > target, early };
}

export const utcMonth = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

// ---------- reading them ----------
const quietStatus = e => e && (e.status === 404 || e.status === 409 || e.status === 422);

async function readRecord(gh) {
  let tree;
  try { tree = await gh.tree(METRICS_BRANCH); } catch (e) { if (quietStatus(e)) return null; throw e; }
  const entry = (tree.tree || []).find(t => t.path === RECORD_PATH && t.type === 'blob');
  return entry ? recordMinutesByMonth(await gh.blob(entry.sha)) : null;
}

async function listRuns(gh, month) {
  const runs = [];
  let truncated = false;
  for (let page = 1; ; page++) {
    const r = await gh.get(`/actions/runs?created=${encodeURIComponent(`>=${month}-01`)}&per_page=100&page=${page}`);
    const batch = r?.workflow_runs || [];
    runs.push(...batch);
    if (batch.length < 100 || (Number.isFinite(r.total_count) && runs.length >= r.total_count)) break;
    if (page >= MAX_RUN_PAGES) { truncated = true; break; }
  }
  // The query asks from the 1st; a run made after the month (a slow clock) is not this month's.
  return { runs: runs.filter(r => !r.created_at || r.created_at.slice(0, 7) === month), truncated };
}

async function runJobs(gh, id) {
  const jobs = [];
  for (let page = 1; page <= 5; page++) {
    // filter=all: every attempt's jobs, since a re-run's earlier attempts were billed too.
    const r = await gh.get(`/actions/runs/${id}/jobs?filter=all&per_page=100&page=${page}`);
    const batch = r?.jobs || [];
    jobs.push(...batch);
    if (batch.length < 100 || (Number.isFinite(r.total_count) && jobs.length >= r.total_count)) break;
  }
  return jobs;
}

// A few at a time, in order.
async function inTurns(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

function readCache(storage) {
  try { const c = JSON.parse(storage?.getItem(RUN_CACHE_KEY) || '{}'); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; } catch { return {}; }
}

// This month counted from the Factory repo's runs. A completed run never changes, so its total is kept by run id and
// attempt; the cache keeps only this month's runs.
async function countRuns(gh, month, storage) {
  const { runs, truncated } = await listRuns(gh, month);
  const cache = readCache(storage), kept = {};
  const totals = await inTurns(runs, 6, async run => {
    if (run.status !== 'completed') return { status: run.status, jobs: [] };
    const key = `${run.id}:${run.run_attempt || 1}`;
    const hit = cache[key];
    if (hit && typeof hit.minutes === 'number' && hit.byApp && typeof hit.byApp === 'object') { kept[key] = hit; return hit; }
    const r = runsMinutes([{ status: 'completed', jobs: await runJobs(gh, run.id) }]);
    kept[key] = { minutes: r.minutes, byApp: r.byApp };
    return kept[key];
  });
  try { storage?.setItem(RUN_CACHE_KEY, JSON.stringify(kept)); } catch { /* storage full or off: count again next time */ }
  const r = { minutes: 0, byApp: {}, inProgress: 0, truncated };
  for (const t of totals) {
    if (t.status !== undefined) { r.inProgress++; continue; }
    r.minutes += t.minutes;
    for (const [app, n] of Object.entries(t.byApp)) add(r.byApp, app, n);
  }
  return r;
}

// The minutes used this UTC month (billing, else counted from the runs) and in past months (the team's record).
// Fails when the runs can't be read, so the screen shows an error rather than 0.
export async function minutesUsed(gh, { today = new Date(), storage = null } = {}) {
  const month = utcMonth(today);
  let billing = null, billingRefused = false;
  try {
    const { login } = await gh.me();
    const usage = await gh.get(`${gh.api}/users/${encodeURIComponent(login)}/settings/billing/usage?year=${today.getUTCFullYear()}&month=${today.getUTCMonth() + 1}`);
    billing = billingMinutes(usage?.usageItems);
  } catch (e) {
    if (e?.status !== 403 && e?.status !== 404) throw e;
    billingRefused = true;
  }
  const record = await readRecord(gh);
  const months = {};
  for (const [m, n] of Object.entries(record?.months || {})) if (m < month) months[m] = n;
  let used, byApp = null, inProgress = 0, truncated = false;
  if (billing) used = billing.minutes;
  else {
    const counted = await countRuns(gh, month, storage);
    ({ minutes: used, byApp, inProgress, truncated } = counted);
  }
  months[month] = used;
  return { month, source: billing ? 'billing' : 'runs', used, billingRefused, billing, byApp, inProgress, months, truncated,
    recordBad: record?.bad || 0 };
}
