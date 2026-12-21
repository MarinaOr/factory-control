// QS-1: reading the team's questions and the CEO's decisions, and one board of what is open, sent and answered.
// Fixtures are invented, for the demo products (Tidy Tasks, Budget Buddy, Recipe Planner). Their shapes follow real
// products: answers marked in place ([answered], or an Answer line with real text), _pending_, long blocking tags,
// answers over several lines, and decisions.md lines.
//
// Signatures chosen for these tests (js/model.js):
//   parseQuestions(text) → [{ id, title, tag, blocking, status, answer, answeredOn, askedBy, stage, affects, options, details }]
//     tag: the text inside [ ] after the id, or '' (or null) when there is none. status: 'open' | 'answered'.
//     answer, options: one line each (continuation lines joined with single spaces), markdown emphasis removed.
//     answeredOn: the last YYYY-MM-DD in the answer, or null. askedBy, stage, affects: '' (or null) when missing.
//   openQuestions(text) → the open ones only, each with at least { id, title, blocking, details } (QS-1-2).
//   parseDecisions(text) → [{ id, date, by, answer, refs }]  date, by: null (or '') when missing; refs: the text after
//     "→" as a string or a list of strings, empty when missing.
//   questionBoard({ products, commands, login }) → items, sorted (QS-1-4):
//     { kind: 'question' | 'reply', product, id, title, blocking, state: 'open' | 'sent' | 'answered', answer, answeredOn, issue }
//     products: [{ slug, name, questions: parseQuestions(…), decisions: parseDecisions(…) }]. product: the product
//     ({ slug, name }) or its name; a reply about no product is "Company". commands: factory-command issues with
//     lastComment, as for waitingItems; login: the CEO's login. A sent item's answer is the CEO's answer from the
//     issue body (answerRequest's "My answer:" part).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../js/model.js';
import { needsFactory, readFactory } from './factory-files.mjs';

const fn = name => (...args) => {
  if (typeof model[name] !== 'function') throw new Error(`js/model.js has no function ${name}`);
  return model[name](...args);
};
const parseQuestions = fn('parseQuestions'), parseDecisions = fn('parseDecisions'), questionBoard = fn('questionBoard');
const { openQuestions, answerRequest, answerTitle, waitingItems } = model;

const OQ = `# Open questions — tidy-tasks

Only **open** questions live here. Agents add them; the Chief of Staff asks the CEO.

## Q-001 [answered] Who uses the first release?
- Asked by: product-owner · Stage: discover · Affects: PRD scope
- Options: (a) couples only (recommended) (b) flatmates and couples (c) families
- Answer: (b) Flatmates and couples. (2026-12-13)

## Q-002 [Answered] Which platform first?
- Asked by: architect · Stage: design
- Options: (a) web app (recommended) (b) native
- Answer: (a) Web app for now; native may come later.
  Chief of Staff note: keep the list logic in its own module, so a
  native shell can reuse it. (2026-12-14)

### Q-003 Do we need a paid domain?
- Asked by: architect · Stage: design · Affects: deploy
- Options: (a) no, use the free URL (recommended) (b) buy one now
- Answer: **(a)** for now, no paid domain (CEO, 2026-12-15); revisit _before_ launch.

## Q-004 Who drafts the starter task templates?
- Asked by: project-manager · Stage: plan · Affects: STORY-002, STORY-005
- Note: not blocking, but the alpha needs a few templates.
- Options: (a) an agent drafts them in batches (recommended: spreads the work) (b) the CEO writes them
  (c) start with none
- Answer: _pending_

## Q-005 [blocking for STORY-004, G4 block] What happens to testers' lists when the trial ends?
- Asked by: compliance-officer · Stage: plan · Affects: privacy notice, STORY-004
- Options: (a) delete them 60 days after the trial (recommended) (b) keep them (c) delete them at once
- Answer: _pending_

## Q-006 [blocking] Should the alpha include reminders?
- Asked by: product-owner · Stage: discover
- Options: (a) yes (b) no (recommended)
- Answer:

## Q-007 Should shared lists have colours?
- Asked by: ux-designer · Stage: design
- Answer: pending

## Q-008 Should the list show due dates?
- Asked by: ux-designer
- Answer: -

## Q-009 [answered] Can members delete tasks others made?
- Asked by: product-owner · Stage: discover · Affects: STORY-003
- Answer: (a) Only the owner.

## Q-010 [Blocking] Is an offline mode needed?
- Asked by: architect · Stage: design
`;

const DEC = `# Decisions — tidy-tasks

Answered questions move here from \`open-questions.md\` as one line each.
Format: \`- Q-007 (YYYY-MM-DD, CEO): only the owner can delete a shared list. → prd FR-12, STORY-004\`

- Q-011 (2026-12-16, CEO): only the owner can delete a shared list. → prd FR-12, STORY-004
- Q-013: no dark mode in the alpha. → ux SCR-3
- The CEO also asked for shorter emails.
- Q-006 (2026-12-17, CEO): no reminders in the alpha.
- Q-001 (2026-12-18, CEO): flatmates and couples; families later.
`;

const byId = (list, id) => list.find(q => q.id === id);
const refsText = r => [].concat(r || []).join(', ');

// ---------- QS-1-1 parseQuestions ----------

test('QS-1-1: parseQuestions returns every question, ## or ###, with its title and tag', () => {
  const qs = parseQuestions(OQ);
  assert.deepEqual(qs.map(q => q.id), ['Q-001', 'Q-002', 'Q-003', 'Q-004', 'Q-005', 'Q-006', 'Q-007', 'Q-008', 'Q-009', 'Q-010']);
  assert.equal(byId(qs, 'Q-001').title, 'Who uses the first release?');
  assert.equal(byId(qs, 'Q-003').title, 'Do we need a paid domain?', 'a ### heading counts');
  assert.equal(byId(qs, 'Q-005').title, 'What happens to testers\' lists when the trial ends?');
  assert.equal(byId(qs, 'Q-005').tag, 'blocking for STORY-004, G4 block');
  assert.equal(byId(qs, 'Q-001').tag, 'answered');
  assert.ok(!byId(qs, 'Q-004').tag, 'no tag');
});

test('QS-1-1: blocking is any tag that starts with "blocking", in any case', () => {
  const qs = parseQuestions(OQ);
  assert.deepEqual(qs.filter(q => q.blocking).map(q => q.id), ['Q-005', 'Q-006', 'Q-010']);
});

test('QS-1-1: answered by the [answered] tag, or by an Answer line with real text', () => {
  const qs = parseQuestions(OQ);
  assert.deepEqual(qs.filter(q => q.status === 'answered').map(q => q.id), ['Q-001', 'Q-002', 'Q-003', 'Q-009'],
    'Q-003 has no tag but a real answer; Q-009 is tagged');
  assert.deepEqual(qs.filter(q => q.status === 'open').map(q => q.id), ['Q-004', 'Q-005', 'Q-006', 'Q-007', 'Q-008', 'Q-010'],
    '_pending_, an empty answer, "pending", "-" and no Answer line are open');
});

test('QS-1-1: the answer joins its lines, drops the emphasis, and gives the last date', () => {
  const qs = parseQuestions(OQ);
  assert.equal(byId(qs, 'Q-001').answer, '(b) Flatmates and couples. (2026-12-13)');
  assert.equal(byId(qs, 'Q-001').answeredOn, '2026-12-13');
  assert.equal(byId(qs, 'Q-002').answer, '(a) Web app for now; native may come later. Chief of Staff note: keep the list logic in its own module, so a native shell can reuse it. (2026-12-14)');
  assert.equal(byId(qs, 'Q-002').answeredOn, '2026-12-14');
  assert.equal(byId(qs, 'Q-003').answer, '(a) for now, no paid domain (CEO, 2026-12-15); revisit before launch.');
  assert.equal(byId(qs, 'Q-003').answeredOn, '2026-12-15');
  assert.equal(byId(qs, 'Q-009').answer, '(a) Only the owner.');
  assert.equal(byId(qs, 'Q-009').answeredOn, null, 'no date in the answer');
});

test('QS-1-1: asked by, stage, affects and options, each part optional', () => {
  const qs = parseQuestions(OQ);
  const q4 = byId(qs, 'Q-004');
  assert.deepEqual([q4.askedBy, q4.stage, q4.affects], ['project-manager', 'plan', 'STORY-002, STORY-005']);
  assert.equal(q4.options, '(a) an agent drafts them in batches (recommended: spreads the work) (b) the CEO writes them (c) start with none');
  const q2 = byId(qs, 'Q-002');
  assert.deepEqual([q2.askedBy, q2.stage], ['architect', 'design']);
  assert.ok(!q2.affects);
  const q8 = byId(qs, 'Q-008');
  assert.equal(q8.askedBy, 'ux-designer');
  assert.ok(!q8.stage && !q8.affects && !q8.options);
});

test('QS-1-1: details are everything under the heading, up to the next one', () => {
  const q4 = byId(parseQuestions(OQ), 'Q-004');
  assert.match(q4.details, /^- Asked by: project-manager/);
  assert.match(q4.details, /\(c\) start with none\n- Answer: _pending_$/);
  assert.doesNotMatch(q4.details, /Q-005/);
});

test('QS-1-1: Factory\'s template has no questions, and process.md\'s example reads as one open, blocking question', needsFactory('templates/app/docs/open-questions.md', 'docs/process.md'), () => {
  assert.deepEqual(parseQuestions(readFactory('templates/app/docs/open-questions.md')), []);
  const block = /## Open questions format[^\n]*\n```\n([\s\S]*?)```/.exec(readFactory('docs/process.md'))[1];
  const [q] = parseQuestions(block);
  assert.deepEqual([q.id, q.blocking, q.status, q.askedBy, q.stage, q.affects], ['Q-007', true, 'open', 'product-owner', 'discover', 'STORY-004']);
  assert.match(q.options, /^\(a\) only the owner/);
});

// ---------- QS-1-2 openQuestions ----------

test('QS-1-2: openQuestions returns only the open questions, in the old shape', () => {
  const open = openQuestions(OQ);
  assert.deepEqual(open.map(q => q.id), ['Q-004', 'Q-005', 'Q-006', 'Q-007', 'Q-008', 'Q-010']);
  const q5 = byId(open, 'Q-005');
  assert.equal(q5.blocking, true, 'a long blocking tag is blocking');
  assert.equal(q5.title, 'What happens to testers\' lists when the trial ends?');
  assert.match(q5.details, /^- Asked by: compliance-officer/);
});

test('QS-1-2: the Overview counts only open questions', () => {
  const p = { slug: 'tidy-tasks', name: 'Tidy Tasks', stage: 'design', questions: openQuestions(OQ), backlogWritten: false };
  const [item] = waitingItems([p], [], []);
  assert.match(item.text, /\b6 questions\b/, item.text);
  assert.match(item.text, /\b3 blocks? the work\b/, item.text);
});

// ---------- QS-1-3 parseDecisions ----------

test('QS-1-3: parseDecisions reads id, date, who, answer and refs, each optional part included or not', () => {
  const d = parseDecisions(DEC);
  assert.deepEqual(d.map(x => x.id), ['Q-011', 'Q-013', 'Q-006', 'Q-001'], 'the Format line and lines without a Q-id are ignored');
  const q11 = byId(d, 'Q-011');
  assert.deepEqual([q11.date, q11.by, q11.answer], ['2026-12-16', 'CEO', 'only the owner can delete a shared list.']);
  assert.match(refsText(q11.refs), /prd FR-12/);
  assert.match(refsText(q11.refs), /STORY-004/);
  const q13 = byId(d, 'Q-013');
  assert.ok(!q13.date && !q13.by, 'no (date, by)');
  assert.equal(q13.answer, 'no dark mode in the alpha.');
  assert.equal(refsText(q13.refs), 'ux SCR-3');
  const q6 = byId(d, 'Q-006');
  assert.equal(q6.answer, 'no reminders in the alpha.');
  assert.equal(refsText(q6.refs), '', 'no refs');
});

test('QS-1-3: Factory\'s decisions template has no decisions', needsFactory('templates/app/docs/decisions.md'), () => {
  assert.deepEqual(parseDecisions(readFactory('templates/app/docs/decisions.md')), []);
});

// ---------- QS-1-4 / QS-1-5 questionBoard ----------

const BB_OQ = '# Open questions — budget-buddy\n\n## Q-002 Round to the cent or to 5 cents?\n- Asked by: product-owner · Stage: discover\n- Answer: _pending_\n';
const BB_DEC = '# Decisions — budget-buddy\n\n- Q-001 (2026-12-19, CEO): two people per bill in the alpha.\n';
const RP_OQ = '# Open questions — recipe-planner\n\n## Q-003 [blocking] Which shops do we read prices from?\n- Asked by: market-analyst · Stage: discover\n- Answer: _pending_\n';
const products = () => [
  { slug: 'tidy-tasks', name: 'Tidy Tasks', questions: parseQuestions(OQ), decisions: parseDecisions(DEC) },
  { slug: 'budget-buddy', name: 'Budget Buddy', questions: parseQuestions(BB_OQ), decisions: parseDecisions(BB_DEC) },
  { slug: 'recipe-planner', name: 'Recipe Planner', questions: parseQuestions(RP_OQ), decisions: [] }
];
const cmd = (number, title, extra = {}) => ({ number, title, state: 'open', user: { login: 'ceo' }, labels: [{ name: 'factory-command' }],
  html_url: `https://github.com/o/Factory/issues/${number}`, comments: 0, lastComment: null, body: '', ...extra });
const bot = { user: { login: 'claude[bot]' }, body: 'Question 1: keep CI on the free tier? (a) yes (b) no' };
const commands = () => {
  const q4 = byId(parseQuestions(OQ), 'Q-004');
  return [
    cmd(21, answerTitle('tidy-tasks', q4), { body: answerRequest('tidy-tasks', q4, '(a) An agent drafts them, ten at a time.') }),
    cmd(22, answerTitle('tidy-tasks', { id: 'Q-007' }), { state: 'closed' }),
    cmd(3, '[factory] Next step for tidy-tasks', { comments: 1, lastComment: bot }),
    cmd(9, '[factory] Weekly finance review', { comments: 1, lastComment: bot }),
    cmd(10, '[factory] Company status report', { comments: 1, lastComment: { user: { login: 'ceo' }, body: '@claude go on' } })
  ];
};
const pname = i => (typeof i.product === 'string' ? i.product : i.product?.name);
const key = i => `${pname(i)} ${i.id || ''}`.trim();
const board = () => questionBoard({ products: products(), commands: commands(), login: 'ceo' });
const questionsOnly = items => items.filter(i => i.kind !== 'reply');

test('QS-1-4: open, sent and answered, with decisions.md counting as answered', () => {
  const items = questionsOnly(board());
  const state = s => items.filter(i => i.state === s).map(key).sort();
  assert.deepEqual(state('open'), ['Budget Buddy Q-002', 'Recipe Planner Q-003', 'Tidy Tasks Q-005', 'Tidy Tasks Q-007', 'Tidy Tasks Q-008', 'Tidy Tasks Q-010'],
    'Q-004 is sent; Q-006 is in decisions.md (a half-done move); a closed answer command (Q-007) does not count');
  assert.deepEqual(state('sent'), ['Tidy Tasks Q-004']);
  assert.deepEqual(state('answered'), ['Budget Buddy Q-001', 'Tidy Tasks Q-001', 'Tidy Tasks Q-002', 'Tidy Tasks Q-003', 'Tidy Tasks Q-006', 'Tidy Tasks Q-009', 'Tidy Tasks Q-011', 'Tidy Tasks Q-013']);
});

test('QS-1-4: a sent answer carries its issue and the CEO\'s answer from the issue body', () => {
  const sent = board().find(i => i.state === 'sent');
  assert.equal(sent.issue?.number, 21);
  assert.match(sent.answer || '', /An agent drafts them, ten at a time\./);
  assert.equal(sent.title, 'Who drafts the starter task templates?');
});

test('QS-1-4: when both files have the answer, decisions.md wins', () => {
  const items = board();
  const q1 = items.find(i => key(i) === 'Tidy Tasks Q-001');
  assert.equal(q1.answer, 'flatmates and couples; families later.');
  assert.equal(q1.answeredOn, '2026-12-18');
  assert.equal(q1.title, 'Who uses the first release?', 'the title still comes from open-questions.md');
  const q6 = items.find(i => key(i) === 'Tidy Tasks Q-006');
  assert.deepEqual([q6.state, q6.answer, q6.answeredOn], ['answered', 'no reminders in the alpha.', '2026-12-17']);
  const q2 = items.find(i => key(i) === 'Tidy Tasks Q-002');
  assert.equal(q2.answeredOn, '2026-12-14', 'answered in place, with its date');
});

test('QS-1-4: sorted open (blocking first, then product, then number), then sent, then answered (newest first, undated last)', () => {
  const items = board();
  const states = items.map(i => i.state);
  const lastOpen = states.lastIndexOf('open'), firstSent = states.indexOf('sent'), lastSent = states.lastIndexOf('sent'), firstAnswered = states.indexOf('answered');
  assert.ok(lastOpen < firstSent && lastSent < firstAnswered, `groups in order: ${states.join(' ')}`);
  const open = questionsOnly(items).filter(i => i.state === 'open').map(key);
  assert.deepEqual(open, ['Recipe Planner Q-003', 'Tidy Tasks Q-005', 'Tidy Tasks Q-010', 'Budget Buddy Q-002', 'Tidy Tasks Q-007', 'Tidy Tasks Q-008']);
  const answered = items.filter(i => i.state === 'answered').map(key);
  assert.deepEqual(answered.slice(0, 6), ['Budget Buddy Q-001', 'Tidy Tasks Q-001', 'Tidy Tasks Q-006', 'Tidy Tasks Q-011', 'Tidy Tasks Q-003', 'Tidy Tasks Q-002']);
  assert.deepEqual(answered.slice(6).sort(), ['Tidy Tasks Q-009', 'Tidy Tasks Q-013'], 'undated last');
});

test('QS-1-5: a conversation that waits for the CEO is an open reply item, under its product or "Company"', () => {
  const replies = board().filter(i => i.kind === 'reply');
  assert.deepEqual(replies.map(i => i.issue?.number).sort((a, b) => a - b), [3, 9], '#10 waits for the team, not the CEO');
  const r3 = replies.find(i => i.issue.number === 3), r9 = replies.find(i => i.issue.number === 9);
  assert.equal(pname(r3), 'Tidy Tasks', 'the product named in the title');
  assert.equal(pname(r9), 'Company');
  for (const r of replies) {
    assert.equal(r.state, 'open');
    assert.match(r.title, r === r3 ? /Next step for tidy-tasks/ : /Weekly finance review/, 'titled with the issue title');
    if (r.href !== undefined) assert.equal(r.href, `#thread-${r.issue.number}`);
  }
});

test('QS-1-4: no products and no commands give an empty board', () => {
  assert.deepEqual(questionBoard({ products: [], commands: [], login: 'ceo' }), []);
});
