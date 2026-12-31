// Unit tests for js/model.js. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  field, known, parseStatus, storyStatus, pickNewest, companyStage, currentMode, isMemberActive, phaseOf, waitingGate,
  parseProposals, decideProposal, renderTemplate, setFactoryFields, agentMarkdown, removeMember, waitingItems, COMMANDS, SLUG_RE, setupRequest, setupTitle,
  validateWorkflows, connectionProblem, lanesFor, interactions, stepGroups, uniqueId, moveItem, callersOf, requiredRule
} from '../js/model.js';
import { FACTORY, needsFactory, readFactory } from './factory-files.mjs';
import { existsSync } from 'node:fs';
const status = (stage, extra = '') => `# Status — demo\n\n- **Stage:** ${stage}\n- **Branch:** app/demo\n${extra}`;

test('field reads bold list fields, drops comments and italic placeholders', () => {
  const t = '- **Platform:** TikTok\n- **Product:** none <!-- or a slug -->\n- **Owner session:** _the session working on this_\n';
  assert.equal(field(t, 'Platform'), 'TikTok');
  assert.equal(field(t, 'Product'), 'none');
  assert.equal(known(field(t, 'Product')), '');
  assert.equal(field(t, 'Owner session'), '');
  assert.equal(field(t, 'Missing'), '');
});

test('parseStatus reads the Factory app template', needsFactory('templates/app/docs/status.md'), () => {
  const t = renderTemplate(readFactory('templates/app/docs/status.md'), { APP_SLUG: 'demo', APP_IDEA: 'An idea', DATE: '2026-12-01' });
  const s = parseStatus(t);
  assert.equal(s.stage, 'discover');
  assert.equal(s.idea, 'An idea');
  assert.equal(s.branch, 'app/demo');
  assert.equal(s.owner, '');
  assert.equal(s.lastDate, '2026-12-01');
  assert.deepEqual(s.gates.map(g => [g.gate, g.status]), [['G1', 'pending'], ['G2', 'pending'], ['G3', 'pending'], ['G4', 'pending'], ['G5', 'pending']]);
});

test('parseStatus maps the old "done" stage to internal-alpha', () => {
  assert.equal(parseStatus(status('done')).stage, 'internal-alpha');
});

test('storyStatus defaults to draft', () => {
  assert.equal(storyStatus('# STORY-001\n- **Status:** done\n'), 'done');
  assert.equal(storyStatus('# STORY-002\n'), 'draft');
});

test('pickNewest prefers the most advanced stage, then the newest log, then a session branch', () => {
  const a = { branch: 'main', stage: 'plan', lastDate: '2026-12-10' };
  const b = { branch: 'claude/x', stage: 'build', lastDate: '2026-12-01' };
  assert.equal(pickNewest([a, b]).branch, 'claude/x');
  const c = { branch: 'main', stage: 'plan', lastDate: '2026-12-01' }, d = { branch: 'app/demo', stage: 'plan', lastDate: '2026-12-05' };
  assert.equal(pickNewest([c, d]).branch, 'app/demo');
  const e = { branch: 'main', stage: 'plan', lastDate: '2026-12-05' }, f = { branch: 'app/demo', stage: 'plan', lastDate: '2026-12-05' };
  assert.equal(pickNewest([e, f]).branch, 'app/demo');
});

test('companyStage follows the products', () => {
  assert.equal(companyStage([]), 0);
  assert.equal(companyStage([{ stage: 'build' }]), 1);
  assert.equal(companyStage([{ stage: 'awaiting-G4' }]), 2);
  assert.equal(companyStage([{ stage: 'external-testing' }]), 3);
  assert.equal(companyStage([{ stage: 'launched' }]), 4);
  assert.equal(companyStage([{ stage: 'launched' }, { stage: 'launched' }]), 5);
});

test('phases and gates', () => {
  assert.equal(phaseOf('awaiting-G2'), 1);
  assert.equal(phaseOf('unknown'), 0);
  assert.equal(waitingGate('awaiting-G3'), 'G3');
  assert.equal(waitingGate('build'), '');
});

test('silenced departments and agents', () => {
  const dept = { active: false, modes: [{ from_stage: 0, name: 'Ideas' }], members: [{ id: 'a' }] };
  assert.equal(currentMode(dept, 1).name, 'Silenced');
  assert.equal(isMemberActive(dept, dept.members[0]), false);
  const on = { modes: [{ from_stage: 0, name: 'Ideas' }, { from_stage: 3, name: 'Campaigns' }] };
  assert.equal(currentMode(on, 1).name, 'Ideas');
  assert.equal(currentMode(on, 3).name, 'Campaigns');
  assert.equal(isMemberActive(on, { active: false }), false);
  assert.equal(isMemberActive(on, {}), true);
});

const PROPOSALS = `# Proposals\n\nFormat:\n\n\`\`\`\n## P-001 · finance · Example in a code block\n- Status: pending\n\`\`\`\n
## P-001 · finance · Use a free CI tier
- Status: pending
- Proposed by: finance-controller · 2026-12-01
- Proposal: keep CI on the free tier
- Decision: _CEO, YYYY-MM-DD, and any conditions_

## P-002 · growth · Add a data analyst
- Status: pending
- Proposed by: org-designer · 2026-12-02
`;

test('parseProposals ignores the example in the code block', () => {
  const ps = parseProposals(PROPOSALS);
  assert.deepEqual(ps.map(p => [p.id, p.department, p.status]), [['P-001', 'finance', 'pending'], ['P-002', 'growth', 'pending']]);
  assert.equal(ps[0].proposal, 'keep CI on the free tier');
});

test('decideProposal rewrites only that proposal', () => {
  const out = decideProposal(PROPOSALS, 'P-001', 'accepted', 'go ahead', '2026-12-16');
  const ps = parseProposals(out);
  assert.equal(ps[0].status, 'accepted');
  assert.equal(ps[1].status, 'pending');
  assert.match(out, /- Decision: CEO, 2026-12-16, accepted: go ahead/);
  assert.match(out, /```\n## P-001 · finance · Example in a code block\n- Status: pending\n```/);
  const two = decideProposal(out, 'P-002', 'parked', '', '2026-12-16');
  assert.match(two, /## P-002[^]*- Status: parked[^]*- Decision: CEO, 2026-12-16, parked\n/);
  assert.throws(() => decideProposal(PROPOSALS, 'P-009', 'accepted', '', 'x'));
});

test('the real proposals file parses', needsFactory('company/proposals.md'), () => {
  const ps = parseProposals(readFactory('company/proposals.md'));
  assert.ok(ps.every(p => /^P-\d+$/.test(p.id)));
});

test('renderTemplate and setFactoryFields', () => {
  assert.equal(renderTemplate('{{A}} and {{A}} {{B}}', { A: 'x', B: 'y' }), 'x and x y');
  const json = setFactoryFields('{"name":"{{APP_SLUG}}","type":"TBD","coverage_threshold":80}', { name: 'Demo', type: 'web app' });
  assert.deepEqual(JSON.parse(json), { name: 'Demo', type: 'web app', coverage_threshold: 80 });
});

test('agentMarkdown writes valid frontmatter', () => {
  const md = agentMarkdown({ id: 'data-analyst', title: 'Data Analyst', description: 'Use for\nmetrics.', tools: ['Read', 'Grep'], department: 'Product', mission: 'Know users.', instructions: '' });
  assert.match(md, /^---\nname: data-analyst\ndescription: Use for metrics\.\ntools: Read, Grep\nmodel: [a-z]+\n---\n/); // which model: MODEL-3-1 in models.test.js
  assert.match(md, /You are the Data Analyst in the Product department/);
});

test('removeMember does not change the original', () => {
  const org = { departments: [{ id: 'd', members: [{ id: 'a' }, { id: 'b' }] }] };
  assert.deepEqual(removeMember(org, 'a').departments[0].members, [{ id: 'b' }]);
  assert.equal(org.departments[0].members.length, 2);
});

test('waitingItems lists gates, videos and pending proposals', () => {
  const items = waitingItems([{ name: 'Demo', stage: 'awaiting-G1' }, { name: 'B', stage: 'build' }],
    [{ title: 'Teaser', stage: 'awaiting-approval' }], [{ id: 'P-1', department: 'finance', title: 't', status: 'pending' }, { id: 'P-2', status: 'accepted' }]);
  assert.deepEqual(items.map(i => i.kind), ['gate', 'video', 'proposal']);
  assert.equal(items[0].text, 'Demo: approve gate G1');
});

test('every command names an existing Factory skill', needsFactory('.claude/skills'), () => {
  for (const c of COMMANDS) {
    const text = c.text({ product: 'demo', video: 'teaser', gate: 'G1' });
    for (const [, path] of text.matchAll(/\((\.claude\/skills\/[^)]+)\)/g)) assert.ok(existsSync(`${FACTORY}/${path}`), `${c.id}: ${path}`);
  }
});

test('the org chart has unique ids that match agent files', needsFactory('company/org.json'), () => {
  const org = JSON.parse(readFactory('company/org.json'));
  const ids = org.departments.flatMap(d => d.members.map(m => m.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const d of org.departments) for (const m of d.members.filter(x => x.kind === 'agent')) {
    assert.ok(existsSync(`${FACTORY}/.claude/agents/${m.id}.md`), m.id);
    assert.ok(SLUG_RE.test(m.id), m.id);
  }
});

// ---- Workflows: the same cases as Factory's tests/test_workflows.py, on the real files ----
const NEEDS_WF = needsFactory('company/workflows.json', 'company/workflow-rules.json', 'company/org.json');
const real = () => ({
  data: JSON.parse(readFactory('company/workflows.json')),
  rules: JSON.parse(readFactory('company/workflow-rules.json')),
  org: JSON.parse(readFactory('company/org.json'))
});
const wfOf = (d, id) => d.workflows.find(w => w.id === id);
const stepOf = (d, wid, sid) => wfOf(d, wid).steps.find(s => s.id === sid);
const errorsAfter = change => { const { data, rules, org } = real(); change(data); return validateWorkflows(data, rules, org); };
const has = (errs, text) => assert.ok(errs.some(e => e.includes(text)), `expected "${text}" in:\n${errs.join('\n')}`);

test('the company workflows are valid', NEEDS_WF, () => {
  const { data, rules, org } = real();
  assert.deepEqual(validateWorkflows(data, rules, org), []);
});

test('rules block removing gates, reordering tests and code, and more rounds', NEEDS_WF, () => {
  has(errorsAfter(d => wfOf(d, 'discover').steps.pop()), 'discover › g1 is required');
  has(errorsAfter(d => Object.assign(stepOf(d, 'design', 'g2'), { kind: 'agents', agents: ['architect'] })), "design › g2 must stay a 'gate' step");
  // Tests before code: swap red and green wherever they are (Factory main 2026-12-26: ux-spec → red → green → … → ux-check → done).
  has(errorsAfter(d => { const s = wfOf(d, 'build-story').steps, r = s.findIndex(x => x.id === 'red'), g = s.findIndex(x => x.id === 'green'); [s[r], s[g]] = [s[g], s[r]]; }), 'red → green');
  has(errorsAfter(d => stepOf(d, 'build-story', 'green').agents.push('test-engineer')), "can't share a step");
  // The code review: in build-story on Factory main, in the hardening batch since the fast track (2026-12-31).
  const review = d => stepOf(d, wfOf(d, 'harden') ? 'harden' : 'build-story', 'review');
  has(errorsAfter(d => { review(d).loop.max = 4; }), 'at most 3 rounds');
  has(errorsAfter(d => { delete review(d).loop; }), 'must keep its retry loop');
  has(errorsAfter(d => { stepOf(d, 'build-story', 'checks').run = ['scripts/gate.sh apps/<slug>']; }), 'must run scripts/check-test-tamper.sh');
  has(errorsAfter(d => stepOf(d, 'discover', 'draft').agents.push('ghost-writer')), "'ghost-writer' is not an agent");
  has(errorsAfter(d => { stepOf(d, 'discover', 'revise').loop.back_to = 'g1'; }), 'only go back to this step or an earlier one');
  has(errorsAfter(d => wfOf(d, 'plan').steps.push({ id: 'more', name: 'More', kind: 'workflow', workflow: 'nope' })), "there is no workflow 'nope'");
  has(errorsAfter(d => wfOf(d, 'build-story').steps.push({ id: 'again', name: 'Again', kind: 'workflow', workflow: 'build' })), 'in a circle');
  has(errorsAfter(d => { stepOf(d, 'discover', 'questions').agents = ['product-owner']; }), "only steps of kind 'agents' name agents");
});

test('the CEO can change ordinary steps and add workflows', NEEDS_WF, () => {
  assert.deepEqual(errorsAfter(d => {
    const draft = stepOf(d, 'discover', 'draft'); draft.agents = draft.agents.filter(a => a !== 'pricing-strategist');
    wfOf(d, 'discover').steps.splice(1, 0, { id: 'ux-sketch', name: 'Quick UX sketch', kind: 'agents', agents: ['ux-designer'] });
    d.workflows.push({ id: 'weekly-video', name: 'Weekly video', group: 'custom', trigger: 'Every Monday', steps: [
      { id: 'plan', name: 'Pick a topic', kind: 'agents', agents: ['content-strategist'] },
      { id: 'make', name: 'Make it', kind: 'workflow', workflow: 'video' }] });
  }), []);
});

test('lanes: CEO, Chief of Staff, then departments in org order', NEEDS_WF, () => {
  const { data, org } = real();
  assert.deepEqual(lanesFor(wfOf(data, 'discover'), org).map(l => l.id), ['ceo', 'chief', 'product', 'marketing']);
  // build-story has the ux-designer (ux-spec, ux-check) since Factory main 2026-12-26: Design comes first in org order.
  assert.deepEqual(lanesFor(wfOf(data, 'build-story'), org).map(l => l.id), ['ceo', 'chief', 'design', 'engineering', 'quality']);
});

test('interactions: who hands work to whom', NEEDS_WF, () => {
  const { data, org } = real();
  const dev = interactions(data, org, 'developer');
  assert.ok(dev.from.some(e => e.who === 'test-engineer' && e.files.includes('tests/')));
  assert.ok(dev.to.some(e => e.who === 'chief'));
  assert.ok(dev.from.some(e => e.who === 'code-reviewer' && /review asks for changes/.test(e.where[0])), 'the review loop sends work back');
  const po = interactions(data, org, 'product-owner');
  assert.ok(po.alongside.some(e => e.who === 'market-analyst'));
  assert.ok(po.to.some(e => e.who === 'ceo'));
});

test('workflow helpers', () => {
  assert.deepEqual(stepGroups([{}, { alongside_previous: true }, {}]), [[0, 1], [2]]);
  assert.equal(uniqueId('Quick UX sketch!', []), 'quick-ux-sketch');
  assert.equal(uniqueId('Draft', ['draft']), 'draft-2');
  assert.equal(uniqueId('1 2 3', []), 'step');
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b'], 0, -1), ['a', 'b']);
  const data = { workflows: [{ id: 'a', steps: [{ kind: 'workflow', workflow: 'b' }] }, { id: 'b', steps: [] }] };
  assert.deepEqual(callersOf(data, 'b'), ['a']);
  assert.equal(requiredRule({ required: [{ workflow: 'a', step: 'x' }] }, 'a', 'x').step, 'x');
  assert.equal(requiredRule({ required: [] }, 'a', 'x'), undefined);
});

test('the run-a-workflow command names the skill and the subject', () => {
  const c = COMMANDS.find(x => x.id === 'workflow');
  assert.equal(c.text({ workflow: 'weekly-video', subject: 'tidy-tasks', notes: '' }),
    'Run the `/workflow` skill (.claude/skills/workflow/SKILL.md) for workflow `weekly-video` on `tidy-tasks`.');
});

test('connection fields are explained before calling GitHub', () => {
  assert.match(connectionProblem({ owner: '', repo: 'Factory', token: 'github_pat_x' }), /Fill in Owner/);
  assert.match(connectionProblem({ owner: 'https://github.com/MarinaOr', repo: 'Factory', token: 'github_pat_x' }), /not a link/);
  assert.match(connectionProblem({ owner: 'MarinaOr', repo: '', token: 'github_pat_x' }), /Repository/);
  assert.match(connectionProblem({ owner: 'MarinaOr', repo: 'Factory', token: '' }), /Paste your GitHub token/);
  assert.match(connectionProblem({ owner: 'MarinaOr', repo: 'Factory', token: 'sk-ant-oat01-abc' }), /Claude token/);
  assert.match(connectionProblem({ owner: 'MarinaOr', repo: 'Factory', token: 'github_pat_a b' }), /space or line break/);
  assert.equal(connectionProblem({ owner: 'MarinaOr', repo: 'Factory', token: 'github_pat_abc' }), '');
});

test('Ask Claude wraps a plain-words request for the /change-setup skill', () => {
  const body = setupRequest('Add a Legal team\nthat checks contracts', [{ kind: 'department', id: 'legal', name: 'Legal' }]);
  assert.match(body, /^Run the `\/change-setup` skill \(\.claude\/skills\/change-setup\/SKILL\.md\)/);
  assert.match(body, /\n> Add a Legal team\n> that checks contracts\n/);
  assert.match(body, /- Department: Legal \(`legal`\)/);
  assert.match(body, /open a pull request for me to merge/);
  assert.doesNotMatch(setupRequest('x'), /It is about/);
  assert.equal(setupTitle('  Split the developer\nmore'), 'Change the setup: Split the developer');
  assert.equal(setupTitle('a'.repeat(80)).length, 'Change the setup: '.length + 60);
  assert.ok(COMMANDS.find(c => c.id === 'setup').wrap);
});

test('the /change-setup skill exists in Factory', needsFactory('.claude/skills'), () => {
  const [, path] = /\((\.claude\/skills\/[^)]+)\)/.exec(setupRequest('x'));
  assert.ok(existsSync(`${FACTORY}/${path}`), path);
});
