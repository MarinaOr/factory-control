// PE-1..PE-8: Factory Control learns skip_rules.path_exceptions (Factory PR #42). validateWorkflows in js/model.js must
// mirror Factory's scripts/workflows.py (_path_exception_errors, _skip_rule_errors) exactly: the same messages, in the
// same order. The pure tests use invented workflows; only the light path's condition text and the agent ids are
// Factory's (company process). The real-data tests compare with workflows.py itself and read Factory's company files.
//
// API contract (ASSUMPTION, for PE-7): js/model.js exports stepSkipNote(step, workflowId, skip) → null (no note) or
// { text, warn }: the note under "Only do it if…" in the step editor, and whether it is a warning. js/app.js uses it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { needsFactory, factoryJson, lightPathGeneration } from './factory-files.mjs';
import { pythonValidate } from './runs-fixture.mjs';
import * as model from '../js/model.js';

const { validateWorkflows } = model;
const LIGHT = 'the story is on the full path: scripts/story-path.py --story prints full (the story is not size S, or app source, user-visible text, or a security- or safety-relevant file changed)';
const PROTECTED_AGENTS = ['test-engineer', 'test-auditor', 'code-reviewer', 'compliance-officer', 'clinical-safety-reviewer'];
const AGENTS = [...PROTECTED_AGENTS, 'developer', 'project-manager', 'writer'];
const WHY = 'Tests, reviews and gates are never skipped.';

const org = () => ({ departments: [{ id: 'eng', name: 'Engineering', members: AGENTS.map(id => ({ id, kind: 'agent', title: id })) }] });
const exception = (over = {}) => ({ workflow: 'build-story', step: 'audit', agent: 'test-auditor', when: LIGHT, why: 'the light path', ...over });
const rules = (skip = {}) => ({
  kinds: { agents: {}, chief: {}, ceo: {}, gate: {}, workflow: {} }, groups: ['build'], max_retry_rounds: 3, never_together: [], required: [], order: [],
  skip_rules: { steward: 'project-manager', why: WHY, never_kinds: ['gate', 'ceo', 'chief', 'workflow'], never_agents: [...PROTECTED_AGENTS],
    path_exceptions: [exception()], fact_conditions: [{ workflow: 'build-story', step: 'docs', why: 'a fact' }], ...skip }
});
const data = (audit = {}) => ({ workflows: [{ id: 'build-story', name: 'Build a story', group: 'build', steps: [
  { id: 'red', name: 'Failing tests', kind: 'agents', agents: ['test-engineer'] },
  { id: 'code', name: 'Write the code', kind: 'agents', agents: ['developer'] },
  { id: 'audit', name: 'Audit the tests', kind: 'agents', agents: ['test-auditor'], when: LIGHT, ...audit },
  { id: 'docs', name: 'Update the help', kind: 'agents', agents: ['writer'], when: 'the story changes what users read' },
  { id: 'review', name: 'Review the code', kind: 'agents', agents: ['code-reviewer'] },
  { id: 'g3', name: 'Ready to merge', kind: 'gate', gate: 'G3' }
] }] });
const check = (d, r) => validateWorkflows(d, r, org());
const NEVER = id => `build-story › ${id}: this step is never skipped, so it can't have a 'when' condition (the project-manager may skip steps that have one). ${WHY}`;
const ONLY = 'build-story › audit: the light-path exception covers only test-auditor alone, with exactly the condition in skip_rules path_exceptions.';
const NOT_ALLOWED = key => `skip_rules: path exception ${key} is not allowed. Only the light path's test audit (build-story › audit, test-auditor) may be an exception (CEO decision 2026-12-25).`;
const EXACT = `skip_rules: the light path's condition must be exactly: ${LIGHT}`;

// Every case the pure tests use, for the comparison with workflows.py.
const CASES = {
  'valid exception': [data(), rules()],
  'path_exceptions is text': [data(), rules({ path_exceptions: 'build-story audit' })],
  'path_exceptions is an object': [data(), rules({ path_exceptions: exception() })],
  'another step as exception': [data(), rules({ path_exceptions: [exception(), exception({ step: 'review', agent: 'code-reviewer' })] })],
  'another agent as exception': [data(), rules({ path_exceptions: [exception({ agent: 'test-engineer' })] })],
  'an exception that is not an object': [data(), rules({ path_exceptions: ['build-story'] })],
  'another condition in the exception': [data(), rules({ path_exceptions: [exception({ when: 'the project manager thinks so' })] })],
  'a second agent on the step': [data({ agents: ['test-auditor', 'developer'] }), rules()],
  'another condition on the step': [data({ when: 'the story is big' }), rules()],
  'no condition on the step': [data({ when: '' }), rules()],
  'no path exceptions': [data(), rules({ path_exceptions: [] })],
  'no path_exceptions key': [data(), (() => { const r = rules(); delete r.skip_rules.path_exceptions; return r; })()],
  'code-reviewer unprotected': [data({ when: '' }), rules({ never_agents: PROTECTED_AGENTS.filter(a => a !== 'code-reviewer') })],
  'gate and test-auditor unprotected': [data({ when: '' }), rules({ never_kinds: ['ceo', 'chief', 'workflow'], never_agents: PROTECTED_AGENTS.filter(a => a !== 'test-auditor') })],
  'extra protection': [data(), rules({ never_agents: [...PROTECTED_AGENTS, 'writer'], fact_conditions: [{ workflow: 'build-story', step: 'docs', why: 'a fact' }] })],
  'no skip_rules': [data({ when: '' }), (() => { const r = rules(); delete r.skip_rules; return r; })()],
  'skip_rules is a list': [data({ when: '' }), { ...rules(), skip_rules: [] }],
  'fact condition on test-engineer': [data(), rules({ fact_conditions: [{ workflow: 'build-story', step: 'red', why: 'x' }] })],
  'fact condition on two every-story agents': [(() => { const d = data(); d.workflows[0].steps[0].agents = ['test-engineer', 'code-reviewer']; return d; })(),
    rules({ fact_conditions: [{ workflow: 'build-story', step: 'red', why: 'x' }] })]
};
const run = name => check(...CASES[name].map(x => structuredClone(x)));

// ---------- PE-1 ----------
test('PE-1: path_exceptions that is not a list is an error (and the step then has no exception)', () => {
  for (const name of ['path_exceptions is text', 'path_exceptions is an object']) {
    assert.deepEqual(run(name), ['skip_rules: path_exceptions must be a list.', NEVER('audit')], name);
  }
});

// ---------- PE-2 ----------
test('PE-2: an exception for any other step or agent is not allowed, with workflows.py\'s message', () => {
  assert.deepEqual(run('another step as exception'), [NOT_ALLOWED("('build-story', 'review', 'code-reviewer')")], 'the allowed one still counts');
  assert.deepEqual(run('another agent as exception'), [NOT_ALLOWED("('build-story', 'audit', 'test-engineer')"), NEVER('audit')]);
  const notObject = run('an exception that is not an object');
  assert.equal(notObject.length, 2, notObject.join('\n'));
  assert.match(notObject[0], /^skip_rules: path exception .* is not allowed\. Only the light path's test audit/);
  assert.equal(notObject[1], NEVER('audit'));
});

// ---------- PE-3 ----------
test('PE-3: the allowed exception with another condition is an error naming the exact condition', () => {
  assert.deepEqual(run('another condition in the exception'), [EXACT, NEVER('audit')]);
});

// ---------- PE-4 ----------
test('PE-4: with the valid exception, build-story › audit may keep exactly the light path\'s condition', () => {
  assert.deepEqual(run('valid exception'), []);
  assert.deepEqual(run('no condition on the step'), [], 'or no condition at all');
});

test('PE-4: the exception covers test-auditor alone, with exactly its condition; no "never skipped" error for it', () => {
  assert.deepEqual(run('a second agent on the step'), [ONLY]);
  assert.deepEqual(run('another condition on the step'), [ONLY]);
  const kind = check(data({ kind: 'chief', agents: undefined }), rules());
  assert.deepEqual(kind.filter(e => e.startsWith('build-story › audit')), [ONLY], `another kind: ${kind.join('\n')}`);
});

// ---------- PE-5 ----------
test('PE-5: without a valid exception the step still gets the "never skipped" error', () => {
  assert.deepEqual(run('no path exceptions'), [NEVER('audit')]);
  assert.deepEqual(run('no path_exceptions key'), [NEVER('audit')]);
  const other = check(data(), rules());
  assert.deepEqual(other, []);
  const d = data(); d.workflows[0].steps[4].when = LIGHT; // the light path's words on another protected step
  assert.deepEqual(check(d, rules()), [NEVER('review')]);
});

// ---------- PE-6 ----------
test('PE-6: the protected lists can\'t shrink (workflows.py MIN_NEVER_KINDS and MIN_NEVER_AGENTS)', () => {
  const msg = x => `skip_rules: '${x}' must stay protected (never_kinds or never_agents); it can't be removed.`;
  assert.deepEqual(run('code-reviewer unprotected'), [msg('code-reviewer')]);
  assert.deepEqual(run('gate and test-auditor unprotected'), [msg('gate'), msg('test-auditor')], 'one each, in sorted order');
  assert.deepEqual(run('extra protection'), [], 'they can grow');
});

test('PE-6: missing skip_rules is an error, as in workflows.py', () => {
  const missing = ['company/workflow-rules.json: skip_rules is missing; it protects the steps that are never skipped.'];
  assert.deepEqual(run('no skip_rules'), missing);
  assert.deepEqual(run('skip_rules is a list'), missing);
});

test('PE-6: a fact condition on a step with test-engineer, test-auditor or code-reviewer is an error (rule 4)', () => {
  assert.deepEqual(run('fact condition on test-engineer'), ['build-story › red: test-engineer take part in every story (rule 4), so this step can\'t be a fact condition.']);
  assert.deepEqual(run('fact condition on two every-story agents'), ['build-story › red: code-reviewer, test-engineer take part in every story (rule 4), so this step can\'t be a fact condition.']);
});

test('PE-6: the resource steward check is kept', () => {
  assert.deepEqual(check(data(), rules({ steward: 'resource-wizard' })), ["skip_rules: the resource steward 'resource-wizard' is not an agent in company/org.json."]);
});

// These cases are main-shaped (EP-3 in pathex-early.test.js): the app answers them as main's workflows.py does. A
// factory-early workflows.py (harden › audit) answers only these the same way; the others are in pathex-early.test.js.
const SAME_IN_BOTH = ['path_exceptions is text', 'path_exceptions is an object', 'no path exceptions', 'no path_exceptions key', 'no skip_rules', 'skip_rules is a list'];
test('PE-1..PE-6 (real data): the app gives exactly workflows.py\'s errors, in its order, for every case', needsFactory('scripts/workflows.py'), () => {
  const names = lightPathGeneration() === 'main' ? Object.keys(CASES) : SAME_IN_BOTH;
  for (const [name, [d, r]] of Object.entries(CASES).filter(([n]) => names.includes(n))) {
    const py = pythonValidate(structuredClone(d), structuredClone(r), org());
    assert.deepEqual(check(structuredClone(d), structuredClone(r)), py, name);
  }
});

// ---------- PE-7 ----------
const SKIP = rules().skip_rules;
const step = (over = {}) => ({ ...data().workflows[0].steps[2], ...over });
const note = (s, skip = SKIP) => {
  if (typeof model.stepSkipNote !== 'function') throw new Error('js/model.js does not export stepSkipNote()');
  return model.stepSkipNote(s, 'build-story', skip);
};
const LIGHT_NOTE = 'Skipped only on the light path: a script decides from the story\'s changes, never the project manager. Keep this condition exactly as it is.';

test('PE-7: the excepted step with its exact condition: the light-path note, not "Leave this empty"', () => {
  const n = note(step());
  assert.ok(n, 'a note');
  assert.ok(n.text.includes(LIGHT_NOTE), n.text);
  assert.doesNotMatch(n.text, /Leave this empty/);
  assert.equal(n.warn, false);
});

test('PE-7: a changed condition (or another agent) on the excepted step is warned about', () => {
  for (const s of [step({ when: 'the story is big' }), step({ when: `${LIGHT}.` }), step({ agents: ['test-auditor', 'developer'] })]) {
    const n = note(s);
    assert.ok(n && n.warn, `warned: ${JSON.stringify(s)}`);
    assert.ok(n.text.includes(LIGHT_NOTE), n.text);
  }
});

test('PE-7: other protected steps keep the "Leave this empty" warning; optional and fact steps get no warning', () => {
  const review = note({ id: 'review', name: 'Review', kind: 'agents', agents: ['code-reviewer'], when: 'sometimes' });
  assert.ok(review && review.warn);
  assert.match(review.text, /Leave this empty/);
  assert.doesNotMatch(review.text, /light path/);
  const quiet = note({ id: 'review', name: 'Review', kind: 'agents', agents: ['code-reviewer'] });
  assert.ok(quiet && !quiet.warn, 'a protected step without a condition: a plain note');
  assert.doesNotMatch(quiet.text, /Leave this empty/);
  assert.equal(note({ id: 'code', name: 'Code', kind: 'agents', agents: ['developer'], when: 'sometimes' }), null, 'optional');
  assert.equal(note({ id: 'docs', name: 'Docs', kind: 'agents', agents: ['writer'], when: 'a fact' }), null, 'a fact condition');
  assert.deepEqual(note(step(), { ...SKIP, path_exceptions: [] }).warn, true, 'without the exception, the audit is an ordinary protected step');
  assert.match(note(step(), { ...SKIP, path_exceptions: [] }).text, /Leave this empty/);
  assert.equal(note(step(), null), null, 'no skip_rules: no note');
});

test('PE-7: the step editor shows stepSkipNote\'s note', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /stepSkipNote\(/, 'js/app.js uses stepSkipNote');
  assert.doesNotMatch(app, /This step is never skipped: tests, reviews, audits, compliance, gates and your approvals/, 'the words live in one place (js/model.js)');
});

// ---------- PE-8 ----------
const REAL = ['company/workflows.json', 'company/workflow-rules.json', 'company/org.json', 'scripts/workflows.py'];
test('PE-8 (real data): Factory\'s workflows, rules and org pass (main or the fast track), in the app and in workflows.py', needsFactory(...REAL), () => {
  const d = factoryJson('company/workflows.json'), r = factoryJson('company/workflow-rules.json'), o = factoryJson('company/org.json');
  assert.ok(Array.isArray(r.skip_rules?.path_exceptions) && r.skip_rules.path_exceptions.length, 'fixture check: Factory has the path exception');
  assert.deepEqual(pythonValidate(d, r, o), [], 'fixture check: workflows.py accepts them');
  assert.deepEqual(validateWorkflows(d, r, o), []);
});

test('PE-8 (real data): changing the light path in Factory\'s files gives workflows.py\'s errors', needsFactory(...REAL), () => {
  const variants = {
    // The excepted step is the one the rules name: build-story › audit on main, harden › audit on the fast track.
    'the step\'s condition': (d, r) => { const e = r.skip_rules.path_exceptions[0]; d.workflows.find(w => w.id === e.workflow).steps.find(s => s.id === e.step).when = 'the story is big'; },
    'the exception\'s condition': (d, r) => { r.skip_rules.path_exceptions[0].when = 'the story is big'; },
    'no exception': (d, r) => { r.skip_rules.path_exceptions = []; },
    'a shrunk list': (d, r) => { r.skip_rules.never_agents = r.skip_rules.never_agents.filter(a => a !== 'test-auditor'); }
  };
  for (const [name, change] of Object.entries(variants)) {
    const d = factoryJson('company/workflows.json'), r = factoryJson('company/workflow-rules.json'), o = factoryJson('company/org.json');
    change(d, r);
    const py = pythonValidate(structuredClone(d), structuredClone(r), o);
    assert.ok(py.length, `fixture check (${name}): workflows.py refuses it`);
    assert.deepEqual(validateWorkflows(d, r, o), py, name);
  }
});
