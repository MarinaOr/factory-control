// MODE-1, MODE-2 and MODE-4-3: department modes (presets of the departments' `active` flags), what a switch stops, and
// the release files. Run on Factory main's real company/org.json, workflows.json and workflow-rules.json.
//
// Signatures chosen for these tests (the spec names the functions; the shapes and the module are decided here):
//   js/model.js
//     validateModes(data, org) → [message]  data: company/modes.json ({ modes: [...] }); [] when valid. Plain words.
//   js/modes.js (new, pure: no DOM, no network). Not js/model.js, which already exports currentMode(dept, n), the
//   department's own stage mode used on the Organisation page.
//     BUILT_IN_MODES → [{ id, name, about, departments }]  full, build, launch, in that order (used when modes.json is missing)
//     applyMode(org, mode) → a new org; never changes `org`. A listed department gets active: false when off; when on it
//       is active (a department that had no `active` key keeps none, so org.json stays as it was). Members keep their
//       own flags. `executive` is never turned off.
//     currentMode(org, modes) → the first mode that lists departments and whose listed departments all match org.json,
//       or null ("Custom"). A mode listing none is never current (MODE-5-3).
//     modeImpact(org, nextOrg, workflows, rules) → { silenced, backOn, effects }
//       workflows: workflows.json ({ workflows: [...] }); rules: workflow-rules.json
//       silenced: [{ dept, name, steps }], one per department active in org and off in nextOrg. steps: the agent steps
//         this switch silences in part or whole, each { workflow, workflowName, step, stepName, agents, whole, outcome }
//         agents: its silenced agent ids; whole: every agent of the step is silenced (in nextOrg, own flags included);
//         outcome: 'stops here' (a step in rules.required, or one where a skip_rules never_agent is off: MODE-5-1) or
//         'skipped and reported' (any other: an optional step whose never-skipped agents, if any, stay on).
//       backOn: [{ dept, name }], departments off in org and on in nextOrg.
//       effects: [line], the fixed company-wide lines of MODE-2-2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as model from '../js/model.js';
import { needsFactory, factoryJson } from './factory-files.mjs';

// js/modes.js is new: load it so that, until it exists, each test fails on its own with a clear reason.
const modes = await import('../js/modes.js').catch(e => ({ missing: e }));
const fn = name => (...args) => {
  if (typeof modes[name] !== 'function') throw new Error(`js/modes.js has no function ${name}${modes.missing ? ` (${modes.missing.code || modes.missing.message})` : ''}`);
  return modes[name](...args);
};
const applyMode = fn('applyMode'), currentMode = fn('currentMode'), modeImpact = fn('modeImpact');
const builtIn = () => {
  if (!Array.isArray(modes.BUILT_IN_MODES)) throw new Error(`js/modes.js has no BUILT_IN_MODES${modes.missing ? ` (${modes.missing.code})` : ''}`);
  return JSON.parse(JSON.stringify(modes.BUILT_IN_MODES));
};
const validateModes = (...args) => {
  if (typeof model.validateModes !== 'function') throw new Error('js/model.js has no function validateModes');
  return model.validateModes(...args);
};

const NEEDS = needsFactory('company/org.json', 'company/workflows.json', 'company/workflow-rules.json');
const real = () => ({ org: factoryJson('company/org.json'), workflows: factoryJson('company/workflows.json'), rules: factoryJson('company/workflow-rules.json') });
const mode = id => builtIn().find(m => m.id === id);
const dept = (org, id) => org.departments.find(d => d.id === id);
const on = d => d.active !== false;
const ALL = ['executive', 'product', 'marketing', 'design', 'engineering', 'quality', 'studio', 'finance', 'bizdev'];
const stepsOf = (impact, deptId) => impact.silenced.find(s => s.dept === deptId)?.steps || [];
const allSteps = impact => impact.silenced.flatMap(s => s.steps);
const find = (impact, workflow, step) => allSteps(impact).find(s => s.workflow === workflow && s.step === step);

// ---------- MODE-1-2 the built-in modes ----------

test('MODE-1-2: three built-in modes: full, build and launch', () => {
  const m = builtIn();
  assert.deepEqual(m.map(x => [x.id, x.name]), [['full', 'Full company'], ['build', 'Just build software'], ['launch', 'Launch']]);
  for (const x of m) assert.ok(String(x.about || '').trim().length > 10, `${x.id} has an about text`);
});

test('MODE-1-2: which departments each built-in mode turns on and off', () => {
  const state = m => Object.fromEntries(ALL.filter(d => d !== 'executive').map(d => [d, m.departments[d]]));
  assert.deepEqual(state(mode('full')), { product: true, marketing: true, design: true, engineering: true, quality: true, studio: true, finance: true, bizdev: true });
  assert.deepEqual(state(mode('build')), { product: true, marketing: false, design: true, engineering: true, quality: true, studio: false, finance: false, bizdev: false });
  assert.deepEqual(state(mode('launch')), { product: true, marketing: true, design: false, engineering: true, quality: true, studio: true, finance: true, bizdev: false });
  for (const x of builtIn()) assert.notEqual(x.departments.executive, false, `${x.id}: executive is never off`);
});

test('MODE-1-2: the built-in modes are valid against Factory\'s real org.json', NEEDS, () => {
  assert.deepEqual(validateModes({ modes: builtIn() }, real().org), []);
});

// ---------- MODE-1-3 validateModes ----------

test('MODE-1-3: validateModes refuses bad ids, a repeated id and a missing name, in plain words', NEEDS, () => {
  const { org } = real();
  const check = (change, words) => {
    const data = { modes: builtIn() }; change(data.modes);
    const errors = validateModes(data, org);
    assert.equal(errors.length, 1, `${words}: ${errors.join(' | ')}`);
    assert.match(errors[0], words);
    assert.doesNotMatch(errors[0], /undefined|null|\[object|TypeError/, 'plain words');
  };
  check(m => { m[1].id = 'Just Build!'; }, /Just Build!/);
  check(m => { m[2].id = 'build'; }, /\bbuild\b/);
  check(m => { m[0].name = '  '; }, /name/i);
});

test('MODE-1-3: validateModes refuses unknown departments, executive off and values that are not true or false', NEEDS, () => {
  const { org } = real();
  const errorsFor = change => { const data = { modes: builtIn() }; change(data.modes); return validateModes(data, org); };
  const legal = errorsFor(m => { m[0].departments.legal = true; });
  assert.equal(legal.length, 1, legal.join(' | ')); assert.match(legal[0], /legal/);
  const exec = errorsFor(m => { m[1].departments.executive = false; });
  assert.equal(exec.length, 1, exec.join(' | ')); assert.match(exec[0], /executive|Executive/);
  const yes = errorsFor(m => { m[2].departments.design = 'yes'; });
  assert.equal(yes.length, 1, yes.join(' | ')); assert.match(yes[0], /design|Design/);
  assert.deepEqual(errorsFor(m => { m[1].departments.executive = true; }), [], 'executive on is fine');
});

// ---------- MODE-1-4 applyMode ----------

test('MODE-1-4: applying "Just build software" turns off marketing, studio, finance and bizdev, and nothing else', NEEDS, () => {
  const { org } = real(), before = JSON.parse(JSON.stringify(org));
  const next = applyMode(org, mode('build'));
  assert.deepEqual(org, before, 'the org passed in is not changed');
  for (const id of ['marketing', 'studio', 'finance', 'bizdev']) assert.equal(dept(next, id).active, false, id);
  for (const d of before.departments.filter(x => !['marketing', 'studio', 'finance', 'bizdev'].includes(x.id))) {
    assert.deepEqual(dept(next, d.id), d, `${d.id} is as it was`);
  }
  assert.deepEqual(next.departments.map(d => d.members), before.departments.map(d => d.members), 'members keep their own flags');
});

test('MODE-1-4: a mode turns departments back on, keeps an agent silenced on its own, and leaves unlisted ones alone', NEEDS, () => {
  const { org } = real();
  for (const id of ['marketing', 'design']) dept(org, id).active = false;
  dept(org, 'product').members.find(m => m.id === 'project-manager').active = false;
  const next = applyMode(org, { id: 'some', name: 'Some', about: '', departments: { marketing: true, product: true } });
  assert.ok(on(dept(next, 'marketing')), 'marketing is back on');
  assert.equal(dept(next, 'design').active, false, 'design is not listed: it keeps its state');
  assert.equal(dept(next, 'product').members.find(m => m.id === 'project-manager').active, false, 'the project manager stays silenced');
});

test('MODE-1-4: executive is never turned off', NEEDS, () => {
  const next = applyMode(real().org, { id: 'odd', name: 'Odd', about: '', departments: { executive: false, product: false } });
  assert.ok(on(dept(next, 'executive')));
  assert.equal(dept(next, 'product').active, false);
});

// ---------- MODE-1-5 currentMode ----------

test('MODE-1-5: currentMode finds the mode org.json matches, or null for Custom', NEEDS, () => {
  const { org } = real(), all = builtIn();
  assert.ok(ALL.every(id => on(dept(org, id))), 'fixture check: every department is on in Factory main');
  assert.equal(currentMode(org, all)?.id, 'full');
  assert.equal(currentMode(applyMode(org, mode('build')), all)?.id, 'build');
  assert.equal(currentMode(applyMode(org, mode('launch')), all)?.id, 'launch');
  const custom = applyMode(org, mode('build')); dept(custom, 'design').active = false;
  assert.equal(currentMode(custom, all), null);
  const memberOff = applyMode(org, mode('build')); dept(memberOff, 'engineering').members[0].active = false;
  assert.equal(currentMode(memberOff, all)?.id, 'build', 'only departments count, not members');
});

// ---------- MODE-2 modeImpact ----------

test('MODE-2-1 / MODE-4-1: "Just build software" skips Discover\'s market analysis and pricing, and the whole studio', NEEDS, () => {
  const { org, workflows, rules } = real();
  const impact = modeImpact(org, applyMode(org, mode('build')), workflows, rules);
  assert.deepEqual(impact.silenced.map(s => s.dept).sort(), ['bizdev', 'finance', 'marketing', 'studio']);
  const draft = find(impact, 'discover', 'draft');
  assert.ok(draft, `Discover's draft step is listed: ${JSON.stringify(allSteps(impact).map(s => `${s.workflow}/${s.step}`))}`);
  assert.deepEqual([...draft.agents].sort(), ['market-analyst', 'pricing-strategist']);
  assert.equal(draft.whole, false, 'the product owner still drafts the PRD');
  assert.equal(draft.outcome, 'skipped and reported');
  assert.equal(draft.workflowName, 'Discover');
  assert.equal(draft.stepName, 'Draft the PRD and market view');
  for (const id of ['brief', 'script', 'storyboard', 'production', 'review']) {
    const s = find(impact, 'video', id);
    assert.ok(s && s.whole && s.outcome === 'skipped and reported', `video › ${id}`);
  }
  assert.ok(stepsOf(impact, 'studio').some(s => s.workflow === 'video' && s.step === 'brief'), 'listed under Media Studio');
});

test('MODE-2-1 / MODE-4-1: "Just build software" names the KPI review\'s proposals step in plain words', NEEDS, () => {
  const { org, workflows, rules } = real();
  const impact = modeImpact(org, applyMode(org, mode('build')), workflows, rules);
  const propose = find(impact, 'kpi-review', 'propose');
  assert.ok(propose, 'kpi-review › propose is listed');
  assert.deepEqual([propose.workflowName, propose.stepName, propose.whole], ['Monthly KPI review', 'Propose fixes', true]);
  assert.ok(stepsOf(impact, 'bizdev').includes(propose), 'under Business Growth & Development');
  assert.ok(!allSteps(impact).some(s => s.outcome === 'stops here'), 'nothing protected is silenced: quality and engineering stay on');
  assert.ok(!allSteps(impact).some(s => s.workflow === 'build-story'), 'the build loop is untouched');
});

test('MODE-2-1: with Quality & Compliance off, the protected build steps stop', NEEDS, () => {
  const { org, workflows, rules } = real();
  const next = applyMode(org, { id: 'no-qa', name: 'No QA', about: '', departments: { quality: false } });
  const impact = modeImpact(org, next, workflows, rules);
  // The test audit and the code review: in build-story on Factory main, in the hardening batch since the fast track.
  const checks = workflows.workflows.some(w => w.id === 'harden') ? 'harden' : 'build-story';
  for (const [wf, id] of [['build-story', 'red'], [checks, 'audit'], [checks, 'review']]) {
    const s = find(impact, wf, id);
    assert.ok(s, `${wf} › ${id} is listed`);
    assert.equal(s.outcome, 'stops here', `${wf} › ${id} is required (rules.required) or never skipped (skip_rules)`);
  }
  assert.ok(!find(impact, 'build-story', 'green'), 'the developer still writes code: green is not silenced');
});

test('MODE-2-1: a step silenced by a member flag plus the switch counts as whole', NEEDS, () => {
  const { org, workflows, rules } = real();
  // Discover's draft: the product owner silenced on their own, then Marketing off: nobody is left on the step.
  dept(org, 'product').members.find(m => m.id === 'product-owner').active = false;
  const impact = modeImpact(org, applyMode(org, { id: 'x', name: 'X', about: '', departments: { marketing: false } }), workflows, rules);
  const draft = find(impact, 'discover', 'draft');
  assert.ok(draft, 'listed');
  assert.equal(draft.whole, true);
});

test('MODE-2-2: the company-wide effects of "Just build software"', NEEDS, () => {
  const { org, workflows, rules } = real();
  const { effects } = modeImpact(org, applyMode(org, mode('build')), workflows, rules);
  for (const line of ['No cost notes: anything that costs money waits for you without one (rule 10)', 'The monthly KPI review stops before its proposals',
    'Ask Claude changes that need a design stop and tell you', 'Videos pause']) {
    assert.ok(effects.includes(line), `"${line}" in:\n${effects.join('\n')}`);
  }
  assert.ok(!effects.some(l => /^Building stops/.test(l)), 'quality stays on');
});

test('MODE-2-2: quality off stops building; the org designer silenced alone stops the KPI review', NEEDS, () => {
  const { org, workflows, rules } = real();
  const qa = modeImpact(org, applyMode(org, { id: 'q', name: 'Q', about: '', departments: { quality: false } }), workflows, rules).effects;
  assert.deepEqual(qa, ["Building stops: tests, test audits and code review can't run"]);
  const next = JSON.parse(JSON.stringify(org));
  dept(next, 'bizdev').members.find(m => m.id === 'org-designer').active = false;
  const od = modeImpact(org, next, workflows, rules).effects;
  assert.ok(od.includes('The monthly KPI review stops before its proposals'), od.join('\n'));
  assert.ok(od.includes('Ask Claude changes that need a design stop and tell you'), od.join('\n'));
  assert.deepEqual(modeImpact(org, JSON.parse(JSON.stringify(org)), workflows, rules), { silenced: [], backOn: [], effects: [] }, 'no change, no impact');
});

test('MODE-2-3: departments that come back on are listed as back on', NEEDS, () => {
  const { org, workflows, rules } = real();
  const built = applyMode(org, mode('build'));
  const impact = modeImpact(built, applyMode(built, mode('launch')), workflows, rules);
  assert.deepEqual(impact.backOn.map(d => d.dept).sort(), ['finance', 'marketing', 'studio']);
  assert.ok(impact.backOn.every(d => typeof d.name === 'string' && d.name.length), 'with their names');
  assert.deepEqual(impact.silenced.map(s => s.dept), ['design'], 'launch turns design off');
});

// ---------- MODE-4-3 release files ----------

test('MODE-4-3: the service worker caches version v10 (ACC-4-2), with every module in js/', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /const CACHE = 'factory-control-v10';/);
  const shell = (/const SHELL = \[([\s\S]*?)\];/.exec(sw) || [])[1] || '';
  for (const f of readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js'))) {
    assert.match(shell, new RegExp(`'(\\./)?js/${f.replace('.', '\\.')}'`), `js/${f} is in SHELL`);
  }
  assert.match(shell, /'(\.\/)?js\/modes\.js'/, 'js/modes.js is in SHELL');
});

test('MODE-4-3: the README describes department modes', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /\bmodes?\b/i);
  assert.match(readme, /Just build software/);
  assert.match(readme, /company\/modes\.json/);
});

// ---------- MODE-5 review round 2 ----------

test('MODE-5-1: with Quality & Compliance off, every step that needs a never-skipped agent stops, even with others still on it', NEEDS, () => {
  const { org, workflows, rules } = real();
  const impact = modeImpact(org, applyMode(org, { id: 'no-qa', name: 'No QA', about: '', departments: { quality: false } }), workflows, rules);
  const evidence = find(impact, 'readiness', 'evidence');
  assert.ok(evidence, 'readiness › evidence is listed');
  assert.equal(evidence.whole, false, 'fixture check: the product owner and others are still on it');
  assert.equal(evidence.outcome, 'stops here', 'the test audit, code review and compliance evidence are never skipped');
  for (const [w, s] of [['release', 'groundwork'], ['internal-alpha', 'prepare'], ['release', 'audits'], ['design', 'compliance']]) {
    const x = find(impact, w, s);
    assert.ok(x, `${w} › ${s} is listed`);
    assert.equal(x.outcome, 'stops here', `${w} › ${s}: the compliance officer, test auditor or code reviewer is off`);
  }
  assert.ok(allSteps(impact).every(s => s.outcome === 'stops here'), `every step quality takes part in stops: ${allSteps(impact).filter(s => s.outcome !== 'stops here').map(s => `${s.workflow} › ${s.step}`).join(', ')}`);
});

test('MODE-5-1: a never-skipped agent still on keeps the step "skipped and reported" for the others', NEEDS, () => {
  const { org, workflows, rules } = real();
  const impact = modeImpact(org, applyMode(org, { id: 'm', name: 'M', about: '', departments: { marketing: false } }), workflows, rules);
  for (const [w, s] of [['release', 'groundwork'], ['internal-alpha', 'prepare'], ['readiness', 'evidence']]) {
    const x = find(impact, w, s);
    assert.ok(x, `${w} › ${s} is listed (the market analyst is off)`);
    assert.equal(x.outcome, 'skipped and reported', `${w} › ${s}: the compliance officer is still on`);
  }
});

test('MODE-5-1: a required step stops when any of its agents is off', () => {
  const org = { departments: [{ id: 'executive', name: 'Executive', members: [] },
    { id: 'a', name: 'A', members: [{ id: 'one', kind: 'agent' }] }, { id: 'b', name: 'B', members: [{ id: 'two', kind: 'agent' }] }] };
  const workflows = { workflows: [{ id: 'w', name: 'Work', steps: [{ id: 'must', name: 'Must happen', kind: 'agents', agents: ['one', 'two'] },
    { id: 'may', name: 'May happen', kind: 'agents', agents: ['one', 'two'] }] }] };
  const rules = { required: [{ workflow: 'w', step: 'must', kind: 'agents' }], skip_rules: { never_agents: [] } };
  const impact = modeImpact(org, applyMode(org, { id: 'x', name: 'X', about: '', departments: { a: false } }), workflows, rules);
  assert.deepEqual([find(impact, 'w', 'must')?.outcome, find(impact, 'w', 'must')?.whole], ['stops here', false]);
  assert.equal(find(impact, 'w', 'may')?.outcome, 'skipped and reported');
});

test('MODE-5-3: a mode that lists no departments is never the current mode', NEEDS, () => {
  const { org } = real();
  const empty = { id: 'empty', name: 'Empty', about: '', departments: {} };
  assert.equal(currentMode(org, [empty]), null, 'Custom, not "Empty"');
  assert.equal(currentMode(org, [empty, ...builtIn()])?.id, 'full', 'the next mode that matches');
  assert.equal(currentMode(applyMode(org, mode('build')), [{ ...empty, departments: undefined }, ...builtIn()])?.id, 'build');
});
