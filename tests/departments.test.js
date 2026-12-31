// MF-4: departments and silenced staff are shown truthfully. Real workflows; the org is Factory's, silenced as each test says.
//
// New states (spec MF-4):
//   departmentParts(...).state === 'missing'  a department whose own outputs from earlier stages are not written
//   task.state === 'blocked'                  every person on the task is silenced (themselves or their department)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as progress from '../js/progress.js';
import { needsFactory, factoryJson, newProductFiles, withResourcePlan, WRITTEN } from './factory-files.mjs';

const { productTasks, departmentParts, nowLine } = progress;
const NEEDS = needsFactory('templates/app', 'company/workflows.json', 'company/org.json');
const docsOf = files => new Map([...files].map(([rel, text]) => [rel, { written: progress.isWritten(rel, text) }]));
const SUMMARY = { 'docs/prd.md': 'Households share one to-do list.', 'docs/market.md': 'Flatmates and couples.', 'docs/pricing.md': 'Free while in alpha.',
  'docs/ux.md': 'Two screens: the list and a task.', 'docs/architecture.md': 'A static web app with local storage.' };
function files(written, extra = {}) {
  const f = newProductFiles();
  for (const rel of written) f.set(rel, WRITTEN.summary(f.get(rel), SUMMARY[rel]));
  for (const [rel, text] of Object.entries(extra)) f.set(rel, typeof text === 'function' ? text(f.get(rel)) : text);
  return withResourcePlan(f);
}
// silence: { departments: ['marketing'], agents: ['market-analyst'] }
function orgWith({ departments = [], agents = [] } = {}) {
  const org = factoryJson('company/org.json');
  for (const d of org.departments) {
    if (departments.includes(d.id)) d.active = false;
    for (const m of d.members) if (agents.includes(m.id)) m.active = false;
  }
  return org;
}
// f: the product's files (rel → text, judged with isWritten), or a ready docs map (rel → { written }).
function run(stage, f, silence) {
  const workflows = factoryJson('company/workflows.json'), org = orgWith(silence);
  const docs = [...f.values()].every(v => typeof v === 'object') ? f : docsOf(f);
  const product = { slug: 'tidy-tasks', name: 'Tidy Tasks', stage };
  const r = productTasks({ product, docs, stories: [], questions: [], workflows, org });
  const parts = departmentParts({ product, docs, tasks: r.tasks, workflows, org });
  return { ...r, parts, part: name => parts.find(p => p.deptName === name) };
}
// Nothing written, and everything up to Plan written, as docs maps (these tests do not depend on isWritten).
const NOTHING = new Map();
const UP_TO_PLAN = new Map(['docs/prd.md', 'docs/market.md', 'docs/pricing.md', 'docs/ux.md', 'docs/architecture.md', 'docs/adr/0001-stack.md', 'docs/backlog.md', 'docs/stories/STORY-001.md'].map(p => [p, { written: true }]));
const PLAN_READY = { 'docs/adr/0001-stack.md': WRITTEN.adr, 'docs/backlog.md': WRITTEN.backlog, 'docs/stories/STORY-001.md': WRITTEN.story };
// Design's other drafts (Factory main since 2026-12-26: the design system and the mockups, next to ux.md).
const UX_READY = { 'docs/ux/design-system.md': WRITTEN.designSystem, 'docs/ux/mockup/a/index.html': WRITTEN.mockup };

test('MF-4-1: in Plan with ux.md not written, Design is missing it, not "done so far"', NEEDS, () => {
  const r = run('plan', files(['docs/prd.md', 'docs/market.md', 'docs/pricing.md', 'docs/architecture.md'], { ...PLAN_READY, ...UX_READY }));
  const design = r.part('Design');
  assert.equal(design.state, 'missing');
  // Factory main: Design delivers ux.md, the design system, tokens (the app can't tell: null), the mockups and, later,
  // the UX checks of each story.
  assert.deepEqual(design.outputs.map(o => [o.path, o.written]),
    [['docs/ux.md', false], ['docs/ux/design-system.md', true], ['docs/ux/tokens.json', null], ['docs/ux/mockup/', true], ['docs/ux-checks/', false]]);
  assert.equal(r.part('Product').state, 'done so far', 'Product wrote its PRD, stories and backlog');
  assert.equal(r.part('Engineering').state, 'done so far', 'Engineering wrote architecture.md and an ADR');
});

test('MF-4-1: a department missing one of several earlier documents is missing', NEEDS, () => {
  const r = run('plan', files(['docs/prd.md', 'docs/market.md', 'docs/ux.md', 'docs/architecture.md'], { ...PLAN_READY, ...UX_READY }));
  assert.equal(r.part('Marketing').state, 'missing', 'pricing.md (Discover) is not written');
  assert.equal(r.part('Design').state, 'done so far');
  const noMockup = run('plan', files(['docs/prd.md', 'docs/market.md', 'docs/pricing.md', 'docs/ux.md', 'docs/architecture.md'], { ...PLAN_READY, 'docs/ux/design-system.md': WRITTEN.designSystem }));
  assert.equal(noMockup.part('Design').state, 'missing', 'the mockups (Design) are not there');
  const template = run('plan', files(['docs/prd.md', 'docs/market.md', 'docs/pricing.md', 'docs/ux.md', 'docs/architecture.md'], { ...PLAN_READY, 'docs/ux/mockup/a/index.html': WRITTEN.mockup }));
  assert.equal(template.part('Design').state, 'missing', 'the design system is still the template');
});

test('MF-4-1: a document of a later stage is not missing yet', NEEDS, () => {
  const r = run('discover', files([]));
  assert.notEqual(r.part('Design').state, 'missing', 'ux.md is written in Design, after Discover');
  assert.notEqual(r.part('Engineering').state, 'missing');
});

test('MF-4-2: a task whose people are all silenced is blocked', NEEDS, () => {
  const r = run('discover', NOTHING, { agents: ['market-analyst', 'pricing-strategist'] });
  const draft = r.tasks.filter(t => t.what === 'Draft the PRD and market view');
  assert.deepEqual(draft.map(t => [t.deptName, t.state]), [['Product', 'doing'], ['Marketing', 'blocked']]);
  assert.deepEqual(draft[1].who.map(w => [w.title, w.active]), [['Market Analyst', false], ['Pricing Strategist', false]]);
});

test('MF-4-2: silencing the whole department blocks its tasks too', NEEDS, () => {
  const r = run('discover', NOTHING, { departments: ['marketing'] });
  assert.deepEqual(r.tasks.filter(t => t.deptName === 'Marketing').map(t => t.state), ['blocked']);
});

test('MF-4-2: a task with one person still active is not blocked', NEEDS, () => {
  const r = run('discover', NOTHING, { agents: ['market-analyst'] });
  assert.deepEqual(r.tasks.filter(t => t.deptName === 'Marketing' && t.what === 'Draft the PRD and market view').map(t => t.state), ['doing']);
});

test('MF-4-2: a blocked task is not counted in "Now" or in a department\'s "Working on it"', NEEDS, () => {
  const r = run('discover', NOTHING, { agents: ['market-analyst', 'pricing-strategist'] });
  assert.doesNotMatch(r.now, /Marketing/, r.now);
  assert.match(r.now, /^Product: Draft the PRD and market view/);
  assert.doesNotMatch(nowLine({ stage: 'discover' }, r.tasks.filter(t => t.state === 'blocked')), /Marketing|Draft/);
  assert.notEqual(r.part('Marketing').state, 'working');
  assert.equal(r.part('Product').state, 'working');
});

test('MF-4-3: a silenced department that owns outputs on the product shows "silenced"', NEEDS, () => {
  const r = run('plan', UP_TO_PLAN, { departments: ['marketing'] });
  const marketing = r.part('Marketing');
  assert.ok(marketing, 'the department is shown');
  assert.ok(marketing.outputs.some(o => o.path === 'docs/market.md'), 'it owns market.md');
  assert.equal(marketing.state, 'silenced');
});

test('MF-4-3: a silenced department with work at this stage shows "silenced", not "working"', NEEDS, () => {
  const r = run('discover', NOTHING, { departments: ['marketing'] });
  assert.equal(r.part('Marketing').state, 'silenced');
});
