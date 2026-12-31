// PL-1: the Plan screen's pure functions in js/plan.js (SPEC PL, CEO request 2026-12-31). Invented demo products only
// (Tidy Tasks, Budget Buddy, Recipe Planner) and invented dates and minutes.
//
// API contract (ASSUMPTIONS):
//   parsePlan(text) → the plan object, or throws an Error whose message names the problem (and the value or task id).
//     Dates checked: as_of, each task's start and end, each milestone's date, earliest and latest, each event's date.
//   scenarios(plan) → the scenarios found in apps, milestones and minutes_by_month: 'fast' first, then 'current'.
//   ganttRows(plan, scenario) → { from, to, rows: [{ slug, name, tasks: [{ id, label, kind, start, end, minutes,
//     startDay, days }] }] }: the apps of that scenario in file order; from/to the earliest start and latest end.
//   monthTotals(plan, scenario) → [{ month, total, events, over, near, mismatch }] sorted by month. With events the
//     total is their sum; mismatch is true when that differs from the file's total, else false.
//   milestoneTable(plan) → [{ slug, app, gate, current, fast }]: apps in file order (an app listed twice is one app),
//     each app's gates in the order G3, alpha, G4, G5 (only gates it has); current/fast are { date, earliest, latest }
//     or null. A milestone's scenario is its own, else its app's.
//   PL-3: gate 'preview' (the first time the CEO can see the app) comes first: preview, G3, alpha, G4, G5. An app may
//     have drops ([{ scenario, date, name, stories, features, what_to_test, minutes }]); a drop's scenario is its own,
//     else its app's. dropList(plan, scenario, today = today's date) → [{ app, slug, date, name, features,
//     what_to_test, minutes, next }] sorted by date (then file order); features and what_to_test default to [],
//     minutes to 0; next is true for each app's first drop dated today or later.
// Day maths is by calendar date, whatever the time zone (run here in Europe/Copenhagen, across a DST change).
process.env.TZ = 'Europe/Copenhagen';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const plan = await import('../js/plan.js').catch(e => ({ missing: e }));
const fn = name => (...args) => {
  if (plan.missing) throw new Error(`js/plan.js could not be loaded: ${plan.missing.message}`);
  if (typeof plan[name] !== 'function') throw new Error(`js/plan.js does not export ${name}()`);
  return plan[name](...args);
};
const dropList = fn('dropList');
const parsePlan = fn('parsePlan'), scenarios = fn('scenarios'), ganttRows = fn('ganttRows'), monthTotals = fn('monthTotals'), milestoneTable = fn('milestoneTable');

const task = (id, start, end, kind = 'build', over = {}) => ({ id, label: `${id} work`, start, end, kind, depends_on: [], minutes: 0, ...over });
const PLAN = () => ({
  as_of: '2026-12-31',
  budget: { included_minutes: 3000, target_minutes: 2700, monthly_usd_limit: 4 },
  assumptions: ['Pace from the last 30 days of merged stories.'],
  apps: [
    { slug: 'tidy-tasks', name: 'Tidy Tasks', scenario: 'current',
      milestones: [{ gate: 'G4', scenario: 'current', date: '2027-03-10', earliest: '2027-03-01', latest: '2027-03-24' },
        { gate: 'G3', scenario: 'current', date: '2027-02-03', earliest: '2027-01-27', latest: '2027-02-10' }],
      tasks: [task('tt-build', '2027-01-27', '2027-02-03'), task('tt-gate', '2027-02-25', '2027-03-02', 'gate', { minutes: 120 })] },
    { slug: 'budget-buddy', name: 'Budget Buddy', scenario: 'current',
      milestones: [{ gate: 'G5', scenario: 'current', date: '2027-05-02', earliest: '2027-04-20', latest: '2027-05-20' },
        { gate: 'alpha', scenario: 'current', date: '2027-03-29', earliest: '2027-03-27', latest: '2027-04-05' }],
      tasks: [task('bb-alpha', '2027-03-27', '2027-03-29', 'alpha', { minutes: 40 }), task('bb-launch', '2027-04-30', '2027-05-02', 'launch')] },
    { slug: 'tidy-tasks', name: 'Tidy Tasks', scenario: 'fast',
      milestones: [{ gate: 'G3', scenario: 'fast', date: '2027-01-20', earliest: '2027-01-15', latest: '2027-01-27' },
        { gate: 'alpha', date: '2027-01-10', earliest: '2027-01-08', latest: '2027-01-14' }],
      tasks: [task('tt-preview', '2027-01-05', '2027-01-05', 'preview'), task('tt-fast', '2027-01-06', '2027-01-20', 'build', { minutes: 300 })] },
    { slug: 'recipe-planner', name: 'Recipe Planner', scenario: 'fast',
      milestones: [{ gate: 'G3', scenario: 'fast', date: '2027-02-14', earliest: '2027-02-07', latest: '2027-02-21' }],
      tasks: [task('rp-build', '2027-01-25', '2027-02-14', 'build', { minutes: 900 })] }
  ],
  minutes_by_month: [
    { month: '2027-02', scenario: 'current', events: [{ date: '2027-02-27', app: 'tidy-tasks', what: 'G3 checks', minutes: 120 }], total: 120 },
    { month: '2027-01', scenario: 'current', events: [], total: 2800 },
    { month: '2027-03', scenario: 'current', events: [{ date: '2027-03-28', app: 'budget-buddy', what: 'alpha build', minutes: 3000 },
      { date: '2027-03-29', app: 'budget-buddy', what: 'alpha fixes', minutes: 40 }], total: 3000 },
    { month: '2027-01', scenario: 'fast', events: [{ date: '2027-01-12', app: 'tidy-tasks', what: 'story CI', minutes: 300 },
      { date: '2027-01-30', app: 'recipe-planner', what: 'story CI', minutes: 2400 }], total: 2700 },
    { month: '2027-02', scenario: 'fast', total: 900 }
  ],
  risks: ['The test audit may need a second round.'],
  decisions_for_ceo: ['Keep the fast track for Recipe Planner?'],
  notes_for_later: { kept: true }
});
const text = (p = PLAN()) => JSON.stringify(p, null, 2);
const changed = edit => { const p = PLAN(); edit(p); return text(p); };

// ---------- parsePlan ----------

test('PL-1: parsePlan reads a valid plan, and keeps unknown fields', () => {
  const p = parsePlan(text());
  assert.equal(p.as_of, '2026-12-31');
  assert.equal(p.apps.length, 4);
  assert.equal(p.apps[0].tasks[1].minutes, 120);
  assert.deepEqual(p.notes_for_later, { kept: true }, 'an unknown top-level field is kept');
  const extra = parsePlan(changed(q => { q.apps[0].owner_note = 'x'; q.apps[0].tasks[0].colour = 'teal'; }));
  assert.equal(extra.apps[0].owner_note, 'x');
  assert.equal(extra.apps[0].tasks[0].colour, 'teal');
});

test('PL-1: parsePlan accepts every task kind of the spec', () => {
  for (const kind of ['build', 'harden', 'gate', 'alpha', 'testing', 'launch', 'preview', 'done']) {
    assert.doesNotThrow(() => parsePlan(changed(q => { q.apps[0].tasks[0].kind = kind; })), kind);
  }
});

const refuses = (t, re, what) => assert.throws(() => parsePlan(t), err => err instanceof Error && re.test(err.message), what);

test('PL-1: parsePlan refuses text that is not JSON, saying so', () => {
  refuses('{ "as_of": "2026-12-31", ', /JSON/i, 'cut off');
  refuses('', /JSON/i, 'empty');
  refuses('not a plan', /JSON/i);
});

test('PL-1: parsePlan refuses a plan without as_of or apps, naming the field', () => {
  refuses(changed(q => { delete q.as_of; }), /as_of/);
  refuses(changed(q => { delete q.apps; }), /apps/);
  refuses(changed(q => { q.apps = 'Tidy Tasks'; }), /apps/, 'apps that is not a list');
  refuses('[]', /as_of|apps/, 'a list instead of an object');
});

test('PL-1: parsePlan refuses a task that ends before it starts, naming the task', () => {
  refuses(changed(q => { q.apps[1].tasks[0].end = '2027-03-26'; }), /bb-alpha/);
  assert.doesNotThrow(() => parsePlan(changed(q => { q.apps[1].tasks[0].end = '2027-03-27'; })), 'a one-day task (end = start) is fine');
});

test('PL-1: parsePlan refuses an unknown task kind, naming it', () => {
  refuses(changed(q => { q.apps[0].tasks[0].kind = 'party'; }), /party/);
  refuses(changed(q => { q.apps[0].tasks[0].kind = 'Build'; }), /Build/, 'kinds are lowercase');
});

test('PL-1: parsePlan refuses a bad date, naming it', () => {
  refuses(changed(q => { q.as_of = '31 Dec 2026'; }), /31 Dec 2026/, 'as_of');
  refuses(changed(q => { q.apps[0].tasks[0].start = '2027-02-30'; }), /2027-02-30/, 'a day that does not exist');
  refuses(changed(q => { q.apps[0].tasks[1].end = '2027-13-01'; }), /2027-13-01/, 'a month that does not exist');
  refuses(changed(q => { q.apps[0].milestones[0].date = '2027-3-10'; }), /2027-3-10/, 'a milestone date');
  refuses(changed(q => { q.apps[0].milestones[1].latest = 'soon'; }), /soon/, 'a milestone range');
  refuses(changed(q => { q.minutes_by_month[0].events[0].date = '2027/02/27'; }), /2027\/02\/27/, 'an event date');
  assert.doesNotThrow(() => parsePlan(changed(q => { q.apps[0].tasks[0].start = '2028-02-29'; q.apps[0].tasks[0].end = '2028-03-01'; })), '29 Feb in a leap year');
});

// ---------- scenarios ----------

test('PL-1: scenarios lists fast first, then current', () => {
  assert.deepEqual(scenarios(parsePlan(text())), ['fast', 'current']);
  const onlyCurrent = changed(q => { q.apps = q.apps.filter(a => a.scenario === 'current'); q.minutes_by_month = q.minutes_by_month.filter(m => m.scenario === 'current'); });
  assert.deepEqual(scenarios(parsePlan(onlyCurrent)), ['current']);
  const onlyFast = changed(q => { q.apps = q.apps.filter(a => a.scenario === 'fast'); q.minutes_by_month = q.minutes_by_month.filter(m => m.scenario === 'fast'); });
  assert.deepEqual(scenarios(parsePlan(onlyFast)), ['fast']);
});

// ---------- ganttRows ----------

test('PL-1: ganttRows gives the apps of one scenario in file order, with the axis from the earliest start to the latest end', () => {
  const g = ganttRows(parsePlan(text()), 'current');
  assert.deepEqual(g.rows.map(r => [r.slug, r.name]), [['tidy-tasks', 'Tidy Tasks'], ['budget-buddy', 'Budget Buddy']]);
  assert.equal(g.from, '2027-01-27');
  assert.equal(g.to, '2027-05-02');
  const f = ganttRows(parsePlan(text()), 'fast');
  assert.deepEqual(f.rows.map(r => r.slug), ['tidy-tasks', 'recipe-planner']);
  assert.deepEqual([f.from, f.to], ['2027-01-05', '2027-02-14']);
});

test('PL-1: ganttRows: startDay counts days from the axis start; days is the inclusive length (across months and DST)', () => {
  const g = ganttRows(parsePlan(text()), 'current');
  const t = Object.fromEntries(g.rows.flatMap(r => r.tasks).map(x => [x.id, x]));
  assert.deepEqual([t['tt-build'].startDay, t['tt-build'].days], [0, 8], '27 Jan to 3 Feb: 8 days');
  assert.deepEqual([t['tt-gate'].startDay, t['tt-gate'].days], [29, 6], '25 Feb to 2 Mar 2027 (not a leap year): 6 days');
  assert.deepEqual([t['bb-alpha'].startDay, t['bb-alpha'].days], [59, 3], '27 to 29 Mar, across the summer-time change');
  assert.deepEqual([t['bb-launch'].startDay, t['bb-launch'].days], [93, 3]);
  const f = ganttRows(parsePlan(text()), 'fast');
  const one = f.rows[0].tasks.find(x => x.id === 'tt-preview');
  assert.deepEqual([one.startDay, one.days], [0, 1], 'a one-day task');
  const leap = ganttRows(parsePlan(changed(q => { q.apps[0].tasks[0].start = '2028-02-28'; q.apps[0].tasks[0].end = '2028-03-01'; q.apps[0].tasks.splice(1); q.apps.splice(1); })), 'current');
  assert.equal(leap.rows[0].tasks[0].days, 3, '28 Feb to 1 Mar 2028 has 29 Feb');
});

test('PL-1: ganttRows keeps each task\'s fields', () => {
  const g = ganttRows(parsePlan(text()), 'current');
  const t = g.rows[0].tasks.find(x => x.id === 'tt-gate');
  assert.deepEqual({ id: t.id, label: t.label, kind: t.kind, start: t.start, end: t.end, minutes: t.minutes },
    { id: 'tt-gate', label: 'tt-gate work', kind: 'gate', start: '2027-02-25', end: '2027-03-02', minutes: 120 });
  assert.deepEqual(g.rows[0].tasks.map(x => x.id), ['tt-build', 'tt-gate'], 'in file order');
});

test('PL-1: ganttRows of a scenario that is not in the plan is empty', () => {
  const g = ganttRows(parsePlan(changed(q => { q.apps = q.apps.filter(a => a.scenario === 'current'); })), 'fast');
  assert.deepEqual(g.rows, []);
});

// ---------- monthTotals ----------

test('PL-1: monthTotals of a scenario, sorted by month', () => {
  assert.deepEqual(monthTotals(parsePlan(text()), 'current').map(m => m.month), ['2027-01', '2027-02', '2027-03']);
  assert.deepEqual(monthTotals(parsePlan(text()), 'fast').map(m => m.month), ['2027-01', '2027-02']);
});

test('PL-1: monthTotals recomputes the total from the events; a different file total is a mismatch', () => {
  const m = Object.fromEntries(monthTotals(parsePlan(text()), 'current').map(x => [x.month, x]));
  assert.deepEqual([m['2027-02'].total, m['2027-02'].mismatch], [120, false]);
  assert.deepEqual([m['2027-03'].total, m['2027-03'].mismatch], [3040, true], 'the events add up to 3,040, not 3,000: the events win');
  assert.deepEqual([m['2027-01'].total, m['2027-01'].mismatch], [2800, false], 'no events: the file\'s total');
  assert.equal(m['2027-03'].events.length, 2, 'the events are kept');
  const fast = Object.fromEntries(monthTotals(parsePlan(text()), 'fast').map(x => [x.month, x]));
  assert.deepEqual([fast['2027-02'].total, fast['2027-02'].mismatch], [900, false], 'events missing: the file\'s total');
});

test('PL-1: monthTotals flags months over the target (near) and over the included minutes (over)', () => {
  const m = Object.fromEntries(monthTotals(parsePlan(text()), 'current').map(x => [x.month, x]));
  assert.deepEqual([m['2027-02'].near, m['2027-02'].over], [false, false], '120');
  assert.deepEqual([m['2027-01'].near, m['2027-01'].over], [true, false], '2,800: over 2,700, not over 3,000');
  assert.deepEqual([m['2027-03'].near, m['2027-03'].over], [true, true], '3,040');
  const fast = Object.fromEntries(monthTotals(parsePlan(text()), 'fast').map(x => [x.month, x]));
  assert.deepEqual([fast['2027-01'].total, fast['2027-01'].near, fast['2027-01'].over], [2700, false, false], 'exactly the target is not over it');
  const edge = monthTotals(parsePlan(changed(q => { q.minutes_by_month = [{ month: '2027-04', scenario: 'current', total: 3000 }, { month: '2027-05', scenario: 'current', total: 2701 }]; })), 'current');
  assert.deepEqual(edge.map(x => [x.month, x.near, x.over]), [['2027-04', true, false], ['2027-05', true, false]], 'exactly the included minutes is not over them');
});

test('PL-1: monthTotals uses the plan\'s budget', () => {
  const m = monthTotals(parsePlan(changed(q => { q.budget = { included_minutes: 2000, target_minutes: 100, monthly_usd_limit: 4 }; })), 'current');
  assert.deepEqual(m.map(x => [x.month, x.near, x.over]), [['2027-01', true, true], ['2027-02', true, false], ['2027-03', true, true]]);
});

// ---------- milestoneTable ----------

test('PL-1: milestoneTable: one row per app and gate, apps in file order, gates G3, alpha, G4, G5', () => {
  const rows = milestoneTable(parsePlan(text()));
  assert.deepEqual(rows.map(r => [r.slug, r.gate]), [['tidy-tasks', 'G3'], ['tidy-tasks', 'alpha'], ['tidy-tasks', 'G4'], ['budget-buddy', 'alpha'], ['budget-buddy', 'G5'],
    ['recipe-planner', 'G3']]);
  assert.deepEqual(rows.map(r => r.app), ['Tidy Tasks', 'Tidy Tasks', 'Tidy Tasks', 'Budget Buddy', 'Budget Buddy', 'Recipe Planner']);
});

test('PL-1: milestoneTable puts both scenarios side by side, null where a scenario has no date', () => {
  const by = Object.fromEntries(milestoneTable(parsePlan(text())).map(r => [`${r.slug} ${r.gate}`, r]));
  assert.deepEqual(by['tidy-tasks G3'].current, { date: '2027-02-03', earliest: '2027-01-27', latest: '2027-02-10' });
  assert.deepEqual(by['tidy-tasks G3'].fast, { date: '2027-01-20', earliest: '2027-01-15', latest: '2027-01-27' });
  assert.equal(by['tidy-tasks alpha'].current, null);
  assert.deepEqual(by['tidy-tasks alpha'].fast, { date: '2027-01-10', earliest: '2027-01-08', latest: '2027-01-14' }, 'no scenario on the milestone: its app\'s');
  assert.deepEqual(by['tidy-tasks G4'].current, { date: '2027-03-10', earliest: '2027-03-01', latest: '2027-03-24' });
  assert.equal(by['tidy-tasks G4'].fast, null);
  assert.equal(by['budget-buddy G5'].fast, null);
  assert.equal(by['recipe-planner G3'].current, null);
});

test('PL-1: the functions do not change the plan', () => {
  const p = parsePlan(text());
  const before = JSON.stringify(p);
  scenarios(p); ganttRows(p, 'current'); ganttRows(p, 'fast'); monthTotals(p, 'current'); monthTotals(p, 'fast'); milestoneTable(p);
  assert.equal(JSON.stringify(p), before);
});

// ---------- PL-3 first preview and test drops ----------

const DROPS = () => {
  const p = PLAN();
  p.apps[0].milestones.push({ gate: 'preview', scenario: 'current', date: '2027-01-29', earliest: '2027-01-28', latest: '2027-02-02' });
  p.apps[2].milestones.push({ gate: 'preview', date: '2027-01-07', earliest: '2027-01-06', latest: '2027-01-09' });
  p.apps[0].drops = [
    { scenario: 'current', date: '2027-02-10', name: 'Drop 2 · Sharing', stories: ['STORY-004'], features: ['Share a list'], what_to_test: ['Invite a flatmate'], minutes: 60 },
    { scenario: 'current', date: '2027-01-29', name: 'Drop 1 · The list', stories: ['STORY-001', 'STORY-002'], features: ['Add a task', 'Tick it off'], what_to_test: ['Add three tasks'], minutes: 90 }
  ];
  p.apps[1].drops = [{ date: '2027-03-29', name: 'Drop 1 · Budgets', features: ['Set a budget'] }]; // no scenario: its app's (current)
  p.apps[2].drops = [
    { scenario: 'fast', date: '2027-01-07', name: 'Drop 1 · The list', features: ['Add a task'], what_to_test: ['Add a task'], minutes: 20 },
    { date: '2027-01-14', name: 'Drop 2 · Reminders', features: ['Remind me'], what_to_test: ['Set a reminder for tomorrow'], minutes: 30 }
  ];
  p.apps[3].drops = [{ scenario: 'fast', date: '2027-01-14', name: 'Drop 1 · Recipes', features: ['Save a recipe'], what_to_test: ['Save two recipes'], minutes: 45 }];
  return p;
};

test('PL-3: parsePlan accepts preview milestones and drops; drops are optional', () => {
  const p = parsePlan(text(DROPS()));
  assert.equal(p.apps[0].drops.length, 2);
  assert.ok(p.apps[0].milestones.some(m => m.gate === 'preview'));
  assert.doesNotThrow(() => parsePlan(text()), 'no drops at all');
  assert.doesNotThrow(() => parsePlan(changed(q => { q.apps[0].drops = []; })), 'an empty list');
});

test('PL-3: parsePlan refuses a drop without a date or a name, naming it', () => {
  const without = (field, i = 0) => { const p = DROPS(); delete p.apps[0].drops[i][field]; return text(p); };
  refuses(without('date'), /Drop 2 · Sharing/, 'no date: the drop by its name');
  refuses(without('date'), /date/i);
  refuses(without('name', 1), /Tidy Tasks/, 'no name: the app');
  refuses(without('name', 1), /name/i);
  refuses(without('name', 1), /2027-01-29|drop 2\b|2nd|second/i, 'and which drop (its date or number)');
  refuses((() => { const p = DROPS(); p.apps[3].drops[0].date = '14 Jan'; return text(p); })(), /14 Jan/, 'a bad date');
  refuses((() => { const p = DROPS(); p.apps[3].drops[0].name = '   '; return text(p); })(), /Recipe Planner/, 'a blank name');
  refuses(changed(q => { q.apps[0].drops = { name: 'Drop 1' }; }), /drops/i, 'drops that is not a list');
});

test('PL-3: milestoneTable puts the first preview first: preview, G3, alpha, G4, G5', () => {
  const rows = milestoneTable(parsePlan(text(DROPS())));
  assert.deepEqual(rows.map(r => [r.slug, r.gate]), [['tidy-tasks', 'preview'], ['tidy-tasks', 'G3'], ['tidy-tasks', 'alpha'], ['tidy-tasks', 'G4'],
    ['budget-buddy', 'alpha'], ['budget-buddy', 'G5'], ['recipe-planner', 'G3']]);
  const preview = rows[0];
  assert.deepEqual(preview.current, { date: '2027-01-29', earliest: '2027-01-28', latest: '2027-02-02' });
  assert.deepEqual(preview.fast, { date: '2027-01-07', earliest: '2027-01-06', latest: '2027-01-09' }, 'the fast one takes its app\'s scenario');
});

test('PL-3: dropList gives the drops of one scenario, sorted by date, with their fields', () => {
  const list = dropList(parsePlan(text(DROPS())), 'current', '2027-01-01');
  assert.deepEqual(list.map(d => [d.slug, d.date, d.name]), [['tidy-tasks', '2027-01-29', 'Drop 1 · The list'], ['tidy-tasks', '2027-02-10', 'Drop 2 · Sharing'],
    ['budget-buddy', '2027-03-29', 'Drop 1 · Budgets']]);
  const first = list[0];
  assert.deepEqual({ app: first.app, slug: first.slug, date: first.date, name: first.name, features: first.features, what_to_test: first.what_to_test, minutes: first.minutes },
    { app: 'Tidy Tasks', slug: 'tidy-tasks', date: '2027-01-29', name: 'Drop 1 · The list', features: ['Add a task', 'Tick it off'], what_to_test: ['Add three tasks'], minutes: 90 });
  assert.deepEqual([list[2].what_to_test, list[2].minutes], [[], 0], 'what to test and minutes default to none');
  const fast = dropList(parsePlan(text(DROPS())), 'fast', '2027-01-01');
  assert.deepEqual(fast.map(d => [d.slug, d.date]), [['tidy-tasks', '2027-01-07'], ['tidy-tasks', '2027-01-14'], ['recipe-planner', '2027-01-14']],
    'a drop without a scenario takes its app\'s; same date: file order');
  assert.deepEqual(dropList(parsePlan(text()), 'current', '2027-01-01'), [], 'no drops');
});

test('PL-3: next marks each app\'s first drop dated today or later', () => {
  const p = parsePlan(text(DROPS()));
  const nexts = today => dropList(p, 'current', today).filter(d => d.next).map(d => `${d.slug} ${d.name}`);
  assert.deepEqual(nexts('2027-01-01'), ['tidy-tasks Drop 1 · The list', 'budget-buddy Drop 1 · Budgets'], 'one per app');
  assert.deepEqual(nexts('2027-01-29'), ['tidy-tasks Drop 1 · The list', 'budget-buddy Drop 1 · Budgets'], 'dated today counts');
  assert.deepEqual(nexts('2027-01-30'), ['tidy-tasks Drop 2 · Sharing', 'budget-buddy Drop 1 · Budgets']);
  assert.deepEqual(nexts('2027-04-01'), [], 'all in the past');
  assert.deepEqual(dropList(p, 'fast', '2027-01-08').map(d => [d.slug, d.date, d.next]), [['tidy-tasks', '2027-01-07', false], ['tidy-tasks', '2027-01-14', true],
    ['recipe-planner', '2027-01-14', true]]);
});

test('PL-3: dropList uses today\'s date when none is given', () => {
  const p = DROPS();
  p.apps[0].drops[0].date = '2001-02-10'; p.apps[0].drops[1].date = '2001-01-29'; // long past, whatever today is
  p.apps[0].drops.push({ scenario: 'current', date: '2099-01-01', name: 'Drop 9 · Later' });
  const list = dropList(parsePlan(text(p)), 'current');
  assert.deepEqual(list.filter(d => d.slug === 'tidy-tasks').map(d => [d.name, d.next]), [['Drop 1 · The list', false], ['Drop 2 · Sharing', false], ['Drop 9 · Later', true]]);
});

test('PL-3: dropList does not change the plan', () => {
  const p = parsePlan(text(DROPS()));
  const before = JSON.stringify(p);
  dropList(p, 'current', '2027-01-01'); dropList(p, 'fast', '2027-01-08'); milestoneTable(p);
  assert.equal(JSON.stringify(p), before);
});
