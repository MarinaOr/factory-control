// EP-1..EP-8: Factory Control accepts the early-preview (fast track) workflow rules as well as main's, during the
// change-over (Chief of Staff request, CEO decision 2026-12-31). Factory's company/early-preview branch moves the test
// audit from build-story into a new "harden" workflow and rekeys the light path's exception in scripts/workflows.py:
//   main:  ALLOWED_PATH_EXCEPTIONS = {("build-story", "audit", "test-auditor"): <story condition>}
//   early: ALLOWED_PATH_EXCEPTIONS = {("harden", "audit", "test-auditor"): <batch condition>}
// and the "not allowed" message names (harden › audit, test-auditor) and "CEO decisions 2026-12-25 and 2026-12-31".
// Everything else in workflows.py is unchanged; the early files add order and required rules (privacy before the
// preview, the harden steps), which the app's generic checks already mirror.
//
// Acceptance criteria (written for this change):
//   EP-1 Files shaped like factory-early's (a fast-track build-story and a harden workflow, the rekeyed exception) pass.
//   EP-2 Files shaped like Factory main's still pass, with main's messages unchanged (pathex.test.js PE-1..PE-8).
//   EP-3 Which workflows.py the app mirrors is read from company/workflow-rules.json (ASSUMPTION; ask the test engineer
//        before changing it): when skip_rules.path_exceptions is a list holding an object whose workflow is "harden",
//        the app gives factory-early's errors; otherwise main's. The rules file only changes in a pull request together
//        with workflows.py, so it says which workflows.py is in force.
//   EP-4 With early rules, a wrong key, a second exception or the wrong condition fails with early's exact messages.
//   EP-5 Mixed files (one side's workflows, the other side's exception) fail with the messages of the workflows.py
//        that the rules file names (EP-3).
//   EP-6 The early order and required rules (privacy before the preview, the harden steps) give workflows.py's messages.
//   EP-7 stepSkipNote: harden › audit gets the light-path note under early rules; build-story › audit gets the
//        "Leave this empty" warning there.
//   EP-9 run_args (factory-early review R-2): a required rule's run_args must appear in every command of the step that
//        runs one of the rule's scripts: the release and readiness full-run steps pass --app <slug> to
//        scripts/ci-full-run.py. "<where>: `<cmd>` must pass <arg>. <why>", after the rule's "must run" errors.
//        Main's rules have no run_args, so main-shaped files are not checked for it.
//   EP-8 (real data) Every case below of the same generation as FACTORY_DIR's scripts/workflows.py gives exactly its
//        errors; Factory's real company files pass (PE-8 in pathex.test.js).
//
// The fixtures are invented structure: no product names. Only the conditions, agent ids and step ids are Factory's
// (company process, public in the app's mirror).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsFactory, lightPathGeneration } from './factory-files.mjs';
import { pythonValidate } from './runs-fixture.mjs';
import * as model from '../js/model.js';

const { validateWorkflows } = model;
const MAIN_WHEN = 'the story is on the full path: scripts/story-path.py --story prints full (the story is not size S, or app source, user-visible text, or a security- or safety-relevant file changed)';
const EARLY_WHEN = 'a story in the batch is on the full path: scripts/story-path.py --story prints full for it (the story is not size S, or app source, user-visible text, or a security- or safety-relevant file changed); the audit covers each such story';
const PROTECTED_AGENTS = ['test-engineer', 'test-auditor', 'code-reviewer', 'compliance-officer', 'clinical-safety-reviewer'];
const AGENTS = [...PROTECTED_AGENTS, 'developer', 'project-manager', 'ux-designer', 'writer'];
const WHY = 'Tests, reviews and gates are never skipped.';

const org = () => ({ departments: [{ id: 'eng', name: 'Engineering', members: AGENTS.map(id => ({ id, kind: 'agent', title: id })) }] });
const mainException = (over = {}) => ({ workflow: 'build-story', step: 'audit', agent: 'test-auditor', when: MAIN_WHEN, why: 'the light path', ...over });
const earlyException = (over = {}) => ({ workflow: 'harden', step: 'audit', agent: 'test-auditor', when: EARLY_WHEN, why: 'the light path, in the batch', ...over });
const skipRules = (path_exceptions, facts, over = {}) => ({
  steward: 'project-manager', why: WHY, never_kinds: ['gate', 'ceo', 'chief', 'workflow'], never_agents: [...PROTECTED_AGENTS],
  path_exceptions, fact_conditions: facts, ...over
});
const KINDS = { agents: {}, chief: {}, ceo: {}, gate: {}, workflow: {} };

// ---------- Main's shape (as in pathex.test.js) ----------
const mainRules = (skip = {}) => ({
  kinds: KINDS, groups: ['build'], max_retry_rounds: 3, never_together: [], required: [], order: [],
  skip_rules: skipRules([mainException()], [{ workflow: 'build-story', step: 'docs', why: 'a fact' }], skip)
});
const mainData = (audit = {}) => ({ workflows: [{ id: 'build-story', name: 'Build a story', group: 'build', steps: [
  { id: 'red', name: 'Failing tests', kind: 'agents', agents: ['test-engineer'] },
  { id: 'code', name: 'Write the code', kind: 'agents', agents: ['developer'] },
  { id: 'audit', name: 'Audit the tests', kind: 'agents', agents: ['test-auditor'], when: MAIN_WHEN, ...audit },
  { id: 'docs', name: 'Update the help', kind: 'agents', agents: ['writer'], when: 'the story changes what users read' },
  { id: 'review', name: 'Review the code', kind: 'agents', agents: ['code-reviewer'] },
  { id: 'g3', name: 'Ready to merge', kind: 'gate', gate: 'G3' }
] }] });

// ---------- factory-early's shape: the fast track and the hardening batch ----------
const W = { tests: 'Tests first.', green: 'Code against tests it did not write.', checks: 'The preview gate per story.',
  privacy: 'Privacy before the preview.', preview: 'Previewed after the gate and the reviews.', audit: 'An independent test audit.',
  review: 'An independent review, at most 3 rounds.', gate: 'The Done gate.', safety: 'A clinical-safety review for high-risk stories.',
  o1: 'Tests before code; the gate and the safety review before the preview.', o2: 'The privacy review reads the gated code.',
  o3: 'The screen is specified before its tests.', o4: 'Checks over the batch, then the Done gate.',
  g3run: 'G3 needs a full CI run of this app.', g4run: 'G4 and G5 need a full CI run of this app.' };
const earlyRules = (skip = {}) => ({
  kinds: KINDS, groups: ['build'], max_retry_rounds: 3,
  never_together: [{ agents: ['test-engineer', 'developer'], why: 'Separation of duties.' }],
  required: [
    { workflow: 'build-story', step: 'red', kind: 'agents', agents: ['test-engineer'], why: W.tests },
    { workflow: 'build-story', step: 'green', kind: 'agents', agents: ['developer'], why: W.green },
    { workflow: 'build-story', step: 'checks', kind: 'chief', run: ['scripts/check-test-tamper.sh', 'scripts/gate.sh apps/<slug> --preview', 'scripts/check-traceability.py'], why: W.checks },
    { workflow: 'build-story', step: 'privacy', kind: 'agents', agents: ['compliance-officer'], why: W.privacy },
    { workflow: 'build-story', step: 'preview', kind: 'chief', why: W.preview },
    { workflow: 'harden', step: 'audit', kind: 'agents', agents: ['test-auditor'], why: W.audit },
    { workflow: 'harden', step: 'review', kind: 'agents', agents: ['code-reviewer'], loop_max: 3, why: W.review },
    { workflow: 'harden', step: 'gate', kind: 'chief', run: ['scripts/check-test-tamper.sh', 'scripts/gate.sh apps/<slug> --done', 'scripts/check-traceability.py'], why: W.gate },
    { workflow: 'build-story', step: 'safety', kind: 'agents', agents: ['clinical-safety-reviewer'], why: W.safety },
    { workflow: 'release', step: 'full-run', kind: 'chief', run: ['scripts/ci-full-run.py'], run_args: ['--app <slug>'], why: W.g3run },
    { workflow: 'readiness', step: 'full-run', kind: 'chief', run: ['scripts/ci-full-run.py'], run_args: ['--app <slug>'], why: W.g4run }
  ],
  order: [
    { workflow: 'build-story', steps: ['red', 'green', 'checks', 'safety', 'preview'], why: W.o1 },
    { workflow: 'build-story', steps: ['checks', 'privacy', 'preview'], why: W.o2 },
    { workflow: 'build-story', steps: ['ux-spec', 'red', 'green', 'privacy', 'preview'], why: W.o3 },
    { workflow: 'harden', steps: ['collect', 'fix', 'audit', 'review', 'ux-check', 'gate', 'done'], why: W.o4 }
  ],
  skip_rules: skipRules([earlyException()], [{ workflow: 'build-story', step: 'privacy', why: 'a fact' }, { workflow: 'build-story', step: 'safety', why: 'a fact' }], skip)
});
// The release and readiness workflows with their full-run steps; app: what follows the commit in the command.
const fullRuns = app => [
  { id: 'release', name: 'Internal release', group: 'build', steps: [
    { id: 'full-run', name: 'Full CI run', kind: 'chief', run: [`python3 scripts/ci-full-run.py check <release PR head sha>${app}`] },
    { id: 'g3', name: 'Ready for the alpha', kind: 'gate', gate: 'G3' }
  ] },
  { id: 'readiness', name: 'Readiness review', group: 'build', steps: [
    { id: 'full-run', name: 'Full CI run', kind: 'chief', run: [`python3 scripts/ci-full-run.py check <sha under review>${app}`] },
    { id: 'g4', name: 'Ready for testers', kind: 'gate', gate: 'G4' }
  ] }
];
const earlyData = (audit = {}) => ({ workflows: [
  { id: 'build-story', name: 'Build one story (fast track)', group: 'build', steps: [
    { id: 'ux-spec', name: 'Specify the screen', kind: 'agents', agents: ['ux-designer'], when: 'a named screen has no spec yet' },
    { id: 'red', name: 'Failing tests', kind: 'agents', agents: ['test-engineer'] },
    { id: 'green', name: 'Make them pass', kind: 'agents', agents: ['developer'] },
    { id: 'checks', name: 'Preview gate', kind: 'chief', run: ['scripts/check-test-tamper.sh <baseline> apps/<slug>', 'scripts/gate.sh apps/<slug> --preview --story <STORY>', 'python3 scripts/check-traceability.py apps/<slug> --story <STORY>'] },
    { id: 'safety', name: 'Clinical-safety review', kind: 'agents', agents: ['clinical-safety-reviewer'], when: 'the story is high risk', loop: { back_to: 'green', when: 'changes are asked', max: 3 } },
    { id: 'privacy', name: 'Privacy review', kind: 'agents', agents: ['compliance-officer'], when: 'the story changes personal data', loop: { back_to: 'green', when: 'changes are asked', max: 3 } },
    { id: 'preview', name: 'Previewed', kind: 'chief' }
  ] },
  { id: 'harden', name: 'Hardening batch', group: 'build', steps: [
    { id: 'collect', name: 'Collect the batch', kind: 'chief', run: ['python3 scripts/preview.py batch apps/<slug>'] },
    { id: 'fix', name: 'Fix', kind: 'agents', agents: ['developer'], when: 'a check asked for changes' },
    { id: 'audit', name: 'Audit the tests', kind: 'agents', agents: ['test-auditor'], when: EARLY_WHEN, ...audit },
    { id: 'review', name: 'Review the code', kind: 'agents', agents: ['code-reviewer'], loop: { back_to: 'fix', when: 'changes are asked', max: 3 } },
    { id: 'ux-check', name: 'UX check', kind: 'agents', agents: ['ux-designer'], alongside_previous: true, when: 'a story in the batch is a UI story' },
    { id: 'gate', name: 'Done gate', kind: 'chief', run: ['scripts/check-test-tamper.sh <baseline> apps/<slug>', 'scripts/gate.sh apps/<slug> --done --story <STORY>', 'python3 scripts/check-traceability.py apps/<slug> --all --write'] },
    { id: 'done', name: 'Done', kind: 'chief' }
  ] },
  ...fullRuns(' --app <slug>')
] });
const stepOf = (d, wid, sid) => d.workflows.find(w => w.id === wid).steps.find(s => s.id === sid);
const edit = (d, fn) => { fn(d); return d; };

// ---------- The messages ----------
const NEVER = (wid, sid) => `${wid} › ${sid}: this step is never skipped, so it can't have a 'when' condition (the project-manager may skip steps that have one). ${WHY}`;
const ONLY = wid => `${wid} › audit: the light-path exception covers only test-auditor alone, with exactly the condition in skip_rules path_exceptions.`;
const EARLY_NOT_ALLOWED = key => `skip_rules: path exception ${key} is not allowed. Only the light path's test audit (harden › audit, test-auditor) may be an exception (CEO decisions 2026-12-25 and 2026-12-31).`;
const EARLY_EXACT = `skip_rules: the light path's condition must be exactly: ${EARLY_WHEN}`;
const MAIN_EXACT = `skip_rules: the light path's condition must be exactly: ${MAIN_WHEN}`;

// Every case, with the generation of workflows.py it is checked against (EP-3: read from the rules), for EP-8.
const CASES = {
  'early files': ['early', earlyData(), earlyRules()],
  'main files': ['main', mainData(), mainRules()],
  'early: the rekeyed key with main\'s condition': ['early', earlyData(), earlyRules({ path_exceptions: [earlyException({ when: MAIN_WHEN })] })],
  'early: the old key beside the new one': ['early', earlyData(), earlyRules({ path_exceptions: [earlyException(), mainException()] })],
  'early: harden › review as a second exception': ['early', edit(earlyData(), d => { stepOf(d, 'harden', 'review').when = EARLY_WHEN; }),
    earlyRules({ path_exceptions: [earlyException(), earlyException({ step: 'review', agent: 'code-reviewer' })] })],
  'early: harden › audit for another agent': ['early', earlyData(), earlyRules({ path_exceptions: [earlyException({ agent: 'code-reviewer' })] })],
  'early: a second agent on the audit': ['early', earlyData({ agents: ['test-auditor', 'code-reviewer'] }), earlyRules()],
  'early: main\'s condition on the audit step': ['early', earlyData({ when: MAIN_WHEN }), earlyRules()],
  'early: a widened condition in both': ['early', earlyData({ when: `${EARLY_WHEN}, or the project-manager thinks so` }),
    earlyRules({ path_exceptions: [earlyException({ when: `${EARLY_WHEN}, or the project-manager thinks so` })] })],
  'early: an audit step back in build-story': ['early', edit(earlyData(), d => {
    d.workflows[0].steps.splice(4, 0, { id: 'audit', name: 'Audit the tests', kind: 'agents', agents: ['test-auditor'], when: MAIN_WHEN });
  }), earlyRules()],
  'main: the old key with the batch condition': ['main', mainData(), mainRules({ path_exceptions: [mainException({ when: EARLY_WHEN })] })],
  'main: the batch condition on the audit step': ['main', mainData({ when: EARLY_WHEN }), mainRules()],
  'main workflows, a harden-keyed exception for another agent': ['early', mainData(), mainRules({ path_exceptions: [mainException(), earlyException({ agent: 'code-reviewer' })] })],
  'mixed: main workflows, the rekeyed exception': ['early', mainData(), mainRules({ path_exceptions: [earlyException()] })],
  'mixed: early workflows, main\'s exception': ['main', earlyData(), earlyRules({ path_exceptions: [mainException()] })],
  'mixed: both exceptions with main workflows': ['early', mainData(), mainRules({ path_exceptions: [mainException(), earlyException()] })],
  'early: no exception': ['both', earlyData(), earlyRules({ path_exceptions: [] })],
  'early: privacy after the preview': ['early', edit(earlyData(), d => {
    const steps = d.workflows[0].steps; steps.push(steps.splice(steps.findIndex(s => s.id === 'privacy'), 1)[0]);
  }), earlyRules()],
  'early: the preview before the gate': ['early', edit(earlyData(), d => {
    const steps = d.workflows[0].steps; steps.splice(3, 0, steps.pop());
  }), earlyRules()],
  'early: the review lost its retry loop': ['early', edit(earlyData(), d => { delete stepOf(d, 'harden', 'review').loop; }), earlyRules()],
  'early: the preview gate without --preview': ['early', edit(earlyData(), d => { stepOf(d, 'build-story', 'checks').run[1] = 'scripts/gate.sh apps/<slug> --done --story <STORY>'; }), earlyRules()],
  'early: no harden workflow': ['early', edit(earlyData(), d => { d.workflows = d.workflows.filter(w => w.id !== 'harden'); }), earlyRules()],
  'early: full runs without --app': ['early', edit(earlyData(), d => {
    for (const wid of ['release', 'readiness']) { const s = stepOf(d, wid, 'full-run'); s.run = s.run.map(c => c.replace(' --app <slug>', '')); }
  }), earlyRules()],
  'early: a full run for another app': ['early', edit(earlyData(), d => {
    const s = stepOf(d, 'release', 'full-run'); s.run = s.run.map(c => c.replace(' --app <slug>', ' --app other-app'));
  }), earlyRules()],
  'early: --app before the commit, and a second command': ['early', edit(earlyData(), d => {
    stepOf(d, 'release', 'full-run').run = ['python3 scripts/ci-full-run.py check --app <slug> <release PR head sha>', 'echo the run is recorded'];
  }), earlyRules()],
  'early: two full-run commands, one without --app': ['early', edit(earlyData(), d => {
    stepOf(d, 'readiness', 'full-run').run.push('python3 scripts/ci-full-run.py check <sha under review> --all');
  }), earlyRules()],
  'early: no full-run script at all': ['early', edit(earlyData(), d => { stepOf(d, 'release', 'full-run').run = ['scripts/gate.sh apps/<slug> --done']; }), earlyRules()],
  'main: a full run without --app (no run_args rule)': ['main', edit(mainData(), d => { d.workflows.push(...fullRuns('')); }),
    edit(mainRules(), r => { r.required.push({ workflow: 'release', step: 'full-run', kind: 'chief', run: ['scripts/ci-full-run.py'], why: W.g3run }); })]
};
const run = name => validateWorkflows(structuredClone(CASES[name][1]), structuredClone(CASES[name][2]), org());

// ---------- EP-1 ----------
test('EP-1: workflows and rules shaped like factory-early\'s pass (harden › audit with the batch condition)', () => {
  assert.deepEqual(run('early files'), []);
});

test('EP-1: the early files without the exception get only the "never skipped" error for harden › audit', () => {
  assert.deepEqual(run('early: no exception'), [NEVER('harden', 'audit')]);
});

// ---------- EP-2 ----------
test('EP-2: workflows and rules shaped like Factory main\'s still pass (build-story › audit with the story condition)', () => {
  assert.deepEqual(run('main files'), []);
});

test('EP-2: main-shaped rules keep main\'s messages', () => {
  assert.deepEqual(run('main: the old key with the batch condition'), [MAIN_EXACT, NEVER('build-story', 'audit')]);
  assert.deepEqual(run('main: the batch condition on the audit step'), [ONLY('build-story')]);
});

// ---------- EP-3 ----------
test('EP-3: an exception keyed on the harden workflow switches to factory-early\'s rules, even with main\'s workflows', () => {
  assert.deepEqual(run('main workflows, a harden-keyed exception for another agent'),
    [EARLY_NOT_ALLOWED("('build-story', 'audit', 'test-auditor')"), EARLY_NOT_ALLOWED("('harden', 'audit', 'code-reviewer')"), NEVER('build-story', 'audit')]);
});

// ---------- EP-4 ----------
test('EP-4: the rekeyed key with main\'s condition names the batch condition', () => {
  assert.deepEqual(run('early: the rekeyed key with main\'s condition'), [EARLY_EXACT, NEVER('harden', 'audit')]);
});

test('EP-4: under early rules, the old build-story key is not allowed (and the rekeyed one still counts)', () => {
  assert.deepEqual(run('early: the old key beside the new one'), [EARLY_NOT_ALLOWED("('build-story', 'audit', 'test-auditor')")]);
});

test('EP-4: no second exception and no other agent, with early\'s message', () => {
  assert.deepEqual(run('early: harden › review as a second exception'),
    [EARLY_NOT_ALLOWED("('harden', 'review', 'code-reviewer')"), NEVER('harden', 'review')]);
  assert.deepEqual(run('early: harden › audit for another agent'),
    [EARLY_NOT_ALLOWED("('harden', 'audit', 'code-reviewer')"), NEVER('harden', 'audit')]);
});

test('EP-4: the rekeyed exception covers test-auditor alone, with exactly the batch condition', () => {
  assert.deepEqual(run('early: a second agent on the audit'), [ONLY('harden')]);
  assert.deepEqual(run('early: main\'s condition on the audit step'), [ONLY('harden')]);
  assert.deepEqual(run('early: a widened condition in both'), [EARLY_EXACT, NEVER('harden', 'audit')]);
});

test('EP-4: under early rules, a conditional audit back in build-story is never skipped', () => {
  assert.deepEqual(run('early: an audit step back in build-story'), [NEVER('build-story', 'audit')]);
});

// ---------- EP-5 ----------
test('EP-5: mixed files fail with the messages of the workflows.py the rules name', () => {
  assert.deepEqual(run('mixed: main workflows, the rekeyed exception'), [NEVER('build-story', 'audit')], 'early rules: build-story › audit has no exception');
  assert.deepEqual(run('mixed: early workflows, main\'s exception'), [NEVER('harden', 'audit')], 'main rules: harden › audit has no exception');
  assert.deepEqual(run('mixed: both exceptions with main workflows'),
    [EARLY_NOT_ALLOWED("('build-story', 'audit', 'test-auditor')"), NEVER('build-story', 'audit')], 'both at once: early rules, the old key is refused');
});

// ---------- EP-6 ----------
test('EP-6: the privacy review stays before the preview, with workflows.py\'s order messages', () => {
  assert.deepEqual(run('early: privacy after the preview'), [
    `build-story: keep checks → privacy → preview in this order. ${W.o2}`,
    `build-story: keep ux-spec → red → green → privacy → preview in this order. ${W.o3}`
  ]);
  assert.deepEqual(run('early: the preview before the gate'), [
    `build-story: keep red → green → checks → safety → preview in this order. ${W.o1}`,
    `build-story: keep checks → privacy → preview in this order. ${W.o2}`,
    `build-story: keep ux-spec → red → green → privacy → preview in this order. ${W.o3}`
  ]);
});

test('EP-6: the harden steps and the preview gate are required, with workflows.py\'s messages', () => {
  assert.deepEqual(run('early: the review lost its retry loop'), [`harden › review must keep its retry loop, at most 3 rounds. ${W.review}`]);
  assert.deepEqual(run('early: the preview gate without --preview'), [`build-story › checks must run scripts/gate.sh apps/<slug> --preview. ${W.checks}`]);
  assert.deepEqual(run('early: no harden workflow'), [
    `harden › audit is required. ${W.audit}`, `harden › review is required. ${W.review}`, `harden › gate is required. ${W.gate}`
  ]);
});

// ---------- EP-9 ----------
const MUST_PASS = (wid, cmd, why) => `${wid} › full-run: \`${cmd}\` must pass --app <slug>. ${why}`;
test('EP-9: removing --app <slug> from the full-run commands gives workflows.py\'s run_args errors', () => {
  assert.deepEqual(run('early: full runs without --app'), [
    MUST_PASS('release', 'python3 scripts/ci-full-run.py check <release PR head sha>', W.g3run),
    MUST_PASS('readiness', 'python3 scripts/ci-full-run.py check <sha under review>', W.g4run)
  ]);
  assert.deepEqual(run('early: a full run for another app'),
    [MUST_PASS('release', 'python3 scripts/ci-full-run.py check <release PR head sha> --app other-app', W.g3run)]);
});

test('EP-9: every command that runs the script is checked; others are not, and --app may come anywhere after a space', () => {
  assert.deepEqual(run('early: --app before the commit, and a second command'), []);
  assert.deepEqual(run('early: two full-run commands, one without --app'),
    [MUST_PASS('readiness', 'python3 scripts/ci-full-run.py check <sha under review> --all', W.g4run)]);
  assert.deepEqual(run('early: no full-run script at all'), [`release › full-run must run scripts/ci-full-run.py. ${W.g3run}`],
    'no command runs the script: only the "must run" error');
});

test('EP-9: main-shaped rules have no run_args, so a full run without --app still passes', () => {
  assert.deepEqual(run('main: a full run without --app (no run_args rule)'), []);
});

// ---------- EP-7 ----------
const LIGHT_NOTE = 'Skipped only on the light path: a script decides from the story\'s changes, never the project manager. Keep this condition exactly as it is.';
const note = (s, wid, skip) => {
  if (typeof model.stepSkipNote !== 'function') throw new Error('js/model.js does not export stepSkipNote()');
  return model.stepSkipNote(s, wid, skip);
};
const EARLY_SKIP = earlyRules().skip_rules, MAIN_SKIP = mainRules().skip_rules;
const hardenAudit = (over = {}) => ({ ...stepOf(earlyData(), 'harden', 'audit'), ...over });

test('EP-7: under early rules, harden › audit with the batch condition gets the light-path note', () => {
  const n = note(hardenAudit(), 'harden', EARLY_SKIP);
  assert.ok(n, 'a note');
  assert.ok(n.text.includes(LIGHT_NOTE), n.text);
  assert.doesNotMatch(n.text, /Leave this empty/);
  assert.equal(n.warn, false);
});

test('EP-7: under early rules, a changed condition on harden › audit is warned about, naming the batch condition', () => {
  for (const s of [hardenAudit({ when: MAIN_WHEN }), hardenAudit({ agents: ['test-auditor', 'developer'] })]) {
    const n = note(s, 'harden', EARLY_SKIP);
    assert.ok(n && n.warn, `warned: ${JSON.stringify(s)}`);
    assert.ok(n.text.includes(LIGHT_NOTE), n.text);
    assert.ok(n.text.includes(EARLY_WHEN), n.text);
  }
});

test('EP-7: build-story › audit is the light path under main\'s rules only', () => {
  const audit = stepOf(mainData(), 'build-story', 'audit');
  const early = note(audit, 'build-story', EARLY_SKIP);
  assert.ok(early && early.warn, 'early rules: a warning');
  assert.match(early.text, /Leave this empty/);
  const main = note(audit, 'build-story', MAIN_SKIP);
  assert.ok(main && !main.warn && main.text.includes(LIGHT_NOTE), 'main rules: the light-path note');
  const harden = note(hardenAudit(), 'harden', MAIN_SKIP);
  assert.ok(harden && harden.warn, 'main rules: harden › audit is an ordinary protected step');
  assert.match(harden.text, /Leave this empty/);
});

// ---------- EP-8 (real data) ----------
test('EP-8 (real data): every case of the same generation as FACTORY_DIR\'s workflows.py gives exactly its errors', needsFactory('scripts/workflows.py'), () => {
  const gen = lightPathGeneration();
  const names = Object.keys(CASES).filter(n => CASES[n][0] === gen || CASES[n][0] === 'both');
  assert.ok(names.length >= 4, `fixture check: cases for the ${gen} generation`);
  for (const name of names) {
    const [, d, r] = CASES[name];
    const py = pythonValidate(structuredClone(d), structuredClone(r), org());
    assert.deepEqual(run(name), py, name);
  }
});
