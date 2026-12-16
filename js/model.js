// Pure functions: parse the Factory repository's files and apply its rules. No network, no DOM (unit-tested in tests/).

// Product lifecycle, in order, with the phase each stage belongs to (mirrors scripts/company-dashboard.py in Factory).
export const PRODUCT_STAGES = [
  ['discover', 'Discover'], ['awaiting-G1', 'Discover'], ['design', 'Design'], ['awaiting-G2', 'Design'],
  ['plan', 'Plan'], ['build', 'Build'], ['release', 'Internal release'], ['awaiting-G3', 'Internal release'],
  ['internal-alpha', 'Internal alpha'], ['awaiting-G4', 'Internal alpha'], ['external-testing', 'External testing'],
  ['awaiting-G5', 'External testing'], ['launched', 'Launched']
];
export const PRODUCT_PHASES = ['Discover', 'Design', 'Plan', 'Build', 'Internal release', 'Internal alpha', 'External testing', 'Launched'];
export const RING_BY_STAGE = { 'internal-alpha': 1, 'awaiting-G4': 1, 'external-testing': 2, 'awaiting-G5': 2, launched: 3 };
export const VIDEO_STAGES = [
  ['brief', 'Brief'], ['script', 'Script'], ['storyboard', 'Storyboard'], ['production', 'Production'], ['review', 'Review'],
  ['awaiting-approval', 'CEO approval'], ['approved', 'Ready to post'], ['posted', 'Posted']
];
export const PRODUCT_TYPES = ['web app', 'mobile app', 'desktop app', 'API', 'CLI', 'data/ML', 'other'];
export const AGENT_TOOLS = ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash', 'WebSearch', 'WebFetch'];

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function field(text, name) {
  const m = new RegExp(`^\\s*[-*]\\s*\\**${esc(name)}:?\\**\\s*:?\\s*(.+?)\\s*$`, 'm').exec(text);
  if (!m) return '';
  const v = m[1].replace(/<!--.*?-->/g, '').trim();
  if (/^_[^_].*_$/.test(v)) return ''; // a whole value in italics is a template placeholder
  return v.replace(/^[*_ ]+|[*_ ]+$/g, '');
}

export function known(value) {
  const v = String(value ?? '').trim();
  return /^(to be decided|none)/i.test(v) ? '' : v;
}

export function parseStatus(text) {
  const stageM = /^\s*[-*]\s*\**Stage:?\**\s*:?\s*\**\s*`?([A-Za-z0-9-]+)/m.exec(text);
  let stage = stageM ? stageM[1] : '';
  if (stage === 'done') stage = 'internal-alpha';
  const gates = [];
  for (const m of text.matchAll(/^\|\s*(G\d)\b[^|]*\|\s*([a-z-]+)\s*\|\s*([^|]*)\|/gim)) {
    gates.push({ gate: m[1].toUpperCase(), status: m[2].toLowerCase(), date: m[3].trim() });
  }
  const dates = [...text.matchAll(/^\s*-\s*(\d{4}-\d{2}-\d{2})\b/gm)].map(m => m[1]).sort();
  const title = (/^#\s+(?:Status\s+[—-]\s+)?(.+?)\s*$/m.exec(text) || [])[1] || '';
  return {
    stage, gates, title, lastDate: dates.at(-1) || '',
    ring: field(text, 'Release ring'), owner: field(text, 'Owner session'), branch: field(text, 'Branch'),
    idea: field(text, 'Idea'), platform: known(field(text, 'Platform')), product: known(field(text, 'Product'))
  };
}

export function storyStatus(text) {
  const m = /^\s*[-*]?\s*\**Status:?\**\s*:?\s*\**\s*([a-z-]+)/im.exec(text);
  return m ? m[1].toLowerCase() : 'draft';
}

export const stageIndex = stage => PRODUCT_STAGES.findIndex(([s]) => s === stage);
export const phaseOf = stage => PRODUCT_PHASES.indexOf((PRODUCT_STAGES.find(([s]) => s === stage) || [, 'Discover'])[1]);
export const videoPhase = stage => Math.max(0, VIDEO_STAGES.findIndex(([s]) => s === stage));
export const waitingGate = stage => (stage.startsWith('awaiting-') ? stage.split('-')[1] : '');

// The same product can exist on several branches (main and a session branch). Keep the most advanced copy, then the newest.
export function pickNewest(copies) {
  return [...copies].sort((a, b) =>
    stageIndex(b.stage) - stageIndex(a.stage) || (b.lastDate || '').localeCompare(a.lastDate || '') ||
    (a.branch === 'main') - (b.branch === 'main'))[0];
}

export function companyStage(products) {
  const launched = products.filter(p => p.stage === 'launched').length;
  const rings = products.map(p => RING_BY_STAGE[p.stage] || 0);
  if (launched >= 2) return 5;
  if (launched) return 4;
  if (rings.includes(2)) return 3;
  if (rings.includes(1)) return 2;
  return products.length ? 1 : 0;
}

export const isDeptActive = d => d.active !== false;
export const isMemberActive = (d, m) => isDeptActive(d) && m.active !== false;

export function currentMode(dept, n) {
  if (!isDeptActive(dept)) return { name: 'Silenced', what: 'Silenced by you: its agents don’t run until reactivated.' };
  const modes = [...(dept.modes || [])].sort((a, b) => a.from_stage - b.from_stage).filter(m => m.from_stage <= n);
  return modes.at(-1) || { name: 'Active', what: '' };
}

// ---- Proposals (company/proposals.md) ----
const PROPOSAL_RE = /^##\s+(P-\d+)\s*·\s*([\w& -]+?)\s*·\s*(.+?)\s*$/gm;

function withoutFences(text) { return text.replace(/```[\s\S]*?```/g, m => m.replace(/[^\n]/g, ' ')); }

export function parseProposals(text) {
  const clean = withoutFences(text);
  const heads = [...clean.matchAll(PROPOSAL_RE)];
  return heads.map((m, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : text.length;
    const body = text.slice(m.index + m[0].length, end);
    const st = /^\s*-\s*\**Status:?\**\s*:?\s*([a-z]+)/im.exec(body);
    const line = name => (new RegExp(`^\\s*-\\s*\\**${name}:?\\**\\s*:?\\s*(.+)$`, 'im').exec(body) || [])[1] || '';
    return {
      id: m[1], department: m[2], title: m[3], status: st ? st[1].toLowerCase() : 'pending',
      by: line('Proposed by'), proposal: line('Proposal'), why: line('Why'), cost: line('Cost and effort'),
      start: m.index, end
    };
  });
}

export function decideProposal(text, id, status, note, date) {
  const p = parseProposals(text).find(x => x.id === id);
  if (!p) throw new Error(`${id} not found`);
  let block = text.slice(p.start, p.end);
  const decision = `- Decision: CEO, ${date}, ${status}${note ? `: ${note}` : ''}`;
  block = /^\s*-\s*\**Status:?\**.*$/im.test(block)
    ? block.replace(/^(\s*-\s*\**Status:?\**\s*:?\s*)[a-z]+(.*)$/im, `$1${status}`)
    : block.replace(/\n/, `\n- Status: ${status}\n`);
  block = /^\s*-\s*\**Decision:?\**.*$/im.test(block)
    ? block.replace(/^\s*-\s*\**Decision:?\**.*$/im, decision)
    : block.replace(/\s*$/, `\n${decision}\n\n`);
  return text.slice(0, p.start) + block + text.slice(p.end);
}

// ---- Creating things ----
export const SLUG_RE = /^[a-z][a-z0-9-]{1,40}$/;

export function renderTemplate(text, values) {
  return Object.entries(values).reduce((t, [k, v]) => t.split(`{{${k}}}`).join(v), text);
}

export function setFactoryFields(json, fields) {
  const data = JSON.parse(json);
  return JSON.stringify({ ...data, ...fields }, null, 2) + '\n';
}

export function agentMarkdown({ id, title, description, tools, department, mission, instructions }) {
  const body = instructions?.trim() || [
    `You are the ${title} in the ${department} department of the company. ${mission || ''}`.trim(),
    '',
    '## You own',
    '_The files this role writes._',
    '',
    '## How you work',
    '1. Read `CLAUDE.md` and `docs/process.md` first.',
    '2. _Describe the steps and the practices this role follows._',
    '',
    '## Reading and writing',
    '- Read other departments\' documents by their `## Summary` first, then only the sections your task needs (search by ID).',
    '',
    '## When you finish',
    'Return to the Chief of Staff: what you did, what is waiting for the CEO, and any proposals you added to `company/proposals.md`.'
  ].join('\n');
  return `---\nname: ${id}\ndescription: ${description.replace(/\s+/g, ' ').trim()}\ntools: ${tools.join(', ')}\nmodel: inherit\n---\n\n${body}\n`;
}

export function removeMember(org, id) {
  return { ...org, departments: org.departments.map(d => ({ ...d, members: d.members.filter(m => m.id !== id) })) };
}

export function waitingItems(products, videos, proposals) {
  return [
    ...products.filter(p => waitingGate(p.stage)).map(p => ({ kind: 'gate', product: p, text: `${p.name}: approve gate ${waitingGate(p.stage)}` })),
    ...videos.filter(v => v.stage === 'awaiting-approval').map(v => ({ kind: 'video', video: v, text: `Video ${v.title}: approve the final cut` })),
    ...proposals.filter(p => p.status === 'pending').map(p => ({ kind: 'proposal', proposal: p, text: `${p.id} (${p.department}): ${p.title}` }))
  ];
}

// Commands the CEO can send to the team (become GitHub issues for the factory-command workflow).
export const COMMANDS = [
  { id: 'status', label: 'Company status report', needs: [], text: () => 'Run the `/company` skill (.claude/skills/company/SKILL.md) and report where the company stands and everything waiting for me.' },
  { id: 'next', label: 'Next step for a product', needs: ['product'], text: a => `Run the \`/factory\` skill (.claude/skills/factory/SKILL.md) for product \`${a.product}\`: report its status and do its next step.` },
  { id: 'gate', label: 'Approve a gate', needs: ['product', 'gate'], text: a => `I, the CEO, approve gate ${a.gate} for product \`${a.product}\`. Record the approval as the skills describe, move the product to its next stage, refresh the dashboard, and continue with the next step.` },
  { id: 'marketing', label: 'Marketing ideas or pricing', needs: ['product'], text: a => `Run the \`/marketing\` skill (.claude/skills/marketing/SKILL.md) for \`${a.product}\` in the mode its release ring allows.` },
  { id: 'finance', label: 'Finance review', needs: [], text: () => 'Run the `/finance review` skill (.claude/skills/finance/SKILL.md).' },
  { id: 'growth', label: 'Growth review (structure, tools, opportunities)', needs: [], text: () => 'Run the `/growth review` skill (.claude/skills/growth/SKILL.md).' },
  { id: 'video', label: 'Move a video forward', needs: ['video'], text: a => `Run the \`/studio\` skill (.claude/skills/studio/SKILL.md) for video \`${a.video}\`.` },
  { id: 'free', label: 'Anything else (write it yourself)', needs: [], text: () => '' }
];
