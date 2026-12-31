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
    stage, gates, approvals: ceoApprovals(text), title, lastDate: dates.at(-1) || '',
    ring: field(text, 'Release ring'), owner: field(text, 'Owner session'), branch: field(text, 'Branch'),
    idea: field(text, 'Idea'), platform: known(field(text, 'Platform')), product: known(field(text, 'Product')),
    ...currentStory(text), ...logOf(text)
  };
}

// A video's "## CEO approvals" table: "| Brief | approved | 2026-12-12 | |" → { step: 'Brief', status: 'approved', date }.
function ceoApprovals(text) {
  const sec = (/^##\s+CEO approvals\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text) || [])[1] || '';
  return [...sec.matchAll(/^\|\s*([^|]+?)\s*\|\s*([a-z-]+)\s*\|\s*([^|]*)\|/gim)]
    .filter(([, step]) => !/^(step|-+)$/i.test(step))
    .map(([, step, status, date]) => ({ step, status: status.toLowerCase(), date: date.trim() }));
}

// "## Current story" in a product's status.md: "STORY-004 (test baseline SHA: abc, build round: 2/3)", or "_none_".
function currentStory(text) {
  const sec = (/^##\s+Current story\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text) || [])[1] || '';
  const id = (/\b(STORY-\d+)\b/.exec(sec) || [])[1] || '';
  const round = /build round:\s*(\d+)\s*\/\s*(\d+)/i.exec(sec);
  return { currentStory: id, round: id && round ? { n: +round[1], max: +round[2] } : null };
}
// The lines of "## Log": "- 2026-12-16 — G1 approved." → { date, text }, and the last of them.
function logOf(text) {
  const sec = (/^##\s+Log\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text) || [])[1] || '';
  const log = [...sec.matchAll(/^\s*[-*]\s+(\d{4}-\d{2}-\d{2})\s*[—–-]+\s*(.+?)\s*$/gm)].map(([, date, what]) => ({ date, text: what }));
  return { log, lastLog: log.at(-1) || null };
}

// External testing starts with the CEO inviting the testers. The evidence is a status.md Log entry about inviting
// testers, dated on or after the G4 approval. status: what parseStatus returns.
export function testersInvited(status) {
  const g4 = (status.gates || []).find(g => g.gate === 'G4' && g.status === 'approved' && g.date);
  return Boolean(g4) && (status.log || []).some(e => e.date >= g4.date && /\binvit/i.test(e.text) && /\btesters?\b/i.test(e.text));
}

// Questions in open-questions.md (or a video's status.md): "## Q-007 [blocking] Who can delete a shared list?", then
// bullets "- Asked by: X · Stage: Y · Affects: Z", "- Options: (a) … (b) …" and "- Answer: …". Products mark answers in
// place ("[answered]", or an Answer bullet with real text) as well as moving them to decisions.md, so both count.
const Q_HEAD = /^#{2,3}[ \t]+(Q-\d+)\b[ \t]*(?:\[([^\]\n]*)\])?[ \t]*(.*)$/gm;
const NO_ANSWER = /^(|pending|-|—|–)$/i;
// Markdown emphasis and code marks removed, as plain text.
export const unemphasise = t => String(t || '').replace(/\*\*|__|`/g, '').replace(/(^|[^\w*])[*_](?=\S)([^*_\n]*?\S)[*_](?![\w*])/g, '$1$2');
// The text of each "- Name: text" bullet of a question, with its indented continuation lines joined by single spaces.
function bullets(details) {
  const out = {};
  let key = null;
  for (const line of details.split('\n')) {
    const m = /^[-*][ \t]+([A-Za-z][A-Za-z ]{0,30}?)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (m) { key = m[1].toLowerCase(); if (!(key in out)) out[key] = m[2].trim(); else key = null; continue; }
    if (key && /^[ \t]+\S/.test(line) && !/^[ \t]*[-*][ \t]/.test(line)) out[key] = `${out[key]} ${line.trim()}`.trim();
    else key = null;
  }
  return out;
}

export function parseQuestions(text) {
  const src = String(text || '');
  return [...src.matchAll(Q_HEAD)].map(m => {
    const details = src.slice(m.index + m[0].length).split(/^#{1,6}\s/m)[0].trim();
    const b = bullets(details), tag = (m[2] || '').trim();
    const answer = 'answer' in b ? unemphasise(b.answer).replace(/\s+/g, ' ').trim() : '';
    // "ASSUMPTION …": the team went ahead on a default the CEO never confirmed, so it still waits for the CEO.
    const assumed = /^assumption\b/i.test(answer);
    const answered = !assumed && (/^answered$/i.test(tag) || !NO_ANSWER.test(answer));
    const meta = {};
    for (const part of String(b['asked by'] !== undefined ? `Asked by: ${b['asked by']}` : '').split(/\s+·\s+/)) {
      const x = /^(Asked by|Stage|Affects)\s*:\s*(.*)$/i.exec(part.trim());
      if (x) meta[x[1].toLowerCase()] = x[2].trim();
    }
    const dates = answer.match(/\b\d{4}-\d{2}-\d{2}\b/g);
    return {
      id: m[1], title: m[3].trim(), tag, blocking: /^blocking/i.test(tag), status: assumed ? 'assumed' : answered ? 'answered' : 'open', assumed,
      answer: answered || assumed ? answer : '', answeredOn: answered && dates ? dates.at(-1) : null,
      askedBy: meta['asked by'] || '', stage: meta.stage || '', affects: meta.affects || '',
      options: b.options ? unemphasise(b.options).replace(/\s+/g, ' ').trim() : '', details
    };
  });
}

// The questions that still wait for an answer, as before: { id, blocking, title, details } (and the rest).
// Assumed ones too: the CEO has still to confirm them (assumed: true).
export const openQuestions = text => parseQuestions(text).filter(q => q.status !== 'answered');

// decisions.md: "- Q-007 (2026-12-14, CEO): only the owner can delete a shared list. → prd FR-12, STORY-004".
export function parseDecisions(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^\s*[-*]\s+\**(Q-\d+)\**\s*(?:\(([^)]*)\))?\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const inner = (m[2] || '').split(',').map(s => s.trim()).filter(Boolean);
    const date = inner.find(s => /^\d{4}-\d{2}-\d{2}$/.test(s)) || null;
    const by = inner.filter(s => s !== date).join(', ') || null;
    const [answer, refs = ''] = m[3].split(/\s*→\s*/);
    out.push({ id: m[1], date, by, answer: unemphasise(answer).trim(), refs: refs.split(',').map(r => r.trim()).filter(Boolean) });
  }
  return out;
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
  return `---\nname: ${id}\ndescription: ${description.replace(/\s+/g, ' ').trim()}\ntools: ${tools.join(', ')}\nmodel: sonnet\n---\n\n${body}\n`;
}

export function removeMember(org, id) {
  return { ...org, departments: org.departments.map(d => ({ ...d, members: d.members.filter(m => m.id !== id) })) };
}

// The approval a video waits for at its current step, from its status.md "CEO approvals" table: 'brief' or 'script'
// once that document is written and its approval is still pending, else ''. video.written: { 'brief.md': bool, … }.
const STEP_APPROVALS = { brief: ['brief', 'brief.md'], script: ['script', 'script.md'] };
export function pendingApproval(video) {
  const [step, file] = STEP_APPROVALS[video.stage] || [];
  if (!step || !video.written?.[file]) return '';
  return (video.approvals || []).some(a => a.step.toLowerCase() === step && a.status === 'pending') ? step : '';
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The command that answers question q of a product, and the open one already sent, if any.
export const answerTitle = (slug, q) => `[factory] Answer ${q.id} for ${slug}`;
// PL-4: answers start no GitHub Actions run; the team records them at its next session start. Factory's command workflow
// skips only titles starting with exactly "[factory] Answer Q-" (answerTitle's form): a free-text command such as
// "[factory] Answer the open questions" still starts a run, so it is not an answer here either.
export const ANSWER_PREFIX = '[factory] Answer Q-';
export const isAnswerCommand = title => typeof title === 'string' && title.startsWith(ANSWER_PREFIX);
// The toast after a command is sent.
export const sentToast = (title, n) => (isAnswerCommand(title)
  ? `Answer saved as #${n}. The team records it at its next session (no GitHub Actions run).`
  : `Sent to the team as #${n}. The Chief of Staff starts in a minute.`);
export const answerSent = (commands, slug, q) => commands.find(i => i.state === 'open' && i.title === answerTitle(slug, q));

// Does an open command wait for the CEO? Yes when the latest comment is someone else's, unless it is the GitHub action's
// "Claude Code is working…" comment: the Chief of Staff's run is still going.
const RUN_IN_PROGRESS = /^\W*Claude Code is working\b/i;
export const awaitsReply = (i, login) => i.state === 'open' && Boolean(i.lastComment) &&
  i.lastComment.user?.login !== (login || i.user?.login) && !RUN_IN_PROGRESS.test(i.lastComment.body || '');

// Everything that waits for the CEO, in one list. products[i] also carries what load() reads from its live branch:
// questions (its open questions), backlogWritten and alphaLogWritten. commands: the factory-command issues, each with
// its latest comment as lastComment; login: the CEO's GitHub login (an issue's author when unknown: the app opens them
// for the CEO). A question whose answer is already sent is not asked again.
export function waitingItems(products, videos, proposals, { commands = [], login = '' } = {}) {
  const product = (kind, p, text) => ({ kind, product: p, href: `#product-${encodeURIComponent(p.slug)}`, text });
  const video = (kind, v, text) => ({ kind, video: v, href: `#video-${encodeURIComponent(v.slug)}`, text });
  const unanswered = p => (p.questions || []).filter(q => q.status !== 'answered' && !answerSent(commands, p.slug, q));
  const asked = p => {
    const open = unanswered(p), blocking = open.filter(q => q.blocking).length;
    return `${p.name}: ${plural(open.length, 'question')} for you${blocking ? ` (${blocking} ${blocking === 1 ? 'blocks' : 'block'} the work)` : ''}`;
  };
  const questions = p => ({ kind: 'questions', product: p, href: `#questions?product=${encodeURIComponent(p.slug)}`, text: asked(p), blocking: unanswered(p).some(q => q.blocking) });
  return [
    ...products.filter(p => waitingGate(p.stage)).map(p => ({ kind: 'gate', product: p, text: `${p.name}: approve gate ${waitingGate(p.stage)}` })),
    ...products.filter(p => unanswered(p).length).sort((a, b) => questions(b).blocking - questions(a).blocking).map(questions),
    ...products.filter(p => p.stage === 'plan' && p.backlogWritten).map(p => product('backlog', p, `Approve the backlog for ${p.name}`)),
    ...products.filter(p => p.stage === 'internal-alpha' && !p.alphaLogWritten).map(p => product('alpha', p, `Try ${p.name} and note it in the alpha log`)),
    ...products.filter(p => p.stage === 'external-testing' && !testersInvited(p)).map(p => product('testers', p, `Invite testers for ${p.name}`)),
    ...videos.filter(v => v.stage === 'awaiting-approval').map(v => ({ kind: 'video', video: v, text: `Video ${v.title}: approve the final cut` })),
    ...videos.filter(v => pendingApproval(v)).map(v => video('video-step', v, `Video ${v.title}: approve the ${pendingApproval(v)}`)),
    ...videos.filter(v => v.stage === 'approved').map(v => video('post', v, `Video ${v.title}: post it (only you post)`)),
    ...proposals.filter(p => p.status === 'pending').map(p => ({ kind: 'proposal', proposal: p, text: `${p.id} (${p.department}): ${p.title}` })),
    ...commands.filter(i => awaitsReply(i, login)).map(i => ({ kind: 'reply', issue: i, href: `#thread-${i.number}`, text: `Reply to the team: ${i.title.replace(/^\[factory\]\s*/, '')}` }))
  ];
}

const quote = text => String(text).trim().split('\n').map(l => `> ${l}`.trimEnd()).join('\n');

// The CEO answers one open question in the app: a command for the Chief of Staff, who records it and goes on.
// The team's question is quoted, so only the CEO's answer reads as the CEO speaking.
export function answerRequest(slug, q, answer, branch = 'main') {
  return [
    `I, the CEO, answer ${q.id} for product \`${slug}\`.`, '',
    'The team asked:', '', quote([q.title, q.details].filter(Boolean).join('\n\n')), '',
    'My answer:', '', String(answer).trim(), '',
    `Chief of Staff: move ${q.id} from open-questions.md to decisions.md as one line, then continue with the product's next step.`
  ].join('\n') + whereNote('product', slug, branch);
}

// The CEO's own answer in an answer command's body (answerRequest's "My answer:" part), or '' when it is not there.
export function answerOf(body) {
  const m = /(?:^|\n)My answer:\n+([\s\S]*?)\n+Chief of Staff: move\b/.exec(String(body || ''));
  return m ? m[1].trim() : '';
}

// The product a conversation is about: a product slug named in its title, the longest one when several match.
function productOfTitle(title, products) {
  const t = String(title || '').toLowerCase();
  return [...products].sort((a, b) => b.slug.length - a.slug.length)
    .find(p => new RegExp(`(^|[^a-z0-9-])${p.slug.replace(/[-]/g, '\\-')}([^a-z0-9-]|$)`).test(t)) || null;
}

export const COMPANY = { slug: '', name: 'Company' };
const qNumber = id => Number(/\d+/.exec(id || '')?.[0] ?? Infinity);

// Every question of every product in one list, as the Questions screen shows it: open (and conversations that wait for
// the CEO), answer sent (an open answer command exists) and answered (in place, or in decisions.md, which wins).
// products: [{ slug, name, questions: parseQuestions(…), decisions: parseDecisions(…) }]; commands as for waitingItems.
export function questionBoard({ products = [], commands = [], login = '' } = {}) {
  const items = [];
  for (const p of products) {
    const product = { slug: p.slug, name: p.name };
    const decided = new Map((p.decisions || []).map(d => [d.id, d]));
    const seen = new Set();
    for (const q of p.questions || []) {
      if (seen.has(q.id)) continue;
      seen.add(q.id);
      const base = { kind: 'question', product, id: q.id, title: q.title, blocking: q.blocking, assumed: Boolean(q.assumed), question: q, issue: null };
      const d = decided.get(q.id);
      if (d) { items.push({ ...base, state: 'answered', answer: d.answer, answeredOn: d.date || q.answeredOn || null, decision: d }); continue; }
      if (q.status === 'answered') { items.push({ ...base, state: 'answered', answer: q.answer, answeredOn: q.answeredOn }); continue; }
      const sent = answerSent(commands, p.slug, q);
      if (sent) items.push({ ...base, state: 'sent', answer: answerOf(sent.body), answeredOn: null, issue: sent });
      else items.push({ ...base, state: 'open', answer: q.assumed ? q.answer : '', answeredOn: null });
    }
    for (const d of p.decisions || []) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      items.push({ kind: 'question', product, id: d.id, title: '', blocking: false, state: 'answered', answer: d.answer, answeredOn: d.date || null, decision: d, issue: null });
    }
  }
  for (const i of commands.filter(c => awaitsReply(c, login))) {
    const p = productOfTitle(i.title, products);
    items.push({ kind: 'reply', product: p ? { slug: p.slug, name: p.name } : COMPANY, id: '', title: i.title.replace(/^\[factory\]\s*/, ''),
      blocking: false, state: 'open', answer: '', answeredOn: null, issue: i, href: `#thread-${i.number}` });
  }
  const order = { open: 0, sent: 1, answered: 2 };
  const byProduct = (a, b) => a.product.name.localeCompare(b.product.name) || qNumber(a.id) - qNumber(b.id) || (a.issue?.number || 0) - (b.issue?.number || 0);
  return items.sort((a, b) => order[a.state] - order[b.state] ||
    (a.state === 'open' ? (b.blocking - a.blocking) || byProduct(a, b)
      : a.state === 'answered' ? (!a.answeredOn - !b.answeredOn) || String(b.answeredOn || '').localeCompare(String(a.answeredOn || '')) || byProduct(a, b)
        : byProduct(a, b)));
}

// Where a product or video lives when it is not on main yet (only on its own branch), for the command's body. Factory's
// /factory skill (step 1) finds the branch too, but naming it saves the search and avoids "not found".
export function whereNote(kind, slug, branch) {
  if (!branch || branch === 'main') return '';
  return `\n\nWhere it lives: ${kind} \`${slug}\` is not on main yet. Its live copy is on branch \`${branch}\`: fetch it ` +
    `(\`git fetch origin ${branch}\`) and work there, never on a new copy from main. If another session owns it (its ` +
    'status.md names one, or the branch has fresh commits from a session), follow docs/runbooks/session-clash.md: report ' +
    'where it stands and change nothing.';
}
// A branch some session works on: not main, not the product's own app/<slug> or studio/<slug>, not a command run's branch.
export function isSessionBranch(branch, slug) {
  if (!branch || branch === 'main' || branch === `app/${slug}` || branch === `studio/${slug}`) return false;
  return !/^claude\/issue-\d+-/.test(branch);
}

// Commands the CEO can send to the team (become GitHub issues for the factory-command workflow).
export const COMMANDS = [
  { id: 'status', label: 'Company status report', needs: [], text: () => 'Run the `/company` skill (.claude/skills/company/SKILL.md) and report where the company stands and everything waiting for me.' },
  { id: 'next', label: 'Next step for a product', needs: ['product'], text: a => `Run the \`/factory\` skill (.claude/skills/factory/SKILL.md) for product \`${a.product}\`: report its status and do its next step.${whereNote('product', a.product, a.branch)}` },
  { id: 'gate', label: 'Approve a gate', needs: ['product', 'gate'], text: a => `I, the CEO, approve gate ${a.gate} for product \`${a.product}\`. Record the approval as the skills describe, move the product to its next stage, refresh the dashboard, and continue with the next step.${whereNote('product', a.product, a.branch)}` },
  { id: 'marketing', label: 'Marketing ideas or pricing', needs: ['product'], text: a => `Run the \`/marketing\` skill (.claude/skills/marketing/SKILL.md) for \`${a.product}\` in the mode its release ring allows.${whereNote('product', a.product, a.branch)}` },
  { id: 'finance', label: 'Finance review', needs: [], text: () => 'Run the `/finance review` skill (.claude/skills/finance/SKILL.md).' },
  { id: 'growth', label: 'Growth review (structure, tools, opportunities)', needs: [], text: () => 'Run the `/growth review` skill (.claude/skills/growth/SKILL.md).' },
  { id: 'video', label: 'Move a video forward', needs: ['video'], text: a => `Run the \`/studio\` skill (.claude/skills/studio/SKILL.md) for video \`${a.video}\`.${whereNote('video', a.video, a.videoBranch)}` },
  { id: 'workflow', label: 'Run a workflow', needs: ['workflow'], text: a => `Run the \`/workflow\` skill (.claude/skills/workflow/SKILL.md) for workflow \`${a.workflow}\`${a.subject ? ` on \`${a.subject}\`` : ''}.${a.notes ? ` ${a.notes}` : ''}` },
  { id: 'setup', label: 'Change teams, roles or workflows (Ask Claude)', needs: [], wrap: true, text: () => '' },
  { id: 'free', label: 'Anything else (write it yourself)', needs: [], text: () => '' }
];

// ---- Ask Claude: setup changes in plain words, made by the Chief of Staff with Factory's /change-setup skill ----
// about: what the request is about, e.g. [{ kind: 'agent', id: 'developer', name: 'Developer' }].
const ABOUT_KIND = { department: 'Department', agent: 'Agent', workflow: 'Workflow', step: 'Step' };
export function setupRequest(request, about = []) {
  const lines = [
    'Run the `/change-setup` skill (.claude/skills/change-setup/SKILL.md) for this change I, the CEO, want:', '', quote(request)
  ];
  if (about.length) lines.push('', 'It is about:', ...about.map(a => `- ${ABOUT_KIND[a.kind] || a.kind}: ${a.name ? `${a.name} ` : ''}(\`${a.id}\`)`));
  lines.push('', 'Keep the company rules, update every file involved, and open a pull request for me to merge.');
  return lines.join('\n');
}
export function setupTitle(request) {
  const first = String(request).trim().split('\n')[0].replace(/\s+/g, ' ');
  return `Change the setup: ${first.length > 60 ? `${first.slice(0, 59)}…` : first}`;
}

// ---- Workflows (company/workflows.json, checked against company/workflow-rules.json) ----
// validateWorkflows mirrors validate() in Factory's scripts/workflows.py: keep the two in step.
export const KIND_LABELS = { agents: 'Team members do it', chief: 'Claude checks', ceo: 'You decide', gate: 'You approve (gate)', workflow: 'Another workflow' };
// What each kind of step means, in plain words (the step editor's choices).
export const KIND_HELP = {
  agents: 'Team members do the work: pick who, and whether they work at the same time.',
  chief: 'Claude, as your Chief of Staff, runs checks or records results. No team member is needed.',
  ceo: 'You decide or do something here, for example answer questions or try the app. The team waits for you.',
  gate: 'You approve a gate. Nothing goes further until you say yes.',
  workflow: 'Another workflow runs here from start to finish, then this one continues.'
};

export const andList = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
function fileName(p) {
  const parts = p.split('/').filter(Boolean);
  if (p.endsWith('/')) return `the ${parts.pop()} folder`;
  const m = /<([^>]+)>/.exec(parts.at(-1));
  if (!m) return parts.at(-1);
  const folder = (parts.at(-2) || 'file').replace(/ies$/, 'y').replace(/s$/, ''), what = m[1].toLowerCase().replace(/^the /, '');
  return folder === what ? `the ${what}` : `the ${what} ${folder}`;
}
// Lower-case the first letter, but not of an acronym ("PRD from the idea" stays).
const lower = s => s.replace(/^(.)(?![A-Z])/, c => c.toLowerCase());

// One step of a workflow in plain words, e.g. "Product Owner and Market Analyst work on it at the same time: … Needs
// decisions.md. Produces prd.md and market.md." agents: agentsOf(org); steps: the workflow's steps; workflows: all.
export function describeStep(s, agents = {}, steps = [], workflows = []) {
  const names = (s.agents || []).map(a => agents[a]?.title || a);
  const out = [];
  const does = s.does ? `: ${lower(s.does.replace(/\.$/, ''))}.` : '.';
  if (s.kind === 'agents') {
    if (!names.length) out.push('No one is assigned yet: pick at least one team member.');
    else if (names.length === 1) out.push(`${names[0]} does it${does}`);
    else out.push(`${andList(names)} ${s.parallel ? 'work on it at the same time' : 'work on it one after another'}${does}`);
  } else if (s.kind === 'chief') {
    out.push(s.run?.length ? `Claude (Chief of Staff) runs ${s.run.length === 1 ? 'a check' : `${s.run.length} checks`}${does === '.' ? ' and acts on what fails.' : does}`
      : `Claude (Chief of Staff) ${s.does ? lower(s.does.replace(/\.$/, '')) : 'takes care of it'}.`);
  } else if (s.kind === 'ceo') {
    out.push(`You: ${lower(s.name || 'decide')}${s.does ? ` (${lower(s.does.replace(/\.$/, ''))})` : ''}. The team waits for you.`);
  } else if (s.kind === 'gate') {
    out.push(`You approve ${s.gate ? `gate ${s.gate}` : 'this step'}: nothing goes further until you say yes.`);
  } else if (s.kind === 'workflow') {
    const w = workflows.find(x => x.id === s.workflow);
    out.push(`The “${w?.name || s.workflow}” workflow runs here, then this one continues.`);
  }
  if (s.when) out.push(`Only if ${lower(s.when.replace(/\.$/, ''))}.`);
  if (s.alongside_previous) out.push('Starts together with the step before, without waiting for it.');
  if (s.reads?.length) out.push(`Needs ${andList(s.reads.map(fileName))}.`);
  if (s.writes?.length) out.push(`Produces ${andList(s.writes.map(fileName))}.`);
  if (s.loop) {
    const to = s.loop.back_to === s.id ? 'this step' : `“${steps.find(x => x.id === s.loop.back_to)?.name || s.loop.back_to}”`;
    out.push(`If ${lower(s.loop.when || 'it needs another try').replace(/\.$/, '')}, it goes back to ${to}${s.loop.max ? `, at most ${s.loop.max} time${s.loop.max === 1 ? '' : 's'}` : ''}.`);
  }
  return out.join(' ');
}
export const GROUP_LABELS = { product: 'Product', video: 'Video', advisory: 'Advisory', company: 'Company', custom: 'Custom' };

export function agentsOf(org) {
  const out = {};
  for (const d of org.departments || []) for (const m of d.members || []) {
    if (m.kind === 'agent') out[m.id] = { title: m.title || m.id, dept: d.id, deptName: d.name || d.id, active: isMemberActive(d, m) };
  }
  return out;
}

export function validateWorkflows(data, rules, org) {
  const errors = [], known = agentsOf(org), kinds = rules.kinds || {}, maxRounds = rules.max_retry_rounds ?? 3;
  const workflows = data.workflows || [], byId = new Map();
  for (const w of workflows) {
    const wid = String(w.id ?? '');
    if (!SLUG_RE.test(wid)) errors.push(`Workflow id '${wid}' must be 2-41 lowercase letters, digits or dashes, starting with a letter.`);
    if (byId.has(wid)) errors.push(`Workflow '${wid}' is defined twice.`);
    byId.set(wid, w);
    if (!String(w.name ?? '').trim()) errors.push(`${wid}: give the workflow a name.`);
    if (!(rules.groups || []).includes(w.group)) errors.push(`${wid}: group must be one of ${(rules.groups || []).join(', ')}.`);
    const steps = w.steps || [];
    if (!steps.length) errors.push(`${wid}: add at least one step.`);
    const seen = new Map();
    steps.forEach((s, i) => {
      const sid = String(s.id ?? ''), where = `${wid} › ${sid || i + 1}`;
      if (!SLUG_RE.test(sid)) errors.push(`${where}: step id must be lowercase letters, digits or dashes.`);
      if (seen.has(sid)) errors.push(`${where}: two steps have this id.`);
      seen.set(sid, i);
      if (!String(s.name ?? '').trim()) errors.push(`${where}: give the step a name.`);
      if (!(s.kind in kinds)) errors.push(`${where}: kind must be one of ${Object.keys(kinds).join(', ')}.`);
      const agents = s.agents || [];
      if (s.kind === 'agents') {
        if (!agents.length) errors.push(`${where}: choose at least one agent.`);
        for (const a of agents) if (!(a in known)) errors.push(`${where}: '${a}' is not an agent in company/org.json.`);
      } else if (agents.length) errors.push(`${where}: only steps of kind 'agents' name agents.`);
      if (s.kind === 'gate' && !String(s.gate ?? '').trim()) errors.push(`${where}: name the gate (for example G1).`);
      if (s.kind === 'workflow') {
        if (!s.workflow) errors.push(`${where}: choose the workflow to run.`);
        else if (s.workflow === wid) errors.push(`${where}: a workflow can't run itself; use a loop instead.`);
      }
      for (const rule of rules.never_together || []) {
        if (rule.agents.every(a => agents.includes(a))) errors.push(`${where}: ${rule.agents.join(' and ')} can't share a step. ${rule.why}`);
      }
      const loop = s.loop;
      if (loop) {
        if (!seen.has(loop.back_to)) errors.push(`${where}: a loop can only go back to this step or an earlier one.`);
        if (!String(loop.when ?? '').trim()) errors.push(`${where}: say when the loop repeats.`);
        if ('max' in loop && !(Number.isInteger(loop.max) && loop.max >= 1 && loop.max <= maxRounds)) {
          errors.push(`${where}: at most ${maxRounds} rounds (rule 8: retry cap, then escalate).`);
        }
      }
    });
  }
  for (const w of workflows) for (const s of w.steps || []) {
    if (s.kind === 'workflow' && s.workflow && !byId.has(s.workflow)) errors.push(`${w.id} › ${s.id}: there is no workflow '${s.workflow}'.`);
  }
  errors.push(...workflowCycles(byId));
  for (const r of rules.required || []) {
    const where = `${r.workflow} › ${r.step}`;
    const step = (byId.get(r.workflow)?.steps || []).find(s => s.id === r.step);
    if (!step) { errors.push(`${where} is required. ${r.why}`); continue; }
    if (step.kind !== r.kind) errors.push(`${where} must stay a '${r.kind}' step. ${r.why}`);
    if ('gate' in r && step.gate !== r.gate) errors.push(`${where} must stay gate ${r.gate}. ${r.why}`);
    if ('workflow_ref' in r && step.workflow !== r.workflow_ref) errors.push(`${where} must run the '${r.workflow_ref}' workflow. ${r.why}`);
    for (const a of r.agents || []) if (!(step.agents || []).includes(a)) errors.push(`${where} must include ${a}. ${r.why}`);
    for (const script of r.run || []) if (!(step.run || []).some(c => c.includes(script))) errors.push(`${where} must run ${script}. ${r.why}`);
    // run_args (factory-early review R-2): every command of the step that runs one of the rule's scripts carries each
    // argument, as a whole word or after a space (the full-run check names its app: --app <slug>).
    for (const cmd of step.run || []) {
      if (!(r.run || []).some(script => cmd.includes(script))) continue;
      for (const arg of r.run_args || []) if (!cmd.split(' ').includes(arg) && !cmd.includes(` ${arg}`)) errors.push(`${where}: \`${cmd}\` must pass ${arg}. ${r.why}`);
    }
    if ('loop_max' in r) {
      const max = step.loop?.max;
      if (!Number.isInteger(max) || max > r.loop_max) errors.push(`${where} must keep its retry loop, at most ${r.loop_max} rounds. ${r.why}`);
    }
  }
  for (const o of rules.order || []) {
    const ids = (byId.get(o.workflow)?.steps || []).map(s => s.id);
    const pos = o.steps.filter(x => ids.includes(x)).map(x => ids.indexOf(x));
    if (pos.some((p, i) => i && p < pos[i - 1])) errors.push(`${o.workflow}: keep ${o.steps.join(' → ')} in this order. ${o.why}`);
  }
  errors.push(...skipRuleErrors(workflows, rules.skip_rules, known));
  return errors;
}

// Whether the project manager may skip this step (Factory's workflow-rules.json "skip_rules"): never for the kinds and
// agents listed there, unless the step is a listed fact condition the Chief of Staff checks. Without skip_rules: null.
export function neverSkipped(step, workflowId, skip) {
  if (!skip) return null;
  if ((skip.fact_conditions || []).some(f => f.workflow === workflowId && f.step === step.id)) return false;
  return (skip.never_kinds || []).includes(step.kind) || (step.agents || []).some(a => (skip.never_agents || []).includes(a));
}

// Mirrors Factory's scripts/workflows.py (MIN_NEVER_KINDS ... ALLOWED_PATH_EXCEPTIONS, _path_exception_errors,
// _skip_rule_errors): the same checks, messages and order.
const MIN_NEVER_KINDS = ['gate', 'ceo', 'chief', 'workflow'];
const MIN_NEVER_AGENTS = ['test-engineer', 'test-auditor', 'code-reviewer', 'compliance-officer', 'clinical-safety-reviewer'];
const EVERY_STORY_AGENTS = ['test-engineer', 'test-auditor', 'code-reviewer'];
// The only path exception allowed (CEO decision 2026-12-25, lean testing): the light path skips the test audit when
// scripts/story-path.py says so. Exactly this step, this one agent and this condition.
export const LIGHT_PATH_WHEN = 'the story is on the full path: scripts/story-path.py --story prints full (the story is not size S, '
  + 'or app source, user-visible text, or a security- or safety-relevant file changed)';
// The fast track (Factory's early-preview workflows.py, CEO decision 2026-12-31) moves the test audit into the
// hardening batch and rekeys the exception: harden › audit, with the batch condition.
export const EARLY_LIGHT_PATH_WHEN = 'a story in the batch is on the full path: scripts/story-path.py --story prints full for it (the story is not size S, '
  + 'or app source, user-visible text, or a security- or safety-relevant file changed); the audit covers each such story';
const LIGHT_PATHS = {
  main: { allowed: new Map([[JSON.stringify(['build-story', 'audit', 'test-auditor']), LIGHT_PATH_WHEN]]),
    only: "Only the light path's test audit (build-story › audit, test-auditor) may be an exception (CEO decision 2026-12-25)." },
  early: { allowed: new Map([[JSON.stringify(['harden', 'audit', 'test-auditor']), EARLY_LIGHT_PATH_WHEN]]),
    only: "Only the light path's test audit (harden › audit, test-auditor) may be an exception (CEO decisions 2026-12-25 and 2026-12-31)." }
};
// Which workflows.py is in force, read from the rules: an exception keyed on the harden workflow means the fast track's.
// Safe to switch on a `workflow: harden` rule: the rules file only changes in a pull request together with workflows.py,
// and the app accepts nothing that both workflows.py versions reject.
const lightPathOf = skip => (Array.isArray(skip.path_exceptions) && skip.path_exceptions.some(e => isDict(e) && e.workflow === 'harden') ? LIGHT_PATHS.early : LIGHT_PATHS.main);
const isDict = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// Python's repr() of the values a key can hold, for the same message as workflows.py.
function pyRepr(v) {
  if (v === undefined || v === null) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === 'string') {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    const body = v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
    return q + (q === "'" ? body.replace(/'/g, "\\'") : body) + q;
  }
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`;
  return `{${Object.entries(v).map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`).join(', ')}}`;
}
const pyStr = v => (v === undefined ? '' : v === null ? 'None' : v === true ? 'True' : v === false ? 'False' : typeof v === 'string' ? v : pyRepr(v));
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The path exceptions in skip_rules, checked against the one allowed: { errors, allowed: Map('workflow\u0000step' → exception) }.
function pathExceptions(skip) {
  const errors = [], allowed = new Map(), { allowed: ALLOWED_PATH_EXCEPTIONS, only } = lightPathOf(skip);
  const list = 'path_exceptions' in skip ? skip.path_exceptions : [];
  if (!Array.isArray(list)) return { errors: ['skip_rules: path_exceptions must be a list.'], allowed };
  for (const e of list) {
    const key = isDict(e) ? [e.workflow ?? null, e.step ?? null, e.agent ?? null] : null;
    const k = key && JSON.stringify(key);
    if (!key || !ALLOWED_PATH_EXCEPTIONS.has(k)) {
      errors.push(`skip_rules: path exception ${key ? `(${key.map(pyRepr).join(', ')})` : 'None'} is not allowed. ${only}`);
    } else if (e.when !== ALLOWED_PATH_EXCEPTIONS.get(k)) {
      errors.push(`skip_rules: the light path's condition must be exactly: ${ALLOWED_PATH_EXCEPTIONS.get(k)}`);
    } else allowed.set(`${key[0]}\u0000${key[1]}`, e);
  }
  return { errors, allowed };
}

function skipRuleErrors(workflows, skip, known) {
  if (!isDict(skip)) return ['company/workflow-rules.json: skip_rules is missing; it protects the steps that are never skipped.'];
  const errors = [];
  if (skip.steward && !(skip.steward in known)) errors.push(`skip_rules: the resource steward '${skip.steward}' is not an agent in company/org.json.`);
  const facts = new Set((skip.fact_conditions || []).map(f => `${f.workflow}\u0000${f.step}`));
  const neverKinds = new Set(skip.never_kinds || []), neverAgents = new Set(skip.never_agents || []);
  const missing = [...new Set([...MIN_NEVER_KINDS.filter(k => !neverKinds.has(k)), ...MIN_NEVER_AGENTS.filter(a => !neverAgents.has(a))])].sort();
  for (const m of missing) errors.push(`skip_rules: '${m}' must stay protected (never_kinds or never_agents); it can't be removed.`);
  const { errors: exceptionErrors, allowed } = pathExceptions(skip);
  errors.push(...exceptionErrors);
  for (const w of workflows) for (const s of w.steps || []) {
    const key = `${w.id}\u0000${s.id}`, where = `${pyStr(w.id ?? null)} › ${pyStr(s.id ?? null)}`;
    const agents = new Set(s.agents || []);
    const every = [...agents].filter(a => EVERY_STORY_AGENTS.includes(a)).sort();
    if (facts.has(key) && every.length) errors.push(`${where}: ${every.join(', ')} take part in every story (rule 4), so this step can't be a fact condition.`);
    if (!pyStr(s.when).trim()) continue;
    if (allowed.has(key)) {
      const e = allowed.get(key);
      if (s.kind !== 'agents' || !sameValue(s.agents ?? null, [e.agent]) || s.when !== e.when) {
        errors.push(`${where}: the light-path exception covers only ${e.agent} alone, with exactly the condition in skip_rules path_exceptions.`);
      }
      continue;
    }
    if (facts.has(key)) continue;
    if (neverKinds.has(s.kind) || (s.agents || []).some(a => neverAgents.has(a))) {
      errors.push(`${where}: this step is never skipped, so it can't have a 'when' condition (the project-manager may skip steps that have one). ${skip.why || ''}`.trimEnd());
    }
  }
  return errors;
}

// The note under "Only do it if…" in the step editor: null, or { text, warn }.
const LIGHT_NOTE = 'Skipped only on the light path: a script decides from the story\'s changes, never the project manager. Keep this condition exactly as it is.';
const NEVER_NOTE = 'The project manager may skip steps that have a condition. This step is never skipped: tests, reviews, audits, compliance, gates and your approvals.';
export function stepSkipNote(step, workflowId, skip) {
  if (!isDict(skip)) return null;
  const when = pyStr(step.when).trim();
  const e = pathExceptions(skip).allowed.get(`${workflowId}\u0000${step.id}`);
  if (e) {
    const exact = step.kind === 'agents' && sameValue(step.agents ?? null, [e.agent]) && step.when === e.when;
    if (!when) return { text: `${LIGHT_NOTE} Without it, the test audit runs on every story.`, warn: false };
    return exact ? { text: LIGHT_NOTE, warn: false }
      : { text: `${LIGHT_NOTE} It was changed: the workflows can’t be saved unless ${e.agent} is the only agent and the condition is exactly: ${e.when}`, warn: true };
  }
  if (!neverSkipped(step, workflowId, skip)) return null;
  return when ? { text: `${NEVER_NOTE} Leave this empty: the workflows can’t be saved with a condition here.`, warn: true } : { text: NEVER_NOTE, warn: false };
}

function workflowCycles(byId) {
  const calls = new Map([...byId].map(([id, w]) => [id, (w.steps || []).filter(s => s.kind === 'workflow' && byId.has(s.workflow)).map(s => s.workflow)]));
  const state = new Map(), found = [];
  const visit = (id, path) => {
    state.set(id, 1);
    for (const next of calls.get(id) || []) {
      if (state.get(next) === 1) found.push(`Workflows call each other in a circle: ${[...path.slice(path.indexOf(next)), next].join(' → ')}.`);
      else if (!state.get(next)) visit(next, [...path, next]);
    }
    state.set(id, 2);
  };
  for (const id of byId.keys()) if (!state.get(id)) visit(id, [id]);
  return found;
}

// Which rule (if any) makes a step required: shown in the editor and used to lock it.
export const requiredRule = (rules, wid, sid) => (rules?.required || []).find(r => r.workflow === wid && r.step === sid);

// Steps that run together: a step with alongside_previous joins the group before it.
export function stepGroups(steps) {
  const groups = [];
  steps.forEach((s, i) => { if (s.alongside_previous && groups.length) groups.at(-1).push(i); else groups.push([i]); });
  return groups;
}

// Who takes part in a step: agent ids, or 'ceo' / 'chief'.
export function participants(step) {
  if (step.kind === 'agents') return step.agents || [];
  return step.kind === 'ceo' || step.kind === 'gate' ? ['ceo'] : ['chief'];
}

// Swimlanes: the CEO, the Chief of Staff, then each department with an agent in the workflow, in org order.
export function lanesFor(workflow, org) {
  const agents = agentsOf(org), used = new Set();
  for (const s of workflow.steps || []) for (const a of s.agents || []) if (agents[a]) used.add(agents[a].dept);
  return [{ id: 'ceo', name: 'CEO' }, { id: 'chief', name: 'Chief of Staff' },
    ...(org.departments || []).filter(d => used.has(d.id)).map(d => ({ id: d.id, name: d.name, active: isDeptActive(d) }))];
}

// For one agent: the steps it is in, who hands it work, who it hands work to, and who works alongside it.
export function interactions(data, org, agentId) {
  const steps = [], from = new Map(), to = new Map(), alongside = new Map();
  const add = (map, who, where, files = []) => {
    if (who === agentId) return;
    const e = map.get(who) || { who, where: [], files: new Set() };
    if (!e.where.includes(where)) e.where.push(where);
    files.forEach(f => e.files.add(f));
    map.set(who, e);
  };
  for (const w of data.workflows || []) {
    const ss = w.steps || [], groups = stepGroups(ss), groupOf = i => groups.findIndex(g => g.includes(i));
    const people = g => (groups[g] || []).flatMap(i => participants(ss[i]).map(p => [p, ss[i]]));
    ss.forEach((s, i) => {
      if (!(s.agents || []).includes(agentId)) return;
      const where = `${w.name} › ${s.name}`, g = groupOf(i);
      steps.push({ workflow: w.id, workflowName: w.name, step: s.id, index: i, name: s.name, when: s.when || '' });
      for (const [p, ps] of people(g - 1)) add(from, p, where, ps.writes || []);
      for (const [p] of people(g + 1)) add(to, p, where, s.writes || []);
      for (const [p] of people(g)) add(alongside, p, where);
      if (s.loop) { const j = ss.findIndex(x => x.id === s.loop.back_to); if (j >= 0) for (const p of participants(ss[j])) add(to, p, `${where} (when ${s.loop.when})`); }
      ss.forEach((x, k) => { if (x.loop?.back_to === s.id && k !== i) for (const p of participants(x)) add(from, p, `${w.name} › ${x.name} (when ${x.loop.when})`); });
    });
  }
  const list = m => [...m.values()].map(e => ({ ...e, files: [...e.files] }));
  return { steps, from: list(from), to: list(to), alongside: list(alongside) };
}

export function uniqueId(base, taken) {
  const slug = (String(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'step').replace(/^[^a-z]+/, '') || 'step';
  let id = slug.slice(0, 36), n = 2;
  while (taken.includes(id) || id.length < 2) id = `${slug.slice(0, 33)}-${n++}`;
  return id;
}

export function moveItem(list, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= list.length) return list;
  const out = [...list]; [out[i], out[j]] = [out[j], out[i]];
  return out;
}

// Workflows that run the given one, so it can't be deleted while they do.
export const callersOf = (data, id) => (data.workflows || []).filter(w => (w.steps || []).some(s => s.kind === 'workflow' && s.workflow === id)).map(w => w.id);

// Settings: explain a missing or wrong field before trying GitHub (returns '' when the fields look right).
export function connectionProblem({ owner = '', repo = '', token = '' }) {
  if (!owner.trim()) return 'Fill in Owner: your GitHub user name (for example MarinaOr).';
  if (/github\.com/i.test(owner) || owner.includes('/')) return 'Owner is just the user name (for example MarinaOr), not a link.';
  if (!repo.trim()) return 'Fill in Repository: Factory.';
  if (!token.trim()) return 'Paste your GitHub token.';
  if (/^sk-ant-/.test(token.trim())) return 'That is your Claude token. It belongs in Factory’s GitHub secret CLAUDE_CODE_OAUTH_TOKEN, not here. Paste the GitHub token (it starts with github_pat_).';
  if (/\s/.test(token.trim())) return 'The token has a space or line break in it: copy it again in one piece.';
  return '';
}

// ---- Department modes (company/modes.json) ----
// Mirrors validate_modes in Factory's scripts/workflows.py: ids are slugs and unique, every mode has a name, departments
// exist in org.json and are on (true) or off (false), and the Executive Office is never off. Plain words.
export function validateModes(data, org) {
  const errors = [], names = new Map((org?.departments || []).map(d => [d.id, d.name || d.id])), seen = new Set();
  const list = data?.modes;
  if (!Array.isArray(list)) return ['company/modes.json needs a list of modes.'];
  list.forEach((m, i) => {
    const id = typeof m?.id === 'string' ? m.id : '', name = typeof m?.name === 'string' ? m.name.trim() : '';
    const where = name ? `Mode “${name}”` : `Mode ${i + 1}`;
    if (!SLUG_RE.test(id)) errors.push(`${where}: its id '${id}' must be 2-41 lowercase letters, digits or dashes, starting with a letter.`);
    else if (seen.has(id)) errors.push(`${where}: another mode already has the id '${id}'. Each mode needs its own.`);
    seen.add(id);
    if (!name) errors.push(`${where}: give the mode a name.`);
    const depts = m?.departments;
    if (!depts || typeof depts !== 'object' || Array.isArray(depts) || !Object.keys(depts).length) { errors.push(`${where}: say which departments are on and which are off.`); return; }
    for (const [dept, on] of Object.entries(depts)) {
      if (!names.has(dept)) { errors.push(`${where}: there is no department '${dept}' in company/org.json.`); continue; }
      if (typeof on !== 'boolean') errors.push(`${where}: ${names.get(dept)} must be on (true) or off (false), not ${JSON.stringify(on)}.`);
      else if (dept === 'executive' && !on) errors.push(`${where}: the ${names.get(dept)} can't be turned off. It runs the company and answers to you.`);
    }
  });
  return errors;
}

// ---- Agent models (.claude/agents/<id>.md front matter) ----
// The model an agent runs on: the `model:` value of its front matter, or '' when it names none.
export function agentModel(markdown) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(String(markdown || ''));
  if (!front) return '';
  return ((/^model:[ \t]*(.*)$/m.exec(front[1]) || [])[1] || '').trim();
}
export const MODEL_LABEL = { opus: 'Opus (strongest)', sonnet: 'Sonnet', haiku: 'Haiku (light)', inherit: 'Same as your session' };


// ---------- Report a problem (RP-2..RP-4) ----------
// The CEO reports a problem with an app's early preview. It becomes a GitHub issue with these labels; never the
// command label, which starts a paid run on GitHub Actions.
export const REPORT_LABEL = 'alpha-report';
export const SEVERITIES = ['critical', 'major', 'minor'];
const REPORT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function reportTitle({ product, wrong }) {
  const first = String(wrong ?? '').split(/\r?\n|\r/).map(l => l.trim()).find(Boolean) || '';
  const summary = first.length > 60 ? `${first.slice(0, 59)}…` : first;
  return `[report] ${product}: ${summary}`;
}

// An unknown severity throws: a report is never filed under a guessed severity.
export function reportLabels({ slug, severity }) {
  if (!SEVERITIES.includes(severity)) throw new Error(`Unknown severity '${severity}': use critical, major or minor.`);
  return [REPORT_LABEL, `app:${slug}`, `severity:${severity}`];
}

export function reportBody({ product, slug, version, doing, wrong, severity, screenshotUrl, date }) {
  const v = String(version ?? '').trim();
  return [
    `**App:** ${product} (\`${slug}\`)`,
    `**Preview version:** ${v || 'not given'}`,
    `**Severity:** ${severity}`,
    '', '### What I was doing', '', String(doing ?? ''),
    '', '### What went wrong', '', String(wrong ?? ''),
    ...(screenshotUrl ? ['', '### Screenshot', '', `![screenshot](${screenshotUrl})`] : []),
    '', `_Reported from Factory Control by the CEO on ${date}._`
  ].join('\n');
}

// RP-3: where a screenshot is stored on the factory-reports branch; nothing can point outside reports/<slug>/.
export function screenshotPath(slug, date, rand) {
  if (!REPORT_SLUG_RE.test(String(slug ?? ''))) throw new Error(`'${slug}' is not a product slug.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) throw new Error(`'${date}' is not a date like 2026-12-31.`);
  if (!/^[0-9a-z]{6}$/.test(String(rand ?? ''))) throw new Error(`'${rand}' is not 6 base36 characters.`);
  return `reports/${slug}/${date}-${rand}.jpg`;
}
export const REPORTS_BRANCH = 'factory-reports';
export const screenshotUrl = (owner, repo, path) => `https://github.com/${owner}/${repo}/blob/${REPORTS_BRANCH}/${path}?raw=true`;

// RP-4: an app's reports, open first (critical, major, minor; newest first), then closed ones, newest first.
// comments: { issueNumber: [{ body }] } for the issues whose comments were read. name: the app's name, so the title's
// "[report] <name>: " prefix is removed exactly (without it: up to the first ": ").
export function parseReports(issues, slug, comments = {}, name = null) {
  const prefix = name ? `[report] ${name}: ` : null;
  const shortTitle = t => (prefix && t.startsWith(prefix) ? t.slice(prefix.length) : prefix ? t : t.replace(/^\[report\] .*?: /, ''));
  const names = i => (i.labels || []).map(l => (typeof l === 'string' ? l : l?.name));
  const out = (issues || []).filter(i => !i.pull_request && names(i).includes(REPORT_LABEL) && names(i).includes(`app:${slug}`)).map(i => {
    const sev = names(i).map(n => /^severity:(.+)$/.exec(n || '')?.[1]).find(s => SEVERITIES.includes(s)) || 'major';
    let fixedIn = null;
    if (i.state === 'closed') {
      for (const c of comments[i.number] || []) {
        const m = /Fixed in\s+(\S+)/.exec(String(c?.body ?? ''));
        if (m) fixedIn = m[1].replace(/[.,;:)]+$/, '');
      }
    }
    return { number: i.number, title: shortTitle(String(i.title || '')), severity: sev,
      state: i.state !== 'closed' ? 'open' : fixedIn ? 'fixed' : 'closed', fixedIn, date: String(i.created_at || '').slice(0, 10), url: i.html_url };
  });
  const rank = r => (r.state === 'open' ? SEVERITIES.indexOf(r.severity) : 3);
  return out.sort((a, b) => rank(a) - rank(b) || b.date.localeCompare(a.date) || b.number - a.number);
}
// RP-4: the number of open reports of each app, for the Overview.
export function openReportCounts(issues) {
  const counts = new Map();
  for (const i of issues || []) {
    if (i.pull_request || i.state === 'closed') continue;
    const names = (i.labels || []).map(l => (typeof l === 'string' ? l : l?.name));
    if (!names.includes(REPORT_LABEL)) continue;
    for (const n of names) { const m = /^app:(.+)$/.exec(n || ''); if (m) counts.set(m[1], (counts.get(m[1]) || 0) + 1); }
  }
  return counts;
}
