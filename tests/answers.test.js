// PL-4: answers cost 0 Actions minutes (SPEC-PLAN.md, CEO decision 2026-12-31: "update to cost 0 minutes").
// Factory's command workflow starts no run for issues titled "[factory] Answer …"; the product session (or the Chief of
// Staff) records the answer at its next session start and closes the issue with "Recorded in <file> (<commit>)".
//
// API contract:
//   - isAnswerCommand(title) in js/model.js (next to answerTitle): true only for titles starting exactly
//     "[factory] Answer Q-" (answerTitle gives "[factory] Answer Q-<id> for <slug>"). Free-text commands such as
//     "[factory] Answer the open questions with my defaults" are not answers: they still start a run and keep the old
//     toast (review finding, Chief of Staff 2026-12-31).
//   - ASSUMPTION: sentToast(title, number) in js/model.js returns the toast shown after a command is sent; js/app.js
//     shows it for every command it sends (postCommand), and the answer dialog no longer shows its own toast.
//   - The question board (questionBoard) does not change: "sent" while the answer issue is open, "answered" once the
//     question file or decisions.md records it; a closed issue alone does not make a question answered (as today).
// The fixtures are invented (demo products only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as model from '../js/model.js';

const { answerTitle, answerRequest, parseQuestions, parseDecisions, questionBoard, waitingItems } = model;
const fn = name => {
  if (typeof model[name] !== 'function') throw new Error(`js/model.js does not export ${name}()`);
  return model[name];
};
const ANSWER_TOAST = n => `Answer saved as #${n}. The team records it at its next session (no GitHub Actions run).`;
const OTHER_TOAST = n => `Sent to the team as #${n}. The Chief of Staff starts in a minute.`;

// ---------- PL-4 isAnswerCommand ----------
test('PL-4: isAnswerCommand is true for the answer commands the app sends', () => {
  const isAnswerCommand = fn('isAnswerCommand');
  assert.equal(isAnswerCommand(answerTitle('tidy-tasks', { id: 'Q-001' })), true);
  assert.equal(isAnswerCommand('[factory] Answer Q-012 for budget-buddy'), true);
  assert.equal(isAnswerCommand('[factory] Answer Q-7 for recipe-planner'), true, 'any title that starts exactly "[factory] Answer Q-"');
});

test('PL-4: isAnswerCommand is false for every other title, free-text "[factory] Answer …" commands included', () => {
  const isAnswerCommand = fn('isAnswerCommand');
  for (const t of ['[factory] Next step for tidy-tasks', '[factory] Approve G1 for tidy-tasks', '[factory] Answers to the review',
    '[factory] Answer the open questions with my defaults', '[factory] Answer all questions for tidy-tasks', '[factory] Answer Q',
    '[factory] Answer q-001 for tidy-tasks', '[Factory] Answer Q-001 for tidy-tasks', '[factory] answer Q-001 for tidy-tasks',
    '[factory] Answer', '[factory] Answer ', '[factory]Answer Q-001 for tidy-tasks', 'Answer Q-001 for tidy-tasks', '[factory] Tidy Tasks: Answer Q-001?',
    ' x [factory] Answer Q-001 for tidy-tasks', '']) {
    assert.equal(isAnswerCommand(t), false, JSON.stringify(t));
  }
  for (const t of [undefined, null, 42]) assert.equal(isAnswerCommand(t), false, `not a title: ${t}`);
});

// ---------- PL-4 the toast ----------
test('PL-4: after an answer, the toast says it is saved and costs no Actions run', () => {
  const sentToast = fn('sentToast');
  assert.equal(sentToast(answerTitle('tidy-tasks', { id: 'Q-004' }), 21), ANSWER_TOAST(21));
  assert.equal(sentToast('[factory] Answer Q-002 for recipe-planner', 7), ANSWER_TOAST(7));
});

test('PL-4: other commands, free-text "Answer …" commands included, keep today\'s toast', () => {
  const sentToast = fn('sentToast');
  for (const [t, n] of [['[factory] Next step for tidy-tasks', 5], ['[factory] Approve G2 for budget-buddy', 6], ['[factory] Answers to the review', 8],
    ['[factory] Answer the open questions with my defaults', 9], ['[factory] Answer all questions for tidy-tasks', 10]]) {
    assert.equal(sentToast(t, n), OTHER_TOAST(n), t);
  }
});

test('PL-4: js/app.js shows sentToast for every command and no other "answer sent" toast', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /sentToast\(/, 'postCommand picks its toast with sentToast');
  assert.doesNotMatch(app, /The Chief of Staff starts in a minute/, 'the words live in one place (js/model.js)');
  assert.doesNotMatch(app, /Answer sent to the team \(#/, 'the answer dialog no longer covers the toast with its own');
});

// ---------- PL-4 the question board does not change ----------
const OQ = '# Open questions — tidy-tasks\n\n' +
  '## Q-001 [blocking] Should the alpha include reminders?\n- Asked by: product-owner · Stage: discover\n- Answer: _pending_\n\n' +
  '## Q-002 How many lists per household?\n- Asked by: product-owner · Stage: discover\n- Answer: _pending_\n\n' +
  '## Q-003 Which colour for done tasks?\n- Asked by: ux-designer · Stage: design\n- Answer: _pending_\n\n' +
  '## Q-004 Sort by due date or by room?\n- Asked by: ux-designer · Stage: design\n- Answer: by room. (2026-12-20)\n';
const DEC = '# Decisions — tidy-tasks\n\n- Q-003 (2026-12-21, CEO): green, as in the mockup.\n';
const qs = parseQuestions(OQ);
const q = id => qs.find(x => x.id === id);
const cmd = (number, title, extra = {}) => ({ number, title, state: 'open', user: { login: 'ceo' }, labels: [{ name: 'factory-command' }],
  html_url: `https://github.com/o/Factory/issues/${number}`, comments: 0, lastComment: null, body: '', ...extra });
const recorded = { user: { login: 'ceo' }, body: 'Recorded in apps/tidy-tasks/docs/decisions.md (abc1234)' };
const products = (decisions = DEC) => [{ slug: 'tidy-tasks', name: 'Tidy Tasks', questions: parseQuestions(OQ), decisions: parseDecisions(decisions) }];
const commands = () => [
  // Sent, no run: nobody has commented.
  cmd(31, answerTitle('tidy-tasks', q('Q-001')), { body: answerRequest('tidy-tasks', q('Q-001'), '(b) No reminders in the alpha.') }),
  // Recorded and closed: decisions.md has it (Q-003); closed but not recorded yet (Q-002).
  cmd(32, answerTitle('tidy-tasks', q('Q-003')), { state: 'closed', comments: 1, lastComment: recorded }),
  cmd(33, answerTitle('tidy-tasks', q('Q-002')), { state: 'closed', comments: 1, lastComment: recorded })
];
const board = (over = {}) => questionBoard({ products: products(), commands: commands(), login: 'ceo', ...over }).filter(i => i.kind === 'question');
const stateOf = (items, id) => items.find(i => i.id === id)?.state;

test('PL-4: a sent answer with no run on it stays "sent" while its issue is open, with its issue and answer', () => {
  const items = board();
  const sent = items.find(i => i.id === 'Q-001');
  assert.equal(sent.state, 'sent');
  assert.equal(sent.issue?.number, 31);
  assert.match(sent.answer, /No reminders in the alpha\./);
});

test('PL-4: an answer is "answered" once decisions.md or the question file records it (as today)', () => {
  const items = board();
  assert.equal(stateOf(items, 'Q-003'), 'answered', 'recorded in decisions.md, issue closed');
  assert.equal(stateOf(items, 'Q-004'), 'answered', 'answered in place');
  assert.equal(stateOf(items, 'Q-002'), 'open', 'closed, but not recorded in the files yet: still open, as today');
});

test('PL-4: recording the answer while the issue is still open: the files win', () => {
  const items = questionBoard({ products: products(`${DEC}- Q-001 (2026-12-31, CEO): no reminders in the alpha.\n`), commands: commands(), login: 'ceo' });
  const q1 = items.find(i => i.kind === 'question' && i.id === 'Q-001');
  assert.deepEqual([q1.state, q1.answer, q1.answeredOn], ['answered', 'no reminders in the alpha.', '2026-12-31']);
});

test('PL-4: a sent answer is not asked again and waits for nobody, without any run', () => {
  const waiting = waitingItems([{ slug: 'tidy-tasks', name: 'Tidy Tasks', stage: 'design', questions: parseQuestions(OQ).filter(x => x.status !== 'answered') }],
    [], [], { commands: commands(), login: 'ceo' });
  const text = waiting.map(w => `${w.kind}: ${w.text || ''}`).join('\n');
  assert.ok(!waiting.some(w => w.kind === 'reply'), `no conversation waits for the CEO:\n${text}`);
  const asks = waiting.find(w => w.kind === 'questions');
  assert.ok(asks, `the unsent questions are still asked:\n${text}`);
  assert.equal(asks.text, 'Tidy Tasks: 2 questions for you', 'Q-002 and Q-003 (open-questions.md has not recorded them); Q-001 is sent, so its blocking count is gone');
});
