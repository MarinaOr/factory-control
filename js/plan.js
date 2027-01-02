// The Plan screen's data: company/plan.json, written by the project manager (SPEC PL). Pure functions, no DOM.
// Day maths is by calendar date (days since 1970-01-01 in UTC), so a time zone or a summer-time change never shifts it.

export const TASK_KINDS = ['build', 'harden', 'gate', 'alpha', 'testing', 'launch', 'preview', 'done'];
// preview: the first time the CEO can see the app (PL-3).
export const GATES = ['preview', 'G3', 'alpha', 'G4', 'G5'];
export const SCENARIO_ORDER = ['fast', 'current'];
export const DEFAULT_BUDGET = { included_minutes: 3000, target_minutes: 2700, monthly_usd_limit: 4 };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Days since 1970-01-01 of a real YYYY-MM-DD date, else null.
export function dayNumber(iso) {
  const m = DATE_RE.exec(typeof iso === 'string' ? iso : '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t / 86400000;
}
export const isDate = iso => dayNumber(iso) !== null;
export const dateOfDay = n => new Date(n * 86400000).toISOString().slice(0, 10);

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v, what) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Error(`${what} is not a list.`);
  return v;
};
function checkDate(value, where, required = true) {
  if (!required && (value === undefined || value === null)) return;
  if (!isDate(value)) throw new Error(`${where} is not a real date (YYYY-MM-DD): "${value === undefined ? '' : value}".`);
}

// The plan object, or an Error whose message names the problem. Unknown fields are kept.
export function parsePlan(text) {
  let plan;
  try { plan = JSON.parse(text); } catch (e) { throw new Error(`The plan is not valid JSON: ${e.message}`); }
  if (!isObject(plan)) throw new Error('The plan is not an object with as_of and apps.');
  if (plan.as_of === undefined || plan.as_of === null || plan.as_of === '') throw new Error('The plan has no as_of date.');
  checkDate(plan.as_of, 'as_of');
  if (!Array.isArray(plan.apps)) throw new Error('The plan has no apps list.');
  if (plan.budget !== undefined && !isObject(plan.budget)) throw new Error('budget is not an object.');
  plan.apps.forEach((app, i) => {
    if (!isObject(app) || typeof app.slug !== 'string' || !app.slug) throw new Error(`App ${i + 1} has no slug.`);
    const name = `${app.name || app.slug}`;
    listOf(app.milestones, `The milestones of ${name}`).forEach((m, j) => {
      if (!isObject(m)) throw new Error(`Milestone ${j + 1} of ${name} is not an object.`);
      if (!GATES.includes(m.gate)) throw new Error(`Milestone ${j + 1} of ${name} has an unknown gate "${m.gate}" (expected ${GATES.join(', ')}).`);
      const where = `${name} ${m.gate}`;
      checkDate(m.date, `The date of ${where}`);
      checkDate(m.earliest, `The earliest date of ${where}`, false);
      checkDate(m.latest, `The latest date of ${where}`, false);
    });
    listOf(app.tasks, `The tasks of ${name}`).forEach((t, j) => {
      if (!isObject(t)) throw new Error(`Task ${j + 1} of ${name} is not an object.`);
      const id = t.id || `${j + 1}`;
      if (!TASK_KINDS.includes(t.kind)) throw new Error(`Task "${id}" of ${name} has an unknown kind "${t.kind}" (expected ${TASK_KINDS.join(', ')}).`);
      checkDate(t.start, `The start of task "${id}" of ${name}`);
      checkDate(t.end, `The end of task "${id}" of ${name}`);
      if (dayNumber(t.end) < dayNumber(t.start)) throw new Error(`Task "${id}" of ${name} ends (${t.end}) before it starts (${t.start}).`);
      if (t.minutes !== undefined && !(typeof t.minutes === 'number' && t.minutes >= 0)) throw new Error(`Task "${id}" of ${name} has minutes that are not a number: "${t.minutes}".`);
    });
    // PL-3: test drops, the moments worth installing a new version to try a few features.
    listOf(app.drops, `The drops of ${name}`).forEach((d, j) => {
      if (!isObject(d)) throw new Error(`Drop ${j + 1} of ${name} is not an object.`);
      if (typeof d.name !== 'string' || !d.name.trim()) throw new Error(`Drop ${j + 1} of ${name}${typeof d.date === 'string' && d.date ? ` (${d.date})` : ''} has no name.`);
      checkDate(d.date, `The date of drop "${d.name}" of ${name}`);
      for (const f of ['stories', 'features', 'what_to_test']) listOf(d[f], `The ${f.replace(/_/g, ' ')} of drop "${d.name}" of ${name}`);
      if (d.minutes !== undefined && !(typeof d.minutes === 'number' && d.minutes >= 0)) throw new Error(`Drop "${d.name}" of ${name} has minutes that are not a number: "${d.minutes}".`);
    });
  });
  listOf(plan.minutes_by_month, 'minutes_by_month').forEach((m, i) => {
    if (!isObject(m) || !MONTH_RE.test(m.month)) throw new Error(`Month ${i + 1} of minutes_by_month is not a month (YYYY-MM): "${isObject(m) ? m.month : m}".`);
    if (m.total !== undefined && typeof m.total !== 'number') throw new Error(`The total of ${m.month} is not a number: "${m.total}".`);
    listOf(m.events, `The events of ${m.month}`).forEach((e, j) => {
      if (!isObject(e)) throw new Error(`Event ${j + 1} of ${m.month} is not an object.`);
      checkDate(e.date, `The date of event ${j + 1} of ${m.month}`);
      if (typeof e.minutes !== 'number') throw new Error(`Event ${j + 1} of ${m.month} has minutes that are not a number: "${e.minutes}".`);
    });
  });
  return plan;
}

const appScenario = app => app.scenario || 'current';
export const budgetOf = plan => ({ ...DEFAULT_BUDGET, ...(plan.budget || {}) });

// The scenarios in the plan: fast first, then current, then any other.
export function scenarios(plan) {
  const found = new Set();
  for (const app of plan.apps) {
    found.add(appScenario(app));
    for (const m of app.milestones || []) found.add(m.scenario || appScenario(app));
  }
  for (const m of plan.minutes_by_month || []) if (m.scenario) found.add(m.scenario);
  return [...SCENARIO_ORDER.filter(s => found.has(s)), ...[...found].filter(s => !SCENARIO_ORDER.includes(s))];
}

// One scenario's milestones of one app (from every entry of that app): [{ gate, date, earliest, latest }].
function milestonesOf(plan, slug, scenario) {
  return plan.apps.filter(a => a.slug === slug)
    .flatMap(a => (a.milestones || []).filter(m => (m.scenario || appScenario(a)) === scenario))
    .map(m => ({ gate: m.gate, date: m.date, earliest: m.earliest ?? null, latest: m.latest ?? null }));
}

// The Gantt chart of a scenario: { from, to, rows: [{ slug, name, tasks, milestones }] }.
export function ganttRows(plan, scenario) {
  const apps = plan.apps.filter(a => appScenario(a) === scenario);
  const all = apps.flatMap(a => a.tasks || []);
  if (!all.length) return { from: null, to: null, rows: apps.map(a => ({ slug: a.slug, name: a.name || a.slug, tasks: [], milestones: milestonesOf(plan, a.slug, scenario) })) };
  const first = Math.min(...all.map(t => dayNumber(t.start))), last = Math.max(...all.map(t => dayNumber(t.end)));
  const rows = apps.map(a => ({
    slug: a.slug, name: a.name || a.slug,
    tasks: (a.tasks || []).map(t => ({
      id: t.id, label: t.label || t.id, kind: t.kind, start: t.start, end: t.end, minutes: t.minutes || 0,
      depends_on: [...(t.depends_on || [])], startDay: dayNumber(t.start) - first, days: dayNumber(t.end) - dayNumber(t.start) + 1
    })),
    milestones: milestonesOf(plan, a.slug, scenario)
  }));
  return { from: dateOfDay(first), to: dateOfDay(last), rows };
}

// Actions minutes per month of a scenario, sorted by month. With events, their sum is the total.
export function monthTotals(plan, scenario) {
  const { included_minutes: included, target_minutes: target } = budgetOf(plan);
  return (plan.minutes_by_month || []).filter(m => m.scenario === scenario)
    .map(m => {
      const events = [...(m.events || [])];
      const fileTotal = typeof m.total === 'number' ? m.total : 0;
      const total = events.length ? events.reduce((n, e) => n + e.minutes, 0) : fileTotal;
      return { month: m.month, total, events, over: total > included, near: total > target, mismatch: events.length > 0 && typeof m.total === 'number' && m.total !== total, fileTotal: m.total ?? null };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
}

// One row per app and gate: { slug, app, gate, current, fast }, apps in file order, gates preview, G3, alpha, G4, G5.
export function milestoneTable(plan) {
  const slugs = [...new Set(plan.apps.map(a => a.slug))];
  return slugs.flatMap(slug => {
    const name = plan.apps.find(a => a.slug === slug).name || slug;
    const pick = (scenario, gate) => {
      const m = milestonesOf(plan, slug, scenario).find(x => x.gate === gate);
      return m ? { date: m.date, earliest: m.earliest, latest: m.latest } : null;
    };
    return GATES.map(gate => ({ slug, app: name, gate, current: pick('current', gate), fast: pick('fast', gate) }))
      .filter(r => r.current || r.fast);
  });
}

// The next milestone on or after a date, in the first scenario that has one: { app, gate, date, scenario } or null.
export function nextMilestone(plan, today) {
  const rows = milestoneTable(plan);
  for (const scenario of scenarios(plan)) {
    const next = rows.filter(r => r[scenario] && r[scenario].date >= today).sort((a, b) => a[scenario].date.localeCompare(b[scenario].date))[0];
    if (next) return { app: next.app, gate: next.gate, date: next[scenario].date, scenario };
  }
  return null;
}

// What minutes over the included ones would cost, in dollars, at a price per minute.
export const PRICE_PER_MINUTE = 0.008;
export const extraUsd = (total, included) => Math.max(0, total - included) * PRICE_PER_MINUTE;

// PL-3: the drops of a scenario, by date (then file order). next: each app's first drop dated today or later.
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function dropList(plan, scenario, today = localToday()) {
  let order = 0;
  const list = plan.apps.flatMap(a => (a.drops || []).map(d => ({ d, a, i: order++ })))
    .filter(({ d, a }) => (d.scenario || appScenario(a)) === scenario)
    .sort((x, y) => x.d.date.localeCompare(y.d.date) || x.i - y.i)
    .map(({ d, a }) => ({ app: a.name || a.slug, slug: a.slug, date: d.date, name: d.name, features: [...(d.features || [])],
      what_to_test: [...(d.what_to_test || [])], minutes: d.minutes || 0, next: false }));
  const seen = new Set();
  for (const x of list) if (x.date >= today && !seen.has(x.slug)) { x.next = true; seen.add(x.slug); }
  return list;
}

// The next drop to install, in the first scenario that has one: { app, name, date, scenario } or null.
export function nextDrop(plan, today) {
  for (const scenario of scenarios(plan)) {
    const next = dropList(plan, scenario, today).find(x => x.next);
    if (next) return { app: next.app, name: next.name, date: next.date, scenario };
  }
  return null;
}

// ---------- reading the plan ----------
// The live plan is on the Factory repo's own branch factory-plan (no history in common with main, no pull request, no
// CI run), which the project manager refreshes; main keeps a baseline copy (CEO decision 2027-01-02).
export const PLAN_PATH = 'company/plan.json';
export const PLAN_BRANCH = 'factory-plan';

// { plan, source } | { problem, source } | { missing: true }. Only a 404 on factory-plan (no branch, or no plan on it)
// falls back to main; any other error is raised, and a live copy that can't be read is the problem, not main's copy.
export async function readPlan(gh) {
  let file, source = PLAN_BRANCH;
  try { file = await gh.file(PLAN_PATH, PLAN_BRANCH); }
  catch (e) {
    if (e?.status !== 404) throw e;
    source = 'main';
    try { file = await gh.file(PLAN_PATH, 'main'); } catch (e2) { if (e2?.status === 404) return { missing: true }; throw e2; }
  }
  try { return { plan: parsePlan(file.text), source }; } catch (e) { return { problem: e.message, source }; }
}

// The day the plan was last refreshed: updated (a date, or a time whose first 10 characters are one), else as_of.
export const planUpdated = plan => (isDate(String(plan.updated || '').slice(0, 10)) ? String(plan.updated).slice(0, 10) : plan.as_of);
