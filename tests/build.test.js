// MF-8-3: the Build stage, case by case (stories are the tasks; "Build one story" says who works on each).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productTasks } from '../js/progress.js';

const org = { departments: [
  { id: 'product', name: 'Product', members: [{ id: 'project-manager', kind: 'agent', title: 'Project Manager' }] },
  { id: 'engineering', name: 'Engineering', members: [{ id: 'developer', kind: 'agent', title: 'Developer' }] },
  { id: 'quality', name: 'Quality', members: [{ id: 'test-engineer', kind: 'agent', title: 'Test Engineer' }] }
] };
const workflows = { workflows: [
  { id: 'build', name: 'Build', steps: [{ id: 'story', name: 'Each story', kind: 'workflow', workflow: 'build-story' }] },
  { id: 'build-story', name: 'Build one story', steps: [
    { id: 'red', name: 'Red: failing tests', kind: 'agents', agents: ['test-engineer'], writes: ['tests/'] },
    { id: 'green', name: 'Green: implement', kind: 'agents', agents: ['developer'], writes: ['src/'] },
    { id: 'done', name: 'Mark done', kind: 'chief', writes: ['docs/backlog.md'] }] }
] };
const build = (stories, product = {}) => productTasks({ product: { slug: 'tidy-tasks', name: 'Tidy Tasks', stage: 'build', ...product }, docs: new Map(), stories, workflows, org });
const S = (id, status, title = `Story ${id}`) => ({ id, title, status });
const brief = r => r.tasks.map(t => `${t.state}|${t.deptName}|${t.what}`);

test('MF-8-3: a draft story is not next', () => {
  const r = build([S('STORY-001', 'done'), S('STORY-002', 'draft'), S('STORY-003', 'ready')]);
  assert.deepEqual(r.tasks.filter(t => t.story === 'STORY-002'), [], 'a draft story has no task');
  assert.deepEqual(brief(r), ['next|Quality|STORY-003 Story STORY-003: red: failing tests'], 'the ready one is next');
});

test('MF-8-3: when every story is done, the next task is the release', () => {
  const r = build([S('STORY-001', 'done'), S('STORY-002', 'done')]);
  assert.equal(r.tasks.length, 1);
  assert.equal(r.tasks[0].dept, 'chief');
  assert.equal(r.tasks[0].state, 'next');
  assert.match(r.tasks[0].what, /release/i);
});

test('MF-8-3: with no stories, the hint is to write the stories first (in Plan)', () => {
  const r = build([]);
  assert.equal(r.tasks.length, 1);
  assert.equal(r.tasks[0].dept, 'chief');
  assert.equal(r.tasks[0].state, 'next');
  assert.match(r.tasks[0].what, /stor(y|ies)/i);
  assert.match(r.tasks[0].what, /plan/i);
  assert.doesNotMatch(r.tasks[0].what, /release/i);
});

test('MF-8-3: a current story without a build round does not crash and shows no round', () => {
  const r = build([S('STORY-001', 'ready')], { currentStory: 'STORY-001', round: null });
  assert.deepEqual(brief(r), ['doing|Quality|STORY-001 Story STORY-001: red: failing tests', 'doing|Engineering|STORY-001 Story STORY-001: green: implement']);
  const noField = build([S('STORY-001', 'ready')], { currentStory: 'STORY-001' });
  assert.ok(noField.tasks.every(t => !/round/.test(t.what)));
});

test('MF-8-3: the story named in status.md is current even if its file still says ready', () => {
  const r = build([S('STORY-001', 'ready'), S('STORY-002', 'ready')], { currentStory: 'STORY-001', round: { n: 1, max: 3 } });
  assert.deepEqual(brief(r), [
    'doing|Quality|STORY-001 Story STORY-001: red: failing tests · round 1 of 3',
    'doing|Engineering|STORY-001 Story STORY-001: green: implement · round 1 of 3',
    'next|Quality|STORY-002 Story STORY-002: red: failing tests']);
});

test('MF-8-3: a story marked in-progress is current even if status.md names none', () => {
  const r = build([S('STORY-001', 'in-progress'), S('STORY-002', 'ready')], { currentStory: '', round: { n: 2, max: 3 } });
  assert.deepEqual(brief(r).slice(0, 2), ['doing|Quality|STORY-001 Story STORY-001: red: failing tests', 'doing|Engineering|STORY-001 Story STORY-001: green: implement'],
    'the round belongs to the story named in status.md, so none is shown');
});

test('MF-8-3: a build product\'s timeline is "Build one story"', () => {
  const r = build([S('STORY-001', 'ready')]);
  assert.equal(r.workflow.id, 'build');
  assert.deepEqual(r.steps.map(s => s.step.id), ['red', 'green', 'done']);
});
