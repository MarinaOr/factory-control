// Unit tests for js/model.js. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  field, known, parseStatus, storyStatus, pickNewest, companyStage, currentMode, isMemberActive, phaseOf, waitingGate,
  parseProposals, decideProposal, renderTemplate, setFactoryFields, agentMarkdown, removeMember, waitingItems, COMMANDS, SLUG_RE
} from '../js/model.js';

const FACTORY = process.env.FACTORY_DIR || '../factory';
const status = (stage, extra = '') => `# Status — demo\n\n- **Stage:** ${stage}\n- **Branch:** app/demo\n${extra}`;

test('field reads bold list fields, drops comments and italic placeholders', () => {
  const t = '- **Platform:** TikTok\n- **Product:** none <!-- or a slug -->\n- **Owner session:** _the session working on this_\n';
  assert.equal(field(t, 'Platform'), 'TikTok');
  assert.equal(field(t, 'Product'), 'none');
  assert.equal(known(field(t, 'Product')), '');
  assert.equal(field(t, 'Owner session'), '');
  assert.equal(field(t, 'Missing'), '');
});

test('parseStatus reads the Factory app template', { skip: !existsSync(`${FACTORY}/templates/app/docs/status.md`) }, () => {
  const t = renderTemplate(readFileSync(`${FACTORY}/templates/app/docs/status.md`, 'utf8'), { APP_SLUG: 'demo', APP_IDEA: 'An idea', DATE: '2026-12-01' });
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

test('the real proposals file parses', { skip: !existsSync(`${FACTORY}/company/proposals.md`) }, () => {
  const ps = parseProposals(readFileSync(`${FACTORY}/company/proposals.md`, 'utf8'));
  assert.ok(ps.every(p => /^P-\d+$/.test(p.id)));
});

test('renderTemplate and setFactoryFields', () => {
  assert.equal(renderTemplate('{{A}} and {{A}} {{B}}', { A: 'x', B: 'y' }), 'x and x y');
  const json = setFactoryFields('{"name":"{{APP_SLUG}}","type":"TBD","coverage_threshold":80}', { name: 'Demo', type: 'web app' });
  assert.deepEqual(JSON.parse(json), { name: 'Demo', type: 'web app', coverage_threshold: 80 });
});

test('agentMarkdown writes valid frontmatter', () => {
  const md = agentMarkdown({ id: 'data-analyst', title: 'Data Analyst', description: 'Use for\nmetrics.', tools: ['Read', 'Grep'], department: 'Product', mission: 'Know users.', instructions: '' });
  assert.match(md, /^---\nname: data-analyst\ndescription: Use for metrics\.\ntools: Read, Grep\nmodel: inherit\n---\n/);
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

test('every command names an existing Factory skill', { skip: !existsSync(`${FACTORY}/.claude/skills`) }, () => {
  for (const c of COMMANDS) {
    const text = c.text({ product: 'demo', video: 'teaser', gate: 'G1' });
    for (const [, path] of text.matchAll(/\((\.claude\/skills\/[^)]+)\)/g)) assert.ok(existsSync(`${FACTORY}/${path}`), `${c.id}: ${path}`);
  }
});

test('the org chart has unique ids that match agent files', { skip: !existsSync(`${FACTORY}/company/org.json`) }, () => {
  const org = JSON.parse(readFileSync(`${FACTORY}/company/org.json`, 'utf8'));
  const ids = org.departments.flatMap(d => d.members.map(m => m.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const d of org.departments) for (const m of d.members.filter(x => x.kind === 'agent')) {
    assert.ok(existsSync(`${FACTORY}/.claude/agents/${m.id}.md`), m.id);
    assert.ok(SLUG_RE.test(m.id), m.id);
  }
});
