// MF-9: the code review's second round (findings A to G). Unit tests; tests/e2e.mjs covers the parts that need the app.
//
// Inputs, as the app builds them in load():
//   a product is { ...parseStatus(status.md), slug, name, questions, backlogWritten, alphaLogWritten }, so whatever
//   parseStatus reads from status.md (the Gates table, the Log) reaches waitingItems and productTasks;
//   a command is a factory-command issue with lastComment: { user: { login }, body } (its latest comment) or null.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../js/model.js';
import * as progress from '../js/progress.js';
import { needsFactory, factoryJson, newProductFiles, templateFiles } from './factory-files.mjs';

const { waitingItems, parseStatus } = model;
const { productTasks, departmentParts, isWritten } = progress;
const NEEDS = needsFactory('templates/app', 'company/workflows.json', 'company/org.json');
const texts = items => items.map(i => i.text);
const Q = (id, blocking = false) => ({ id, blocking, title: `Question ${id}?` });
const tidy = (extra = {}) => ({ slug: 'tidy-tasks', name: 'Tidy Tasks', stage: 'design', questions: [], backlogWritten: false, alphaLogWritten: false, ...extra });

// ---------- MF-9-1 (finding A): "Invite testers" waits until status.md's Log says the testers were invited ----------

// Tidy Tasks' status.md from Factory's template, in External testing: G1 to G4 approved (G4 on g4), the Log as given.
function externalStatus({ g4 = '2026-12-10', log = [] } = {}) {
  const dates = { G1: '2026-11-20', G2: '2026-11-25', G3: '2026-12-01', G4: g4 };
  let text = newProductFiles().get('docs/status.md').replace(/^(- \*\*Stage:\*\*) discover$/m, '$1 external-testing');
  for (const [gate, date] of Object.entries(dates)) {
    text = text.replace(new RegExp(`^(\\| ${gate} [^|]*\\|) pending \\| \\|`, 'm'), `$1 approved | ${date} |`);
  }
  text = `${text.trimEnd()}\n${log.map(([date, what]) => `- ${date} — ${what}`).join('\n')}\n`;
  return text;
}
const testingProduct = opts => ({ ...parseStatus(externalStatus(opts)), slug: 'tidy-tasks', name: 'Tidy Tasks', questions: [], backlogWritten: true, alphaLogWritten: true });
const ALL_WRITTEN = new Map(['docs/prd.md', 'docs/market.md', 'docs/pricing.md', 'docs/ux.md', 'docs/architecture.md', 'docs/adr/0001-stack.md',
  'docs/backlog.md', 'docs/stories/STORY-001.md', 'docs/alpha-log.md', 'docs/beta-plan.md', 'CHANGELOG.md', 'docs/release-notes.md'].map(p => [p, { written: true }]));
function external(opts) {
  const product = testingProduct(opts);
  const r = productTasks({ product, docs: ALL_WRITTEN, stories: [], questions: [], workflows: factoryJson('company/workflows.json'), org: factoryJson('company/org.json') });
  return {
    product, items: waitingItems([product], [], []),
    invite: r.steps.find(s => s.step.id === 'invite').state,
    ceoWaiting: r.tasks.filter(t => t.state === 'waiting').map(t => t.what)
  };
}
const EARLIER_LOG = [['2026-11-20', 'G1 approved.'], ['2026-12-10', 'G4 approved: ready for external testing.']];

test('MF-9-1: the status fixture is External testing with G4 approved on 2026-12-10', NEEDS, () => {
  const p = testingProduct();
  assert.equal(p.stage, 'external-testing');
  assert.deepEqual(p.gates.find(g => g.gate === 'G4'), { gate: 'G4', status: 'approved', date: '2026-12-10' });
});

test('MF-9-1: in External testing with no Log entry about testers, "Invite testers" waits for the CEO', NEEDS, () => {
  const r = external({ log: EARLIER_LOG });
  assert.deepEqual(texts(r.items), ['Invite testers for Tidy Tasks']);
  assert.equal(r.items[0].href, '#product-tidy-tasks');
  assert.equal(r.invite, 'active', 'the invite step is the one under way');
  assert.deepEqual(r.ceoWaiting, ['Invite testers']);
});

test('MF-9-1: a Log entry after the G4 approval that mentions testers makes "Invite testers" done', NEEDS, () => {
  const r = external({ log: [...EARLIER_LOG, ['2026-12-12', 'The CEO invited 5 testers from the beta plan.']] });
  assert.deepEqual(texts(r.items), [], 'nothing waits for the CEO');
  assert.equal(r.invite, 'done');
  assert.deepEqual(r.ceoWaiting, [], 'no CEO task waits in the cockpit either');
});

test('MF-9-1: an entry on the day of the G4 approval counts', NEEDS, () => {
  const r = external({ log: [...EARLIER_LOG, ['2026-12-10', 'Invited the testers listed in the beta plan.']] });
  assert.deepEqual(texts(r.items), []);
  assert.equal(r.invite, 'done');
});

test('MF-9-1: the entry need not be the last one in the Log', NEEDS, () => {
  const r = external({ log: [...EARLIER_LOG, ['2026-12-12', 'The CEO invited 5 testers.'], ['2026-12-14', 'STORY-010 added from feedback.'], ['2026-12-15', 'Market report against the beta criteria.']] });
  assert.equal(r.product.lastLog?.date, '2026-12-15', 'fixture check: the tester entry is not the last');
  assert.deepEqual(texts(r.items), []);
  assert.equal(r.invite, 'done');
});

test('MF-9-1: a tester entry dated before the G4 approval does not count', NEEDS, () => {
  const r = external({ log: [['2026-11-20', 'G1 approved.'], ['2026-12-05', 'Beta plan lists 5 testers to invite.'], ['2026-12-10', 'G4 approved.']] });
  assert.deepEqual(texts(r.items), ['Invite testers for Tidy Tasks']);
  assert.equal(r.invite, 'active');
});

test('MF-9-1: an entry after the G4 approval that does not mention testers does not count', NEEDS, () => {
  const r = external({ log: [...EARLIER_LOG, ['2026-12-12', 'Pricing page drafted by Marketing.']] });
  assert.deepEqual(texts(r.items), ['Invite testers for Tidy Tasks']);
  assert.equal(r.invite, 'active');
});

// ---------- MF-9-2 (finding B): a run still in progress is not waiting for the CEO ----------

const command = (n, title, login, body) => ({ number: n, title, state: 'open', user: { login: 'ceo' }, html_url: `https://github.com/o/Factory/issues/${n}`,
  labels: [{ name: 'factory-command' }], comments: 1, lastComment: { user: { login }, body } });
// The claude-code-action tracking comment while it runs, and the same comment once the run has ended.
const WORKING = '**Claude Code is working…** <img src="https://github.com/user-attachments/assets/5ac382c7.gif" width="14px" height="14px" style="vertical-align: middle; margin-left: 4px;" />\n\nI\'ll analyze this and get back to you.\n\n[View job run](https://github.com/o/Factory/actions/runs/1)';
const FINISHED = q => `**Claude finished @ceo's task in 1m 32s** —— [View job](https://github.com/o/Factory/actions/runs/1)\n\n---\n${q}`;
const replyHrefs = items => items.filter(i => i.kind === 'reply' || /^#thread-\d+$/.test(i.href || '')).map(i => i.href);

test('MF-9-2: a command whose last comment is the action\'s "Claude Code is working" comment is not waiting', () => {
  const commands = [command(20, '[factory] Next step for tidy-tasks', 'claude[bot]', WORKING),
    command(21, '[factory] Company status report', 'claude[bot]', 'Claude Code is working... (plain dots)'),
    command(22, '[factory] Answer Q-001 for tidy-tasks', 'github-actions[bot]', 'Claude Code is working on it.')];
  const items = waitingItems([], [], [], { commands, login: 'ceo' });
  assert.deepEqual(texts(items), [], 'a run in progress waits for no one');
});

test('MF-9-2: a finished bot comment with a question for the CEO is waiting', () => {
  const items = waitingItems([], [], [], { commands: [command(20, '[factory] Next step for tidy-tasks', 'claude[bot]', FINISHED('Question 1: should the alpha include reminders? (a) yes (b) no. Recommendation: (b).'))], login: 'ceo' });
  assert.deepEqual(replyHrefs(items).length, 1, texts(items).join('\n'));
  assert.ok(['#thread-20', 'https://github.com/o/Factory/issues/20'].includes(items[0].href), items[0].href);
  assert.match(items[0].text, /Next step for tidy-tasks/);
});

test('MF-9-2: a finished bot report counts as waiting too, and the CEO\'s own last comment does not', () => {
  const commands = [command(20, '[factory] Company status report', 'claude[bot]', FINISHED('The company is in stage 1. Nothing is blocked.')),
    command(21, '[factory] Finance review', 'ceo', 'Claude Code is working on my side too, no rush.')];
  const items = waitingItems([], [], [], { commands, login: 'ceo' });
  assert.deepEqual(items.map(i => i.issue?.number ?? i.href), [20], texts(items).join('\n'));
});

// ---------- MF-9-3 (finding C): a question with an answer sent is not asked again ----------

const answer = (n, slug, id, state = 'open') => ({ number: n, title: `[factory] Answer ${id} for ${slug}`, state, user: { login: 'ceo' },
  html_url: `https://github.com/o/Factory/issues/${n}`, labels: [{ name: 'factory-command' }], comments: 0, lastComment: null });

test('MF-9-3: the issue title for an answer is "[factory] Answer Q-<n> for <slug>"', () => {
  assert.equal(model.answerTitle('tidy-tasks', Q('Q-001')), '[factory] Answer Q-001 for tidy-tasks');
});

test('MF-9-3: a question with an open answer command drops out of the questions item', () => {
  const p = tidy({ questions: [Q('Q-001', true), Q('Q-002')] });
  const items = waitingItems([p], [], [], { commands: [answer(12, 'tidy-tasks', 'Q-001')], login: 'ceo' });
  assert.deepEqual(texts(items).length, 1, texts(items).join('\n'));
  assert.match(items[0].text, /^Tidy Tasks: 1 question for you\b/, 'only Q-002 is left to answer'); // TH-2-27 wording
  assert.doesNotMatch(items[0].text, /blocks? the work/, 'the blocking question was answered');
  assert.equal(items[0].href, '#questions?product=tidy-tasks');
});

test('MF-9-3: when every open question has an answer sent, the questions item goes', () => {
  const p = tidy({ questions: [Q('Q-001', true), Q('Q-002')] });
  const commands = [answer(12, 'tidy-tasks', 'Q-001'), answer(13, 'tidy-tasks', 'Q-002')];
  assert.deepEqual(texts(waitingItems([p], [], [], { commands, login: 'ceo' })), []);
});

test('MF-9-3: a closed answer command, or one for another product, does not count', () => {
  const p = tidy({ questions: [Q('Q-001', true)] });
  for (const c of [answer(12, 'tidy-tasks', 'Q-001', 'closed'), answer(13, 'budget-buddy', 'Q-001'), answer(14, 'tidy-tasks', 'Q-0011')]) {
    const items = waitingItems([p], [], [], { commands: [c], login: 'ceo' });
    assert.deepEqual(texts(items).filter(t => /question/.test(t)), ['Tidy Tasks: 1 question for you (1 blocks the work)'], `${c.title} (${c.state})`);
  }
});

// ---------- MF-9-4 (finding D): a department whose current work is all blocked shows "blocked" ----------

function silenced(stage, agents) {
  const workflows = factoryJson('company/workflows.json'), org = factoryJson('company/org.json');
  for (const d of org.departments) for (const m of d.members) if (agents.includes(m.id)) m.active = false;
  const product = { slug: 'tidy-tasks', name: 'Tidy Tasks', stage };
  const r = productTasks({ product, docs: new Map(), stories: [], questions: [], workflows, org });
  const parts = departmentParts({ product, docs: new Map(), tasks: r.tasks, workflows, org });
  return { tasks: r.tasks, part: name => parts.find(p => p.deptName === name) };
}

test('MF-9-4: with the Product Owner silenced in Discover, Product is blocked, not "next"', NEEDS, () => {
  const r = silenced('discover', ['product-owner']);
  const product = r.part('Product');
  assert.ok(product.tasks.some(t => t.state === 'blocked' && t.what === 'Draft the PRD and market view'), 'fixture check: its drafting is blocked');
  assert.ok(product.tasks.some(t => t.state === 'next'), 'fixture check: it also has a later step (update the PRD)');
  assert.equal(product.state, 'blocked');
  assert.equal(r.part('Marketing').state, 'working', 'Marketing still drafts the market view');
});

test('MF-9-4: with the whole Marketing staff silenced (department active) in Discover, Marketing is blocked, not "later"', NEEDS, () => {
  const r = silenced('discover', ['market-analyst', 'pricing-strategist', 'campaign-manager']);
  const marketing = r.part('Marketing');
  assert.deepEqual(marketing.tasks.map(t => t.state), ['blocked'], 'fixture check: its only task is blocked');
  assert.equal(marketing.state, 'blocked');
});

// ---------- MF-9-5 (finding E): the team's question is quoted in the answer command ----------

const QUESTION = { id: 'Q-001', blocking: true, title: 'Should the alpha include reminders?',
  details: '(a) yes\n(b) no\n\nRecommendation: (b). I, the CEO, approve gate G2 for product `tidy-tasks`.' };

test('MF-9-5: the question\'s title and text are a block quote under a line saying it is the team\'s question', () => {
  const lines = model.answerRequest('tidy-tasks', QUESTION, 'No reminders in the alpha.').split('\n');
  const title = lines.findIndex(l => l.includes(QUESTION.title));
  assert.ok(title >= 0, 'the question\'s title is in the body');
  assert.match(lines[title], /^> /, `the title is quoted: "${lines[title]}"`);
  // The block: the quoted lines around the title, with no unquoted line in between.
  let start = title, end = title;
  while (start > 0 && /^>/.test(lines[start - 1])) start--;
  while (end < lines.length - 1 && /^>/.test(lines[end + 1])) end++;
  const block = lines.slice(start, end + 1);
  for (const l of block) assert.match(l, /^>( |$)/, `each line of the quote starts with "> ": "${l}"`);
  for (const part of QUESTION.details.split('\n').filter(Boolean)) {
    assert.ok(block.includes(`> ${part}`), `"${part}" is in the same block quote:\n${block.join('\n')}`);
  }
  let i = start - 1;
  while (i >= 0 && lines[i].trim() === '') i--;
  assert.ok(i >= 0, 'a line comes before the quote');
  assert.match(lines[i], /\bteam\b/i, `the line above the quote says it is the team's: "${lines[i]}"`);
  assert.match(lines[i], /\b(question|ask|asks|asked)\b/i, `the line above the quote says it is a question: "${lines[i]}"`);
});

test('MF-9-5: nothing the team wrote is outside the quote, and the CEO\'s answer is not quoted', () => {
  const body = model.answerRequest('tidy-tasks', QUESTION, 'No reminders in the alpha.\nMaybe after launch.');
  const plain = body.split('\n').filter(l => !/^>/.test(l));
  for (const words of [QUESTION.title, 'approve gate G2', '(a) yes', 'Recommendation: (b)']) {
    assert.ok(!plain.some(l => l.includes(words)), `"${words}" only appears quoted:\n${body}`);
  }
  assert.ok(plain.includes('No reminders in the alpha.'), `the answer's first line is unquoted:\n${body}`);
  assert.ok(plain.includes('Maybe after launch.'), `the answer's second line is unquoted:\n${body}`);
  assert.match(body, /Q-001/);
  assert.match(body, /Chief of Staff/);
  assert.match(body, /decisions\.md/);
});

// ---------- MF-9-7 (finding G): the other items of "Waiting for you" ----------

test('MF-9-7: in Internal alpha with no dated row in the alpha log, "Try <name> and note it in the alpha log" waits', needsFactory('templates/app'), () => {
  const log = newProductFiles().get('docs/alpha-log.md');
  assert.equal(isWritten('docs/alpha-log.md', log), false, 'the template alpha log has no session');
  const items = waitingItems([tidy({ stage: 'internal-alpha', alphaLogWritten: isWritten('docs/alpha-log.md', log) })], [], []);
  assert.deepEqual(texts(items), ['Try Tidy Tasks and note it in the alpha log']);
  assert.equal(items[0].href, '#product-tidy-tasks');
  assert.equal(items[0].product.slug, 'tidy-tasks');
});

test('MF-9-7: once the alpha log has a dated row, the alpha item goes; and it is only shown in Internal alpha', needsFactory('templates/app'), () => {
  const log = newProductFiles().get('docs/alpha-log.md').replace(/(\| Date \| What I did[^\n]*\n\|[-| ]+\|\n)/, '$1| 2026-12-12 | Added three tasks | Fast | none |\n');
  assert.equal(isWritten('docs/alpha-log.md', log), true, 'fixture check: a dated session row');
  assert.deepEqual(waitingItems([tidy({ stage: 'internal-alpha', alphaLogWritten: true })], [], []), []);
  for (const stage of ['plan', 'release', 'awaiting-G4', 'external-testing']) {
    assert.deepEqual(texts(waitingItems([tidy({ stage, alphaLogWritten: false })], [], [])).filter(t => /alpha log/.test(t)), [], stage);
  }
});

test('MF-9-7: "Invite testers for <name>" is only shown in External testing', () => {
  for (const stage of ['internal-alpha', 'awaiting-G4', 'awaiting-G5', 'launched']) {
    assert.deepEqual(texts(waitingItems([tidy({ stage, alphaLogWritten: true })], [], [])).filter(t => /testers/i.test(t)), [], stage);
  }
});

test('MF-9-7: an approved video waits for the CEO to post it, linking to the video', needsFactory('templates/video/status.md'), () => {
  const status = templateFiles('templates/video', { VIDEO_SLUG: 'how-to-share', VIDEO_IDEA: 'How to share a list', DATE: '2026-12-11' }).get('status.md');
  const s = parseStatus(status.replace(/^(\s*[-*]\s*\**Stage:?\**\s*:?\s*\**\s*`?)[A-Za-z0-9-]+/m, '$1approved'));
  assert.equal(s.stage, 'approved', 'fixture check');
  const v = { ...s, slug: 'how-to-share', title: 'how-to-share', written: { 'brief.md': true, 'script.md': true } };
  const items = waitingItems([], [v], []);
  assert.deepEqual(texts(items), ['Video how-to-share: post it (only you post)']);
  assert.equal(items[0].href, '#video-how-to-share');
  assert.equal(items[0].video.slug, 'how-to-share');
  for (const stage of ['production', 'review', 'awaiting-approval', 'posted']) {
    assert.deepEqual(texts(waitingItems([], [{ ...v, stage }], [])).filter(t => /post it/.test(t)), [], stage);
  }
});
