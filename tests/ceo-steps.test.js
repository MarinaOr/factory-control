// MF-3: the CEO's steps are never guessed done. Run on Factory's real workflows and a product made from templates/app.
// The docs map is built with isWritten (js/progress.js, see tests/written.test.js); open questions come in `questions`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as progress from '../js/progress.js';
import { needsFactory, factoryJson, newProductFiles, withResourcePlan, WRITTEN } from './factory-files.mjs';

const { productTasks, stepStates } = progress;
const NEEDS = needsFactory('templates/app', 'company/workflows.json', 'company/org.json');
const real = () => ({ workflows: factoryJson('company/workflows.json'), org: factoryJson('company/org.json') });
const docsOf = files => new Map([...files].map(([rel, text]) => [rel, { written: progress.isWritten(rel, text) }]));
const SUMMARY = { 'docs/prd.md': 'Households share one to-do list.', 'docs/market.md': 'Flatmates and couples.', 'docs/pricing.md': 'Free while in alpha.',
  'docs/ux.md': 'Two screens: the list and a task.', 'docs/architecture.md': 'A static web app with local storage.' };
function product(written = [], extra = {}) {
  const files = newProductFiles();
  for (const rel of written) files.set(rel, WRITTEN.summary(files.get(rel), SUMMARY[rel]));
  for (const [rel, text] of Object.entries(extra)) files.set(rel, typeof text === 'function' ? text(files.get(rel)) : text);
  return files;
}
const run = (stage, files, questions = []) => {
  const { workflows, org } = real();
  return productTasks({ product: { slug: 'tidy-tasks', name: 'Tidy Tasks', stage }, docs: docsOf(files), stories: [], questions, workflows, org });
};
const stateOf = (r, id) => r.steps.find(s => s.step.id === id).state;
const tasksFor = (r, what) => r.tasks.filter(t => t.what === what);
const Q1 = [{ id: 'Q-001', blocking: true, title: 'Should the alpha include reminders?' }];
const DRAFTS = ['docs/prd.md', 'docs/market.md', 'docs/pricing.md'];

test('MF-3-1: a CEO step not reached yet is upcoming, not waiting', NEEDS, () => {
  const r = run('discover', product(), Q1);
  assert.equal(stateOf(r, 'draft'), 'active');
  assert.equal(stateOf(r, 'questions'), 'upcoming');
  assert.deepEqual(tasksFor(r, 'Answer the open questions').map(t => [t.dept, t.state]), [['ceo', 'next']]);
});

test('MF-3-1: a CEO step whose own output is written is done', NEEDS, () => {
  const r = run('internal-alpha', product([], { 'docs/alpha-log.md': t => t.replace('|---|---|---|---|\n', '|---|---|---|---|\n| 2026-12-14 | Shared a list | Fast | none |\n') }));
  assert.equal(stateOf(r, 'use'), 'done');
  assert.deepEqual(tasksFor(r, 'Use the product').map(t => t.state), ['done']);
  assert.notEqual(stateOf(r, 'triage'), 'done', 'the next step has its own evidence to give');
});

test('MF-3-1: at an awaiting stage the CEO step before the gate is past; only the gate waits', () => {
  // A small workflow: the CEO decides (no file, no questions), then the gate.
  const workflows = { workflows: [{ id: 'discover', name: 'Discover', steps: [
    { id: 'draft', name: 'Draft', kind: 'agents', agents: ['product-owner'], writes: ['docs/prd.md'] },
    { id: 'decide', name: 'Decide the scope', kind: 'ceo' },
    { id: 'g1', name: 'Gate G1', kind: 'gate', gate: 'G1' }] }] };
  const org = { departments: [{ id: 'product', name: 'Product', members: [{ id: 'product-owner', kind: 'agent', title: 'Product Owner' }] }] };
  const docs = new Map([['docs/prd.md', { written: true }]]);
  const waitingAt = stage => productTasks({ product: { slug: 'demo', name: 'Demo', stage }, docs, workflows, org }).tasks.filter(t => t.state === 'waiting').map(t => t.what);
  assert.deepEqual(waitingAt('awaiting-G1'), ['Approve gate G1']);
  assert.deepEqual(waitingAt('discover'), ['Decide the scope'], 'before the gate stage, the CEO step waits (no evidence)');
  assert.deepEqual(stepStates(workflows.workflows[0], docs, 'discover').map(s => s.state), ['done', 'active', 'upcoming']);
});

test('MF-3-2: in Discover with the drafts written and one open question, the CEO answers before the PRD is updated', NEEDS, () => {
  const r = run('discover', product(DRAFTS), Q1);
  assert.equal(stateOf(r, 'draft'), 'done');
  assert.equal(stateOf(r, 'questions'), 'active');
  assert.ok(r.tasks.some(t => t.dept === 'ceo' && t.state === 'waiting' && /^Answer (the|1) open question/i.test(t.what)), r.tasks.map(t => `${t.state}|${t.what}`).join('\n'));
  assert.deepEqual(tasksFor(r, 'Answer the open questions').map(t => t.state), ['waiting']);
  assert.notEqual(stateOf(r, 'revise'), 'done', '"Update the PRD" is not done just because prd.md exists');
  assert.ok(tasksFor(r, 'Update the PRD').every(t => t.state !== 'done'));
  assert.deepEqual(['revise', 'docs', 'g1'].map(id => stateOf(r, id)), ['upcoming', 'upcoming', 'upcoming'], 'the steps after it are upcoming');
  assert.match(r.now, /waiting for you: .*answer/i);
});

// Design's drafts (Factory main since 2026-12-26): ux.md, the design system, tokens and the mockups, the architecture and an ADR.
const DESIGN_DRAFTS = { 'docs/adr/0001-stack.md': WRITTEN.adr, 'docs/ux/design-system.md': WRITTEN.designSystem, 'docs/ux/mockup/a/index.html': WRITTEN.mockup };
test('MF-3-3: in Design with no open questions, nothing waits for the CEO to answer questions', NEEDS, () => {
  const r = run('design', product([...DRAFTS, 'docs/ux.md', 'docs/architecture.md'], DESIGN_DRAFTS), []);
  assert.equal(stateOf(r, 'draft'), 'done');
  assert.equal(stateOf(r, 'questions'), 'done', 'no open questions is the evidence');
  assert.equal(r.tasks.filter(t => t.dept === 'ceo' && t.state === 'waiting' && /question/i.test(t.what)).length, 0,
    r.tasks.filter(t => t.state === 'waiting').map(t => t.what).join('; '));
  assert.doesNotMatch(r.now, /answer the open questions/i);
});

test('MF-3-3: in Design with an open question, the CEO step waits once the drafts are done', NEEDS, () => {
  const r = run('design', product([...DRAFTS, 'docs/ux.md', 'docs/architecture.md'], DESIGN_DRAFTS), Q1);
  assert.equal(stateOf(r, 'questions'), 'active');
  assert.deepEqual(tasksFor(r, 'Answer the open questions').map(t => t.state), ['waiting']);
});

test('MF-3-4: in Plan with the backlog and a story written, the backlog waits for the CEO', NEEDS, () => {
  const r = run('plan', withResourcePlan(product([...DRAFTS, 'docs/ux.md', 'docs/architecture.md'], {
    'docs/adr/0001-stack.md': WRITTEN.adr, 'docs/backlog.md': WRITTEN.backlog, 'docs/stories/STORY-001.md': WRITTEN.story })));
  assert.equal(stateOf(r, 'stories'), 'done');
  assert.equal(stateOf(r, 'approve'), 'active');
  assert.deepEqual(tasksFor(r, 'Approve the backlog').map(t => [t.dept, t.state]), [['ceo', 'waiting']]);
});

test('MF-3-4: in Plan without a backlog, the backlog is not waiting for approval yet', NEEDS, () => {
  const r = run('plan', product([...DRAFTS, 'docs/ux.md', 'docs/architecture.md']));
  assert.deepEqual(tasksFor(r, 'Approve the backlog').map(t => t.state), ['next']);
});

test('MF-3-5: a Chief of Staff step is doing when it is the first step without evidence', NEEDS, () => {
  // Discover: drafts written, no open questions, the PRD already holds the answers → the lean-document check runs.
  const r = run('discover', product(DRAFTS), []);
  assert.deepEqual(['draft', 'questions', 'revise'].map(id => stateOf(r, id)), ['done', 'done', 'done']);
  assert.equal(stateOf(r, 'docs'), 'active');
  assert.deepEqual(tasksFor(r, 'Lean-document check').map(t => [t.dept, t.state]), [['chief', 'doing']]);
});

test('MF-3-5: a Chief of Staff step is done when a later step has evidence of being done', () => {
  const workflow = { id: 'w', name: 'W', steps: [
    { id: 'a', name: 'A', kind: 'agents', agents: ['product-owner'], writes: ['docs/prd.md'] },
    { id: 'check', name: 'Check', kind: 'chief' },
    { id: 'b', name: 'B', kind: 'agents', agents: ['ux-designer'], writes: ['docs/ux.md'] },
    { id: 'c', name: 'C', kind: 'agents', agents: ['architect'], writes: ['docs/architecture.md'] }] };
  const docs = new Map([['docs/prd.md', { written: true }], ['docs/ux.md', { written: true }], ['docs/architecture.md', { written: false }]]);
  assert.deepEqual(stepStates(workflow, docs, 'design').map(s => s.state), ['done', 'done', 'done', 'active']);
});
