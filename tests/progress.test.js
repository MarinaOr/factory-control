// Tests for who-is-working-on-what (js/progress.js) and the plain-language workflow text. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productTasks, departmentParts, stepStates, outputState, outputsOf, videoTasks, nowLine } from '../js/progress.js';
import { describeStep, parseStatus, openQuestions, agentsOf } from '../js/model.js';

const org = { departments: [
  { id: 'executive', name: 'Executive Office', members: [] },
  { id: 'product', name: 'Product', members: [{ id: 'product-owner', kind: 'agent', title: 'Product Owner' }, { id: 'project-manager', kind: 'agent', title: 'Project Manager' }] },
  { id: 'marketing', name: 'Marketing', members: [{ id: 'market-analyst', kind: 'agent', title: 'Market Analyst' }] },
  { id: 'design', name: 'Design', members: [{ id: 'ux-designer', kind: 'agent', title: 'UX Designer' }] },
  { id: 'engineering', name: 'Engineering', members: [{ id: 'architect', kind: 'agent', title: 'Architect' }, { id: 'developer', kind: 'agent', title: 'Developer' }] },
  { id: 'quality', name: 'Quality', members: [{ id: 'test-engineer', kind: 'agent', title: 'Test Engineer' }, { id: 'compliance-officer', kind: 'agent', title: 'Compliance Officer' }] },
  { id: 'studio', name: 'Media Studio', active: false, members: [{ id: 'scriptwriter', kind: 'agent', title: 'Scriptwriter' }] }
] };
const workflows = { workflows: [
  { id: 'discover', name: 'Discover', steps: [
    { id: 'draft', name: 'Draft', kind: 'agents', agents: ['product-owner', 'market-analyst'], parallel: true, reads: ['docs/decisions.md'], writes: ['docs/prd.md', 'docs/market.md', 'docs/open-questions.md'] },
    { id: 'questions', name: 'Answer the open questions', kind: 'ceo', reads: ['docs/open-questions.md'] },
    { id: 'g1', name: 'Gate G1', kind: 'gate', gate: 'G1' }] },
  { id: 'design', name: 'Design', steps: [
    { id: 'draft', name: 'UX and architecture', kind: 'agents', agents: ['ux-designer', 'architect'], reads: ['docs/prd.md'], writes: ['docs/ux.md', 'docs/architecture.md'] },
    { id: 'compliance', name: 'Compliance', kind: 'agents', agents: ['compliance-officer'], when: 'personal data', writes: ['docs/compliance.md'] },
    { id: 'g2', name: 'Gate G2', kind: 'gate', gate: 'G2' }] },
  { id: 'build', name: 'Build', steps: [{ id: 'story', name: 'Each story', kind: 'workflow', workflow: 'build-story' }] },
  { id: 'build-story', name: 'Build one story', steps: [
    { id: 'red', name: 'Red: failing tests', kind: 'agents', agents: ['test-engineer'], reads: ['docs/stories/<STORY>.md'], writes: ['tests/'] },
    { id: 'green', name: 'Green: implement', kind: 'agents', agents: ['developer'], writes: ['src/'], loop: { back_to: 'red', when: 'the tests fail', max: 3 } }] }
] };
const docs = written => new Map(['docs/prd.md', 'docs/market.md', 'docs/ux.md', 'docs/architecture.md', 'docs/compliance.md', 'docs/open-questions.md', 'docs/decisions.md']
  .map(p => [p, { written: written.includes(p) || /open-questions|decisions/.test(p) }]));
const tasks = (stage, written = [], { product = {}, ...extra } = {}) => productTasks({ product: { slug: 'demo', name: 'Demo', stage, ...product }, docs: docs(written), workflows, org, ...extra });
const brief = r => r.tasks.map(t => `${t.state}|${t.deptName}|${t.what}`);

test('outputs: written, not written, or unknown for code and patterns', () => {
  const d = new Map([['docs/prd.md', { written: true }], ['docs/ux.md', { written: false }], ['docs/stories/STORY-001.md', { written: true }]]);
  assert.equal(outputState('docs/prd.md', d), true);
  assert.equal(outputState('docs/ux.md', d), false);
  assert.equal(outputState('docs/market.md', d), false);
  assert.equal(outputState('docs/stories/', d), true);
  assert.equal(outputState('docs/adr/', d), false);
  assert.equal(outputState('src/', d), null);
  assert.equal(outputState('docs/audits/<STORY>.md', d), null);
});

test('the first step whose documents are not written is the active one', () => {
  assert.deepEqual(brief(tasks('discover')), ['doing|Product|Draft', 'doing|Marketing|Draft', 'next|You (CEO)|Answer the open questions', 'next|You (CEO)|Approve gate G1']);
  assert.deepEqual(stepStates(workflows.workflows[1], docs(['docs/ux.md']), 'design').map(s => s.state), ['active', 'optional', 'upcoming']);
  assert.deepEqual(stepStates(workflows.workflows[1], docs(['docs/ux.md', 'docs/architecture.md']), 'design').map(s => s.state), ['done', 'optional', 'active']);
});

test('at an awaiting stage the gate waits for the CEO', () => {
  const r = tasks('awaiting-G1', ['docs/prd.md', 'docs/market.md']);
  assert.deepEqual(brief(r), ['done|Product|Draft', 'done|Marketing|Draft', 'done|You (CEO)|Answer the open questions', 'waiting|You (CEO)|Approve gate G1']);
  assert.equal(r.now, 'Waiting for you: approve gate G1');
});

test('open questions are a task for the CEO', () => {
  const r = tasks('discover', [], { questions: openQuestions('## Q-001 [blocking] Photos?\n## Q-002 Colour?') });
  assert.equal(r.tasks.at(-1).what, 'Answer 2 open questions (1 blocking)');
  assert.equal(r.tasks.at(-1).state, 'waiting');
  assert.match(r.now, /^Product, Marketing: Draft · waiting for you: answer 2 open questions \(1 blocking\)$/);
});

test('in Build the stories are the tasks, by department', () => {
  const r = tasks('build', [], { product: { currentStory: 'STORY-002', round: { n: 2, max: 3 } },
    stories: [{ id: 'STORY-001', title: 'Log', status: 'done' }, { id: 'STORY-002', title: 'Export', status: 'in-progress' }, { id: 'STORY-003', title: 'Share', status: 'ready' }] });
  assert.deepEqual(brief(r), [
    'doing|Quality|STORY-002 Export: red: failing tests · round 2 of 3',
    'doing|Engineering|STORY-002 Export: green: implement · round 2 of 3',
    'next|Quality|STORY-003 Share: red: failing tests']);
  assert.deepEqual(r.tasks[0].who.map(w => w.title), ['Test Engineer']);
});

test('a shared step gives each document to its owner', () => {
  const step = workflows.workflows[1].steps[0];
  assert.deepEqual(outputsOf(step, ['ux-designer']), ['docs/ux.md']);
  assert.deepEqual(outputsOf(step, ['architect']), ['docs/architecture.md']);
  assert.deepEqual(outputsOf(workflows.workflows[0].steps[0], ['product-owner']), ['docs/prd.md'], 'open questions are nobody’s deliverable');
});

test('departments: what they do now, need and deliver', () => {
  const r = tasks('design', ['docs/prd.md', 'docs/market.md', 'docs/ux.md']);
  const parts = departmentParts({ product: { stage: 'design' }, docs: docs(['docs/prd.md', 'docs/market.md', 'docs/ux.md']), tasks: r.tasks, workflows, org });
  const by = Object.fromEntries(parts.map(p => [p.deptName, p]));
  assert.equal(by.Design.state, 'working');
  assert.deepEqual(by.Design.outputs.map(o => [o.path, o.written]), [['docs/ux.md', true]]);
  assert.deepEqual(by.Design.inputs.map(o => o.path), ['docs/prd.md']);
  assert.equal(by.Product.state, 'done so far');
  assert.equal(by.Quality.state, 'later');
  assert.equal(parts[0].state, 'working');
});

test('videos: the studio works on it, or it waits for the CEO', () => {
  assert.deepEqual(videoTasks({ slug: 'v', title: 'V', stage: 'script' }, org).map(t => [t.deptName, t.what, t.state, t.who[0].active]), [['Media Studio', 'Write the script', 'doing', false]]);
  assert.deepEqual(videoTasks({ slug: 'v', title: 'V', stage: 'awaiting-approval' }, org).map(t => [t.deptName, t.state]), [['You (CEO)', 'waiting']]);
  assert.deepEqual(videoTasks({ slug: 'v', stage: 'posted' }, org), []);
  assert.equal(nowLine({ stage: 'launched' }, []), 'Launched. New work starts as a new version in Plan.');
});

test('steps read as plain sentences', () => {
  const agents = agentsOf(org), steps = workflows.workflows.find(w => w.id === 'build-story').steps;
  assert.equal(describeStep(workflows.workflows[0].steps[0], agents),
    'Product Owner and Market Analyst work on it at the same time. Needs decisions.md. Produces prd.md, market.md and open-questions.md.');
  assert.equal(describeStep(steps[0], agents), 'Test Engineer does it. Needs the story. Produces the tests folder.');
  assert.equal(describeStep(steps[1], agents, steps), 'Developer does it. Produces the src folder. If the tests fail, it goes back to “Red: failing tests”, at most 3 times.');
  assert.equal(describeStep({ kind: 'gate', gate: 'G2' }), 'You approve gate G2: nothing goes further until you say yes.');
  assert.equal(describeStep({ kind: 'agents', agents: [], when: 'The product is regulated.' }), 'No one is assigned yet: pick at least one team member. Only if the product is regulated.');
  assert.equal(describeStep({ kind: 'agents', agents: ['ux-designer'], does: 'PRD review.' }, agents), 'UX Designer does it: PRD review.');
});

test('status: current story, build round and the latest log entry', () => {
  const s = parseStatus('- **Stage:** build\n\n## Current story\nSTORY-004 (test baseline SHA: ab, build round: 2/3)\n\n## Log\n- 2026-12-10 — app created.\n- 2026-12-14 — STORY-003 done.\n');
  assert.equal(s.currentStory, 'STORY-004');
  assert.deepEqual(s.round, { n: 2, max: 3 });
  assert.deepEqual(s.lastLog, { date: '2026-12-14', text: 'STORY-003 done.' });
  const none = parseStatus('- **Stage:** plan\n\n## Current story\n_none_ (test baseline SHA: -, build round: 0/3)\n');
  assert.equal(none.currentStory, ''); assert.equal(none.round, null); assert.equal(none.lastLog, null);
});
