// Commands about a product or video name the branch it lives on (Factory issue #8: "Next step" for a product said
// "not found" because the product lived only on a session branch). whereNote(kind, slug, branch) → '' on main, else a
// paragraph naming the branch; isSessionBranch(branch, slug) → true for branches other than main and app/<slug> or
// studio/<slug>, and other than this run's claude/issue-<n>- branches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whereNote, isSessionBranch, COMMANDS, answerRequest } from '../js/model.js';

test('BR-1: a product on main needs no note', () => {
  assert.equal(whereNote('product', 'tidy-tasks', 'main'), '');
  assert.equal(whereNote('product', 'tidy-tasks', ''), '');
});

test('BR-1: a product on its own branch is named, with the branch to fetch and the ownership rule', () => {
  const n = whereNote('product', 'tidy-tasks', 'claude/kind-ritchie-h16kc5');
  assert.match(n, /`tidy-tasks` is not on main yet/);
  assert.match(n, /branch `claude\/kind-ritchie-h16kc5`/);
  assert.match(n, /git fetch origin claude\/kind-ritchie-h16kc5/);
  assert.match(n, /session-clash/);
  assert.ok(n.startsWith('\n\n'), 'appended as its own paragraph');
});

test('BR-1: a video names its studio folder', () => {
  assert.match(whereNote('video', 'how-to-share', 'studio/how-to-share'), /video `how-to-share` is not on main yet/);
});

test('BR-2: every product command and the answer to a question carry the note', () => {
  const branch = 'claude/kind-ritchie-h16kc5';
  for (const id of ['next', 'gate', 'marketing']) {
    const t = COMMANDS.find(c => c.id === id).text({ product: 'tidy-tasks', gate: 'G3', branch });
    assert.match(t, /branch `claude\/kind-ritchie-h16kc5`/, id);
    assert.doesNotMatch(COMMANDS.find(c => c.id === id).text({ product: 'tidy-tasks', gate: 'G3', branch: 'main' }), /not on main/, id);
  }
  assert.match(COMMANDS.find(c => c.id === 'video').text({ video: 'how-to-share', videoBranch: 'studio/how-to-share' }), /branch `studio\/how-to-share`/);
  const body = answerRequest('tidy-tasks', { id: 'Q-001', title: 'Reminders?' }, 'No.', branch);
  assert.match(body, /branch `claude\/kind-ritchie-h16kc5`/);
  // The note sits outside the quoted team question.
  assert.ok(!body.split('\n').some(l => l.startsWith('>') && l.includes('kind-ritchie')));
});

test('BR-3: session branches are told apart from main, app/<slug>, studio/<slug> and command-run branches', () => {
  assert.equal(isSessionBranch('main', 'tidy-tasks'), false);
  assert.equal(isSessionBranch('app/tidy-tasks', 'tidy-tasks'), false);
  assert.equal(isSessionBranch('studio/how-to-share', 'how-to-share'), false);
  assert.equal(isSessionBranch('claude/issue-8-20261218-2222', 'tidy-tasks'), false);
  assert.equal(isSessionBranch('claude/kind-ritchie-h16kc5', 'tidy-tasks'), true);
  assert.equal(isSessionBranch('app/other', 'tidy-tasks'), true);
});
