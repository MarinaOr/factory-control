// MF-2: "written" means the team wrote it, not that the template copied the file.
//
// Interface the developer adds (spec MF-2-2):
//   isWritten(rel, text) in js/progress.js → true | false
//     rel:  the path relative to the product folder, e.g. 'docs/backlog.md', 'CHANGELOG.md', 'docs/audits/.gitkeep'
//     text: the file's text
//   activityFor (app.js) builds the docs map productTasks/departmentParts read as rel → { written: isWritten(rel, text) }.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as progress from '../js/progress.js';
import { needsFactory, factoryJson, newProductFiles, withResourcePlan, WRITTEN } from './factory-files.mjs';

const { productTasks, departmentParts, outputState } = progress;
const isWritten = (rel, text) => progress.isWritten(rel, text); // namespace call: fails with "not a function" until it exists

const NEEDS = needsFactory('templates/app', 'company/workflows.json', 'company/org.json');
const real = () => ({ workflows: factoryJson('company/workflows.json'), org: factoryJson('company/org.json') });
const docsOf = files => new Map([...files].map(([rel, text]) => [rel, { written: isWritten(rel, text) }]));
const run = (stage, files) => {
  const { workflows, org } = real(), docs = docsOf(files);
  const product = { slug: 'tidy-tasks', name: 'Tidy Tasks', stage };
  const r = productTasks({ product, docs, stories: [], questions: [], workflows, org });
  return { ...r, docs, parts: departmentParts({ product, docs, tasks: r.tasks, workflows, org }) };
};
const task = (r, what) => r.tasks.filter(t => t.what === what);
const part = (r, name) => r.parts.find(p => p.deptName === name);
const out = (p, path) => p.outputs.find(o => o.path === path);
// Plan's first step, by id (its name changed on Factory's KPI branch, where it also writes the resource plan).
const STORIES = () => factoryJson('company/workflows.json').workflows.find(w => w.id === 'plan').steps.find(s => s.id === 'stories').name;

test('MF-2-1: template files never count as written', () => {
  assert.equal(isWritten('docs/stories/_template.md', '# STORY-NNN: _title_\n\n- **Status:** draft\n'), false);
  assert.equal(isWritten('docs/adr/0000-template.md', '# ADR-0000: _title_\n\nSome real-looking text.\n'), false);
  assert.equal(isWritten('docs/audits/.gitkeep', ''), false);
  assert.equal(isWritten('docs/reviews/.gitkeep', ''), false);
});

test('MF-2-1: a folder output is written only when it holds another file', () => {
  const only = docsOf([['docs/stories/_template.md', '# STORY-NNN'], ['docs/adr/0000-template.md', '# ADR'], ['docs/audits/.gitkeep', '']]);
  assert.equal(outputState('docs/stories/', only), false);
  assert.equal(outputState('docs/adr/', only), false);
  assert.equal(outputState('docs/audits/', only), false);
  const more = docsOf([['docs/stories/_template.md', '# STORY-NNN'], ['docs/stories/STORY-001.md', WRITTEN.story], ['docs/adr/0001-stack.md', WRITTEN.adr]]);
  assert.equal(outputState('docs/stories/', more), true);
  assert.equal(outputState('docs/adr/', more), true);
  // "never": even if something marked a template file written, it does not make its folder written.
  const flagged = new Map([['docs/stories/_template.md', { written: true }], ['docs/audits/.gitkeep', { written: true }], ['docs/adr/0000-template.md', { written: true }]]);
  assert.equal(outputState('docs/stories/', flagged), false);
  assert.equal(outputState('docs/audits/', flagged), false);
  assert.equal(outputState('docs/adr/', flagged), false);
});

test('MF-2-2: a main document is written when its Summary is filled in', () => {
  const prd = '# PRD — demo\n\n## Summary\n_At most 150 words, kept current._\n\n## 1. Problem\n';
  assert.equal(isWritten('docs/prd.md', prd), false);
  assert.equal(isWritten('docs/prd.md', prd.replace('_At most 150 words, kept current._', 'Households share one list.')), true);
  assert.equal(isWritten('docs/ux.md', '# UX\n\n## Summary\n\n## Flows\n'), false, 'an empty Summary is not written');
});

test('MF-2-2: backlog.md is written once it lists a story', () => {
  const tpl = '# Backlog — demo\n\n| # | Story | Size | Status | Audit | Review |\n|---|---|---|---|---|---|\n\n## Change log\n';
  assert.equal(isWritten('docs/backlog.md', tpl), false);
  assert.equal(isWritten('docs/backlog.md', WRITTEN.backlog(tpl)), true);
  assert.equal(isWritten('docs/backlog.md', `${tpl}STORY-\n`), false, 'STORY- needs digits');
});

test('MF-2-2: alpha-log.md is written once a session row starts with a date', () => {
  const tpl = '# Internal alpha log\n\n## Sessions\n| Date | What I did | Worked well | Problems |\n|---|---|---|---|\n';
  assert.equal(isWritten('docs/alpha-log.md', tpl), false);
  assert.equal(isWritten('docs/alpha-log.md', `${tpl}| 2026-12-12 | Added three tasks | Fast | none |\n`), true);
  assert.equal(isWritten('docs/alpha-log.md', `${tpl}Planned for 2026-12-12.\n`), false, 'a date outside a table row is not a session');
});

test('MF-2-2: CHANGELOG.md is written once it has a released version', () => {
  const tpl = '# Changelog\n\nAll notable changes.\n\n## [Unreleased]\n';
  assert.equal(isWritten('CHANGELOG.md', tpl), false);
  assert.equal(isWritten('CHANGELOG.md', `${tpl}\n## [0.1.0] - 2026-12-12\n- First internal release.\n`), true);
});

test('MF-2-2: decisions.md is written once it has a decision line', () => {
  const tpl = '# Decisions — demo\n\nAnswered questions move here.\nFormat: `- Q-007 (YYYY-MM-DD, CEO): only the owner can delete a shared list.`\n';
  assert.equal(isWritten('docs/decisions.md', tpl), false, 'the format example is not a decision');
  assert.equal(isWritten('docs/decisions.md', `${tpl}- Q-001 (2026-12-12, CEO): no reminders in the alpha.\n`), true);
});

test('MF-2-2: traceability.md is written once it names an acceptance criterion', () => {
  const tpl = '# Traceability matrix\n\n_Generated by `scripts/check-traceability.py --all --write`. Do not edit by hand._\n';
  assert.equal(isWritten('docs/traceability.md', tpl), false);
  assert.equal(isWritten('docs/traceability.md', `${tpl}| FR-1 | STORY-001 | AC-001-1 | tests/list.test.js |\n`), true);
});

test('MF-2-2: open-questions.md never counts as a written output', () => {
  assert.notEqual(isWritten('docs/open-questions.md', '# Open questions\n\n## Q-001 [blocking] Reminders?\n'), true);
});

test('MF-2-2: any other file is written when it exists', () => {
  assert.equal(isWritten('docs/stories/STORY-001.md', WRITTEN.story), true);
  assert.equal(isWritten('docs/audits/STORY-001.md', '# Test audit — STORY-001\n'), true);
  assert.equal(isWritten('docs/reviews/STORY-001.md', '# Review\n'), true);
  assert.equal(isWritten('docs/adr/0001-stack.md', WRITTEN.adr), true);
});

test('MF-2-2: the design system is written once a direction is chosen and filled in', NEEDS, () => {
  const template = newProductFiles().get('docs/ux/design-system.md');
  assert.ok(template, 'fixture check: the template has docs/ux/design-system.md');
  assert.equal(isWritten('docs/ux/design-system.md', WRITTEN.designSystem(template)), true);
});

test('MF-2-2: every Factory template document reads as not written', NEEDS, () => {
  const files = newProductFiles();
  const docs = [...files.keys()].filter(rel => rel.endsWith('.md') && rel !== 'README.md' && rel !== 'docs/status.md' || rel.endsWith('.gitkeep'));
  assert.ok(docs.length >= 15, `the template has its documents (${docs.length})`);
  const written = docs.filter(rel => isWritten(rel, files.get(rel)) === true);
  assert.deepEqual(written, [], 'a fresh product has written nothing yet');
});

test('MF-2-3: a fresh product in Plan is still writing its stories and backlog', NEEDS, () => {
  const r = run('plan', newProductFiles());
  const stories = task(r, STORIES());
  assert.ok(stories.length, 'the plan has the step');
  assert.deepEqual(stories.map(t => t.state), stories.map(() => 'doing'));
  const product = part(r, 'Product'), engineering = part(r, 'Engineering');
  assert.equal(out(product, 'docs/stories/').written, false, 'Product does not deliver stories ✓');
  assert.equal(out(product, 'docs/backlog.md').written, false, 'Product does not deliver backlog ✓');
  assert.equal(out(engineering, 'docs/adr/').written, false, 'Engineering does not deliver ADRs ✓');
  assert.equal(out(engineering, 'CHANGELOG.md').written, false, 'Engineering does not deliver CHANGELOG ✓');
});

test('MF-2-3: once the backlog and a story are written, the step is done', NEEDS, () => {
  const files = newProductFiles();
  files.set('docs/backlog.md', WRITTEN.backlog(files.get('docs/backlog.md')));
  files.set('docs/stories/STORY-001.md', WRITTEN.story);
  const r = run('plan', withResourcePlan(files));
  assert.deepEqual([...new Set(task(r, STORIES()).map(t => t.state))], ['done']);
  assert.equal(out(part(r, 'Product'), 'docs/stories/').written, true);
  assert.equal(out(part(r, 'Product'), 'docs/backlog.md').written, true);
});

test('MF-2-4: a fresh product in Internal release has no audit done', NEEDS, () => {
  const r = run('release', newProductFiles());
  const audits = r.steps.find(s => s.step.id === 'audits');
  assert.notEqual(audits.state, 'done');
  const tasks = task(r, audits.step.name);
  assert.ok(tasks.length, 'the audit step has tasks');
  assert.ok(tasks.every(t => t.state !== 'done'), tasks.map(t => `${t.deptName}: ${t.state}`).join(', '));
});

test('MF-2-4: a fresh product in Internal alpha waits for the CEO to use it', NEEDS, () => {
  const r = run('internal-alpha', newProductFiles());
  const use = task(r, 'Use the product');
  assert.deepEqual(use.map(t => [t.dept, t.state]), [['ceo', 'waiting']]);
  assert.equal(r.steps.find(s => s.step.id === 'use').state, 'active');
  assert.ok(task(r, 'Turn bugs into stories').every(t => t.state !== 'done'), 'nothing is triaged before the CEO used it');
});
