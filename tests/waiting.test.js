// MF-5: one complete "Waiting for you" list (js/model.js waitingItems).
//
// Signature chosen for the new inputs (the spec leaves it open):
//   waitingItems(products, videos, proposals, { commands = [], login = '' } = {})
//     products[i]: { slug, name, stage, questions: [{ id, blocking, title }], backlogWritten: boolean }
//                  questions = openQuestions(open-questions.md) and backlogWritten = isWritten('docs/backlog.md', text),
//                  both read from the product's live branch in load().
//     videos[i]:   { slug, title, stage, approvals: [{ step, status }], written: { 'brief.md': bool, 'script.md': bool } }
//                  approvals = parseStatus(status.md).approvals, the rows of its "## CEO approvals" table.
//     commands:    the factory-command issues, each with lastComment: { user: { login }, body } or null
//                  (the last comment of each open issue, read in load()); login: the CEO's login (state.cfg.login).
//   New items carry a link in `href`: '#product-<slug>' for a product, '#thread-<n>' (or the issue's html_url) for an issue.
//   The existing items (gates, final cuts, proposals) and their kinds stay as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../js/model.js';
import { productTasks } from '../js/progress.js';
import { needsFactory, factoryJson, templateFiles } from './factory-files.mjs';

const { waitingItems, parseStatus } = model;
const tidy = (extra = {}) => ({ slug: 'tidy-tasks', name: 'Tidy Tasks', stage: 'design', questions: [], backlogWritten: false, ...extra });
const Q = (id, blocking = false) => ({ id, blocking, title: `Question ${id}?` });
const approvals = (brief = 'pending', script = 'pending') => [{ step: 'Brief', status: brief }, { step: 'Script', status: script }, { step: 'Final video', status: 'pending' }, { step: 'Posted (by the CEO)', status: 'pending' }];
const video = (stage, written = {}, appr = approvals()) => ({ slug: 'how-to-share', title: 'how-to-share', stage, approvals: appr, written: { 'brief.md': false, 'script.md': false, ...written } });
const issue = (n, title, last, state = 'open') => ({ number: n, title, state, html_url: `https://github.com/o/Factory/issues/${n}`, labels: [{ name: 'factory-command' }], lastComment: last === null ? null : { user: { login: last }, body: 'Question 1: reminders? (a) yes (b) no' } });
const texts = items => items.map(i => i.text);

test('MF-5-1: (a) a product with open questions asks the CEO to answer them, linking to the product', () => {
  const items = waitingItems([tidy({ questions: [Q('Q-001', true), Q('Q-002')] })], [], []);
  assert.equal(items.length, 1);
  assert.match(items[0].text, /^Tidy Tasks: 2 questions for you\b/); // TH-2-27 wording
  assert.match(items[0].text, /\(1 blocks the work\)/, 'the title says how many are blocking');
  assert.equal(items[0].href, '#questions?product=tidy-tasks', 'TH-2-27: to the Questions screen, filtered');
  assert.equal(items[0].product.slug, 'tidy-tasks');
});

test('MF-5-1: (a) one question reads in the singular and non-blocking questions count too', () => {
  const [one] = waitingItems([tidy({ questions: [Q('Q-003')] })], [], []);
  assert.match(one.text, /^Tidy Tasks: 1 question for you\b/);
  assert.doesNotMatch(one.text, /blocks? the work/);
  assert.deepEqual(waitingItems([tidy({ questions: [] })], [], []), [], 'no questions, no item');
});

test('MF-5-1: (b) a video brief waits for approval once brief.md is written, at stage brief', () => {
  const [item, ...rest] = waitingItems([], [video('brief', { 'brief.md': true })], []);
  assert.equal(rest.length, 0);
  assert.match(item.text, /how-to-share/);
  assert.match(item.text, /approve the brief/i);
  assert.equal(item.video.slug, 'how-to-share');
  assert.deepEqual(waitingItems([], [video('brief', { 'brief.md': false })], []), [], 'not before the brief is written');
  assert.deepEqual(waitingItems([], [video('brief', { 'brief.md': true }, approvals('approved'))], []), [], 'not once it is approved');
});

test('MF-5-1: (b) a video script waits for approval once script.md is written, at stage script', () => {
  const items = waitingItems([], [video('script', { 'brief.md': true, 'script.md': true }, approvals('approved'))], []);
  assert.equal(items.length, 1);
  assert.match(items[0].text, /how-to-share/);
  assert.match(items[0].text, /script/i);
  assert.doesNotMatch(items[0].text, /brief/i);
  assert.deepEqual(waitingItems([], [video('script', { 'brief.md': true, 'script.md': false }, approvals('approved'))], []), []);
  assert.deepEqual(waitingItems([], [video('script', { 'brief.md': true, 'script.md': true }, approvals('approved', 'approved'))], []), []);
});

test('MF-5-1: (b) only the approval of the video\'s current step counts', () => {
  // The final cut is the only thing waiting at awaiting-approval, even though the template's Brief and Script rows say pending.
  const items = waitingItems([], [{ ...video('awaiting-approval', { 'brief.md': true, 'script.md': true }), title: 'launch-teaser' }], []);
  assert.deepEqual(texts(items), ['Video launch-teaser: approve the final cut']);
  assert.deepEqual(waitingItems([], [video('storyboard', { 'brief.md': true, 'script.md': true })], []), []);
});

test('MF-5-1: (b) the CEO approvals table is read from a video\'s status.md', () => {
  const s = parseStatus('# Status — v\n\n- **Stage:** script\n\n## CEO approvals\n| Step | Status | Date | Notes |\n|---|---|---|---|\n| Brief | approved | 2026-12-12 | |\n| Script | pending | | |\n\n## Log\n');
  assert.deepEqual(s.approvals.map(a => [a.step, a.status]), [['Brief', 'approved'], ['Script', 'pending']]);
});

test('MF-5-1: (b) the Factory video template has the four CEO approvals, all pending', needsFactory('templates/video/status.md'), () => {
  const files = templateFiles('templates/video', { VIDEO_SLUG: 'how-to-share', VIDEO_IDEA: 'How to share a list', DATE: '2026-12-11' });
  const s = parseStatus(files.get('status.md'));
  assert.deepEqual(s.approvals.map(a => [a.step, a.status]), [['Brief', 'pending'], ['Script', 'pending'], ['Final video', 'pending'], ['Posted (by the CEO)', 'pending']]);
  assert.equal(s.gates.length, 0, 'approvals are not gates');
});

test('MF-5-1: (c) a product in Plan with its backlog written waits for the backlog approval', () => {
  const items = waitingItems([tidy({ stage: 'plan', backlogWritten: true })], [], []);
  assert.deepEqual(texts(items), ['Approve the backlog for Tidy Tasks']);
  assert.equal(items[0].href, '#product-tidy-tasks');
  assert.deepEqual(waitingItems([tidy({ stage: 'plan', backlogWritten: false })], [], []), [], 'not before the backlog is written');
  assert.deepEqual(waitingItems([tidy({ stage: 'build', backlogWritten: true })], [], []), [], 'not after Plan');
});

test('MF-5-1: (d) an open command whose last comment is the team\'s waits for the CEO\'s reply', () => {
  const commands = [issue(3, '[factory] Next step for tidy-tasks', 'claude[bot]'), issue(4, '[factory] Finance review', 'ceo'),
    issue(5, '[factory] Growth review', 'claude[bot]', 'closed'), issue(6, '[factory] Company status report', null)];
  const items = waitingItems([], [], [], { commands, login: 'ceo' });
  assert.equal(items.length, 1, texts(items).join('\n'));
  assert.match(items[0].text, /^Reply to the team: (\[factory\] )?Next step for tidy-tasks$/);
  assert.ok(['#thread-3', 'https://github.com/o/Factory/issues/3'].includes(items[0].href), `links to the issue: ${items[0].href}`);
});

test('MF-5-1: (d) the CEO is whoever the token belongs to', () => {
  const commands = [issue(3, '[factory] Next step for tidy-tasks', 'marina')];
  assert.equal(waitingItems([], [], [], { commands, login: 'marina' }).length, 0);
  assert.equal(waitingItems([], [], [], { commands, login: 'ceo' }).length, 1);
});

test('MF-5-1: one list with everything, gates, final cuts and proposals included', () => {
  const products = [tidy({ stage: 'plan', questions: [Q('Q-001', true)], backlogWritten: true }), { slug: 'recipe-planner', name: 'Recipe Planner', stage: 'awaiting-G1', questions: [], backlogWritten: false }];
  const videos = [{ ...video('awaiting-approval', { 'brief.md': true, 'script.md': true }), slug: 'launch-teaser', title: 'launch-teaser' }, video('script', { 'brief.md': true, 'script.md': true }, approvals('approved'))];
  const proposals = [{ id: 'P-001', department: 'finance', title: 'Keep CI on the free tier', status: 'pending' }, { id: 'P-002', status: 'accepted' }];
  const items = waitingItems(products, videos, proposals, { commands: [issue(3, '[factory] Next step for tidy-tasks', 'claude[bot]')], login: 'ceo' });
  const t = texts(items);
  assert.equal(items.length, 7, t.join('\n'));
  for (const re of [/^Recipe Planner: approve gate G1$/, /^Video launch-teaser: approve the final cut$/, /^P-001 \(finance\): Keep CI on the free tier$/,
    /^Tidy Tasks: 1 question for you/, /^Approve the backlog for Tidy Tasks$/, /how-to-share.*script|script.*how-to-share/i, /^Reply to the team: /]) {
    assert.ok(t.some(x => re.test(x)), `${re} in:\n${t.join('\n')}`);
  }
});

test('MF-5-1: the old three-argument call still works', () => {
  const items = waitingItems([{ name: 'Demo', stage: 'awaiting-G1' }], [], []);
  assert.deepEqual(texts(items), ['Demo: approve gate G1']);
});

test('MF-5-2: every product with a task waiting for the CEO is in the list', needsFactory('company/workflows.json', 'company/org.json'), () => {
  const workflows = factoryJson('company/workflows.json'), org = factoryJson('company/org.json');
  const docs = new Map([['docs/backlog.md', { written: true }], ['docs/stories/STORY-001.md', { written: true }], ['docs/resources.md', { written: true }]]);
  const products = [
    tidy({ stage: 'plan', backlogWritten: true }),
    { slug: 'recipe-planner', name: 'Recipe Planner', stage: 'awaiting-G2', questions: [], backlogWritten: false },
    { slug: 'habit-coach', name: 'Habit Coach', stage: 'discover', questions: [Q('Q-001', true)], backlogWritten: false }
  ];
  const items = waitingItems(products, [], []);
  for (const p of products) {
    const r = productTasks({ product: p, docs, stories: [], questions: p.questions, workflows, org });
    const needsYou = r.tasks.some(t => t.state === 'waiting');
    assert.ok(needsYou, `${p.name} needs the CEO (fixture check)`);
    assert.ok(items.some(i => i.product?.slug === p.slug), `${p.name} is flagged "Needs you", so it is in the list:\n${texts(items).join('\n')}`);
  }
});
