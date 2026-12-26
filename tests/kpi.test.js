// KPI-1, KPI-4 and KPI-5-3: the KPI functions (js/kpi.js), the story fields they read (js/markdown.js parseStory), the
// skip rules in validateWorkflows (js/model.js), and the release files. The definitions are Factory's docs/process.md
// ("KPIs") on the branch company/setup-resources-kpis; runs.jsonl lines come from its own scripts/run-metrics.py.
//
// Signatures chosen for these tests (the spec names the functions; the shapes are decided here):
//   js/kpi.js (no DOM, no network)
//     parseRuns(text) → { runs: [record], skipped: n }
//       record: a runs.jsonl object as written (numbers stay null when null). skipped counts lines that are not valid
//       JSON objects and records whose schema isn't 1; blank lines are ignored and not counted.
//     changesFrom({ issues, pulls, runs }) → [change], one per issue that is not a pull request, each
//       { number, title, slug, kind, created, pr, merged, state, hours, runs, agentMinutes, tokens, cost, failedRuns }
//       created: the issue's created_at; pr: the linked pull request object (from `pulls`) or null; merged: its merged_at
//       or null; state: 'merged' | 'open' | 'abandoned'; hours: created → merged, or null; runs: the number of records with
//       its issue_number; agentMinutes: Σ duration_ms / 60000; tokens: { total, input, output, cacheRead, cacheWrite };
//       cost: Σ cost_usd_equivalent; failedRuns: runs whose conclusion is 'failure'.
//       A sum with no numbers behind it (no runs, or runs that left no result) is null, never 0.
//     storyKpis(stories) → { defects, doneFeatures, defectRate, firstPass, withRounds, firstPassYield, noRounds }
//       stories: parseStory results ({ status, type, foundAfter, buildRounds }); rates are fractions (0.5), or null.
//     parseResources(text) → { tokens, minutes, rows }
//     summarise(changes, { since }) → { ...totals, byProduct: [{ slug, ...totals }], byKind: [{ kind, ...totals }] }
//       totals: { changes, merged, open, abandoned, hoursMedian, hoursAverage, agentMinutesMedian, agentMinutes,
//                 tokensMedian, tokensTotal, cost, runs, failedRuns }
//       since: a Date, or null for all time; a change counts when created on or after it. byProduct's Company row has
//       slug null. A median of an even count is the mean of the middle two; a median or average of nothing is null.
//   js/markdown.js parseStory(md, path) also returns
//     type: 'feature' | 'bug' | '' (lower case), foundAfter: 'STORY-NNN' | '', foundIn: e.g. 'internal-alpha' | '',
//     buildRounds: a number | null. Template placeholders and "none" count as not set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as markdown from '../js/markdown.js';
import * as model from '../js/model.js';
import { needsFactory, factoryJson, readFactory, newProductFiles, WRITTEN } from './factory-files.mjs';
import { recordRun, runsJsonl, parseTitles, pythonValidate } from './runs-fixture.mjs';
import { kpiData, EXPECTED, XSS_TITLE } from './kpi-data.mjs';

// js/kpi.js is new: load it so that, until it exists, each test fails on its own with a clear reason.
const kpi = await import('../js/kpi.js').catch(e => ({ missing: e }));
const fn = name => (...args) => {
  if (typeof kpi[name] !== 'function') throw new Error(`js/kpi.js has no function ${name}${kpi.missing ? ` (${kpi.missing.code || kpi.missing.message})` : ''}`);
  return kpi[name](...args);
};
const parseRuns = fn('parseRuns'), changesFrom = fn('changesFrom'), storyKpis = fn('storyKpis'), parseResources = fn('parseResources'), summarise = fn('summarise');

const RUNS = needsFactory('scripts/run-metrics.py');
const TEMPLATES = needsFactory('templates/app/docs/resources.md', 'templates/app/docs/stories/_template.md');
const RULES = needsFactory('company/workflows.json', 'company/workflow-rules.json', 'company/org.json', 'scripts/workflows.py');
const NOW = Date.parse('2026-12-18T12:00:00Z');
const DAY = 24 * 3600e3;
const near = (actual, expected, what) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-6, `${what}: ${actual} ≠ ${expected}`);
const fixture = () => { const d = kpiData(NOW); return { ...d, runs: parseRuns(runsJsonl(d.runSpecs)).runs }; };
const byNumber = changes => n => changes.find(c => c.number === n);

// ---------- KPI-1-1 parseRuns ----------

test('KPI-1-1: parseRuns reads the lines run-metrics.py records', RUNS, () => {
  const text = runsJsonl(kpiData(NOW).runSpecs);
  const { runs, skipped } = parseRuns(text);
  assert.equal(runs.length, 6);
  assert.equal(skipped, 0);
  assert.deepEqual(runs.map(r => r.issue_number), [201, 201, 202, 203, 204, 205]);
  assert.equal(runs[0].kind, 'next-step');
  assert.equal(runs[0].slug, 'tidy-tasks');
  assert.equal(runs[0].duration_ms, 600000);
  assert.equal(runs[0].cache_read_input_tokens, 50000);
});

test('KPI-1-1: blank lines, broken lines and records of another schema are skipped and counted', RUNS, () => {
  const good = recordRun({ issue: 201, title: '[factory] Next step for tidy-tasks', ms: 60000, input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0.01 });
  const other = JSON.stringify({ ...JSON.parse(good), schema: 2 });
  const text = `\n${good}\n\n   \nnot json at all\n${good.slice(0, 40)}\n${other}\n42\n[1,2]\n{"run_id":5}\n${good}\n\n`;
  const { runs, skipped } = parseRuns(text);
  assert.equal(runs.length, 2, 'the two good lines');
  assert.equal(skipped, 6, 'not json, a cut-off line, schema 2, 42, [1,2] and a record without schema; blank lines are not counted');
  assert.deepEqual(parseRuns(''), { runs: [], skipped: 0 });
});

test('KPI-1-1: a null number stays missing, it is not read as 0', RUNS, () => {
  const { runs } = parseRuns(recordRun({ issue: 204, title: '[factory] Approve gate G1 for recipe-planner', conclusion: 'failure', noResult: true }));
  for (const f of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'duration_ms', 'cost_usd_equivalent', 'turns']) {
    assert.equal(runs[0][f], null, f);
  }
});

// ---------- KPI-1-2 changesFrom ----------

test('KPI-1-2: one change per factory-command issue; pull requests in the issue list are not changes', RUNS, () => {
  const { issues, pulls, runs } = fixture();
  const changes = changesFrom({ issues, pulls, runs });
  assert.deepEqual(changes.map(c => c.number).sort(), [201, 202, 203, 204, 205, 206, 207, 208]);
  const c = byNumber(changes)(201);
  assert.equal(c.title, '[factory] Next step for tidy-tasks');
  assert.equal(c.created, issues[0].created_at);
});

test('KPI-1-2: the pull request is the merged one whose head starts with claude/issue-<n>-, the earliest merge winning', RUNS, () => {
  const { issues, pulls, runs } = fixture();
  const get = byNumber(changesFrom({ issues, pulls, runs }));
  assert.equal(get(201).pr?.number, 301, 'not #311, merged later');
  assert.equal(get(201).merged, pulls.find(p => p.number === 301).merged_at);
  assert.equal(get(202).pr?.number, 302, 'not #312, closed without merging');
  assert.equal(get(204).pr, null, 'feature/issue-204-by-hand is not the action\'s branch');
  assert.equal(get(204).merged, null);
  assert.equal(get(203).pr, null);
  assert.ok(![201, 202, 203, 204, 205, 206, 207, 208].some(n => get(n).pr?.number === 320), 'claude/issue-2010-… belongs to #2010');
});

test('KPI-1-2: state is merged, open or abandoned (closed with no merged pull request)', RUNS, () => {
  const { issues, pulls, runs } = fixture();
  const get = byNumber(changesFrom({ issues, pulls, runs }));
  assert.deepEqual([201, 202, 203, 204, 207, 208].map(n => get(n).state), ['merged', 'merged', 'open', 'abandoned', 'merged', 'abandoned']);
  const stillOpen = issues.map(i => (i.number === 207 ? { ...i, state: 'open', closed_at: null } : i));
  assert.equal(byNumber(changesFrom({ issues: stillOpen, pulls, runs }))(207).state, 'merged', 'a merged change is merged even if its issue is still open');
});

test('KPI-1-2: hours from the issue\'s creation to the merge, or null', RUNS, () => {
  const { issues, pulls, runs } = fixture();
  const get = byNumber(changesFrom({ issues, pulls, runs }));
  near(get(201).hours, 4, '#201'); near(get(202).hours, 10, '#202'); near(get(205).hours, 48, '#205'); near(get(207).hours, 1, '#207');
  assert.equal(get(203).hours, null); assert.equal(get(204).hours, null);
});

test('KPI-1-2: runs, agent minutes, tokens (all four kinds and each kind), cost and failed runs come from the change\'s runs', RUNS, () => {
  const { issues, pulls, runs } = fixture();
  const c = byNumber(changesFrom({ issues, pulls, runs }))(201);
  assert.equal(c.runs, 2);
  near(c.agentMinutes, 12, 'agent minutes = (600000 + 120000) / 60000');
  assert.deepEqual(c.tokens, { total: 61300, input: 1100, output: 2200, cacheRead: 53000, cacheWrite: 5000 });
  near(c.cost, 0.55, 'cost');
  assert.equal(c.failedRuns, 1, 'the @claude reply run failed');
});

test('KPI-1-2: with no numbers behind them, the sums are missing (null), not 0', RUNS, () => {
  const { issues, pulls, runs } = fixture();
  const get = byNumber(changesFrom({ issues, pulls, runs }));
  const noResult = get(204);
  assert.equal(noResult.runs, 1);
  assert.equal(noResult.failedRuns, 1);
  assert.equal(noResult.agentMinutes, null);
  assert.equal(noResult.tokens.total, null);
  assert.equal(noResult.cost, null);
  const none = get(207);
  assert.equal(none.runs, 0);
  assert.equal(none.failedRuns, 0);
  assert.equal(none.agentMinutes, null);
  assert.equal(none.tokens.total, null);
  assert.equal(none.cost, null);
});

test('KPI-1-2: kind and slug come from the change\'s runs', RUNS, () => {
  // run-metrics.py finds the product in a checkout that has apps/tidy-tasks; the title alone names no product.
  const root = mkdtempSync(join(tmpdir(), 'fc-root-')); mkdirSync(join(root, 'apps', 'tidy-tasks'), { recursive: true });
  const title = '[factory] Change the setup: rename the lists in tidy-tasks';
  const runs = parseRuns(recordRun({ issue: 230, title, root, ms: 60000, input: 1, output: 1, cacheRead: 1, cacheWrite: 1, cost: 0.01 })).runs;
  assert.equal(runs[0].slug, 'tidy-tasks', 'fixture check');
  const [c] = changesFrom({ issues: [{ ...kpiData(NOW).issues[0], number: 230, title }], pulls: [], runs });
  assert.equal(c.slug, 'tidy-tasks');
  assert.equal(c.kind, 'change-the-setup');
});

test('KPI-1-2: without runs, kind and slug are parsed from the title as run-metrics.py does', RUNS, () => {
  const titles = ['[factory] Next step for tidy-tasks', '[factory] Company status report', '[factory] Approve gate G2 for recipe-planner',
    '[factory] Change the setup: add a Legal team', '[factory] /new-app tidy-tasks A shared list', '[factory] Answer Q-001 for budget-buddy',
    XSS_TITLE, '[factory] New video for how-to-share: a 20-second demo'];
  const expected = parseTitles(titles);
  const issues = titles.map((title, k) => ({ ...kpiData(NOW).issues[0], number: 240 + k, title }));
  const changes = changesFrom({ issues, pulls: [], runs: [] });
  assert.deepEqual(changes.sort((a, b) => a.number - b.number).map(c => [c.kind, c.slug ?? null]), expected);
});

// ---------- KPI-1-3 parseStory and storyKpis ----------

const story = (fields, id = 'STORY-001') => {
  let md = readFactory('templates/app/docs/stories/_template.md').replace('# STORY-NNN: _title_', `# ${id}: A story`);
  for (const [name, value] of Object.entries(fields)) {
    const line = `- **${name}:** ${value}`;
    md = new RegExp(`^- \\*\\*${name}:\\*\\*.*$`, 'm').test(md.split('<!--')[0]) ? md.replace(new RegExp(`^- \\*\\*${name}:\\*\\*.*$`, 'm'), line)
      : md.replace(/^(- \*\*Type:\*\*.*)$/m, `$1\n${line}`);
  }
  return markdown.parseStory(md, `apps/tidy-tasks/docs/stories/${id}.md`);
};

test('KPI-1-3: parseStory reads Type, Found after, Found in and Build rounds', TEMPLATES, () => {
  const s = story({ Status: 'done', Type: 'bug', 'Found after': 'STORY-003 (done)', 'Found in': 'internal-alpha', 'Build rounds': '2' }, 'STORY-007');
  assert.equal(s.id, 'STORY-007');
  assert.equal(s.status, 'done');
  assert.equal(s.type, 'bug');
  assert.equal(s.foundAfter, 'STORY-003');
  assert.equal(s.foundIn, 'internal-alpha');
  assert.equal(s.buildRounds, 2);
});

test('KPI-1-3: the template\'s placeholders count as not set', TEMPLATES, () => {
  const s = markdown.parseStory(readFactory('templates/app/docs/stories/_template.md'), 'apps/x/docs/stories/_template.md');
  assert.equal(s.type, '', '"feature | bug" is not a type');
  assert.equal(s.foundAfter, '', '"STORY-NNN (done)", inside the template\'s comment, is not a story');
  assert.equal(s.foundIn, '', '"build | release | …" is not a stage');
  assert.equal(s.buildRounds, null, '"_set by the Chief of Staff when done: 1, 2 or 3_" is not a number');
});

test('KPI-1-3: "Found after: none" is not set, and a story with no Type line has no type', TEMPLATES, () => {
  const bug = story({ Status: 'done', Type: 'Bug', 'Found after': 'none', 'Build rounds': '1' });
  assert.equal(bug.type, 'bug');
  assert.equal(bug.foundAfter, '');
  const plain = markdown.parseStory('# STORY-002: Share\n\n- **Status:** done\n- **Size:** S\n', 'STORY-002.md');
  assert.equal(plain.type, '');
  assert.equal(plain.buildRounds, null);
});

test('KPI-1-3: storyKpis gives defects after completion and first-pass yield as process.md defines them', () => {
  const stories = [
    { status: 'done', type: 'feature', foundAfter: '', buildRounds: 1 },
    { status: 'done', type: '', foundAfter: '', buildRounds: 2 }, // no Type: a feature
    { status: 'done', type: 'feature', foundAfter: '', buildRounds: null }, // done, Build rounds missing
    { status: 'ready', type: 'feature', foundAfter: '', buildRounds: null }, // not done
    { status: 'done', type: 'bug', foundAfter: 'STORY-001', buildRounds: 1 }, // a defect after completion
    { status: 'ready', type: 'bug', foundAfter: 'STORY-002', buildRounds: null }, // a defect too, whatever its status
    { status: 'done', type: 'bug', foundAfter: '', buildRounds: 3 } // a bug no done story covers: not a defect
  ];
  const k = storyKpis(stories);
  assert.equal(k.defects, 2);
  assert.equal(k.doneFeatures, 3, 'done stories that are not bugs');
  near(k.defectRate, 2 / 3, 'defect rate');
  assert.equal(k.withRounds, 4, 'done stories with a Build rounds line');
  assert.equal(k.firstPass, 2, 'of them, built in one round');
  near(k.firstPassYield, 0.5, 'first-pass yield');
  assert.equal(k.noRounds, 1, 'done stories missing Build rounds');
});

test('KPI-1-3: rates with nothing to divide by are null', () => {
  const k = storyKpis([{ status: 'ready', type: 'feature', foundAfter: '', buildRounds: null }, { status: 'draft', type: 'bug', foundAfter: 'STORY-001', buildRounds: null }]);
  assert.equal(k.doneFeatures, 0);
  assert.equal(k.defectRate, null);
  assert.equal(k.withRounds, 0);
  assert.equal(k.firstPassYield, null);
  assert.equal(k.defects, 1);
  assert.deepEqual(storyKpis([]), { defects: 0, doneFeatures: 0, defectRate: null, firstPass: 0, withRounds: 0, firstPassYield: null, noRounds: 0 });
});

test('KPI-1-3: storyKpis works on stories parsed from Factory\'s template', TEMPLATES, () => {
  const k = storyKpis([
    story({ Status: 'done', 'Build rounds': '1' }, 'STORY-001'),
    story({ Status: 'done', Type: 'feature', 'Build rounds': '2' }, 'STORY-002'),
    story({ Status: 'done', Type: 'bug', 'Found after': 'STORY-001 (done)', 'Found in': 'build', 'Build rounds': '1' }, 'STORY-003')
  ]);
  assert.deepEqual([k.defects, k.doneFeatures, k.firstPass, k.withRounds], [1, 2, 2, 3]);
});

// ---------- KPI-1-4 parseResources ----------

const ROWS = '| 2026-12-12 | Scope review skipped | 3 stories only | 12,000 | 15 |\n| 2026-12-13 | Re-plan round shrunk | Small change | 8 000 | 5 |\n' +
  '| 2026-12-14 | Market deep-dive shrunk | CLI for two users | n/a | – |\n| 2026-12-15 | Extra review round skipped | One-line fix | 1500 | 2.5 |\n';
const withRows = (text, rows) => text.replace(/(\| Date \| Step skipped or shrunk[^\n]*\n\|[-| ]+\|\n)/, `$1${rows}`);

test('KPI-1-4: the template\'s resource plan has no savings', TEMPLATES, () => {
  assert.deepEqual(parseResources(newProductFiles().get('docs/resources.md')), { tokens: 0, minutes: 0, rows: 0 });
});

test('KPI-1-4: parseResources sums the estimated savings of the Decisions table, with thousands separators', TEMPLATES, () => {
  const text = withRows(newProductFiles().get('docs/resources.md'), ROWS);
  assert.deepEqual(parseResources(text), { tokens: 21500, minutes: 22.5, rows: 4 }, '"n/a" and "–" are skipped; the row still counts');
  assert.deepEqual(parseResources(WRITTEN.resources(newProductFiles().get('docs/resources.md'))), { tokens: 12000, minutes: 15, rows: 1 });
});

test('KPI-1-4: the columns are found by their header names', () => {
  const text = '# Resource plan — x\n\n## Decisions\n| Est. minutes saved | Date | Note | Est. tokens saved |\n|---|---|---|---|\n' +
    '| 10 | 2026-12-01 | 99 tokens is not a column | 4 000 |\n| 5 | 2026-12-02 | | 1,000 |\n\n## Never skipped\nTests.\n';
  assert.deepEqual(parseResources(text), { tokens: 5000, minutes: 15, rows: 2 });
  assert.deepEqual(parseResources(''), { tokens: 0, minutes: 0, rows: 0 });
});

// ---------- KPI-1-5 summarise ----------

const changesOf = () => { const { issues, pulls, runs } = fixture(); return changesFrom({ issues, pulls, runs }); };
const since = days => new Date(NOW - days * DAY);
function expectTotals(actual, expected, what) {
  for (const [k, v] of Object.entries(expected)) {
    if (v === null) assert.equal(actual[k], null, `${what}: ${k}`);
    else near(actual[k], v, `${what}: ${k}`);
  }
}

test('KPI-1-5: the headline numbers for the last 30 days', RUNS, () => {
  expectTotals(summarise(changesOf(), { since: since(30) }), EXPECTED.d30, 'last 30 days');
});

test('KPI-1-5: the last 90 days and all time (since null)', RUNS, () => {
  expectTotals(summarise(changesOf(), { since: since(90) }), EXPECTED.d90, 'last 90 days');
  expectTotals(summarise(changesOf(), { since: null }), EXPECTED.all, 'all time');
});

test('KPI-1-5: a change created exactly at `since` counts', RUNS, () => {
  const changes = changesOf();
  const at = Date.parse(changes.find(c => c.number === 201).created);
  assert.equal(summarise(changes, { since: new Date(at) }).changes, 4, '#201 itself, and #203, #207 and #208 after it');
  assert.equal(summarise(changes, { since: new Date(at + 1000) }).changes, 3, 'one second later #201 is out');
});

test('KPI-1-5: per product, with changes that name no product in the Company row (slug null)', RUNS, () => {
  const { byProduct } = summarise(changesOf(), { since: since(30) });
  const of = slug => byProduct.find(p => p.slug === slug);
  expectTotals(of('tidy-tasks'), { changes: 2, merged: 2, hoursMedian: 2.5, tokensTotal: 61300 }, 'Tidy Tasks');
  expectTotals(of('budget-buddy'), { changes: 1, merged: 1, hoursMedian: 10, tokensTotal: 115000 }, 'Budget Buddy');
  expectTotals(of('recipe-planner'), { changes: 1, merged: 0, abandoned: 1, hoursMedian: null }, 'Recipe Planner');
  expectTotals(of(null), { changes: 2, open: 1, abandoned: 1, hoursMedian: null, tokensTotal: 10000 }, 'Company');
  assert.equal(byProduct.length, 4);
});

test('KPI-1-5: per kind of command', RUNS, () => {
  const { byKind } = summarise(changesOf(), { since: since(30) });
  const of = kind => byKind.find(k => k.kind === kind);
  expectTotals(of('next-step'), { changes: 3, runs: 3, agentMinutes: 32, tokensTotal: 176300, cost: 1.75 }, 'next-step');
  expectTotals(of('company-status-report'), { changes: 1, runs: 1, agentMinutes: 5, tokensTotal: 10000, cost: 0.1 }, 'company-status-report');
  expectTotals(of('approve-gate-g1'), { changes: 1, runs: 1, failedRuns: 1 }, 'approve-gate-g1');
  assert.ok(of('change-the-setup'), 'a kind parsed from the title of a change without runs');
});

test('KPI-1-5: medians and averages of nothing are null', () => {
  const s = summarise([], { since: null });
  for (const k of ['hoursMedian', 'hoursAverage', 'agentMinutesMedian', 'tokensMedian']) assert.equal(s[k], null, k);
  for (const k of ['changes', 'merged', 'open', 'abandoned']) assert.equal(s[k], 0, k);
  assert.deepEqual([s.byProduct, s.byKind], [[], []]);
});

// ---------- KPI-4-1 skip rules in validateWorkflows ----------

const realRules = () => ({ data: factoryJson('company/workflows.json'), rules: factoryJson('company/workflow-rules.json'), org: factoryJson('company/org.json') });
const skipErrors = errors => errors.filter(e => /never skipped/i.test(e));
const where = errors => skipErrors(errors).map(e => (/^([a-z0-9-]+ › [a-z0-9-]+)/.exec(e) || [])[1] || e).sort();
const stepWhere = (data, test) => { for (const w of data.workflows) for (const s of w.steps) if (test(s, w)) return [w, s]; return []; };

test('KPI-4-1: the real workflows.json and rules from the KPI branch pass, in the app and in workflows.py', RULES, () => {
  const { data, rules, org } = realRules();
  assert.ok(rules.skip_rules, 'fixture check: the rules have skip_rules');
  assert.deepEqual(pythonValidate(data, rules, org), [], 'fixture check: Factory accepts them');
  assert.deepEqual(model.validateWorkflows(data, rules, org), []);
});

test('KPI-4-1: a never-skipped step with a `when` condition is refused, exactly where workflows.py refuses it', RULES, () => {
  const { data, rules, org } = realRules();
  const facts = new Set(rules.skip_rules.fact_conditions.map(f => `${f.workflow} › ${f.step}`));
  const free = (s, w) => !s.when && !facts.has(`${w.id} › ${s.id}`);
  const picks = [
    stepWhere(data, (s, w) => s.kind === 'gate' && free(s, w)),
    stepWhere(data, (s, w) => s.kind === 'ceo' && free(s, w)),
    stepWhere(data, (s, w) => s.kind === 'chief' && free(s, w)),
    stepWhere(data, (s, w) => s.kind === 'workflow' && free(s, w)),
    stepWhere(data, (s, w) => s.kind === 'agents' && (s.agents || []).includes('test-engineer') && free(s, w)),
    stepWhere(data, (s, w) => s.kind === 'agents' && (s.agents || []).includes('code-reviewer') && free(s, w))
  ];
  for (const [w, s] of picks) { assert.ok(s, 'fixture check: such a step exists'); s.when = 'the project manager thinks it is not needed'; }
  const py = pythonValidate(data, rules, org);
  assert.equal(py.length, picks.length, `fixture check: workflows.py refuses each:\n${py.join('\n')}`);
  const app = model.validateWorkflows(data, rules, org);
  assert.deepEqual(where(app), picks.map(([w, s]) => `${w.id} › ${s.id}`).sort(), `the app refuses the same steps:\n${app.join('\n')}`);
  assert.equal(app.length, py.length, `no other errors:\n${app.join('\n')}`);
});

test('KPI-4-1: optional steps and listed fact conditions may keep a `when`', RULES, () => {
  const { data, rules, org } = realRules();
  const [, optional] = stepWhere(data, s => s.kind === 'agents' && !s.when && !(s.agents || []).some(a => rules.skip_rules.never_agents.includes(a)));
  optional.when = 'the resource plan keeps it';
  const fact = rules.skip_rules.fact_conditions[0];
  const step = data.workflows.find(w => w.id === fact.workflow).steps.find(s => s.id === fact.step);
  step.when = step.when || 'a fact the Chief of Staff checks';
  assert.deepEqual(pythonValidate(data, rules, org), [], 'fixture check');
  assert.deepEqual(model.validateWorkflows(data, rules, org), []);
});

test('KPI-4-1: an unknown resource steward is an error', RULES, () => {
  const { data, rules, org } = realRules();
  rules.skip_rules.steward = 'resource-wizard';
  assert.equal(pythonValidate(data, rules, org).length, 1, 'fixture check');
  const errors = model.validateWorkflows(data, rules, org);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /resource-wizard/);
});

// Changed by PE-6 (Factory PR #42): workflows.py now refuses rules without skip_rules, and so does the app.
test('KPI-4-1 / PE-6: with no skip_rules the rules are refused, as in workflows.py', RULES, () => {
  const { data, rules, org } = realRules();
  delete rules.skip_rules;
  const py = pythonValidate(data, rules, org);
  assert.deepEqual(py, ['company/workflow-rules.json: skip_rules is missing; it protects the steps that are never skipped.'], 'fixture check');
  assert.deepEqual(model.validateWorkflows(data, rules, org), py);
});

// ---------- KPI-5-3 release files ----------

test('KPI-5-3: the service worker caches a new version that includes js/kpi.js', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /const CACHE = 'factory-control-v10';/); // v10 since ACC-4-2 (the Accounting tab)
  const shell = (/const SHELL = \[([\s\S]*?)\];/.exec(sw) || [])[1] || '';
  assert.match(shell, /'(\.\/)?js\/kpi\.js'/);
});

test('KPI-5-3: the README describes the KPI screen', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /\bKPIs?\b/);
  for (const words of [/time per change/i, /tokens? per change/i, /defects? after completion/i, /factory-metrics/]) assert.match(readme, words);
});
