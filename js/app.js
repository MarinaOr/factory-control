import { GitHub, GitHubError } from './github.js';
import {
  PRODUCT_PHASES, VIDEO_STAGES, PRODUCT_TYPES, AGENT_TOOLS, COMMANDS, SLUG_RE, RING_BY_STAGE,
  parseStatus, storyStatus, pickNewest, companyStage, currentMode, isDeptActive, isMemberActive, phaseOf, videoPhase,
  waitingGate, parseProposals, decideProposal, renderTemplate, setFactoryFields, agentMarkdown, removeMember, waitingItems, whereNote, isSessionBranch, known, connectionProblem, setupRequest, setupTitle,
  KIND_LABELS, KIND_HELP, describeStep, openQuestions, GROUP_LABELS, agentsOf, validateWorkflows, requiredRule, stepGroups, lanesFor, interactions, uniqueId, moveItem, callersOf,
  answerTitle, sentToast, answerSent, answerRequest, andList, stepSkipNote, validateModes, agentModel, MODEL_LABEL,
  parseQuestions, parseDecisions, questionBoard,
  reportTitle, reportLabels, reportBody, screenshotPath, screenshotUrl, parseReports, openReportCounts, REPORT_LABEL, REPORTS_BRANCH, SEVERITIES
} from './model.js';
import { parseReport, qualitySummary, ownerIds, FINDING_CATEGORIES } from './quality.js';
import { parseLedger, parseSubscriptions, currentPlans, planChanges, parseTaxRules, summarise as summariseMoney, taxView, formatDkk, formatMoney, parseAmount,
  validateEntry, addEntry, confirmEntries, confirmGroups, csvLine, isRealDate, addDays, addMonths, monthText, rangeText, windowMonths, receiptType, TYPE_IDS } from './accounting.js';
import { BUILT_IN_MODES, applyMode, currentMode as modeOfOrg, modeImpact } from './modes.js';
import { renderMarkdown, summaryOf, parseStory, groupDocs, docTitle, docHref, linkFor } from './markdown.js';
import { productTasks, departmentParts, videoTasks, isWritten, outputState, CEO, CHIEF } from './progress.js';
import { parsePlan, scenarios, ganttRows, monthTotals, milestoneTable, nextMilestone, dropList, nextDrop, budgetOf, extraUsd, dayNumber, dateOfDay, PRICE_PER_MINUTE } from './plan.js';
import { minutesUsed, usageSummary } from './minutes.js';
import { parseRuns, changesFrom, storyKpis, parseResources, summarise, formatCount, formatMinutes, formatHours, formatPercent, formatCost, kindName } from './kpi.js';

// ---------- small helpers ----------
const $ = id => document.getElementById(id);
const CFG_KEY = 'factory-control:config';
const COMMAND_LABEL = 'factory-command';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const clone = o => JSON.parse(JSON.stringify(o));

// Build DOM safely: text is always set as text, never parsed as HTML.
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
}

let toastTimer;
function toast(msg, bad = false) {
  const t = $('toast');
  t.textContent = msg; t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, bad ? 7000 : 3500);
}

function errText(e) {
  if (e instanceof GitHubError) {
    if (e.status === 401) return 'GitHub refused the token (401). Check it in Settings.';
    if (e.status === 403) return `GitHub said no (403): ${e.message}. The token may lack a permission.`;
    if (e.status === 404) return 'Not found (404). Check the repository name and that the token can see it.';
    if (e.status === 409 || e.status === 422) return `GitHub couldn't apply it: ${e.message}`;
    return `GitHub error ${e.status}: ${e.message}`;
  }
  return e.message || String(e);
}

async function busy(button, fn) {
  const label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'Working…'; }
  try { return await fn(); }
  catch (e) { toast(errText(e), true); return undefined; }
  finally { if (button) { button.disabled = false; button.textContent = label; } }
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// ---------- state ----------
const state = {
  cfg: loadCfg(), gh: null, data: null, loading: null,
  org: null, orgDirty: false, newFiles: {}, orgAsks: [], activity: new Map(), boardFilter: 'all', boardNext: false, typeFilter: 'all',
  wf: null, wfDirty: false, wfSel: 'product', wfEdit: false, wfAgent: 'developer', wfErrors: [],
  kpi: null, kpiPeriod: '30', plan: null, acc: null, accF: null, accBy: 'type', accNew: null, quality: null, qlProduct: '', qlType: '', qlSev: '', qlStatus: '', qSearch: '', qShowAll: false
};

function loadCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch { return {}; } }
function saveCfg(cfg) { state.cfg = cfg; try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* storage unavailable */ } }
function connect() { state.gh = state.cfg.token && state.cfg.owner && state.cfg.repo ? new GitHub(state.cfg) : null; }

// ---------- loading the company from GitHub ----------
const BRANCH_RE = /^(main|app\/|studio\/|claude\/|company\/)/;
// Company documents shown in the reader: everything written under company/, the playbooks in docs/, and COMPANY.md.
const COMPANY_DOC_RE = /^(company\/.+\.md|docs\/[^/]+\.md|COMPANY\.md)$/;

async function load() {
  const gh = state.gh; if (!gh) return null;
  const sync = $('sync');
  sync.textContent = 'Reading the organisation…';
  const optional = p => gh.file(p).catch(e => (e.status === 404 ? { text: '', sha: null } : Promise.reject(e)));
  const [orgFile, proposalsFile, branches, pulls, commands, wfFile, rulesFile, modesFile, reports] = await Promise.all([
    gh.file('company/org.json'),
    gh.file('company/proposals.md').catch(e => (e.status === 404 ? { text: '', sha: null } : Promise.reject(e))),
    gh.branches(),
    gh.pulls().catch(() => []),
    gh.issues(COMMAND_LABEL).catch(() => []),
    optional('company/workflows.json'),
    optional('company/workflow-rules.json'),
    optional('company/modes.json'),
    gh.reports(REPORT_LABEL).catch(e => ({ problem: errText(e) })) // RP-4: every app's problem reports, in one call
  ]);
  const scan = branches.filter(b => BRANCH_RE.test(b.name)).slice(0, 40);
  sync.textContent = `Scanning ${scan.length} branches…`;
  const products = new Map(), videos = new Map();
  let companyDocs = [], agentFiles = new Map();
  await pool(scan, 4, async b => {
    const tree = await gh.tree(b.commit.sha);
    const paths = new Map(tree.tree.filter(t => t.type === 'blob').map(t => [t.path, t.sha]));
    const mdUnder = base => [...paths].filter(([p]) => p.startsWith(base) && p.endsWith('.md'));
    if (b.name === 'main') {
      companyDocs = [...paths].filter(([p]) => COMPANY_DOC_RE.test(p));
      // Only where each agent's file is: the files themselves are read when the Organisation page shows the models.
      agentFiles = new Map([...paths].map(([p, sha]) => [(/^\.claude\/agents\/([^/]+)\.md$/.exec(p) || [])[1], sha]).filter(([id]) => id));
    }
    for (const [path, sha] of paths) {
      let m;
      if ((m = /^apps\/([^/]+)\/docs\/status\.md$/.exec(path))) {
        const stories = [...paths].filter(([p]) => p.startsWith(`apps/${m[1]}/docs/stories/STORY-`)).map(([, s]) => s);
        const copies = products.get(m[1]) || []; copies.push({ slug: m[1], branch: b.name, sha, factory: paths.get(`apps/${m[1]}/factory.json`), stories, files: mdUnder(`apps/${m[1]}/`) });
        products.set(m[1], copies);
      } else if ((m = /^studio\/([^/]+)\/status\.md$/.exec(path))) {
        const copies = videos.get(m[1]) || []; copies.push({ slug: m[1], branch: b.name, sha, files: mdUnder(`studio/${m[1]}/`) });
        videos.set(m[1], copies);
      }
    }
  });
  // The text of a document in a product or video copy ('' when it has none).
  const textOf = async (copy, base, rel) => {
    const file = copy.files.find(([p]) => p === base + rel);
    return file ? gh.blob(file[1]) : '';
  };
  sync.textContent = 'Reading products…';
  const productList = await pool([...products.values()], 4, async copies => {
    const parsed = await Promise.all(copies.map(async c => ({ ...parseStatus(await gh.blob(c.sha)), ...c })));
    const best = pickNewest(parsed), base = `apps/${best.slug}/`;
    let factory = {};
    if (best.factory) { try { factory = JSON.parse(await gh.blob(best.factory)); } catch { /* keep defaults */ } }
    const statuses = await pool(best.stories, 6, async s => storyStatus(await gh.blob(s)));
    const [backlog, alphaLog] = await Promise.all(['docs/backlog.md', 'docs/alpha-log.md'].map(rel => textOf(best, base, rel)));
    // The questions and decisions: a file that can't be read is said on the Questions screen; the rest still loads.
    let allQuestions = [], decisions = [], questionsProblem = null;
    try {
      const [oq, dec] = await Promise.all(['docs/open-questions.md', 'docs/decisions.md'].map(rel => textOf(best, base, rel)));
      allQuestions = parseQuestions(oq); decisions = parseDecisions(dec);
    } catch (e) { questionsProblem = errText(e); }
    const decided = new Set(decisions.map(x => x.id));
    return {
      ...best, name: factory.name || best.slug, type: known(factory.type) || '', domain: known(factory.domain) || '',
      regulated: factory.regulated, personalData: factory.personal_data,
      branches: copies.map(c => c.branch), storiesTotal: statuses.length, storiesDone: statuses.filter(s => s === 'done').length,
      allQuestions, decisions, questionsProblem, questions: allQuestions.filter(q => q.status !== 'answered' && !decided.has(q.id)), backlogWritten: isWritten('docs/backlog.md', backlog), alphaLogWritten: isWritten('docs/alpha-log.md', alphaLog)
    };
  });
  const videoList = await pool([...videos.values()], 4, async copies => {
    const parsed = await Promise.all(copies.map(async c => ({ ...parseStatus(await gh.blob(c.sha)), ...c })));
    const best = parsed.sort((a, b) => videoPhase(b.stage) - videoPhase(a.stage))[0], base = `studio/${best.slug}/`;
    const written = {};
    for (const rel of ['brief.md', 'script.md']) written[rel] = isWritten(rel, await textOf(best, base, rel));
    return { ...best, title: best.title || best.slug, branches: copies.map(c => c.branch), written };
  });
  // The last comment of each open command, to tell whether the team is waiting for the CEO's reply.
  const openCommands = commands.filter(i => !i.pull_request && i.state === 'open');
  await pool(openCommands, 4, async i => { i.lastComment = i.comments ? await gh.lastComment(i.number, i.comments).catch(() => null) : null; });
  const proposals = parseProposals(proposalsFile.text);
  const data = {
    org: JSON.parse(orgFile.text), orgSha: orgFile.sha, proposalsText: proposalsFile.text, proposalsSha: proposalsFile.sha,
    proposals, products: productList.sort((a, b) => a.name.localeCompare(b.name)), videos: videoList,
    pulls, commands: commands.filter(i => !i.pull_request), loadedAt: new Date(), companyDocs, agentFiles,
    workflows: wfFile.text ? JSON.parse(wfFile.text) : null, wfSha: wfFile.sha, rules: rulesFile.text ? JSON.parse(rulesFile.text) : null,
    modesSha: modesFile.sha, reports: (Array.isArray(reports) ? reports : []).filter(i => !i.pull_request),
    reportsProblem: Array.isArray(reports) ? null : reports.problem
  };
  const modes = modesOf(modesFile.text, data.org);
  data.modesFile = modes.data || null; data.modesProblem = modes.problem || null;
  data.stage = companyStage(data.products);
  data.waiting = waitingOf(data);
  sync.textContent = `Updated ${data.loadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  return data;
}

// company/modes.json: { data } when it can be used, { problem } when it exists but can't be (then the built-in modes
// are offered, and saving asks before replacing it), or {} when it is missing.
function modesOf(text, org) {
  if (!text) return {};
  let data;
  try { data = JSON.parse(text); } catch { return { problem: 'it is not valid JSON' }; }
  const errors = validateModes(data, org);
  return errors.length ? { problem: errors.join(' ') } : { data };
}
const modeList = d => d.modesFile?.modes || BUILT_IN_MODES;

const waitingOf = d => waitingItems(d.products, d.videos, d.proposals, { commands: d.commands, login: state.cfg.login });

async function refresh(force = false) {
  if (!state.gh) { route(); return; }
  if ((state.orgDirty || state.wfDirty) && !force && !window.confirm('You have unsaved changes. Refresh and lose them?')) return;
  state.loading = load();
  try {
    state.data = await state.loading;
    state.activity = new Map(); // only now: a page shown while loading keeps the data it was drawn from
    state.org = clone(state.data.org); state.orgDirty = false; state.newFiles = {}; state.orgAsks = [];
    state.wf = state.data.workflows && clone(state.data.workflows); state.wfDirty = false; state.wfErrors = [];
  } catch (e) { $('sync').textContent = 'Not connected'; toast(errText(e), true); state.data = null; }
  state.loading = null;
  route();
}

// ---------- shared pieces ----------
// A compact progress bar: one segment per phase, then the current phase in words.
function pipeline(labels, current) {
  return el('div', { class: 'progress' },
    el('div', { class: 'segs', role: 'img', 'aria-label': `${labels[current]}: step ${current + 1} of ${labels.length}` },
      labels.map((p, i) => el('span', { class: i < current ? 'past' : i === current ? 'now' : '', title: p }))),
    el('div', { class: 'small' }, el('b', {}, labels[current]), ` · step ${current + 1} of ${labels.length}`,
      current + 1 < labels.length ? el('span', { class: 'muted' }, ` · next: ${labels[current + 1]}`) : ''));
}
const ringName = (d, n) => (d.org.release_rings || []).find(r => r.n === n)?.name || `Ring ${n}`;
const stageInfo = d => (d.org.company_stages || []).find(s => s.n === d.stage) || { n: d.stage, name: '', meaning: '' };

async function postCommand(title, body) {
  await state.gh.ensureLabel(COMMAND_LABEL, '1d2bd8', 'A command from the CEO to the team (Factory Control)');
  const issue = await state.gh.createIssue(title, `${body}\n\n_Sent from Factory Control by the CEO on ${today()}._`, [COMMAND_LABEL]);
  toast(sentToast(title, issue.number));
  if (state.data) { state.data.commands.unshift(issue); state.data.waiting = waitingOf(state.data); }
  return issue;
}
const sendCommand = (title, body, button) => busy(button, () => postCommand(title, body));

function needsSetup() {
  return el('div', { class: 'stack' },
    el('h1', {}, 'Connect your company'),
    el('p', { class: 'muted' }, 'Factory Control reads and changes your Factory repository on GitHub. Add a GitHub token in Settings to start.'),
    el('div', { class: 'row' }, el('a', { href: '#settings' }, el('button', { type: 'button' }, 'Open Settings'))));
}

// ---------- Overview ----------
function viewOverview() {
  const d = state.data; if (!d) return needsSetup();
  const s = stageInfo(d), stages = d.org.company_stages || [];
  const agents = d.org.departments.flatMap(dep => dep.members.filter(m => m.kind === 'agent').map(m => [dep, m]));
  const active = agents.filter(([dep, m]) => isMemberActive(dep, m)).length;
  const maxRing = Math.max(0, ...d.products.map(p => RING_BY_STAGE[p.stage] || 0));
  const waiting = d.waiting.map(waitingRow);
  // RP-4: the open problem reports per app (the team's to fix; shown so you see what is still open).
  const reportCounts = openReportCounts(d.reports);
  const reportRows = d.products.filter(p => reportCounts.get(p.slug)).map(p => {
    const n = reportCounts.get(p.slug);
    return el('div', { class: 'item' }, el('div', { class: 'what' }, `${p.name}: ${n} open problem ${n === 1 ? 'report' : 'reports'}`),
      el('div', { class: 'row' }, el('a', { class: 'buttonlike small', href: `#product-${encodeURIComponent(p.slug)}` }, 'See them')));
  });
  const openCommands = d.commands.filter(i => i.state === 'open');
  return el('div', {},
    el('p', { class: 'muted small' }, `${d.org.company || 'Company'} · ${state.cfg.owner}/${state.cfg.repo}`),
    el('h1', {}, `Stage ${s.n} of ${stages.at(-1)?.n ?? 5}: ${s.name}`),
    el('p', { style: 'margin-top:10px' }, el('a', { class: 'pill modepill', href: '#organisation', title: 'Which departments are on: change it on the Organisation page' },
      `Mode: ${modeOfOrg(d.org, modeList(d))?.name || 'Custom'}`)),
    el('section', { class: 'section' },
      el('h2', {}, d.waiting.length ? `Waiting for you: ${d.waiting.length}` : reportRows.length ? 'For your attention' : 'Nothing is waiting for you'),
      ...(waiting.length ? waiting : [el('p', { class: 'muted' }, 'Nothing needs your answer or approval right now.')]), ...reportRows),
    planLine(),
    minutesLine(),
    portfolio(),
    el('section', { class: 'section duo' }, performanceCard(), qualityCard(), moneyCard()),
    el('p', { class: 'muted', style: 'margin-top:32px;max-width:62ch' }, s.meaning, ' Includes products still on their branches.'),
    el('div', { class: 'kpis' },
      [[d.org.departments.length, 'departments'], [active === agents.length ? agents.length : `${active}/${agents.length}`, 'agents active'],
       [d.products.length, 'products'], [d.videos.length, 'videos'], [d.waiting.length + d.pulls.length, 'decisions and PRs for you'],
       [`Ring ${maxRing}`, `furthest release: ${ringName(d, maxRing).toLowerCase()}`]].map(([v, l]) => el('div', { class: 'kpi' }, el('b', {}, v), el('span', {}, l)))),
    el('div', { class: 'ladder', style: 'margin-top:18px' }, stages.map(x => el('div', { class: x.n < s.n ? 'past' : x.n === s.n ? 'now' : '' }, `${x.n} · ${x.name}`))),
    el('section', { class: 'section' },
      el('h2', {}, `Pull requests to review: ${d.pulls.length}`),
      ...(d.pulls.length ? d.pulls.map(pr => el('div', { class: 'item' },
        el('div', { class: 'what' }, el('b', {}, `#${pr.number} `), pr.title, el('div', { class: 'muted small' }, `${pr.head.ref} → ${pr.base.ref} · by ${pr.user.login}`)),
        el('div', { class: 'row' },
          el('a', { href: pr.html_url, target: '_blank', rel: 'noopener' }, el('button', { class: 'ghost small', type: 'button' }, 'Review on GitHub')),
          el('button', { class: 'small', type: 'button', onclick: e => mergePull(pr, e.currentTarget) }, 'Merge'))))
        : [el('p', { class: 'muted' }, 'No open pull requests.')])),
    el('section', { class: 'section' },
      el('div', { class: 'spread' }, el('h2', {}, 'Team conversations'), el('a', { href: '#team' }, 'Send a command')),
      ...(openCommands.length ? openCommands.slice(0, 5).map(commandRow) : [el('p', { class: 'muted' }, 'No open commands.')])));
}

function waitingRow(w) {
  return el('div', { class: `item${w.blocking ? ' blocks' : ''}` }, el('div', { class: 'what' }, w.text), el('div', { class: 'row' }, ...waitingActions(w)));
}

// Items you act on in another page link there (the product, video or conversation).
const OPEN_LABEL = { questions: 'Answer…', backlog: 'Review the backlog', alpha: 'Open the product', testers: 'Open the product', 'video-step': 'Read it', post: 'Open the video', reply: 'Reply' };

function waitingActions(w) {
  if (w.href) return [el('a', { class: `buttonlike small${w.kind === 'questions' ? ' primary' : ''}`, href: w.href }, OPEN_LABEL[w.kind] || 'Open')];
  if (w.kind === 'gate') {
    const gate = waitingGate(w.product.stage);
    return [el('button', { class: 'small', type: 'button', onclick: e => {
      if (!window.confirm(`Approve ${gate} for ${w.product.name}? The Chief of Staff records it and continues.`)) return;
      sendCommand(`[factory] Approve ${gate} for ${w.product.slug}`, COMMANDS.find(c => c.id === 'gate').text({ product: w.product.slug, gate, branch: w.product.branch }), e.currentTarget);
    } }, `Approve ${gate}`)];
  }
  if (w.kind === 'video') {
    return [el('button', { class: 'small', type: 'button', onclick: e => sendCommand(`[factory] Approve video ${w.video.slug}`,
      `I, the CEO, approve the final cut of video \`${w.video.slug}\`. Record it in its status.md (stage approved) and give me the posting checklist.`, e.currentTarget) }, 'Approve video')];
  }
  const p = w.proposal;
  return [
    el('button', { class: 'small', type: 'button', onclick: e => decide(p, 'accepted', e.currentTarget) }, 'Accept'),
    el('button', { class: 'ghost small', type: 'button', onclick: e => decide(p, 'parked', e.currentTarget) }, 'Park'),
    el('button', { class: 'ghost small', type: 'button', onclick: e => decide(p, 'rejected', e.currentTarget) }, 'Reject')
  ];
}

async function decide(p, status, button) {
  const note = window.prompt(`${status[0].toUpperCase() + status.slice(1)} ${p.id}: ${p.title}\nAdd a note for the team (optional):`, '');
  if (note === null) return;
  const ok = await busy(button, async () => {
    const current = await state.gh.file('company/proposals.md');
    const text = decideProposal(current.text, p.id, status, note.trim(), today());
    await state.gh.commit('main', { 'company/proposals.md': text }, `chore(company): CEO ${status} ${p.id} (Factory Control)`);
    toast(`${p.id} ${status}.`);
    return true;
  });
  if (ok) refresh(true);
}

async function mergePull(pr, button) {
  if (!window.confirm(`Merge #${pr.number} "${pr.title}" into ${pr.base.ref}?`)) return;
  const ok = await busy(button, async () => {
    const fresh = await state.gh.pull(pr.number);
    if (fresh.mergeable === false) throw new Error('This pull request has conflicts. Ask the team to resolve them, or merge on GitHub.');
    await state.gh.merge(pr.number, fresh.head.sha);
    toast(`Merged #${pr.number}.`);
    return true;
  });
  if (ok) refresh(true);
}

// ---------- Organisation ----------
function viewOrganisation() {
  const d = state.data; if (!d) return needsSetup();
  const org = state.org;
  const exec = org.departments.find(x => x.id === 'executive');
  const depts = org.departments.filter(x => x.id !== 'executive');
  const changed = () => { state.orgDirty = true; route(); };
  return el('div', {},
    el('div', { class: 'spread' },
      el('h1', {}, 'Organisation'),
      el('div', { class: 'row' },
        el('button', { class: 'ghost', type: 'button', onclick: () => askClaudeDialog({ heading: 'Ask Claude to change the organisation', examples: ASK_EXAMPLES.organisation, dirty: state.orgDirty }) }, 'Ask Claude'),
        el('button', { class: 'ghost', type: 'button', onclick: () => addDepartmentDialog(changed) }, 'Add department'),
        el('button', { type: 'button', onclick: () => addAgentDialog(changed) }, 'Add agent'))),
    el('p', { class: 'muted', style: 'margin:8px 0 20px;max-width:70ch' }, 'Switch agents or whole departments on and off, edit roles, move or add staff. Changes are saved to company/org.json together when you press Save. A silenced agent is blocked from running. For anything bigger, such as a new team with its own way of working, use Ask Claude: describe it in plain words and Claude prepares it as a pull request for you.'),
    modesSection(d),
    el('div', { class: 'spread', style: 'margin:32px 0 12px' }, el('h2', {}, 'Departments'),
      el('p', { class: 'small' }, 'Each agent shows the model it runs on. ',
        el('a', { href: `#doc?${new URLSearchParams({ p: 'docs/process.md', b: 'main', h: 'models' })}` }, 'Why these models'))),
    exec ? el('div', { class: 'card', style: 'margin-bottom:16px' },
      el('h3', {}, exec.name), ...exec.members.map(m => el('div', {}, el('b', {}, m.title), el('div', { class: 'muted small' }, m.role),
        m.kind === 'human' ? null : el('div', { class: 'small model' }, el('span', { class: 'muted' }, 'Model: '), el('b', {}, "Your session's model"))))) : null,
    el('div', { class: 'grid' }, depts.map(dep => {
      const mode = currentMode(dep, d.stage);
      return el('div', { class: `card${isDeptActive(dep) ? '' : ' off'}` },
        el('div', { class: 'spread head' }, el('h3', {}, dep.name),
          toggle(isDeptActive(dep), `Department ${dep.name} active`, on => { dep.active = on; changed(); })),
        el('p', { class: 'muted small' }, dep.mission),
        el('p', { class: 'small' }, el('b', {}, `Now: ${mode.name}`), mode.what ? ` · ${mode.what}` : ''),
        ...dep.members.map(m => el('div', { class: `member${isMemberActive(dep, m) ? '' : ' off'}` },
          el('b', {}, m.title),
          toggle(m.active !== false, `${m.title} active`, on => { m.active = on; changed(); }, !isDeptActive(dep), 'Department off'),
          el('div', { class: 'role' }, m.role),
          modelLine(m.id),
          el('div', { class: 'row', style: 'grid-column:1/-1' },
            el('button', { class: 'ghost small', type: 'button', onclick: () => editMemberDialog(dep, m, changed) }, 'Edit'),
            el('span', { class: 'muted small' }, m.id)))),
        el('div', { class: 'row', style: 'margin-top:10px' }, el('button', { class: 'linkish small', type: 'button',
          onclick: () => askClaudeDialog({ heading: `Ask Claude about ${dep.name}`, about: [{ kind: 'department', id: dep.id, name: dep.name }], examples: ASK_EXAMPLES.department(dep), dirty: state.orgDirty }) }, 'Ask Claude to change this department'))
      );
    })),
    state.orgDirty ? el('div', { class: 'unsaved' },
      el('span', {}, 'Unsaved changes to the organisation'),
      el('div', { class: 'row' },
        el('button', { class: 'ghost small', type: 'button', style: 'color:inherit', onclick: () => { state.org = clone(d.org); state.orgDirty = false; state.newFiles = {}; state.orgAsks = []; route(); } }, 'Discard'),
        el('button', { class: 'small', type: 'button', onclick: e => saveOrg(e.currentTarget) }, 'Save'))) : null);
}

// ---------- Modes (company/modes.json): one click switches departments on and off ----------
const deptNames = (org, ids) => ids.map(id => org.departments.find(x => x.id === id)?.name || id);
const agentTitle = (org, id) => { for (const d of org.departments) for (const m of d.members) if (m.id === id) return m.title || id; return id; };

function modesSection(d) {
  const modes = modeList(d), now = modeOfOrg(d.org, modes);
  const missing = !d.modesFile && !d.modesProblem;
  return el('section', { class: 'modes' },
    el('div', { class: 'spread' }, el('h2', {}, 'Modes'),
      el('button', { class: 'ghost small', type: 'button', onclick: () => editModesDialog() }, 'Edit modes')),
    el('p', { class: 'current' }, `Current mode: ${now?.name || 'Custom'}`),
    el('p', { class: 'muted small', style: 'max-width:70ch' },
      now ? 'A mode switches whole departments on or off in one click. Before you switch, you see what stops and what is skipped.'
        : 'Custom: the departments are switched on and off in a way no mode describes. Switch to a mode, or add one with Edit modes.',
      missing ? ' These are the built-in modes; editing them creates company/modes.json.' : ''),
    d.modesProblem ? el('p', { class: 'small note warn' }, `company/modes.json can't be used: ${d.modesProblem} The built-in modes are shown instead. Saving the modes asks before replacing the file.`) : null,
    el('div', { class: 'grid' }, modes.map(m => modeCard(d, m, m === now))));
}

function modeCard(d, m, isNow) {
  const listed = Object.entries(m.departments || {}).filter(([id]) => id !== 'executive' && d.org.departments.some(x => x.id === id));
  const onIds = listed.filter(([, on]) => on === true).map(([id]) => id), offIds = listed.filter(([, on]) => on === false).map(([id]) => id);
  const rest = d.org.departments.filter(x => x.id !== 'executive' && !(x.id in (m.departments || {}))).map(x => x.name);
  return el('div', { class: `card mode${isNow ? ' now' : ''}` },
    el('div', { class: 'spread head' }, el('h3', {}, m.name || m.id), isNow ? el('span', { class: 'pill acc' }, 'Current') : null),
    m.about ? el('p', { class: 'muted small' }, m.about) : null,
    el('p', { class: 'small' }, el('b', {}, 'On: '), onIds.length ? deptNames(d.org, onIds).join(', ') : 'none'),
    el('p', { class: 'small' }, el('b', {}, 'Off: '), offIds.length ? deptNames(d.org, offIds).join(', ') : 'none'),
    rest.length ? el('p', { class: 'small muted' }, `Left as they are: ${rest.join(', ')}`) : null,
    el('div', { class: 'row' }, el('button', { class: 'small', type: 'button', disabled: isNow, title: isNow ? 'This is the current mode' : null,
      onclick: () => switchModeDialog(m) }, 'Switch to this mode')));
}

// The preview: what stops, what is skipped and what comes back, before anything is saved.
function impactView(org, impact) {
  const step = s => el('li', {},
    el('b', {}, `${s.workflowName} › ${s.stepName}`), ' — ', el('span', { class: s.outcome === 'stops here' ? 'warn' : '' }, s.outcome),
    el('span', { class: 'muted' }, ` (${andList(s.agents.map(a => agentTitle(org, a)))} off${s.whole ? '' : '; the others still do their part'})`));
  const all = impact.silenced.flatMap(x => x.steps);
  const legend = [];
  if (all.some(s => s.outcome === 'skipped and reported')) legend.push('Skipped and reported: the team leaves that part out and tells you what it left out.');
  if (all.some(s => s.outcome === 'stops here')) legend.push('Stops here: a protected step (tests, reviews, gates, your approvals). The team stops there and asks you.');
  return el('div', { class: 'stack impact' },
    impact.effects.length ? el('div', {}, el('h3', {}, 'What changes for the company'), el('ul', {}, impact.effects.map(e => el('li', {}, e)))) : null,
    impact.backOn.length ? el('div', {}, el('h3', {}, 'Back on'), el('p', {}, `${andList(impact.backOn.map(b => b.name))} start working again.`)) : null,
    impact.silenced.length ? el('div', {}, el('h3', {}, 'Turns off, and the steps that need them'),
      ...legend.map(l => el('p', { class: 'muted small' }, l)),
      ...impact.silenced.map(x => el('div', { class: 'impact-dept' }, el('p', {}, el('b', {}, x.name)),
        x.steps.length ? el('ul', {}, [...x.steps].sort((a, b) => (b.outcome === 'stops here') - (a.outcome === 'stops here')).map(step)) : el('p', { class: 'muted small' }, 'None of its agents has a step in the workflows.')))) : null,
    !impact.silenced.length && !impact.backOn.length && !impact.effects.length ? el('p', {}, 'Nothing changes: the departments are already set this way.') : null);
}

function switchModeDialog(m) {
  if (state.orgDirty) { toast('Your edits to the organisation are not saved yet. Save or discard them first, then switch modes.', true); return; }
  const d = state.data, next = applyMode(d.org, m);
  const impact = modeImpact(d.org, next, d.workflows || { workflows: [] }, d.rules || {});
  openDialog(close => [
    el('h2', {}, `Switch to “${m.name}”?`),
    m.about ? el('p', { class: 'muted' }, m.about) : null,
    impactView(d.org, impact),
    el('p', { class: 'small note' }, 'Switching saves company/org.json on GitHub in one commit. Agents of a department that is off can’t run. You can switch back at any time.'),
    el('div', { class: 'row end' },
      el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const ok = await busy(e.currentTarget, async () => {
          const current = await state.gh.file('company/org.json');
          if (current.sha !== d.orgSha) throw new Error('Someone changed the organisation on GitHub since you loaded it. Refresh, then switch again.');
          await state.gh.commit('main', { 'company/org.json': JSON.stringify(next, null, 2) + '\n' }, `chore(company): CEO switches to mode ${m.name} (Factory Control)`);
          return true;
        });
        if (!ok) return;
        close(); $('dialog-form').replaceChildren();
        toast(`Switched to ${m.name}. The dashboard refreshes on GitHub in a minute.`);
        refresh(true);
      } }, 'Switch'))
  ]);
}

// Edit modes: rename, describe, switch departments per mode, add or delete; saved as company/modes.json.
function editModesDialog() {
  const d = state.data, base = d.modesFile || { modes: BUILT_IN_MODES };
  const draft = clone(base), loadedSha = d.modesSha;
  const depts = d.org.departments.filter(x => x.id !== 'executive');
  const list = el('div', { class: 'stack' }), problems = el('div', { class: 'small warn', role: 'alert' });
  const draw = () => list.replaceChildren(...draft.modes.map((m, i) => {
    const name = el('input', { value: m.name || '', placeholder: 'e.g. Just build software' });
    name.addEventListener('input', () => { m.name = name.value; });
    const about = el('textarea', { placeholder: 'One sentence: when you use this mode.', style: 'min-height:64px' });
    about.value = m.about || '';
    about.addEventListener('input', () => { m.about = about.value; });
    const boxes = depts.map(dep => {
      const c = el('input', { type: 'checkbox' });
      const listed = typeof m.departments?.[dep.id] === 'boolean';
      c.checked = listed && m.departments[dep.id]; c.indeterminate = !listed;
      c.addEventListener('change', () => { m.departments = { ...(m.departments || {}), [dep.id]: c.checked }; });
      return el('label', { class: 'check', title: listed ? null : 'Not set: this mode leaves it as it is' }, c, dep.name);
    });
    return el('fieldset', { class: 'card modeedit' }, el('legend', {}, m.name || `New mode ${i + 1}`),
      el('label', {}, 'Name', name), el('label', {}, 'About', about),
      el('div', { class: 'small muted' }, 'On when ticked, off when not. The Executive Office is always on.'),
      el('div', { class: 'row depts' }, boxes),
      el('div', { class: 'row end' }, el('button', { class: 'ghost small', type: 'button', onclick: () => { draft.modes.splice(i, 1); draw(); } }, `Delete ${m.name || 'this mode'}`)));
  }));
  draw();
  openDialog(close => [
    el('h2', {}, 'Edit modes'),
    el('p', { class: 'muted small' }, 'Each mode switches departments on or off in one click. Saved to company/modes.json on GitHub.'),
    list,
    el('div', { class: 'row' }, el('button', { class: 'ghost', type: 'button', onclick: () => {
      draft.modes.push({ id: '', name: '', about: '', departments: Object.fromEntries(depts.map(x => [x.id, true])) }); draw();
      list.lastElementChild?.querySelector('input')?.focus();
    } }, 'Add mode')),
    problems,
    el('div', { class: 'row end' },
      el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const out = clone(draft);
        for (const m of out.modes) {
          m.name = String(m.name || '').trim(); m.about = String(m.about || '').trim();
          // A name without Latin letters (変更) gives a generic id: mode, mode-2, …
          if (!m.id) m.id = uniqueId(/[a-z]/i.test(m.name) ? m.name : 'mode', out.modes.map(x => x.id).filter(Boolean));
        }
        const errors = validateModes(out, d.org);
        problems.replaceChildren(...errors.map(x => el('p', {}, x)));
        if (errors.length) { toast(errors[0], true); return; }
        if (d.modesProblem && !window.confirm(`company/modes.json on GitHub can't be used (${d.modesProblem}). Replace it with these modes?`)) return;
        const ok = await busy(e.currentTarget, async () => {
          const current = await state.gh.file('company/modes.json').catch(err => (err.status === 404 ? { sha: null } : Promise.reject(err)));
          if (current.sha !== loadedSha) throw new Error('Someone changed the modes on GitHub since you loaded them. Your edits are still here: copy them, Refresh, then redo them.');
          await state.gh.commit('main', { 'company/modes.json': JSON.stringify(out, null, 2) + '\n' }, 'chore(company): CEO updates the modes (Factory Control)');
          return true;
        });
        if (!ok) return;
        close(); $('dialog-form').replaceChildren(); // nothing of the editor stays behind in the page
        toast('Modes saved.');
        refresh(true);
      } }, 'Save modes'))
  ]);
}

// The model an agent runs on, from its .claude/agents/<id>.md on main: read when the Organisation page shows, through
// the blob cache (so once per file), never in load(). "—" when the agent has no file or the file names no model.
function modelLine(id) {
  const value = el('b', {}, '…');
  const sha = state.data?.agentFiles?.get(id);
  if (!sha) value.textContent = '—';
  else state.gh.blob(sha).then(md => { const m = agentModel(md); value.textContent = m ? MODEL_LABEL[m] || m : '—'; }, () => { value.textContent = '—'; });
  return el('div', { class: 'small model', style: 'grid-column:1/-1' }, el('span', { class: 'muted' }, 'Model: '), value);
}

function toggle(checked, label, onChange, disabled = false, disabledText = '') {
  const input = el('input', { type: 'checkbox', role: 'switch', 'aria-label': label, disabled });
  input.checked = checked && !disabled;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, input, el('span', {}, disabled && disabledText ? disabledText : checked ? 'On' : 'Silenced'));
}

async function saveOrg(button) {
  const ok = await busy(button, async () => {
    if (state.data.workflows && state.data.rules) {
      const lost = validateWorkflows(state.data.workflows, state.data.rules, state.org).filter(e => e.includes('is not an agent'));
      if (lost.length) throw new Error(`Take these agents out of the workflows first (Workflows tab): ${lost.join(' ')}`);
    }
    const current = await state.gh.file('company/org.json');
    if (current.sha !== state.data.orgSha) throw new Error('Someone changed the organisation on GitHub since you loaded it. Refresh, then redo your changes.');
    const files = { 'company/org.json': JSON.stringify(state.org, null, 2) + '\n', ...state.newFiles };
    await state.gh.commit('main', files, 'chore(company): CEO updates the organisation (Factory Control)');
    toast('Organisation saved. The dashboard refreshes on GitHub in a minute.');
    const asks = state.orgAsks; state.orgAsks = [];
    try {
      for (const a of asks) await postCommand(`[factory] ${setupTitle(a.title || a.request)}`, setupRequest(a.request, a.about));
    } catch (e) { toast(`Saved, but the request to Claude wasn't sent (${errText(e)}). Use Ask Claude to send it again.`, true); }
    return true;
  });
  if (!ok) return;
  state.orgDirty = false;
  refresh(true);
}

function openDialog(build) {
  const dlg = $('dialog'), form = $('dialog-form');
  form.replaceChildren(...build(() => dlg.close()));
  dlg.showModal();
  form.querySelector('input,select,textarea')?.focus();
}

function editMemberDialog(dep, m, changed) {
  const title = el('input', { id: 'm-title', value: m.title });
  const role = el('textarea', { id: 'm-role' }); role.value = m.role;
  const move = el('select', { id: 'm-dept' }, state.org.departments.filter(x => x.id !== 'executive').map(x => el('option', { value: x.id, selected: x.id === dep.id }, x.name)));
  openDialog(close => [
    el('h2', {}, `Edit ${m.title}`),
    el('label', {}, 'Title', title), el('label', {}, 'Role (one line shown on the dashboard)', role), el('label', {}, 'Department', move),
    el('p', { class: 'muted small' }, `The agent's full instructions are in .claude/agents/${m.id}.md. To change what it does or how, ask Claude.`),
    el('div', { class: 'row end' },
      el('button', { class: 'ghost small', type: 'button', onclick: () => {
        close(); askClaudeDialog({ heading: `Ask Claude about ${m.title}`, about: [{ kind: 'agent', id: m.id, name: m.title }], examples: ASK_EXAMPLES.agent(m), dirty: state.orgDirty });
      } }, 'Ask Claude…'),
      el('button', { class: 'danger small', type: 'button', onclick: () => {
        if (!window.confirm(`Remove ${m.title} from the company? Its file .claude/agents/${m.id}.md is deleted too.`)) return;
        state.org = removeMember(state.org, m.id); state.newFiles[`.claude/agents/${m.id}.md`] = null; close(); changed();
      } }, 'Remove'),
      el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        m.title = title.value.trim() || m.title; m.role = role.value.trim();
        if (move.value !== dep.id) { dep.members = dep.members.filter(x => x !== m); state.org.departments.find(x => x.id === move.value).members.push(m); }
        close(); changed();
      } }, 'Apply'))
  ]);
}

function addDepartmentDialog(changed) {
  const id = el('input', { id: 'd-id', placeholder: 'e.g. legal' }), name = el('input', { id: 'd-name', placeholder: 'e.g. Legal' });
  const mission = el('textarea', { id: 'd-mission', placeholder: 'What this department is for' });
  const design = el('input', { type: 'checkbox', id: 'd-design' }); design.checked = true;
  openDialog(close => [
    el('h2', {}, 'Add a department'),
    el('label', {}, 'Name', name), el('label', {}, 'Short id (lowercase, dashes)', id), el('label', {}, 'Mission', mission),
    el('label', { class: 'check' }, design, 'After saving, ask Claude to design its team: the agents it needs, their instructions, and where it joins the workflows'),
    el('p', { class: 'muted small' }, 'Without that, a department needs at least one agent before it does anything: add one next.'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        const did = id.value.trim() || name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        if (!SLUG_RE.test(did) || state.org.departments.some(x => x.id === did)) { toast('Choose a new id: lowercase letters, digits and dashes.', true); return; }
        const dname = name.value.trim() || did;
        state.org.departments.push({ id: did, name: dname, mission: mission.value.trim(), members: [] });
        if (design.checked) state.orgAsks.push({ title: `design the new ${dname} department`, about: [{ kind: 'department', id: did, name: dname }],
          request: `I added the department ${dname}${mission.value.trim() ? ` (mission: ${mission.value.trim().replace(/\s+/g, ' ')})` : ''}. Design its team: the agents it needs with full instructions, the skills or workflows it needs, and where it joins the existing workflows.` });
        close(); changed();
      } }, 'Add'))
  ]);
}

function addAgentDialog(changed) {
  const depts = state.org.departments.filter(x => x.id !== 'executive');
  const f = {
    title: el('input', { id: 'a-title', placeholder: 'e.g. Data Analyst' }), id: el('input', { id: 'a-id', placeholder: 'e.g. data-analyst' }),
    dept: el('select', { id: 'a-dept' }, depts.map(x => el('option', { value: x.id }, x.name))),
    role: el('input', { id: 'a-role', placeholder: 'One line shown on the dashboard' }),
    desc: el('textarea', { id: 'a-desc', placeholder: 'When the Chief of Staff should use this agent, and what for' }),
    instructions: el('textarea', { id: 'a-instr', placeholder: 'Optional: full instructions. Leave empty for a starting template the team can refine.' })
  };
  const refine = el('input', { type: 'checkbox', id: 'a-refine' }); refine.checked = true;
  const tools = AGENT_TOOLS.map(t => { const c = el('input', { type: 'checkbox', value: t }); c.checked = ['Read', 'Grep', 'Glob', 'Write', 'Edit'].includes(t); return el('label', { class: 'check' }, c, t); });
  f.title.addEventListener('input', () => { if (!f.id.dataset.touched) f.id.value = f.title.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); });
  f.id.addEventListener('input', () => { f.id.dataset.touched = '1'; });
  openDialog(close => [
    el('h2', {}, 'Add an agent'),
    el('label', {}, 'Title', f.title), el('label', {}, 'Id (file name)', f.id), el('label', {}, 'Department', f.dept),
    el('label', {}, 'Role', f.role), el('label', {}, 'When to use it', f.desc),
    el('div', {}, el('span', { class: 'muted small' }, 'Tools it may use'), el('div', { class: 'row' }, tools)),
    el('label', {}, 'Instructions', f.instructions),
    el('label', { class: 'check' }, refine, 'After saving, ask Claude to complete its instructions and fit it into the workflows'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        const aid = f.id.value.trim(), all = state.org.departments.flatMap(x => x.members.map(m => m.id));
        if (!SLUG_RE.test(aid) || all.includes(aid)) { toast('Choose a new id: lowercase letters, digits and dashes.', true); return; }
        if (!f.title.value.trim() || !f.desc.value.trim()) { toast('A title and "when to use it" are needed.', true); return; }
        const dep = state.org.departments.find(x => x.id === f.dept.value);
        dep.members.push({ id: aid, kind: 'agent', title: f.title.value.trim(), role: f.role.value.trim() || f.desc.value.trim().slice(0, 120) });
        state.newFiles[`.claude/agents/${aid}.md`] = agentMarkdown({
          id: aid, title: f.title.value.trim(), description: f.desc.value, department: dep.name, mission: dep.mission,
          tools: tools.map(l => l.querySelector('input')).filter(c => c.checked).map(c => c.value), instructions: f.instructions.value
        });
        if (refine.checked) state.orgAsks.push({ title: `complete the new ${f.title.value.trim()}'s instructions`, about: [{ kind: 'agent', id: aid, name: f.title.value.trim() }],
          request: `I added the agent ${f.title.value.trim()} to ${dep.name}. Complete its instructions in .claude/agents/${aid}.md in the style of the other agents, check its tools, and add it to the workflows where it belongs.` });
        close(); changed();
      } }, 'Add'))
  ]);
}

// ---------- Ask Claude (setup changes in plain words, made as a pull request) ----------
const ASK_EXAMPLES = {
  organisation: [
    'Add a Legal team with a contracts reviewer who checks terms of service and privacy texts before each release',
    'Split the developer into a frontend developer and a backend developer',
    'Run the market analyst and the tools scout on a smaller model to save costs'
  ],
  department: dep => [`Add a role to ${dep.name} that …`, `Merge two roles in ${dep.name} into one`, `Change what ${dep.name} is responsible for: …`],
  agent: m => [`Write full instructions for the ${m.title} in the style of the other agents`, `The ${m.title} should also …`, `Move the ${m.title}'s work on … to another role`],
  workflows: [
    'Add a weekly video workflow: every Monday the content strategist picks 3 topics, the scriptwriter writes them and the brand reviewer checks them',
    'Have the compliance officer review every story that touches personal data, after the code review'
  ],
  workflow: w => [`In “${w.name}”, add a step where … reviews … before …`, `In “${w.name}”, let … and … work at the same time`]
};

function askClaudeDialog({ heading, about = [], examples = [], dirty = false }) {
  if (dirty) { toast('Save or discard your changes first, so Claude starts from what you see.', true); return; }
  const text = el('textarea', { id: 'ask-text', style: 'min-height:140px', placeholder: 'Describe the change in plain words' });
  openDialog(close => [
    el('h2', {}, heading),
    el('p', { class: 'muted small' }, 'Claude, as your Chief of Staff, designs the change with the org designer, keeps the company rules, updates every file involved (roles, instructions, workflows, skills) and opens a pull request for you to merge. Its questions come back in the conversation.'),
    about.length ? el('p', { class: 'small' }, el('b', {}, 'About: '), about.map(a => a.name || a.id).join(', ')) : null,
    el('label', {}, 'What should change?', text),
    examples.length ? el('div', {}, el('span', { class: 'muted small' }, 'Examples: tap one to start from it'),
      el('ul', { class: 'plain', style: 'margin-top:6px' }, examples.map(x => el('li', {}, el('button', { class: 'linkish small', type: 'button', style: 'text-align:left',
        onclick: () => { text.value = x; text.focus(); } }, x))))) : null,
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const request = text.value.trim();
        if (!request) { toast('Describe the change first.', true); return; }
        const issue = await sendCommand(`[factory] ${setupTitle(request)}`, setupRequest(request, about), e.currentTarget);
        if (issue) { close(); location.hash = `#thread-${issue.number}`; }
      } }, 'Send to Claude'))
  ]);
}

// ---------- Projects ----------
function viewProjects() {
  const d = state.data; if (!d) return needsSetup();
  const types = [...new Set(d.products.map(p => p.type || 'Type not set'))].sort();
  const filter = state.typeFilter;
  const shown = d.products.filter(p => filter === 'all' || (p.type || 'Type not set') === filter);
  const groups = types.filter(t => filter === 'all' || t === filter).map(t => [t, shown.filter(p => (p.type || 'Type not set') === t)]);
  return el('div', {},
    el('div', { class: 'spread' }, el('h1', {}, 'Projects'),
      el('div', { class: 'row' },
        el('a', { href: '#board', class: 'buttonlike' }, 'Board by department'),
        el('button', { class: 'ghost', type: 'button', onclick: newVideoDialog }, 'New video'),
        el('button', { type: 'button', onclick: newProductDialog }, 'New product'))),
    el('div', { class: 'chips', style: 'margin:16px 0' },
      ['all', ...types].map(t => el('button', { type: 'button', 'aria-pressed': String(filter === t), onclick: () => { state.typeFilter = t; route(); } },
        t === 'all' ? `All (${d.products.length})` : `${t} (${d.products.filter(p => (p.type || 'Type not set') === t).length})`))),
    ...(d.products.length ? groups.map(([t, list]) => el('section', { class: 'section' }, el('h2', {}, t),
      el('div', { class: 'grid' }, list.map(productCard))))
      : [el('p', { class: 'muted' }, 'No products yet. Start one with "New product".')]),
    el('section', { class: 'section' }, el('h2', {}, `Videos (${d.videos.length})`),
      d.videos.length ? el('div', { class: 'grid' }, d.videos.map(videoCard)) : el('p', { class: 'muted' }, 'No videos yet.')),
    el('section', { class: 'section' }, el('h2', {}, 'Company documents'),
      el('p', {}, el('a', { href: '#company-docs' }, `Proposals, growth and finance reports, and the playbooks (${d.companyDocs.length})`))));
}

function productCard(p) {
  const d = state.data, gate = waitingGate(p.stage);
  return el('div', { class: 'card' },
    el('div', { class: 'spread' }, el('h3', {}, el('a', { href: `#product-${encodeURIComponent(p.slug)}`, class: 'plainlink' }, p.name)), el('span', { class: `pill${(RING_BY_STAGE[p.stage] || 0) > 1 ? ' acc' : ''}` }, ringName(d, RING_BY_STAGE[p.stage] || 0))),
    p.idea ? el('p', { class: 'muted small' }, p.idea.length > 180 ? p.idea.slice(0, 177) + '…' : p.idea) : null,
    pipeline(PRODUCT_PHASES, phaseOf(p.stage)),
    el('p', { class: 'small' }, `Stage: ${p.stage}`, gate ? ` · waiting for you: ${gate}` : '',
      p.storiesTotal ? ` · ${p.storiesDone}/${p.storiesTotal} stories done` : ''),
    el('p', { class: 'muted small' }, [p.domain, p.regulated ? 'regulated' : '', p.personalData ? 'personal data' : ''].filter(Boolean).join(' · ') || ' '),
    el('p', { class: 'muted small' }, `Branch: ${p.branch}${p.branches.length > 1 ? ` (also on ${p.branches.filter(b => b !== p.branch).join(', ')})` : ''}`, p.owner ? ` · Owner: ${p.owner}` : ''),
    el('div', { class: 'row' },
      gate ? el('button', { class: 'small', type: 'button', onclick: e => { if (window.confirm(`Approve ${gate} for ${p.name}?`)) sendCommand(`[factory] Approve ${gate} for ${p.slug}`, COMMANDS.find(c => c.id === 'gate').text({ product: p.slug, gate, branch: p.branch }), e.currentTarget); } }, `Approve ${gate}`) : null,
      el('button', { class: gate ? 'ghost small' : 'small', type: 'button', onclick: e => nextStep(p, e.currentTarget) }, 'Next step'),
      el('a', { href: `#product-${encodeURIComponent(p.slug)}` }, 'Requirements and documents')));
}

function videoCard(v) {
  return el('div', { class: 'card' },
    el('h3', {}, el('a', { href: `#video-${encodeURIComponent(v.slug)}`, class: 'plainlink' }, v.title)), el('p', { class: 'muted small' }, [v.platform, v.product].filter(Boolean).join(' · ') || ' '),
    pipeline(VIDEO_STAGES.map(([, l]) => l), videoPhase(v.stage)),
    el('div', { class: 'row' }, el('a', { href: `#video-${encodeURIComponent(v.slug)}` }, 'Brief, script and storyboard'), el('button', { class: 'small', type: 'button', onclick: e => sendCommand(`[factory] Move video ${v.slug} forward`, COMMANDS.find(c => c.id === 'video').text({ video: v.slug, videoBranch: v.branch }), e.currentTarget) }, 'Next step')));
}

// ---------- Documents: what the team wrote, readable ----------
const blobCache = new Map();
function readBlob(sha) {
  if (!blobCache.has(sha)) blobCache.set(sha, state.gh.blob(sha).catch(e => { blobCache.delete(sha); throw e; }));
  return blobCache.get(sha);
}
const plain = md => md.replace(/<!--[\s\S]*?-->/g, '').replace(/[*_`#>|]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// Main documents start with a Summary (docs/process.md, "Lean documents"); one still showing the template's is not written yet.
const MAIN_DOC_RE = /(^|\/)(prd|market|ux|architecture|compliance|pricing|marketing-plan|beta-plan)\.md$/;

function backLink(href, label) { return el('p', { class: 'small back' }, el('a', { href }, `← ${label}`)); }
function notFound(what) {
  return el('div', { class: 'stack' }, backLink('#projects', 'Projects'), el('h1', {}, `${what} not found`),
    el('p', { class: 'muted' }, 'It may have been renamed, or its branch deleted. Press Refresh to read the company again.'));
}

// A list of documents; titles and summaries fill in as they arrive.
function docList(branch, docs) {
  return el('div', { class: 'doclist' }, docs.map(doc => {
    const title = el('b', {}, doc.rel.split('/').pop().replace(/\.md$/, '').replace(/[-_]/g, ' '));
    const preview = el('span', { class: 'muted small' }, '');
    readBlob(doc.sha).then(md => {
      title.textContent = docTitle(md, doc.path);
      const summary = summaryOf(md);
      if (summary) preview.textContent = clip(plain(summary), 220);
      else if (MAIN_DOC_RE.test(doc.path)) { preview.textContent = 'Not written yet'; preview.classList.add('pending'); }
    }).catch(() => { preview.textContent = 'Could not be read. Press Refresh.'; });
    return el('a', { class: 'docrow', href: docHref(branch, doc.path) }, title, preview, el('span', { class: 'muted small path' }, doc.rel));
  }));
}

function viewProduct(slug) {
  const d = state.data; if (!d) return needsSetup();
  const p = d.products.find(x => x.slug === slug);
  if (!p) return notFound('Product');
  const gate = waitingGate(p.stage), base = `apps/${slug}/`;
  const groups = groupDocs(p.files || [], base);
  const glance = el('div', { class: 'stack' }, el('p', { class: 'muted' }, 'Reading the requirements…'));
  const now = el('div', { class: 'card nowcard' }, el('p', { class: 'muted' }, 'Working out who is on it…'));
  const depts = el('div', { class: 'grid' }, el('p', { class: 'muted' }, 'Reading…'));
  const stage = el('div', {}, el('p', { class: 'muted' }, 'Reading…'));
  fillRequirements(p, groups, glance);
  activityFor(p).then(a => {
    now.replaceChildren(...nowCard(p, a));
    depts.replaceChildren(...(a.parts.length ? a.parts.map(part => departmentCard(p, a, part)) : [el('p', { class: 'muted' }, 'No department has work on it.')]));
    stage.replaceChildren(stageSteps(p, a));
  }).catch(e => { for (const box of [now, depts, stage]) box.replaceChildren(el('p', { class: 'bad' }, `Could not read it: ${errText(e)}. Press Refresh to try again.`)); });
  return el('div', {},
    backLink('#projects', 'Projects'),
    el('div', { class: 'spread' }, el('h1', {}, p.name), el('span', { class: `pill${(RING_BY_STAGE[p.stage] || 0) > 1 ? ' acc' : ''}` }, ringName(d, RING_BY_STAGE[p.stage] || 0))),
    p.idea ? el('p', { class: 'muted', style: 'margin-top:10px;max-width:70ch' }, p.idea) : null,
    el('div', { style: 'margin-top:14px' }, pipeline(PRODUCT_PHASES, phaseOf(p.stage))),
    el('div', { class: 'row', style: 'margin-top:12px' },
      gate ? el('button', { class: 'small', type: 'button', onclick: e => { if (window.confirm(`Approve ${gate} for ${p.name}?`)) sendCommand(`[factory] Approve ${gate} for ${p.slug}`, COMMANDS.find(c => c.id === 'gate').text({ product: p.slug, gate, branch: p.branch }), e.currentTarget); } }, `Approve ${gate}`) : null,
      el('button', { class: gate ? 'ghost small' : 'small', type: 'button', onclick: e => nextStep(p, e.currentTarget) }, 'Next step'),
      el('button', { class: 'ghost small', type: 'button', onclick: () => askTeamDialog(p) }, 'Ask the team…'),
      el('button', { class: 'ghost small', type: 'button', onclick: () => reportDialog(p) }, 'Report a problem'),
      el('a', { href: `https://github.com/${state.cfg.owner}/${state.cfg.repo}/tree/${encodeURIComponent(p.branch)}/apps/${p.slug}`, target: '_blank', rel: 'noopener' }, 'All files on GitHub')),
    el('section', { class: 'section' }, el('h2', {}, 'Now'), now),
    reportsSection(p),
    el('section', { class: 'section' }, el('h2', {}, 'Departments on it'),
      el('p', { class: 'muted small', style: 'margin:-4px 0 12px;max-width:72ch' }, 'What each department is doing, what it needs from the others and what it delivers. Open any document to read it.'), depts),
    el('section', { class: 'section' }, el('h2', {}, 'This stage, step by step'), stage),
    el('section', { class: 'section' }, el('h2', {}, 'Requirements at a glance'), glance),
    el('section', { class: 'section' }, el('h2', {}, 'All documents'),
      groups.length ? groups.map(g => el('div', { class: 'docgroup' }, el('h3', {}, g.name), docList(p.branch, g.docs)))
        : el('p', { class: 'muted' }, 'No documents yet.')));
}

// Next step for a product. One living only on a session branch is probably being worked on in that session (rule 14):
// say so first, because a run on GitHub would then only report its status.
function nextStep(p, button) {
  if (isSessionBranch(p.branch, p.slug) && !window.confirm(`${p.name} lives on the session branch ${p.branch}${p.owner ? ` (owner: ${p.owner})` : ''}. ` +
    'If you are working on it in that session, continue there: a run on GitHub only reports its status while another session owns it. Send anyway?')) return;
  return sendCommand(`[factory] Next step for ${p.slug}`, COMMANDS.find(c => c.id === 'next').text({ product: p.slug, branch: p.branch }), button);
}

// ---------- Activity: who is working on what (js/progress.js) ----------
function activityFor(p) {
  const cache = state.activity; // the cache of the data p comes from (refresh starts a new one)
  if (cache.has(p.slug)) return cache.get(p.slug);
  const run = (async () => {
    const base = `apps/${p.slug}/`, files = p.files || [];
    const docs = new Map();
    await pool(files, 6, async ([path, sha]) => {
      const rel = path.slice(base.length);
      docs.set(rel, { written: isWritten(rel, await readBlob(sha)), sha, path });
    });
    const storyFiles = files.filter(([path]) => /\/docs\/stories\/STORY-/.test(path));
    const stories = (await pool(storyFiles, 6, async ([path, sha]) => ({ ...parseStory(await readBlob(sha), path), path })))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    const oq = files.find(([path]) => path === `${base}docs/open-questions.md`);
    const decided = new Set((p.decisions || []).map(x => x.id)); // a question already in decisions.md is answered
    const questions = oq ? openQuestions(await readBlob(oq[1])).filter(q => !decided.has(q.id)) : [];
    // A question whose answer is already sent no longer waits for the CEO (it stays listed, marked sent).
    const unanswered = questions.filter(q => !answerSent(state.data.commands, p.slug, q));
    const args = { product: p, docs, stories, questions: unanswered, workflows: state.data.workflows, org: state.data.org };
    const result = productTasks(args);
    return { ...result, docs, stories, questions, parts: departmentParts({ ...args, tasks: result.tasks }) };
  })();
  cache.set(p.slug, run);
  run.catch(() => cache.delete(p.slug));
  return run;
}

const STATE_LABEL = { doing: 'Doing', waiting: 'Waiting for you', blocked: 'Blocked', next: 'Next', 'if needed': 'If needed', done: 'Done', skipped: 'Skipped' };
const DEPT_STATE = { working: 'Working on it', blocked: 'Blocked: staff silenced', next: 'Up next', 'done so far': 'Done so far', later: 'Later', silenced: 'Silenced' };
// A document's short name: "ux.md", or "adr/" for a folder.
const shortName = path => `${path.split('/').filter(Boolean).pop()}${path.endsWith('/') ? '/' : ''}`;
const silencedNames = t => andList(t.who.map(w => w.title));

function nowCard(p, a) {
  const doing = a.tasks.filter(t => t.state === 'doing'), waiting = a.tasks.filter(t => t.state === 'waiting');
  const stories = a.stories, done = stories.filter(s => s.status === 'done').length;
  return [
    el('p', { class: 'nowline' }, a.now),
    el('div', { class: 'nowgrid' },
      el('div', {}, el('span', { class: 'muted small' }, 'Stage'), el('b', {}, `${p.stage}${a.workflow ? ` · ${a.workflow.name}` : ''}`)),
      el('div', {}, el('span', { class: 'muted small' }, 'Departments working'), el('b', {}, [...new Set(doing.map(t => t.deptName))].join(', ') || 'none')),
      el('div', {}, el('span', { class: 'muted small' }, 'Waiting for you'), el('b', {}, waiting.length ? waiting.map(t => t.what).join('; ') : 'nothing')),
      stories.length ? el('div', {}, el('span', { class: 'muted small' }, 'Stories'), el('b', {}, `${done} of ${stories.length} done${p.currentStory ? ` · now ${p.currentStory}${p.round ? ` (round ${p.round.n} of ${p.round.max})` : ''}` : ''}`)) : null,
      a.questions.length ? el('div', {}, el('span', { class: 'muted small' }, 'Open questions'),
        el('a', { href: docHref(p.branch, `apps/${p.slug}/docs/open-questions.md`) }, `${a.questions.length}${a.questions.some(q => q.blocking) ? ` (${a.questions.filter(q => q.blocking).length} blocking)` : ''}`)) : null,
      p.lastLog ? el('div', {}, el('span', { class: 'muted small' }, 'Latest'), el('span', {}, `${p.lastLog.date}: ${p.lastLog.text}`)) : null),
    a.questions.length ? el('div', { class: 'questions' },
      el('div', { class: 'spread' }, el('h3', {}, `The team asks you (${a.questions.length})`),
        el('a', { class: 'small', href: `#questions?product=${encodeURIComponent(p.slug)}` }, 'See all questions, answered too')),
      el('ul', {}, a.questions.map(q => el('li', {},
        el('div', {}, el('b', {}, `${q.id} `), q.blocking ? el('span', { class: 'pill bad' }, 'Blocks the work') : null, q.assumed ? [' ', assumedPill()] : null, ' ', q.title,
          q.assumed && q.answer ? el('p', { class: 'muted small' }, `The team went ahead with: ${assumedText(q.answer)}`) : null),
        answerControl(p, q))))) : null
  ];
}

// A question the team went ahead on by assumption still waits for the CEO to confirm or change it.
const assumedPill = () => el('span', { class: 'pill warn' }, 'Assumed — please confirm');
const assumedText = answer => String(answer || '').replace(/^\s*assumption\b\s*[:—–-]?\s*/i, '');
const answerWord = q => (q.assumed ? 'Confirm or change…' : 'Answer…');

// "Answer…", or a link to the answer already sent (so a question is not answered twice by two parallel runs).
function answerControl(p, q) {
  const sent = answerSent(state.data.commands, p.slug, q);
  if (sent) return el('a', { href: `#thread-${sent.number}` }, `Answer sent (#${sent.number})`);
  return el('button', { class: 'small', type: 'button', onclick: () => answerDialog(p, q) }, answerWord(q));
}

// Answer one open question: sent to the Chief of Staff as a command, who records it in decisions.md and continues.
// The options "(a) … (b) …" become quick picks that fill the answer box; the CEO can still write freely.
function optionsOf(text) {
  const src = String(text || ''), out = [];
  let at = src.search(/\(a\)\s/), letter = 'a';
  while (at >= 0) {
    const next = String.fromCharCode(letter.charCodeAt(0) + 1), rest = src.slice(at + 3);
    const end = rest.search(new RegExp(`\\(${next}\\)\\s`));
    out.push({ letter, text: (end >= 0 ? rest.slice(0, end) : rest).trim() });
    if (end < 0) break;
    at += 3 + end; letter = next;
  }
  return out.length >= 2 ? out : [];
}
// An option's first clause: up to the first ";" or "(" or 110 characters.
function firstClause(text) {
  const cut = text.search(/[;(]/), n = Math.min(cut >= 0 ? cut : text.length, 110);
  const clause = text.slice(0, n).trim().replace(/[,:—–-]+$/, '').trim();
  const left = text.slice(n).replace(/\(recommended[^)]*\)/ig, '').replace(/[\s.,;:()—–-]/g, '');
  return { clause, more: Boolean(left) };
}
// An agent id as its title ("product-owner" → "Product Owner").
function whoName(id) {
  const t = agentTitle(state.data.org, id);
  return t !== id ? t : String(id || '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
const capital = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

function answerDialog(p, q) {
  const errorId = 'answer-error';
  const text = el('textarea', { id: 'answer-text', style: 'min-height:120px', 'aria-describedby': errorId });
  const error = el('p', { id: errorId, class: 'bad small', role: 'alert', hidden: true });
  const opts = optionsOf(q.options || '');
  const picks = opts.map(o => {
    const { clause, more } = firstClause(o.text);
    const b = el('button', { type: 'button', class: 'option', 'aria-pressed': 'false', onclick: () => {
      for (const x of picks) x.setAttribute('aria-pressed', String(x === b));
      text.value = `(${o.letter}) ${clause}`; text.focus();
      text.removeAttribute('aria-invalid'); error.hidden = true;
    } }, `(${o.letter}) ${clause}${more ? '…' : ''}`, /recommended/i.test(o.text) ? [' ', el('span', { class: 'pill info' }, 'Recommended')] : null);
    return b;
  });
  const meta = [p.name, q.askedBy ? `asked by ${whoName(q.askedBy)}` : ''].filter(Boolean).join(' · ');
  openDialog(close => [
    el('h2', {}, `Answer ${q.id}`),
    el('p', { class: 'muted small' }, meta),
    el('p', {}, el('b', {}, q.title)),
    q.assumed && q.answer ? el('p', { class: 'small' }, assumedPill(), ' The team went ahead with: ', assumedText(q.answer)) : null,
    q.details ? el('details', { class: 'full', open: q.details.length < 600 }, el('summary', {}, 'Read the full question'),
      mdBlock(q.details, p.branch, `apps/${p.slug}/docs/open-questions.md`)) : null,
    picks.length ? el('fieldset', { class: 'pick options' }, el('legend', {}, 'Pick an option'), picks) : null,
    el('label', {}, 'Your answer — pick an option above or write your own; you can add a reason.', text),
    error,
    el('p', { class: 'muted small' }, 'Your answer is saved for the team, free of charge. The team writes it into the product’s decisions at its next session.'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        if (!text.value.trim()) {
          error.textContent = 'Write your answer first, or pick an option.'; error.hidden = false;
          text.setAttribute('aria-invalid', 'true'); text.focus(); return;
        }
        const issue = await sendCommand(answerTitle(p.slug, q), answerRequest(p.slug, q, text.value, p.branch), e.currentTarget);
        if (!issue) return;
        close(); $('dialog-form').replaceChildren(); // postCommand's toast says the answer is saved
        state.activity.delete(p.slug); // its tasks change: the question no longer waits for you
        route();
      } }, 'Send answer'))
  ]);
}

// ---------- Questions: everything the team asked, open, sent and answered ----------
// questionBoard over every product whose files could be read.
const questionItems = d => questionBoard({
  products: d.products.filter(p => !p.questionsProblem).map(p => ({ slug: p.slug, name: p.name, questions: p.allQuestions || [], decisions: p.decisions || [] })),
  commands: d.commands, login: state.cfg.login
});
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ''; };
const blocksText = n => `${n} ${n === 1 ? 'blocks' : 'block'} the work`;

// The Questions tab counts the open items (open questions and replies awaited); its name says it in words.
function updateQuestionsTab() {
  const link = document.querySelector('#tabs a[data-tab="questions"]'), badge = link?.querySelector('.badge');
  if (!link || !badge) return;
  const open = state.data ? questionItems(state.data).filter(i => i.state === 'open') : [];
  const blocking = open.filter(i => i.blocking).length;
  link.setAttribute('aria-label', open.length ? `Questions, ${open.length} open${blocking ? `, ${blocksText(blocking)}` : ''}` : 'Questions');
  badge.textContent = open.length ? String(open.length) : '';
  badge.hidden = !open.length;
  badge.classList.toggle('bad', blocking > 0);
}

// A text that is clamped to two lines, with a toggle to read all of it.
function clamped(text, more, tag = 'p', cls = '') {
  const body = el(tag, { class: `clamp ${cls}`.trim() }, text);
  const toggle = el('button', { type: 'button', class: 'linkish small', 'aria-expanded': 'false', onclick: () => {
    const open = body.classList.toggle('open'); toggle.setAttribute('aria-expanded', String(open)); toggle.textContent = open ? 'Show less' : more;
  } }, more);
  return [body, text.length > 120 ? toggle : null];
}

function questionCard(i) {
  const d = state.data, p = d.products.find(x => x.slug === i.product.slug);
  if (i.kind === 'reply') {
    return el('div', { class: 'qcard card' },
      el('p', { class: 'qline muted small' }, i.product.name, ' · ', el('span', { class: 'pill info' }, 'Conversation')),
      el('p', { class: 'qtitle' }, i.title),
      el('p', { class: 'muted small' }, `The Chief of Staff asked in #${i.issue.number}`),
      el('div', { class: 'row' }, el('a', { class: 'buttonlike small primary', href: `#thread-${i.issue.number}` }, 'Reply')));
  }
  const q = i.question;
  const asked = [q.askedBy ? `Asked by ${whoName(q.askedBy)}` : '', capital(q.stage), q.affects ? `Affects ${q.affects}` : ''].filter(Boolean).join(' · ');
  if (i.state === 'sent') {
    return el('div', { class: 'qcard card sent' },
      el('p', { class: 'qline muted small' }, i.product.name, ' · ', el('span', { class: 'qid' }, i.id), ' · ', el('span', { class: 'pill info' }, 'Answer sent')),
      el('p', { class: 'qtitle' }, i.title),
      i.answer ? el('div', {}, el('p', { class: 'small' }, 'Your answer:'), ...clamped(i.answer, 'Show more', 'blockquote', 'answer')) : null,
      el('p', {}, el('a', { href: `#thread-${i.issue.number}` }, `See the conversation (#${i.issue.number})`)));
  }
  return el('div', { class: `qcard card${i.blocking ? ' blocks' : ''}` },
    el('p', { class: 'qline muted small' }, i.product.name, ' · ', el('span', { class: 'qid' }, i.id), i.blocking ? [' · ', el('span', { class: 'pill bad' }, 'Blocks the work')] : null,
      i.assumed ? [' · ', assumedPill()] : null),
    el('p', { class: 'qtitle' }, i.title),
    asked ? el('p', { class: 'muted small' }, asked) : null,
    i.assumed && i.answer ? el('div', {}, el('p', { class: 'small' }, 'The team went ahead with:'), ...clamped(assumedText(i.answer), 'Show more', 'blockquote', 'answer')) : null,
    el('div', { class: 'row' }, p ? el('button', { class: 'small', type: 'button', onclick: () => answerDialog(p, q) }, answerWord(q)) : null),
    q.details ? el('details', { class: 'full' }, el('summary', {}, 'Read the full question'), mdBlock(q.details, p?.branch || 'main', `apps/${i.product.slug}/docs/open-questions.md`)) : null);
}

function answeredRow(i) {
  const main = i.title || i.answer;
  return el('li', { class: 'qdone' },
    el('p', { class: 'qtitle' }, el('span', { class: 'sr' }, 'Answered '), el('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'), ' ', el('span', { class: 'qid' }, i.id), ' ', main),
    i.title && i.answer ? clamped(i.answer, 'Read the full answer', 'p', 'muted small') : null,
    el('p', { class: 'muted small' }, `${i.product.name} · ${dayText(i.answeredOn) || 'date not recorded'}`));
}

// A control with its own label element, so the label's text is exactly its name.
const labelled = (text, control, cls = '') => el('div', { class: `field ${cls}`.trim() }, el('label', { for: control.id }, text), control);

const COMPANY_FILTER = 'company';
function viewQuestions(params) {
  const d = state.data; if (!d) return needsSetup();
  const all = questionItems(d);
  let product = params.get('product') || '';
  const known = product === COMPANY_FILTER || d.products.some(p => p.slug === product);
  if (!known) product = '';
  const inProduct = i => !product || (product === COMPANY_FILTER ? !i.product.slug : i.product.slug === product);
  const openOf = slug => all.filter(i => i.state === 'open' && i.product.slug === slug).length;
  const select = el('select', { id: 'q-product' },
    el('option', { value: '' }, 'All products'),
    d.products.map(p => el('option', { value: p.slug, selected: p.slug === product }, `${p.name} — ${openOf(p.slug)} open`)),
    el('option', { value: COMPANY_FILTER, selected: product === COMPANY_FILTER }, 'Company'));
  const search = el('input', { id: 'q-search', type: 'search', placeholder: 'Q-number or words in the question or answer', value: state.qSearch || '' });
  const clear = el('button', { type: 'button', class: 'linkish small' }, 'Clear');
  const status = el('p', { class: 'muted small', role: 'status' });
  const summary = el('p', { class: 'qsummary' });
  const groups = el('div', { class: 'qgroups' });
  const productName = () => (product === COMPANY_FILTER ? 'Company' : d.products.find(p => p.slug === product)?.name || '');
  const draw = () => {
    const words = search.value.trim().toLowerCase();
    const matches = i => !words || [i.id, i.title, i.answer].some(t => String(t || '').toLowerCase().includes(words));
    const scoped = all.filter(inProduct), shown = scoped.filter(matches);
    const open = shown.filter(i => i.state === 'open'), sent = shown.filter(i => i.state === 'sent'), done = shown.filter(i => i.state === 'answered');
    const counts = s => scoped.filter(i => i.state === s).length;
    summary.replaceChildren(el('a', { href: '#q-open', onclick: jump('q-open') }, el('b', {}, `${counts('open')} open`)), ' · ',
      el('a', { href: '#q-sent', onclick: jump('q-sent') }, `${plural(counts('sent'), 'answer on its way', 'answers on their way')}`), ' · ',
      el('a', { href: '#q-done', onclick: jump('q-done') }, `${counts('answered')} answered`));
    status.textContent = `Showing ${shown.length} of ${all.length}`;
    clear.hidden = !product && !words;
    const answeredTotal = all.filter(i => i.state === 'answered').length;
    const group = (id, name, about, items, empty, body) => el('section', { class: 'group', id },
      el('h2', {}, `${name} (${items.length})`), el('p', { class: 'muted small' }, about),
      items.length ? body(items) : el('p', { class: 'muted' }, words ? 'No question in this group matches the search.' : empty));
    const shownDone = state.qShowAll ? done : done.slice(0, 20);
    groups.replaceChildren(...[
      words && !shown.length ? el('div', { class: 'card notice' }, el('p', {}, `No question matches “${search.value.trim()}”.`),
        el('div', { class: 'row' }, el('button', { type: 'button', class: 'ghost small', onclick: () => { search.value = ''; state.qSearch = ''; draw(); search.focus(); } }, 'Clear the search'))) : null,
      group('q-open', 'Open — waiting for you', 'The team can\'t decide these without you. Questions that block the work come first.', open,
        product ? `No open questions for ${productName()}.` : `Nothing waits for you. ${plural(answeredTotal, 'question is', 'questions are')} answered.`,
        items => el('div', { class: 'qlist' }, items.map(questionCard))),
      group('q-sent', 'Answer sent — the team will record it', 'You answered. The team writes it into the product\'s decisions at its next session.', sent,
        'No answers on their way.', items => el('div', { class: 'qlist' }, items.map(questionCard))),
      group('q-done', 'Answered', 'Decided and recorded in the product\'s decisions.', done, 'No answered questions yet.',
        items => el('div', {}, el('ul', { class: 'qdonelist' }, shownDone.map(answeredRow)),
          items.length > shownDone.length ? el('button', { type: 'button', class: 'ghost small', onclick: () => { state.qShowAll = true; draw(); } }, `Show all ${items.length}`) : null))
    ].filter(Boolean));
  };
  const jump = id => e => { e.preventDefault(); $(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  select.addEventListener('change', () => {
    product = select.value; state.qShowAll = false;
    replaceHash(product ? `#questions?product=${encodeURIComponent(product)}` : '#questions');
    draw();
  });
  search.addEventListener('input', () => { state.qSearch = search.value; draw(); });
  clear.addEventListener('click', () => {
    product = ''; select.value = ''; search.value = ''; state.qSearch = ''; replaceHash('#questions'); draw();
  });
  draw();
  const unreadable = d.products.filter(p => p.questionsProblem);
  return el('div', {},
    el('h1', {}, 'Questions'),
    el('p', { class: 'muted lead' }, 'What the team asked you, and what you decided. Answer the open ones to keep the work moving.'),
    ...unreadable.map(p => el('div', { class: 'item late', style: 'margin-top:16px' }, el('div', { class: 'what' }, `${p.name}: its questions could not be read. Press Refresh.`))),
    all.length || unreadable.length ? [
      summary,
      el('div', { class: 'row filters' }, labelled('Product', select), labelled('Search', search, 'grow'), clear),
      status, groups
    ] : el('p', { class: 'muted pad' }, 'No questions yet. When the team needs a decision from you, it shows up here.'));
}

// A link to one of the product's documents, marked written or not yet.
function docChip(p, a, path) {
  const written = outputState(path, a.docs), label = shortName(path);
  const href = path.endsWith('/') ? `#product-${encodeURIComponent(p.slug)}` : docHref(p.branch, `apps/${p.slug}/${path}`);
  return el('a', { class: `doc-chip${written ? ' ok' : ''}`, href, title: written ? 'Written' : 'Not written yet' },
    el('span', { 'aria-hidden': 'true' }, written ? '✓ ' : '○ '), label, el('span', { class: 'sr' }, written ? ' (written)' : ' (not written yet)'));
}

function departmentCard(p, a, part) {
  const current = part.tasks.filter(t => ['doing', 'blocked', 'next', 'waiting'].includes(t.state));
  const pill = part.state === 'missing' ? el('span', { class: 'pill warn' }, `Missing: ${part.missing.map(shortName).join(', ')}`)
    : el('span', { class: 'pill' }, DEPT_STATE[part.state] || part.state);
  return el('div', { class: `card dept s-${part.state.replace(/\s+/g, '-')}` },
    el('div', { class: 'spread head' }, el('h3', {}, part.deptName), pill),
    current.length ? el('ul', { class: 'tasks' }, current.map(t => el('li', {},
      el('span', { class: `tstate t-${t.state.replace(/\s+/g, '-')}` }, t.state === 'blocked' ? `Silenced: ${silencedNames(t)}` : STATE_LABEL[t.state] || t.state), ' ', el('b', {}, t.what),
      t.who.length ? el('div', { class: 'muted small' }, t.who.map(w => `${w.title}${w.active === false ? ' (silenced)' : ''}`).join(', ')) : null)))
      : el('p', { class: 'muted small' }, part.state === 'later' ? 'Nothing yet at this stage.' : 'Nothing in progress.'),
    part.inputs.length ? el('div', { class: 'io' }, el('span', { class: 'muted small' }, 'Needs'), el('div', { class: 'chips mini' }, part.inputs.map(x => docChip(p, a, x.path)))) : null,
    part.outputs.length ? el('div', { class: 'io' }, el('span', { class: 'muted small' }, 'Delivers'), el('div', { class: 'chips mini' }, part.outputs.map(x => docChip(p, a, x.path)))) : null);
}

function stageSteps(p, a) {
  if (p.stage === 'launched') return el('p', { class: 'muted' }, 'Launched.');
  if (p.stage === 'build') {
    if (!a.stories.length) return el('p', { class: 'muted' }, 'No stories yet.');
    return el('div', {},
      el('p', { class: 'muted small', style: 'margin-bottom:10px' }, 'In Build, each story goes through “Build one story”: tests first, then code, checks, a test audit and a code review.'),
      el('ol', { class: 'timeline' }, a.stories.map(s => el('li', { class: `st-${s.status === 'done' ? 'done' : s.id === p.currentStory || s.status === 'in-progress' ? 'active' : 'upcoming'}` },
        el('b', {}, `${s.id} ${s.title}`), ' ', el('span', { class: 'muted small' }, s.status)))),
      wfLink('build-story', 'See or change “Build one story”'));
  }
  if (!a.workflow) return el('p', { class: 'muted' }, 'No workflow for this stage.');
  const agents = agentsOf(state.data.org);
  return el('div', {},
    el('ol', { class: 'timeline' }, a.steps.map(({ step, state: s }) => el('li', { class: `st-${s}` },
      el('b', {}, step.name), ' ', el('span', { class: 'muted small' }, { done: 'done', active: 'now', upcoming: 'next', optional: 'if needed', skipped: 'skipped' }[s]),
      el('div', { class: 'small muted' }, describeStep(step, agents, a.workflow.steps, state.data.workflows?.workflows || []))))),
    wfLink(a.workflow.id, `See or change “${a.workflow.name}”`));
}
const wfLink = (id, label) => el('p', { style: 'margin-top:10px' }, el('a', { href: '#workflows', onclick: () => { state.wfSel = id; } }, label));

// A free question or instruction about one product, to the Chief of Staff.
function askTeamDialog(p) {
  const text = el('textarea', { id: 'ask-team', style: 'min-height:120px', placeholder: `e.g. Why is ${p.name} still in ${p.stage}? Or: add offline support to the plan.` });
  openDialog(close => [
    el('h2', {}, `Ask the team about ${p.name}`),
    el('p', { class: 'muted small' }, 'The Chief of Staff answers in the conversation and involves the right departments.'),
    el('label', {}, 'Question or instruction', text),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        if (!text.value.trim()) { toast('Write your question first.', true); return; }
        const issue = await sendCommand(`[factory] ${p.name}: ${text.value.trim().split('\n')[0].slice(0, 60)}`,
          `About product \`${p.slug}\` (apps/${p.slug}):\n\n${text.value.trim()}${whereNote('product', p.slug, p.branch)}`, e.currentTarget);
        if (issue) { close(); location.hash = `#thread-${issue.number}`; }
      } }, 'Send'))
  ]);
}

// ---------- Report a problem (RP-1..RP-4) ----------
// The CEO's reports on an app's early preview: GitHub issues labelled alpha-report, app:<slug> and severity:<…>.
// Never the command label (that starts a paid run on GitHub Actions). Screenshots go to the factory-reports branch,
// never main, so no CI run starts.
const SEVERITY_HELP = {
  critical: "Critical: you can't use a core flow, or data is lost, or health or safety information is wrong.",
  major: 'Major: a feature is broken or wrong.',
  minor: 'Minor: it looks wrong, a typo, a small annoyance.'
};
const SEVERITY_PILL = { critical: 'pill bad', major: 'pill warn', minor: 'pill quiet' };
const SEVERITY_COLOR = { critical: 'b60205', major: 'd93f0b', minor: 'fbca04' };
const SHOT_MAX = 1024 * 1024;

// RP-3: a screenshot made at most 1600 px on the long side, as JPEG (quality 0.8, then 0.6 once). { blob } or { error }.
async function shrinkScreenshot(file) {
  if (!file || !/^image\//.test(file.type)) return { error: 'That file is not an image. Choose a screenshot (PNG or JPEG).' };
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { return { error: "Your browser can't read this image. Choose a PNG or JPEG screenshot." }; }
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  for (const q of [0.8, 0.6]) {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    if (!blob) return { error: "Your browser can't read this image. Choose a PNG or JPEG screenshot." };
    if (blob.size <= SHOT_MAX) return { blob, width: c.width, height: c.height };
  }
  return { error: 'This screenshot is still over 1 MB after making it smaller. Crop it to the part that shows the problem and try again.' };
}
const rand36 = () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => (b % 36).toString(36)).join('');

// Stores the screenshot on the factory-reports branch (created from main when missing) and returns its URL.
async function uploadScreenshot(slug, blob) {
  const gh = state.gh;
  await gh.ensureBranch(REPORTS_BRANCH);
  const path = screenshotPath(slug, today(), rand36());
  await gh.putFile(path, await base64Of(blob), `report screenshot for ${slug}`, REPORTS_BRANCH);
  return screenshotUrl(state.cfg.owner, state.cfg.repo, path);
}

function reportDialog(p) {
  let shot = null, uploaded = null; // uploaded: { blob, url } once the screenshot is stored, reused on a retry
  const doing = el('textarea', { id: 'rp-doing', style: 'min-height:90px', placeholder: 'e.g. Adding a task with a due date, then pressing Save.' });
  const wrong = el('textarea', { id: 'rp-wrong', style: 'min-height:90px', placeholder: 'e.g. The task disappeared. It came back after a reload.' });
  const version = el('input', { id: 'rp-version', autocomplete: 'off', placeholder: 'shown on the preview\'s marker, e.g. 0.3.0-preview.12' });
  const file = el('input', { id: 'rp-shot', type: 'file', accept: 'image/*' });
  const shotLine = el('p', { class: 'small muted', hidden: true });
  const alert = el('div', { class: 'item blocks', role: 'alert', hidden: true });
  const send = el('button', { type: 'button', disabled: true }, 'Send report');
  const ready = () => { send.disabled = !(doing.value.trim() && wrong.value.trim()); };
  doing.addEventListener('input', ready); wrong.addEventListener('input', ready);
  const severity = () => document.querySelector('input[name="rp-severity"]:checked')?.value || 'major';
  const sevChoices = el('fieldset', { class: 'pick' }, el('legend', {}, 'How bad is it?'),
    SEVERITIES.map(sv => el('label', { class: 'check' }, el('input', { type: 'radio', name: 'rp-severity', value: sv, checked: sv === 'major' }),
      el('span', {}, el('b', {}, capital(sv)), el('span', { class: 'muted small' }, `: ${SEVERITY_HELP[sv].replace(/^[^:]+: /, '')}`)))));
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    shot = null; alert.hidden = true; shotLine.hidden = true;
    if (!f) return;
    shotLine.textContent = 'Making the screenshot smaller…'; shotLine.hidden = false;
    const r = await shrinkScreenshot(f);
    if (r.error) { file.value = ''; shotLine.hidden = true; alert.textContent = r.error; alert.hidden = false; return; }
    shot = r.blob;
    shotLine.textContent = `Screenshot ready: ${r.width} × ${r.height}, ${Math.max(1, Math.round(r.blob.size / 1024))} KB.`;
  });
  openDialog(close => [
    el('h2', {}, `Report a problem with ${p.name}`),
    el('p', { class: 'muted small' }, 'The team reads every report before the next story, fixes it and tells you the preview version that has the fix.'),
    alert,
    el('label', {}, 'What were you doing?', doing),
    el('label', {}, 'What went wrong?', wrong),
    el('label', {}, 'Preview version (optional)', version),
    sevChoices,
    el('label', {}, 'Screenshot (optional)', file, el('span', { class: 'help' }, 'One image. It is made smaller and kept on the factory-reports branch.')), shotLine,
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'), send)
  ]);
  send.addEventListener('click', () => busy(send, async () => {
    alert.hidden = true;
    const sv = severity();
    let url = null, shotFailed = false;
    try {
      const labels = reportLabels({ slug: p.slug, severity: sv });
      if (shot && uploaded?.blob === shot) url = uploaded.url;
      else if (shot) { try { url = await uploadScreenshot(p.slug, shot); uploaded = { blob: shot, url }; } catch { shotFailed = true; } }
      await state.gh.ensureLabel(REPORT_LABEL, '5319e7', 'A problem the CEO found in an early preview (Factory Control)');
      await state.gh.ensureLabel(`app:${p.slug}`, 'c5def5', `Reports about ${p.name}`);
      await state.gh.ensureLabel(`severity:${sv}`, SEVERITY_COLOR[sv], SEVERITY_HELP[sv]);
      const issue = await state.gh.createIssue(reportTitle({ product: p.name, wrong: wrong.value }),
        reportBody({ product: p.name, slug: p.slug, version: version.value, doing: doing.value, wrong: wrong.value, severity: sv, screenshotUrl: url, date: today() }), labels);
      if (state.data && !state.data.reportsProblem) state.data.reports = [issue, ...(state.data.reports || [])];
      close();
      toast(`Reported as #${issue.number}. The team checks reports before each story.${shotFailed ? ' The screenshot could not be attached.' : ''}`, shotFailed);
      if (location.hash === `#product-${encodeURIComponent(p.slug)}`) route();
    } catch (e) {
      alert.textContent = `The report was not sent: ${errText(e)} Your text is kept: press Send report to try again.`;
      alert.hidden = false;
    }
  }));
  doing.focus();
}

// RP-4: the app's reports on its page; the comments of closed ones are read to find "Fixed in <version>".
function reportsSection(p) {
  const list = el('div', { class: 'stack', style: 'gap:8px' });
  const draw = comments => {
    if (state.data?.reportsProblem) { list.replaceChildren(el('p', { class: 'bad' }, `Could not read the problem reports: ${state.data.reportsProblem}`)); return; }
    const reports = parseReports(state.data?.reports || [], p.slug, comments, p.name);
    if (!reports.length) { list.replaceChildren(el('p', { class: 'muted' }, 'No reports yet. Use "Report a problem" when something in the preview is wrong.')); return; }
    list.replaceChildren(...reports.map(r => el('div', { class: 'item' },
      el('div', { class: 'what' }, el('span', { class: SEVERITY_PILL[r.severity] }, capital(r.severity)), ' ', el('b', {}, r.title),
        el('div', { class: 'muted small' }, `${r.state === 'open' ? 'Open' : r.state === 'fixed' ? `Fixed in ${r.fixedIn}` : 'Closed'} · reported ${dayText(r.date)} · #${r.number}`)),
      el('div', { class: 'row' }, el('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'Open on GitHub')))));
  };
  const closed = (state.data?.reports || []).filter(i => i.state === 'closed' && i.comments > 0
    && parseReports([i], p.slug).length);
  if (state.data?.reportsProblem) closed.length = 0;
  state.reportComments ||= new Map();
  const known = () => Object.fromEntries(closed.map(i => [i.number, state.reportComments.get(`${i.number}:${i.comments}`)]).filter(([, c]) => c));
  draw(known());
  const missing = closed.filter(i => !state.reportComments.has(`${i.number}:${i.comments}`));
  if (missing.length) {
    pool(missing.slice(0, 20), 4, async i => { state.reportComments.set(`${i.number}:${i.comments}`, await state.gh.comments(i.number)); })
      .then(() => draw(known()), () => draw(known()));
  }
  return el('section', { class: 'section' }, el('h2', {}, 'Problems you reported'), list);
}

// ---------- Overview: the portfolio ----------
function portfolio() {
  const d = state.data;
  const rows = d.products.map(p => {
    const now = el('span', { class: 'muted small' }, 'Reading…'), depts = el('span', { class: 'chips mini' });
    const flag = el('span', {});
    activityFor(p).then(a => {
      now.textContent = a.now;
      depts.replaceChildren(...[...new Set(a.tasks.filter(t => t.state === 'doing').map(t => t.deptName))].map(n => el('span', { class: 'chip' }, n)));
      if (a.tasks.some(t => t.state === 'waiting')) flag.replaceChildren(el('span', { class: 'pill acc' }, 'Needs you'));
    }).catch(() => { now.textContent = 'Could not be read. Press Refresh.'; });
    return el('a', { class: 'prow', href: `#product-${encodeURIComponent(p.slug)}` },
      el('div', { class: 'spread' }, el('b', {}, p.name), el('span', { class: 'row' }, flag, el('span', { class: 'pill' }, PRODUCT_PHASES[phaseOf(p.stage)] || p.stage))),
      el('div', { class: 'segs mini', 'aria-hidden': 'true' }, PRODUCT_PHASES.map((_, i) => el('span', { class: i < phaseOf(p.stage) ? 'past' : i === phaseOf(p.stage) ? 'now' : '' }))),
      now, depts);
  });
  const videos = d.videos.filter(v => v.stage !== 'posted').map(v => {
    const t = videoTasks(v, d.org)[0];
    return el('a', { class: 'prow', href: `#video-${encodeURIComponent(v.slug)}` },
      el('div', { class: 'spread' }, el('b', {}, v.title), el('span', { class: 'row' }, t?.state === 'waiting' ? el('span', { class: 'pill acc' }, 'Needs you') : null, el('span', { class: 'pill' }, `Video · ${v.stage}`))),
      el('span', { class: 'muted small' }, t ? `${t.deptName}: ${t.what}` : 'Nothing in progress.'));
  });
  return el('section', { class: 'section' },
    el('div', { class: 'spread' }, el('h2', {}, 'Your software'), el('a', { href: '#board' }, 'Board by department')),
    rows.length || videos.length ? el('div', { class: 'portfolio' }, rows, videos)
      : el('p', { class: 'muted' }, 'No products yet. Start one in Projects → New product.'));
}

// ---------- Board: every task, by department ----------
function viewBoard() {
  const d = state.data; if (!d) return needsSetup();
  const board = el('div', { class: 'board' }, el('p', { class: 'muted' }, 'Reading every product…'));
  const subjects = [...d.products.map(p => [p.slug, p.name]), ...d.videos.map(v => [v.slug, v.title])];
  const filter = el('select', { id: 'board-filter', 'aria-label': 'Which software' },
    el('option', { value: 'all' }, 'All software and videos'), subjects.map(([v, n]) => el('option', { value: v, selected: state.boardFilter === v }, n)));
  filter.addEventListener('change', () => { state.boardFilter = filter.value; route(); });
  const next = el('input', { type: 'checkbox', id: 'board-next' }); next.checked = state.boardNext;
  next.addEventListener('change', () => { state.boardNext = next.checked; route(); });
  const unreadable = [];
  Promise.all(d.products.map(p => activityFor(p).then(a => a.tasks).catch(e => { unreadable.push(`Could not read ${p.name}: ${errText(e)}. Press Refresh to try again.`); return []; }))).then(lists => {
    // Work whose people are all silenced waits for you: only you can bring them back.
    const blocked = t => (t.state === 'blocked' ? { ...t, dept: CEO.id, label: `Blocked: ${silencedNames(t)} ${t.who.length > 1 ? 'are' : 'is'} silenced` } : t);
    const tasks = [...lists.flat().map(blocked), ...d.videos.flatMap(v => videoTasks(v, d.org))]
      .filter(t => state.boardFilter === 'all' || t.product === state.boardFilter)
      .filter(t => ['doing', 'waiting', 'blocked'].includes(t.state) || (state.boardNext && t.state === 'next'));
    const columns = [CEO, ...d.org.departments.filter(x => x.id !== 'executive').map(x => ({ id: x.id, name: x.name, active: x.active !== false })), CHIEF];
    const shown = columns.filter(c => tasks.some(t => t.dept === c.id));
    board.replaceChildren(...(shown.length ? shown.map(c => {
      const order = ['waiting', 'blocked', 'doing', 'next'];
      const mine = tasks.filter(t => t.dept === c.id).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
      return el('div', { class: `bcol${c.active === false ? ' off' : ''}` },
        el('h3', {}, c.name, el('span', { class: 'muted small' }, ` ${mine.length}`)),
        mine.map(t => el('a', { class: `bcard t-${t.state.replace(/\s+/g, '-')}`, href: t.kind === 'video' ? `#video-${encodeURIComponent(t.product)}` : `#product-${encodeURIComponent(t.product)}` },
          el('span', { class: 'muted small' }, t.productName), el('b', {}, t.what),
          t.who.length ? el('span', { class: 'small' }, t.who.map(w => w.title).join(', ')) : null,
          el('span', { class: `tstate t-${t.state.replace(/\s+/g, '-')}` }, t.label || STATE_LABEL[t.state] || t.state))));
    }) : [el('p', { class: 'muted' }, 'Nothing in progress. Send “Next step” on a product to get the team going.')]));
    board.prepend(...unreadable.map(text => el('p', { class: 'bad' }, text)));
  });
  return el('div', {},
    el('div', { class: 'spread' }, el('h1', {}, 'Board'),
      el('div', { class: 'row' }, el('a', { href: '#projects' }, 'Software list'))),
    el('p', { class: 'muted', style: 'margin:8px 0 14px;max-width:72ch' }, 'Every task in progress, by department. Worked out from each product’s stage, its workflow and the documents the team has written.'),
    el('div', { class: 'row', style: 'margin-bottom:16px' }, filter, el('label', { class: 'check' }, next, 'Include what comes next')),
    board);
}

// The PRD's summary and every story with its acceptance criteria, on one screen.
async function fillRequirements(p, groups, box) {
  const docs = groups.flatMap(g => g.docs);
  const prd = docs.find(x => x.rel === 'docs/prd.md');
  const stories = docs.filter(x => /^docs\/stories\/STORY-/.test(x.rel));
  try {
    const parts = [];
    const prdText = prd ? await readBlob(prd.sha) : '';
    const summary = summaryOf(prdText);
    parts.push(el('div', { class: 'card' },
      el('div', { class: 'spread' }, el('h3', {}, 'Product requirements (PRD)'), prd ? el('a', { href: docHref(p.branch, prd.path) }, 'Read the full PRD') : null),
      summary ? mdBlock(summary, p.branch, prd.path) : el('p', { class: 'muted' }, prd ? 'Not written yet: the product owner writes it in Discover, before gate G1.' : 'There is no PRD yet.')));
    if (stories.length) {
      const parsed = await pool(stories, 6, async s => ({ ...parseStory(await readBlob(s.sha), s.path), doc: s }));
      parts.push(el('div', {},
        el('h3', { style: 'margin:8px 0 10px' }, `Stories (${parsed.length})`),
        el('div', { class: 'stories' }, parsed.map(s => el('details', { class: 'story' },
          el('summary', {}, el('b', {}, s.id), ` ${s.title} `, el('span', { class: `pill status-${s.status.replace(/[^a-z-]/g, '')}` }, s.status),
            el('span', { class: 'muted small' }, ` · ${s.acs.length} acceptance ${s.acs.length === 1 ? 'criterion' : 'criteria'}`)),
          s.covers ? el('p', { class: 'muted small' }, `Covers: ${s.covers}`) : null,
          s.acs.length ? el('ul', { class: 'acs' }, s.acs.map(a => el('li', {}, el('b', {}, `${a.id} `), inlineMd(a.text, p.branch, s.doc.path))))
            : el('p', { class: 'muted small' }, 'No acceptance criteria yet.'),
          el('a', { class: 'small', href: docHref(p.branch, s.doc.path) }, 'Open the story'))))));
    } else {
      parts.push(el('p', { class: 'muted' }, 'No stories yet: the project manager writes them in Plan, after gate G2.'));
    }
    box.replaceChildren(...parts);
  } catch (e) {
    box.replaceChildren(el('p', { class: 'bad' }, `Could not read the requirements: ${errText(e)}`));
  }
}

// Links inside a document: other documents open here; anything else on GitHub (or the web). See linkFor in markdown.js.
function mdBlock(md, branch, docPath) {
  const box = el('div', { class: 'md' });
  box.innerHTML = renderMarkdown(md, { link: linkFor(state.cfg, branch, docPath) }); // renderMarkdown escapes all text
  box.addEventListener('click', e => {
    const a = e.target.closest('a[data-anchor]'); if (!a) return;
    e.preventDefault();
    box.querySelector(`#${CSS.escape(`md-${a.dataset.anchor.toLowerCase()}`)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  return box;
}
function inlineMd(text, branch, docPath) {
  const span = el('span', {});
  span.innerHTML = renderMarkdown(text, { link: linkFor(state.cfg, branch, docPath) }).replace(/^<p>|<\/p>$/g, '');
  return span;
}

// Where a document comes from, for the way back.
function docOwner(path) {
  const d = state.data;
  let m;
  if ((m = /^apps\/([^/]+)\//.exec(path)) && d.products.some(p => p.slug === m[1])) return { href: `#product-${encodeURIComponent(m[1])}`, label: d.products.find(p => p.slug === m[1]).name };
  if ((m = /^studio\/([^/]+)\//.exec(path)) && d.videos.some(v => v.slug === m[1])) return { href: `#video-${encodeURIComponent(m[1])}`, label: d.videos.find(v => v.slug === m[1]).title };
  return { href: '#company-docs', label: 'Company documents' };
}

function viewDoc(q) {
  const d = state.data; if (!d) return needsSetup();
  const branch = q.get('b') || 'main', path = q.get('p') || '', hash = q.get('h') || '';
  const known = [...d.products.filter(p => p.branch === branch).flatMap(p => p.files || []), ...d.videos.filter(v => v.branch === branch).flatMap(v => v.files || []),
    ...(branch === 'main' ? d.companyDocs : [])].find(([p]) => p === path);
  const owner = docOwner(path);
  const title = el('h1', {}, path.split('/').pop().replace(/\.md$/, ''));
  const body = el('div', {}, el('p', { class: 'muted' }, 'Reading…'));
  (known ? readBlob(known[1]) : state.gh.file(path, branch).then(f => f.text)).then(md => {
    title.textContent = docTitle(md, path);
    const box = mdBlock(md, branch, path);
    const h1 = box.querySelector('h1'); if (h1 && h1.textContent.trim() === title.textContent.trim()) h1.remove();
    body.replaceChildren(box);
    if (hash) box.querySelector(`#${CSS.escape(`md-${hash.toLowerCase()}`)}`)?.scrollIntoView({ block: 'start' });
  }).catch(e => body.replaceChildren(el('p', { class: 'bad' }, e.status === 404 ? 'This document does not exist on that branch.' : `Could not read it: ${errText(e)}`)));
  return el('div', { class: 'docview' },
    backLink(owner.href, owner.label), title,
    el('p', { class: 'muted small', style: 'margin:8px 0 20px' }, `${path} · branch ${branch} · `,
      el('a', { href: `https://github.com/${state.cfg.owner}/${state.cfg.repo}/blob/${encodeURIComponent(branch)}/${path}`, target: '_blank', rel: 'noopener' }, 'Open on GitHub')),
    body);
}

const VIDEO_ORDER = ['brief.md', 'script.md', 'storyboard.md', 'review.md', 'status.md'];
function viewVideo(slug) {
  const d = state.data; if (!d) return needsSetup();
  const v = d.videos.find(x => x.slug === slug);
  if (!v) return notFound('Video');
  const base = `studio/${slug}/`;
  const rank = rel => { const k = VIDEO_ORDER.indexOf(rel); return k < 0 ? VIDEO_ORDER.length : k; };
  const docs = (v.files || []).map(([path, sha]) => ({ path, sha, rel: path.slice(base.length) }))
    .sort((a, b) => rank(a.rel) - rank(b.rel) || a.rel.localeCompare(b.rel));
  return el('div', {},
    backLink('#projects', 'Projects'),
    el('h1', {}, v.title),
    el('p', { class: 'muted', style: 'margin-top:10px' }, [v.platform, v.product, `branch ${v.branch}`].filter(Boolean).join(' · ')),
    el('div', { style: 'margin-top:14px' }, pipeline(VIDEO_STAGES.map(([, l]) => l), videoPhase(v.stage))),
    el('section', { class: 'section' }, el('h2', {}, 'Documents'), docs.length ? docList(v.branch, docs) : el('p', { class: 'muted' }, 'No documents yet.')));
}

const COMPANY_GROUPS = [
  ['Decisions for you', /^company\/proposals\.md$/],
  ['Business growth', /^company\/growth\//],
  ['Finance', /^company\/finance\//],
  ['How the company works', /^(COMPANY\.md|docs\/)/],
  ['Other', /./]
];
function viewCompanyDocs() {
  const d = state.data; if (!d) return needsSetup();
  const docs = d.companyDocs.map(([path, sha]) => ({ path, sha, rel: path }));
  const groups = COMPANY_GROUPS.map(([name, re]) => ({ name, re, docs: [] }));
  for (const doc of docs) groups.find(g => g.re.test(doc.path)).docs.push(doc);
  return el('div', {},
    backLink('#projects', 'Projects'),
    el('h1', {}, 'Company documents'),
    el('p', { class: 'muted', style: 'margin:8px 0 0;max-width:70ch' }, 'What the advisory departments and the Chief of Staff have written, from main.'),
    ...groups.filter(g => g.docs.length).map(g => el('section', { class: 'section' }, el('h2', {}, g.name), docList('main', g.docs.sort((a, b) => a.path.localeCompare(b.path))))));
}

async function renderFromTemplate(templateDir, destDir, values) {
  const tree = await state.gh.tree('main');
  const files = {};
  for (const t of tree.tree.filter(x => x.type === 'blob' && x.path.startsWith(templateDir + '/'))) {
    files[destDir + t.path.slice(templateDir.length)] = renderTemplate(await state.gh.blob(t.sha), values);
  }
  if (!Object.keys(files).length) throw new Error(`${templateDir} not found on main.`);
  if (tree.tree.some(x => x.path.startsWith(destDir + '/'))) throw new Error(`${destDir} already exists.`);
  return files;
}

function newProductDialog() {
  const f = {
    name: el('input', { id: 'p-name', placeholder: 'e.g. Recipe Planner' }), slug: el('input', { id: 'p-slug', placeholder: 'e.g. recipe-planner' }),
    idea: el('textarea', { id: 'p-idea', placeholder: 'The idea in one or two sentences' }),
    who: el('textarea', { id: 'p-who', placeholder: 'Who it is for and the main problem it solves' }),
    type: el('select', { id: 'p-type' }, PRODUCT_TYPES.map(t => el('option', { value: t }, t))),
    domain: el('input', { id: 'p-domain', placeholder: 'e.g. consumer, health, finance, education' }),
    constraints: el('textarea', { id: 'p-constraints', placeholder: 'Optional: deadline, budget (e.g. must cost €0), required tech' })
  };
  const regulated = el('input', { type: 'checkbox', id: 'p-reg' }), personal = el('input', { type: 'checkbox', id: 'p-pd' }), start = el('input', { type: 'checkbox', id: 'p-start' });
  personal.checked = true; start.checked = true;
  f.name.addEventListener('input', () => { if (!f.slug.dataset.touched) f.slug.value = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); });
  f.slug.addEventListener('input', () => { f.slug.dataset.touched = '1'; });
  openDialog(close => [
    el('h2', {}, 'New product'),
    el('label', {}, 'Name', f.name), el('label', {}, 'Short id', f.slug), el('label', {}, 'Idea', f.idea), el('label', {}, 'Who it is for', f.who),
    el('label', {}, 'Type', f.type), el('label', {}, 'Domain', f.domain),
    el('label', { class: 'check' }, regulated, 'Regulated area (health, finance, children, …)'),
    el('label', { class: 'check' }, personal, 'Handles personal data'),
    el('label', {}, 'Constraints', f.constraints),
    el('label', { class: 'check' }, start, 'Ask the team to start discovery now'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const slug = f.slug.value.trim();
        if (!SLUG_RE.test(slug)) { toast('Short id: lowercase letters, digits and dashes.', true); return; }
        if (!f.idea.value.trim()) { toast('Describe the idea.', true); return; }
        const ok = await busy(e.currentTarget, async () => {
          const idea = f.idea.value.trim().replace(/\s+/g, ' ');
          const files = await renderFromTemplate('templates/app', `apps/${slug}`, { APP_SLUG: slug, APP_IDEA: idea, DATE: today() });
          files[`apps/${slug}/factory.json`] = setFactoryFields(files[`apps/${slug}/factory.json`], {
            name: f.name.value.trim() || slug, type: f.type.value, domain: f.domain.value.trim() || 'TO BE DECIDED',
            regulated: regulated.checked, personal_data: personal.checked
          });
          const decisions = [`- Q-001 (${today()}, CEO): Who it is for and the problem: ${f.who.value.trim().replace(/\s+/g, ' ') || 'not given yet'}`,
            `- Q-002 (${today()}, CEO): Type ${f.type.value}; domain ${f.domain.value.trim() || 'not given'}; regulated: ${regulated.checked ? 'yes' : 'no'}; personal data: ${personal.checked ? 'yes' : 'no'}`];
          if (f.constraints.value.trim()) decisions.push(`- Q-003 (${today()}, CEO): Constraints: ${f.constraints.value.trim().replace(/\s+/g, ' ')}`);
          files[`apps/${slug}/docs/decisions.md`] = (files[`apps/${slug}/docs/decisions.md`] || `# Decisions — ${slug}\n`).trimEnd() + '\n\n' + decisions.join('\n') + '\n';
          await state.gh.commit('main', files, `chore(${slug}): CEO creates the product (Factory Control)`);
          toast(`Created apps/${slug}.`);
          if (start.checked) await postCommand(`[factory] Start discovery for ${slug}`,
            `I created the product \`${slug}\` at apps/${slug} (stage discover); my answers to the basic questions are in docs/decisions.md. Run the discover stage (.claude/skills/discover/SKILL.md) for it.`);
          return true;
        });
        if (ok) { close(); refresh(true); }
      } }, 'Create'))
  ]);
}

function newVideoDialog() {
  const products = state.data.products;
  const f = {
    slug: el('input', { id: 'v-slug', placeholder: 'e.g. launch-teaser' }), idea: el('textarea', { id: 'v-idea', placeholder: 'What the video is about' }),
    platform: el('select', { id: 'v-platform' }, ['to be decided', 'TikTok', 'Instagram Reels', 'YouTube Shorts', 'LinkedIn'].map(x => el('option', {}, x))),
    product: el('select', { id: 'v-product' }, el('option', { value: 'none' }, 'Not about a product'), products.map(p => el('option', { value: p.slug }, p.name)))
  };
  const start = el('input', { type: 'checkbox' }); start.checked = true;
  openDialog(close => [
    el('h2', {}, 'New video'),
    el('label', {}, 'Short id', f.slug), el('label', {}, 'Idea', f.idea), el('label', {}, 'Platform', f.platform), el('label', {}, 'Product', f.product),
    el('label', { class: 'check' }, start, 'Ask the Media Studio to write the brief now'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const slug = f.slug.value.trim();
        if (!SLUG_RE.test(slug)) { toast('Short id: lowercase letters, digits and dashes.', true); return; }
        const ok = await busy(e.currentTarget, async () => {
          const files = await renderFromTemplate('templates/video', `studio/${slug}`, { VIDEO_SLUG: slug, VIDEO_IDEA: f.idea.value.trim().replace(/\s+/g, ' ') || 'to be described', DATE: today() });
          const status = `studio/${slug}/status.md`;
          files[status] = files[status].replace(/^- \*\*Platform:\*\*.*$/m, `- **Platform:** ${f.platform.value}`)
            .replace(/^- \*\*Product:\*\*.*$/m, `- **Product:** ${f.product.value}`);
          await state.gh.commit('main', files, `chore(studio): CEO starts video ${slug} (Factory Control)`);
          toast(`Created studio/${slug}.`);
          if (start.checked) await postCommand(`[factory] Brief for video ${slug}`, COMMANDS.find(c => c.id === 'video').text({ video: slug }));
          return true;
        });
        if (ok) { close(); refresh(true); }
      } }, 'Create'))
  ]);
}

// ---------- Team (commands) ----------
function commandRow(i) {
  return el('a', { class: 'item', href: `#thread-${i.number}`, style: 'text-decoration:none;color:inherit' },
    el('div', { class: 'what' }, el('b', {}, `#${i.number} `), i.title.replace(/^\[factory\]\s*/, ''),
      el('div', { class: 'muted small' }, `${i.state} · ${i.comments} replies · updated ${new Date(i.updated_at).toLocaleString()}`)),
    el('span', { class: 'pill' }, i.state === 'open' ? 'Open' : 'Closed'));
}

function viewTeam() {
  const d = state.data; if (!d) return needsSetup();
  const cmd = el('select', { id: 't-cmd' }, COMMANDS.map(c => el('option', { value: c.id }, c.label)));
  const product = el('select', { id: 't-product' }, d.products.map(p => el('option', { value: p.slug }, p.name)));
  const video = el('select', { id: 't-video' }, d.videos.map(v => el('option', { value: v.slug }, v.title)));
  const gate = el('select', { id: 't-gate' }, ['G1', 'G2', 'G3', 'G4', 'G5'].map(g => el('option', {}, g)));
  const workflow = el('select', { id: 't-workflow' }, (d.workflows?.workflows || []).map(w => el('option', { value: w.id }, w.name)));
  const wLabel = el('label', {}, 'Workflow', workflow);
  const text = el('textarea', { id: 't-text', style: 'min-height:150px' });
  const pLabel = el('label', {}, 'Product', product), vLabel = el('label', {}, 'Video', video), gLabel = el('label', {}, 'Gate', gate);
  const sync = () => {
    const c = COMMANDS.find(x => x.id === cmd.value);
    pLabel.hidden = !c.needs.includes('product'); vLabel.hidden = !c.needs.includes('video'); gLabel.hidden = !c.needs.includes('gate');
    wLabel.hidden = !c.needs.includes('workflow');
    text.value = c.text({ product: product.value, video: video.value, gate: gate.value, workflow: workflow.value,
      branch: d.products.find(p => p.slug === product.value)?.branch, videoBranch: d.videos.find(v => v.slug === video.value)?.branch });
    text.placeholder = c.wrap ? 'Describe the change in plain words, e.g. “Add a Legal team that checks contracts before each release”' : 'Write your instruction to the Chief of Staff';
  };
  [cmd, product, video, gate, workflow].forEach(x => x.addEventListener('change', sync));
  sync();
  return el('div', {},
    el('h1', {}, 'Team'),
    el('p', { class: 'muted', style: 'margin:8px 0 20px;max-width:70ch' }, 'Send a command to the Chief of Staff. It runs on GitHub with your Claude subscription, works on its own branch, asks questions as replies and opens a pull request for you to merge.'),
    el('div', { class: 'card' }, el('label', {}, 'Command', cmd), pLabel, vLabel, gLabel, wLabel, el('label', {}, 'Instruction', text),
      el('div', { class: 'row end' }, el('button', { type: 'button', onclick: async e => {
        if (!text.value.trim()) { toast('Write an instruction first.', true); return; }
        const c = COMMANDS.find(x => x.id === cmd.value);
        if (c.wrap) {
          const issue = await sendCommand(`[factory] ${setupTitle(text.value)}`, setupRequest(text.value), e.currentTarget);
          if (issue) location.hash = `#thread-${issue.number}`;
          return;
        }
        const title = c.id === 'free' ? text.value.trim().split('\n')[0].slice(0, 70) : `${c.label}${c.needs.includes('product') ? ` · ${product.value}` : ''}${c.needs.includes('video') ? ` · ${video.value}` : ''}${c.needs.includes('workflow') ? ` · ${workflow.value}` : ''}`;
        const issue = await sendCommand(`[factory] ${title}`, text.value.trim(), e.currentTarget);
        if (issue) location.hash = `#thread-${issue.number}`;
      } }, 'Send to the team'))),
    el('section', { class: 'section' }, el('h2', {}, 'Conversations'),
      ...(d.commands.length ? d.commands.map(commandRow) : [el('p', { class: 'muted' }, 'No commands sent yet.')])));
}

// The pull request of a command: the merged one the KPIs found, or an open one on the action's claude/issue-<n>- branch.
function threadPull(n) {
  const change = state.kpi?.value?.changes.find(c => c.number === n);
  const pr = change?.pr || (state.data?.pulls || []).find(p => p.head?.ref?.startsWith(`claude/issue-${n}-`));
  if (!pr) return null;
  return el('p', { class: 'small', style: 'margin-top:8px' }, el('a', { href: pr.html_url, target: '_blank', rel: 'noopener' }, `Pull request #${pr.number}`),
    pr.merged_at ? ` · merged ${new Date(pr.merged_at).toLocaleString()}${change?.hours != null ? `, ${formatHours(change.hours)} after you sent it` : ''}` : ' · open');
}

async function viewThread(n) {
  const wrap = el('div', {}, el('p', { class: 'muted' }, 'Loading the conversation…'));
  (async () => {
    try {
      const [issue, comments] = await Promise.all([state.gh.issue(n), state.gh.comments(n)]);
      const me = state.cfg.login;
      const reply = el('textarea', { id: 'reply', placeholder: 'Your answer. It is sent with "@claude" so the Chief of Staff continues.' });
      wrap.replaceChildren(
        el('p', {}, el('a', { href: '#team' }, '← Team')),
        el('div', { class: 'spread' }, el('h2', {}, issue.title.replace(/^\[factory\]\s*/, '')), el('a', { href: issue.html_url, target: '_blank', rel: 'noopener' }, 'Open on GitHub')),
        threadPull(n),
        el('div', { class: 'thread', style: 'margin-top:16px' },
          el('div', { class: 'msg ceo' }, el('span', { class: 'who' }, `You · ${new Date(issue.created_at).toLocaleString()}`), issue.body || ''),
          comments.map(c => el('div', { class: `msg${c.user.login === me ? ' ceo' : ''}` },
            el('span', { class: 'who' }, `${c.user.login === me ? 'You' : c.user.login} · ${new Date(c.updated_at).toLocaleString()}`), c.body || ''))),
        issue.state === 'open' ? el('div', { class: 'card', style: 'margin-top:16px' }, el('label', {}, 'Reply', reply),
          el('div', { class: 'row end' },
            el('button', { class: 'ghost', type: 'button', onclick: async e => { if (await busy(e.currentTarget, () => state.gh.closeIssue(n))) { toast('Conversation closed.'); location.hash = '#team'; refresh(true); } } }, 'Close'),
            el('button', { type: 'button', onclick: async e => {
              const body = reply.value.trim(); if (!body) { toast('Write a reply first.', true); return; }
              if (await busy(e.currentTarget, () => state.gh.comment(n, body.includes('@claude') ? body : `@claude ${body}`))) {
                toast('Sent. The Chief of Staff picks it up in a minute.'); route();
              }
            } }, 'Send reply'))) : el('p', { class: 'muted', style: 'margin-top:16px' }, 'This conversation is closed.'));
    } catch (e) { wrap.replaceChildren(el('p', { class: 'muted' }, errText(e))); }
  })();
  return wrap;
}

// ---------- KPIs ----------
// Read only when the KPI screen or the Overview's Performance card asks (never in load()), once per load of the
// company: Refresh replaces state.data, and with it this data.
const METRICS_BRANCH = 'factory-metrics', RUNS_PATH = 'metrics/runs.jsonl';
const PERIODS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']];
const NO_RUNS = 'Time and tokens per change come from the run records Factory keeps on its factory-metrics branch. ' +
  'They start with the first command after Factory PR #6 ("PM as resource steward, KPI data") is merged.';

// runs.jsonl through the git tree and blob (the contents API can't send a file over 1 MB). No branch or file: none.
async function readRuns(gh) {
  let tree;
  try { tree = await gh.tree(METRICS_BRANCH); }
  catch (e) { if (e.status === 404 || e.status === 409 || e.status === 422) return { none: true, runs: [], skipped: 0 }; throw e; }
  const entry = (tree.tree || []).find(t => t.path === RUNS_PATH && t.type === 'blob');
  if (!entry) return { none: true, runs: [], skipped: 0 };
  return { none: false, ...parseRuns(await gh.blob(entry.sha)) };
}

// A product's stories and resource plan, from its live copy (the blob cache keeps them).
async function readProductKpis(gh, p) {
  const base = `apps/${p.slug}/`;
  try {
    const stories = await pool(p.files.filter(([path]) => path.startsWith(`${base}docs/stories/STORY-`)), 6, async ([path, sha]) => parseStory(await gh.blob(sha), path));
    const plans = p.files.filter(([path]) => path === `${base}docs/resources.md` || (path.startsWith(`${base}docs/resources/`) && path.endsWith('.md')));
    const savings = { tokens: 0, minutes: 0, rows: 0 };
    for (const r of await pool(plans, 4, async ([, sha]) => parseResources(await gh.blob(sha)))) for (const k in savings) savings[k] += r[k];
    return { slug: p.slug, name: p.name, stories, story: storyKpis(stories), savings };
  } catch (e) { return { slug: p.slug, name: p.name, error: errText(e) }; }
}

function loadKpis() {
  const d = state.data, gh = state.gh;
  if (state.kpi?.data === d) return state.kpi.promise;
  const promise = (async () => {
    const [runs, issues, pulls, products] = await Promise.all([
      readRuns(gh), gh.allIssues(COMMAND_LABEL), gh.closedPulls(), pool(d.products, 4, p => readProductKpis(gh, p))
    ]);
    const slugs = new Set([...d.products.map(p => p.slug), ...d.videos.map(v => v.slug)]);
    const changes = changesFrom({ issues, pulls, runs: runs.runs, slugs });
    const readable = products.filter(p => !p.error);
    const savings = { tokens: 0, minutes: 0, rows: 0 };
    for (const p of readable) for (const k in savings) savings[k] += p.savings[k];
    return { runs, changes, products, story: storyKpis(readable.flatMap(p => p.stories)), savings, unreadable: products.filter(p => p.error) };
  })();
  state.kpi = { data: d, promise, value: null };
  const mine = state.kpi;
  promise.then(v => { mine.value = v; }, () => { if (state.kpi === mine) state.kpi = null; }); // a failed read is tried again
  return promise;
}

const sinceOf = period => (period === 'all' ? null : new Date(Date.now() - Number(period) * 24 * 3600e3));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const savingsText = s => (s.rows ? `≈ ${formatCount(s.tokens)} tokens, ${formatMinutes(s.minutes)}` : '—');
const productName = slug => state.data.products.find(p => p.slug === slug)?.name || state.data.videos.find(v => v.slug === slug)?.title || slug;
const shortTitle = t => String(t || '').replace(/^\[factory\]\s*/i, '');

function tile(title, value, sub, explain) {
  return el('div', { class: 'tile' }, el('h3', {}, title), el('b', { class: 'value' }, value), sub ? el('p', { class: 'sub small' }, sub) : null,
    el('p', { class: 'muted small' }, explain));
}

// The six headline numbers. s: summarise() for the period; k: loadKpis().
function kpiTiles(s, k) {
  const runsReason = k.runs.none ? 'no run data yet' : 'no runs recorded in this period';
  const st = k.story, sv = k.savings, kinds = s.tokenKinds;
  const unread = k.unreadable.length ? ` Could not read ${andList(k.unreadable.map(p => p.name))}.` : '';
  return el('div', { class: 'tiles' },
    tile('Time per change', formatHours(s.hoursMedian),
      s.hoursMedian === null ? 'no merged changes in this period' : `average ${formatHours(s.hoursAverage)} · ${plural(s.merged, 'merged change', 'merged changes')}`,
      'Median time from sending a command to merging its pull request.'),
    tile('Agent time per change', formatMinutes(s.agentMinutesMedian),
      s.agentMinutesMedian === null ? runsReason : `${formatMinutes(s.agentMinutes)} in all, over ${plural(s.runs, 'run', 'runs')}`,
      'Median time the agents worked on one change, over all its runs on GitHub.'),
    tile('Tokens per change', formatCount(s.tokensMedian),
      s.tokensMedian === null ? runsReason : [`total ${formatCount(s.tokensTotal)}`,
        el('span', { class: 'muted' }, ` · Input ${formatCount(kinds.input)} · Output ${formatCount(kinds.output)} · Cache read ${formatCount(kinds.cacheRead)} · Cache write ${formatCount(kinds.cacheWrite)}`)],
      'Median tokens one change used, all four kinds together.'),
    tile('Defects after completion', formatPercent(st.defectRate),
      `${st.doneFeatures ? `${plural(st.defects, 'bug', 'bugs')} in ${plural(st.doneFeatures, 'done story', 'done stories')}` : 'no done stories yet'} · all-time`,
      [`Bugs found in stories that were already done, per done story. Lower is better.${unread} `, el('a', { href: '#quality' }, 'See tests and findings')]),
    tile('First-pass yield', formatPercent(st.firstPassYield),
      `${st.withRounds ? `${st.firstPass} of ${st.withRounds} done stories built in one round` : 'no done story says its build rounds yet'}${st.noRounds ? ` (${plural(st.noRounds, 'done story does', 'done stories do')} not say)` : ''} · all-time`,
      `Done stories that passed tests and review the first time. Higher is better.${unread}`),
    tile('PM savings', savingsText(sv),
      `${sv.rows ? `${plural(sv.rows, 'decision', 'decisions')} in the resource plans` : 'nothing skipped or shrunk yet'} · estimates · all-time`,
      `Optional work the project manager skipped or shrank, by its own estimate. Tests, reviews and your approvals are never skipped.${unread}`));
}

// A table that becomes one block per row on a phone: each cell carries its column's name (shown there by CSS).
function table(head, rows, caption) {
  for (const tr of rows) {
    let col = 0;
    for (const cell of tr.children) { if (!cell.hasAttribute('data-label')) cell.dataset.label = head[col] || ''; col += Number(cell.getAttribute('colspan') || 1); }
  }
  return el('div', { class: 'tablewrap' }, el('table', { class: 'kpitable' },
    caption ? el('caption', {}, caption) : null,
    el('thead', {}, el('tr', {}, head.map(h => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows)));
}

function byProductTable(s, k) {
  const of = new Map(s.byProduct.map(p => [p.slug, p]));
  const none = () => [0, 1, 2].map(() => el('td', { class: 'muted' }, '—')); // no stories or resource plan
  const stats = p => [String(p?.changes ?? 0), formatHours(p?.hoursMedian ?? null), formatCount(p?.tokensMedian ?? null)];
  const rows = k.products.map(p => el('tr', {}, el('th', { scope: 'row' }, el('a', { href: `#product-${encodeURIComponent(p.slug)}` }, p.name)),
    stats(of.get(p.slug)).map(v => el('td', {}, v)),
    p.error ? el('td', { colspan: 3, class: 'warn', 'data-label': 'Stories and savings' }, `Could not read the stories or resource plan: ${p.error}`)
      : [el('td', {}, p.story.doneFeatures ? `${formatPercent(p.story.defectRate)} (${p.story.defects} of ${p.story.doneFeatures})` : '—'),
         el('td', {}, p.story.withRounds ? `${formatPercent(p.story.firstPassYield)} (${p.story.firstPass} of ${p.story.withRounds})` : '—'),
         el('td', {}, savingsText(p.savings))]));
  // Changes that name a video or a product not read here, then the Company row for changes that name none.
  for (const x of s.byProduct.filter(x => x.slug !== null && !k.products.some(p => p.slug === x.slug))) {
    rows.push(el('tr', {}, el('th', { scope: 'row' }, productName(x.slug)), stats(x).map(v => el('td', {}, v)), none()));
  }
  rows.push(el('tr', {}, el('th', { scope: 'row' }, 'Company (no product)'), stats(of.get(null)).map(v => el('td', {}, v)), none()));
  return table(['Product', 'Changes', 'Time per change', 'Tokens per change', 'Defects after completion', 'First-pass yield', 'PM savings (estimate)'], rows,
    'Changes in the period. Defects, first-pass yield and savings are all-time.');
}

function byKindTable(s) {
  const rows = [...s.byKind].sort((a, b) => b.changes - a.changes || a.kind.localeCompare(b.kind)).map(x => el('tr', {},
    el('th', { scope: 'row' }, kindName(x.kind)),
    [String(x.changes), String(x.runs), String(x.failedRuns), formatMinutes(x.agentMinutes), formatCount(x.tokensTotal), formatCost(x.cost)].map(v => el('td', {}, v))));
  return table(['Kind of command', 'Changes', 'Runs', 'Failed runs', 'Agent time', 'Tokens', 'Cost equivalent'],
    rows.length ? rows : [el('tr', {}, el('td', { colspan: 7, class: 'muted', 'data-label': '' }, 'No commands in this period.'))],
    'Cost at API prices. Runs on your subscription are not billed per token.');
}

const STATE_WORD = { merged: 'Merged', open: 'Open', abandoned: 'Abandoned' };
function recentTable(changes) {
  const recent = [...changes].sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || b.number - a.number).slice(0, 20);
  const rows = recent.map(c => el('tr', {},
    el('th', { scope: 'row' }, el('a', { href: `#thread-${c.number}` }, `#${c.number} `, shortTitle(c.title)),
      el('div', { class: 'muted small' }, new Date(c.created).toLocaleDateString())),
    el('td', {}, el('span', { class: `pill c-${c.state}` }, STATE_WORD[c.state])),
    [formatHours(c.hours), String(c.runs), formatCount(c.tokens.total), String(c.failedRuns)].map(v => el('td', {}, v))));
  return table(['Change', 'State', 'Time to merge', 'Runs', 'Tokens', 'Failed runs'],
    rows.length ? rows : [el('tr', {}, el('td', { colspan: 6, class: 'muted', 'data-label': '' }, 'No commands in this period.'))]);
}

function viewKpis() {
  const d = state.data; if (!d) return needsSetup();
  const select = el('select', { id: 'kpi-period' }, PERIODS.map(([v, t]) => el('option', { value: v, selected: state.kpiPeriod === v }, t)));
  const body = el('div', {}, el('p', { class: 'muted pad' }, 'Reading the numbers…'));
  const draw = k => {
    const inPeriod = k.changes.filter(c => state.kpiPeriod === 'all' || Date.parse(c.created) >= +sinceOf(state.kpiPeriod));
    const s = summarise(k.changes, { since: sinceOf(state.kpiPeriod) });
    body.replaceChildren(...[
      k.runs.none ? el('div', { class: 'card notice' }, el('h3', {}, 'No run data yet'), el('p', {}, NO_RUNS)) : null,
      k.runs.skipped ? el('p', { class: 'muted small' }, `${plural(k.runs.skipped, 'run record', 'run records')} could not be read and ${k.runs.skipped === 1 ? 'is' : 'are'} left out.`) : null,
      kpiTiles(s, k),
      el('section', { class: 'section' }, el('h2', {}, 'By product'), byProductTable(s, k)),
      el('section', { class: 'section' }, el('h2', {}, 'By kind of command'), byKindTable(s)),
      el('section', { class: 'section' }, el('h2', {}, 'Recent changes'),
        el('p', { class: 'muted small' }, 'The newest commands in the period. Open one to see the conversation and its pull request.'), recentTable(inPeriod))].filter(Boolean));
  };
  const show = () => loadKpis().then(draw, e => body.replaceChildren(el('p', { class: 'muted' }, `Could not read the numbers: ${errText(e)}`)));
  select.addEventListener('change', () => { state.kpiPeriod = select.value; show(); });
  show();
  return el('div', {},
    el('h1', {}, 'KPIs'),
    el('p', { class: 'muted', style: 'margin:8px 0 16px;max-width:70ch' },
      'How well the company works: how long a change takes, how many tokens it uses, how often finished work comes back as a bug, and what the project manager saved. A change is one command you sent.'),
    el('div', { class: 'row' }, el('label', { class: 'inline' }, 'Period', select)),
    body);
}

// The Overview's small Performance card: filled once the numbers are read, never holding up the page.
function performanceCard() {
  const numbers = el('div', { class: 'perfnums' }, el('p', { class: 'muted small' }, 'Reading the numbers…'));
  loadKpis().then(k => {
    const s = summarise(k.changes, { since: sinceOf('30') });
    const n = (v, label) => el('div', { class: 'kpi' }, el('b', {}, v), el('span', {}, label));
    numbers.replaceChildren(
      n(formatHours(s.hoursMedian), s.hoursMedian === null ? 'time per change: no merged changes yet' : 'time per change (median)'),
      n(formatCount(s.tokensMedian), s.tokensMedian === null ? `tokens per change: ${k.runs.none ? 'no run data yet' : 'no runs yet'}` : 'tokens per change (median)'),
      n(formatPercent(k.story.defectRate), 'defects after completion'));
  }, () => numbers.replaceChildren(el('p', { class: 'muted small' }, 'The numbers could not be read. Open KPIs to try again.')));
  return el('div', { class: 'card perf' },
    el('div', { class: 'spread' }, el('h2', {}, 'Performance'), el('a', { href: '#kpis' }, 'All KPIs')),
    el('p', { class: 'muted small' }, 'Last 30 days. Defects are all-time.'), numbers);
}

// ---------- Quality: test audits and code reviews ----------
// Read once per load of the company, never in load(): when the Quality screen opens, or in the background after the
// Overview has drawn. The blob cache keeps each report, so opening Quality after the Overview reads nothing again.
const REPORT_RE = /\/docs\/(audits|reviews)\/(STORY-[^/]+)\.md$/;
async function readProductReports(p) {
  const files = (p.files || []).filter(([path]) => path.startsWith(`apps/${p.slug}/docs/`) && REPORT_RE.test(path));
  try {
    const reports = await pool(files, 6, async ([path, sha]) => {
      const kind = REPORT_RE.exec(path)[1] === 'audits' ? 'audit' : 'review';
      return { ...parseReport(await readBlob(sha), kind, path), kind, product: p.name, slug: p.slug, branch: p.branch, path };
    });
    return { slug: p.slug, name: p.name, branch: p.branch, reports };
  } catch (e) { return { slug: p.slug, name: p.name, branch: p.branch, reports: [], error: errText(e) }; }
}
function loadQuality() {
  const d = state.data;
  if (state.quality?.data === d) return state.quality.promise;
  const promise = pool(d.products, 4, readProductReports).then(products => ({ products, reports: products.flatMap(p => p.reports) }));
  state.quality = { data: d, promise, value: null };
  const mine = state.quality;
  promise.then(v => { mine.value = v; }, () => { if (state.quality === mine) state.quality = null; });
  return promise;
}

const ghBlob = (branch, path) => `https://github.com/${state.cfg.owner}/${state.cfg.repo}/blob/${String(branch).split('/').map(encodeURIComponent).join('/')}/${path}`;
const pct = n => (typeof n === 'number' ? `${Math.round(n * 10) / 10}%` : '—');
const SEV_LABEL = { blocker: 'Blocker', major: 'Major', minor: 'Minor', nit: 'Nit', unrated: 'Not rated' };
const SEV_PILL = { blocker: 'bad', major: 'warn', minor: 'quiet', nit: 'quiet', unrated: 'quiet' };
const KIND_WORD = { audit: 'test audit', review: 'code review' };
const sevPill = f => el('span', { class: `pill ${SEV_PILL[f.severity]}` }, SEV_LABEL[f.severity]);
const statusPill = f => (f.status === 'fixed' ? el('span', { class: 'pill ok' }, '✓ Fixed')
  : f.status === 'accepted' ? el('span', { class: 'pill quiet' }, 'Accepted')
    : el('span', { class: `pill ${f.blocking ? 'bad' : 'warn'}` }, f.blocking ? 'Open · blocks the work' : 'Open'));
const verdictPill = r => (!r ? el('span', { class: 'pill quiet' }, 'Not yet')
  : r.passed ? el('span', { class: 'pill ok' }, r.kind === 'audit' ? '✓ Passed' : '✓ Approved')
    : el('span', { class: `pill ${r.kind === 'audit' ? 'bad' : 'warn'}` }, r.kind === 'audit' ? 'Failed' : 'Changes asked'));
// The org's members as [{ id, title }], so an owner text is read as the agents it names.
const orgAgents = () => (state.data?.org?.departments || []).flatMap(dep => dep.members || []).map(m => ({ id: m.id, title: m.title || m.id }));
const ownersText = owner => { const ids = ownerIds(owner, orgAgents()); return ids.length ? ids.map(whoName).join(', ') : String(owner || '').trim(); };

function guide() {
  const line = (term, text) => el('p', {}, el('b', {}, term), ' ', text);
  return el('details', { class: 'guide' }, el('summary', {}, 'What the words mean'),
    el('div', { class: 'stack', style: 'gap:6px;margin-top:8px' },
      line('Test audit:', 'an independent check that the tests are right and can really fail (Test Auditor).'),
      line('Code review:', 'an independent read of the code for bugs, security and design (Code & Security Reviewer).'),
      line('Round:', 'one try. If a check asks for changes, the team fixes them and it is checked again. At most 3 rounds, then you are asked.'),
      line('Acceptance criterion (AC):', 'one promise a story must keep, written so a test can check it, for example AC-004-2.'),
      line('Mutation score:', 'see "Planted bugs caught" above.'),
      line('Finding:', 'a problem a check found.'),
      line('Severity:', 'Blocker means it must be fixed before the story is done. Major means fix it now. Minor means fix it when convenient. Nit is small polish. Not rated means the report didn\'t say.'),
      line('Status:', 'Open means not fixed yet. Fixed means a later round confirmed the fix. Accepted means left as it is because it doesn\'t block (noted for later).')));
}

function qualityTiles(s) {
  const stories = new Set([...s.reports.map(r => `${r.slug} ${r.story}`)]).size;
  const t = s.summary, blocking = t.openBlocking;
  const tl = tile('Open findings', String(t.open), `Problems found and not fixed yet${blocking ? `; ${blocksText(blocking)}` : ''}`, 'Fixed and accepted ones are in the list below.');
  tl.classList.add(blocking ? 'edge-bad' : t.open ? 'edge-warn' : 'edge-ok');
  return el('div', { class: 'tiles five' },
    tile('Stories checked', String(stories), `${plural(t.storiesAudited, 'test audit', 'test audits')}, ${plural(t.storiesReviewed, 'code review', 'code reviews')}`, `${plural(t.rounds, 'round', 'rounds')} of checks in all.`),
    tile('Stories through quality first time', formatPercent(t.firstPass.rate),
      t.firstPass.stories ? `${t.firstPass.passed} of ${plural(t.firstPass.stories, 'story', 'stories')}` : 'no story has both checks yet',
      'Stories that passed audit and review in their first round. Higher is better.'),
    tile('Promises checked', String(t.acs.checked), `Acceptance criteria tested; ${t.acs.failed ? `${t.acs.failed} did not pass` : 'none failed'}`, 'From each story\'s latest test audit.'),
    tile('Planted bugs caught', pct(t.mutation.median), 'Median mutation score',
      'Share of small bugs planted on purpose that the tests caught. 80% or more is good.'),
    tl);
}

function byTypeSection(s, onPick) {
  const rows = Object.entries(s.summary.byCategory).map(([name, c]) => ({ name, ...c }))
    .sort((a, b) => b.open - a.open || b.total - a.total || FINDING_CATEGORIES.findIndex(x => x.name === a.name) - FINDING_CATEGORIES.findIndex(x => x.name === b.name));
  const largest = Math.max(1, ...rows.map(r => r.total));
  const legend = el('p', { class: 'legend small muted' }, ['blocker', 'major', 'minor', 'nit'].flatMap((k, i) => [i ? ' · ' : '',
    el('span', { class: `swatch s-${k}`, 'aria-hidden': 'true' }), ' ', el('span', {}, SEV_LABEL[k])]));
  const buttons = rows.map(r => {
    const blocks = s.findings.some(f => f.category === r.name && f.status === 'open' && f.blocking);
    const split = ['blocker', 'major', 'minor', 'nit', 'unrated'].filter(k => r[k]).map(k => `${r[k]} ${k === 'unrated' ? 'not rated' : k}`).join(' · ');
    const b = el('button', { type: 'button', class: 'typerow', 'aria-pressed': String(state.qlType === r.name), onclick: () => onPick(r.name) },
      el('span', { class: 'spread' }, el('b', {}, r.name), el('span', { class: 'nums' }, `${r.total} · `, el('span', { class: r.open ? (blocks ? 'bad' : 'warntext') : '' }, `${r.open} open`))),
      el('span', { class: 'stack-bar', 'aria-hidden': 'true', style: `width:max(6%,calc(${r.total} / ${largest} * 100%))` },
        ['blocker', 'major', 'minor', 'nit', 'unrated'].filter(k => r[k]).map(k => el('span', { class: `s-${k}`, style: `flex-grow:${r[k]}` }))),
      el('span', { class: 'muted small' }, FINDING_CATEGORIES.find(c => c.name === r.name)?.about || '', ' ', split ? `${split}.` : ''));
    b.dataset.type = r.name;
    return b;
  });
  return { node: el('section', { class: 'section', id: 'ql-types' }, el('h2', {}, 'Findings by type'), legend,
    buttons.length ? el('div', { class: 'typerows' }, buttons) : el('p', { class: 'muted' }, 'No findings yet.')), buttons };
}

function notThroughSection(s) {
  const items = s.summary.notThrough;
  if (!items.length) return null;
  return el('section', { class: 'section' }, el('h2', {}, 'Not through quality yet'),
    items.map(x => {
      const r = s.reports.find(y => y.product === x.product && y.story === x.story && y.kind === x.kind);
      return el('div', { class: 'item late' },
        el('div', { class: 'what' }, `${x.product} · ${x.story} — ${KIND_WORD[x.kind]} asked for changes in round ${x.rounds} (${plural(x.open, 'open finding', 'open findings')})`),
        r ? el('a', { href: ghBlob(r.branch, r.path), target: '_blank', rel: 'noopener' }, x.kind === 'audit' ? 'Read the audit' : 'Read the review') : null);
    }));
}

function testsDoneSection(s, products) {
  return el('section', { class: 'section' }, el('h2', {}, 'Tests done'),
    products.map(p => {
      if (p.error) return el('div', {}, el('h3', {}, p.name), el('p', { class: 'muted' }, 'Could not be read.'));
      const stories = [...new Set(p.reports.map(r => r.story))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (!stories.length) return el('div', { class: 'stack', style: 'gap:6px' }, el('h3', {}, p.name), el('p', { class: 'muted' }, 'No tests audited yet'));
      const rows = stories.map(story => {
        const audit = p.reports.find(r => r.story === story && r.kind === 'audit'), review = p.reports.find(r => r.story === story && r.kind === 'review');
        const acs = audit?.acs?.length ? audit.acs : review?.acs || [];
        const check = r => el('td', {}, verdictPill(r), r ? el('span', { class: 'muted' }, ` round ${r.rounds}`) : null);
        const link = (r, word, label) => (r ? el('a', { href: ghBlob(r.branch, r.path), target: '_blank', rel: 'noopener', 'aria-label': `${label} of ${story} on GitHub` }, word) : null);
        return el('tr', {}, el('th', { scope: 'row' }, story), check(audit), check(review),
          el('td', {}, acs.length ? `${acs.filter(a => a.verdict === 'PASS').length} of ${acs.length} passed` : '—'),
          el('td', {}, pct(audit?.mutation ?? null)),
          el('td', {}, el('span', { class: 'row', style: 'gap:4px 12px' }, link(audit, 'Audit', 'Test audit'), link(review, 'Review', 'Code review'))));
      });
      return el('div', { class: 'stack', style: 'gap:8px' }, el('h3', {}, `${p.name} — ${plural(stories.length, 'story', 'stories')}`),
        table(['Story', 'Test audit', 'Code review', 'Promises (ACs)', 'Planted bugs caught', 'Reports'], rows));
    }));
}

const QL_PAGE = 30;
function findingsSection(s, onType) {
  const counts = name => s.findings.filter(f => f.category === name).length;
  const type = el('select', { id: 'ql-type' }, el('option', { value: '' }, 'All types'),
    FINDING_CATEGORIES.filter(c => counts(c.name)).map(c => el('option', { value: c.name }, `${c.name} (${counts(c.name)})`)));
  const sev = el('select', { id: 'ql-sev' }, [['', 'All'], ...Object.entries(SEV_LABEL)].map(([v, t]) => el('option', { value: v }, t)));
  const chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Status' });
  const status = el('p', { class: 'muted small', role: 'status' });
  const only = el('p', { class: 'small' });
  const list = el('div', { class: 'flist' });
  let limit = QL_PAGE;
  const draw = () => {
    type.value = state.qlType || ''; sev.value = state.qlSev || '';
    chips.replaceChildren(...[['', 'All'], ['open', 'Open'], ['fixed', 'Fixed'], ['accepted', 'Accepted']].map(([v, t]) =>
      el('button', { type: 'button', 'aria-pressed': String((state.qlStatus || '') === v), onclick: () => { state.qlStatus = v; limit = QL_PAGE; draw(); } }, t)));
    const shown = s.findings.filter(f => (!state.qlType || f.category === state.qlType) && (!state.qlSev || f.severity === state.qlSev) && (!state.qlStatus || f.status === state.qlStatus));
    status.textContent = `Showing ${shown.length} of ${plural(s.findings.length, 'finding', 'findings')}`;
    only.replaceChildren(...(state.qlType ? [`Only ${state.qlType} · `, el('button', { type: 'button', class: 'linkish', onclick: () => onType('') }, 'Show all')] : []));
    only.hidden = !state.qlType;
    list.replaceChildren(...(shown.length ? [
      ...shown.slice(0, limit).map(f => el('div', { class: `fcard card${f.status === 'open' && f.blocking ? ' blocks' : ''}` },
        el('p', { class: 'row', style: 'gap:6px' }, sevPill(f), statusPill(f), el('span', { class: 'muted small' }, f.category)),
        el('p', { class: 'ftitle' }, f.title || f.id),
        el('p', { class: 'muted small fmeta' }, [f.product, f.story, `${KIND_WORD[f.kind]}, round ${f.round}`, f.id, f.owner ? `fix by: ${ownersText(f.owner)}` : null].filter(Boolean).join(' · '),
          f.file ? [' · ', el('code', {}, f.file)] : null),
        el('p', {}, el('a', { href: ghBlob(f.branch, f.path), target: '_blank', rel: 'noopener' }, 'Read the report')))),
      shown.length > limit ? el('button', { type: 'button', class: 'ghost small', onclick: () => { limit += QL_PAGE; draw(); } }, `Show ${Math.min(QL_PAGE, shown.length - limit)} more`) : null
    ].filter(Boolean) : [el('div', { class: 'card notice' }, el('p', {}, 'No findings match these filters.'),
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'ghost small', onclick: () => { state.qlSev = ''; state.qlStatus = ''; onType(''); } }, 'Clear filters')))]));
  };
  type.addEventListener('change', () => onType(type.value));
  sev.addEventListener('change', () => { state.qlSev = sev.value; limit = QL_PAGE; draw(); });
  draw();
  return { node: el('section', { class: 'section', id: 'ql-findings' }, el('h2', {}, 'All findings'),
    el('div', { class: 'row filters' }, labelled('Type', type), labelled('Severity', sev), chips), only, status, list), draw };
}

// The findings of the reports, newest first: open ones, then the rest by round.
function qualityOf(v, product) {
  const products = v.products.filter(p => !product || p.slug === product);
  const reports = products.flatMap(p => p.reports);
  const findings = reports.flatMap(r => r.findings.map(f => ({ ...f, product: r.product, slug: r.slug, story: r.story, kind: r.kind, branch: r.branch, path: r.path })))
    .sort((a, b) => (a.status !== 'open') - (b.status !== 'open') || b.round - a.round || a.product.localeCompare(b.product) || a.story.localeCompare(b.story, undefined, { numeric: true }) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { products, reports, findings, summary: qualitySummary(reports, { agents: orgAgents() }) };
}

function viewQuality() {
  const d = state.data; if (!d) return needsSetup();
  const select = el('select', { id: 'ql-product' }, el('option', { value: '' }, 'All products'),
    d.products.map(p => el('option', { value: p.slug, selected: state.qlProduct === p.slug }, p.name)));
  const body = el('div', { 'aria-busy': 'true' }, el('p', { class: 'muted pad', role: 'status' }, 'Reading test audits and reviews…'));
  const draw = v => {
    body.removeAttribute('aria-busy');
    const s = qualityOf(v, state.qlProduct);
    const unreadable = s.products.filter(p => p.error);
    if (!s.reports.length && !unreadable.length) {
      body.replaceChildren(el('p', { class: 'muted pad' }, 'No tests audited yet. Results appear here after the first story is built.'));
      return;
    }
    let findings;
    const types = byTypeSection(s, name => {
      state.qlType = state.qlType === name ? '' : name;
      for (const b of types.buttons) b.setAttribute('aria-pressed', String(b.dataset.type === state.qlType));
      findings.draw();
      if (state.qlType) findings.node.scrollIntoView({ block: 'start' });
    });
    findings = findingsSection(s, name => {
      state.qlType = name;
      for (const b of types.buttons) b.setAttribute('aria-pressed', String(b.dataset.type === state.qlType));
      findings.draw();
    });
    body.replaceChildren(...[
      ...unreadable.map(p => el('div', { class: 'item late', style: 'margin-top:16px' }, el('div', { class: 'what' }, `${p.name}: its test reports could not be read. Press Refresh.`))),
      qualityTiles(s), guide(), types.node, notThroughSection(s), testsDoneSection(s, s.products), findings.node].filter(Boolean));
  };
  const show = () => loadQuality().then(draw, e => { body.removeAttribute('aria-busy'); body.replaceChildren(el('p', { class: 'muted' }, `Could not read the test results: ${errText(e)}`)); });
  select.addEventListener('change', () => { state.qlProduct = select.value; state.qlType = ''; show(); });
  show();
  return el('div', {},
    el('h1', {}, 'Quality'),
    el('p', { class: 'muted lead' }, 'What the independent checks found before work was called done. Every story\'s tests are audited and its code is reviewed.'),
    el('div', { class: 'row filters' }, labelled('Product', select)),
    body);
}

// The Overview's small Quality card: filled in the background once the reports are read.
function qualityCard() {
  const lines = el('div', { class: 'stack', style: 'gap:6px' }, el('p', { class: 'muted small' }, 'Reading test results…'));
  const card = el('div', { class: 'card perf quality' },
    el('div', { class: 'spread' }, el('h2', {}, 'Quality'), el('a', { href: '#quality' }, 'See tests and findings')), lines);
  setTimeout(() => loadQuality().then(v => {
    const s = qualityOf(v, '');
    if (!s.reports.length) { lines.replaceChildren(el('p', { class: 'muted small' }, 'No tests audited yet')); return; }
    const t = s.summary;
    card.classList.toggle('blocks', t.openBlocking > 0);
    lines.replaceChildren(
      el('p', {}, el('b', { class: 'big' }, String(t.open)), ` ${t.open === 1 ? 'open finding' : 'open findings'}${t.openBlocking ? ` · ${blocksText(t.openBlocking)}` : ''}`),
      el('p', {}, el('b', { class: 'big' }, formatPercent(t.firstPass.rate)), ' passed first time'));
  }, () => lines.replaceChildren(el('p', { class: 'muted small' }, 'Could not read the test results. Open Quality to try again.'))), 0);
  return card;
}

// ---------- Accounting: money in and out, plans, tax (company/finance/ in Factory) ----------
// Read when the screen opens or in the background after the Overview, through the tree and blobs (files over 1 MB work),
// and kept in memory only: no figure goes to localStorage or the offline cache. Refresh reads it again.
const FIN = 'company/finance/';
const ACC_PERIODS = [['this-month', 'This month'], ['last-3-months', 'Last 3 months'], ['this-year', 'This year'], ['last-year', 'Last year'], ['all-time', 'All time']];
const COUNTRIES = [['DK', 'Denmark (DK)'], ['US', 'United States (US)'], ['IE', 'Ireland (IE)'], ['DE', 'Germany (DE)'], ['NL', 'Netherlands (NL)'],
  ['SE', 'Sweden (SE)'], ['GB', 'United Kingdom (GB)']];
const FORM_CURRENCIES = ['DKK', 'USD', 'EUR', 'GBP', 'SEK'];
const TAX_STATUS_LINE = { 'not-registered': 'Not registered yet: no VAT or business tax set up.', 'sole-trader': 'Registered as a sole trader.', aps: 'Registered as an ApS (a company).' };
const NOT_SET_UP = "Accounting isn't set up in your Factory repository yet. It comes with the pull request that adds the accounts. Merge it, then press Refresh.";
const WRONG_HEADER = "The ledger's columns are not the expected ones";

async function readFinance(gh, ref = 'main') {
  const tree = await gh.tree(ref);
  const files = new Map((tree.tree || []).filter(t => t.type === 'blob' && t.path.startsWith(FIN)).map(t => [t.path, t.sha]));
  const text = name => (files.has(FIN + name) ? gh.blob(files.get(FIN + name)) : Promise.resolve(null));
  const [ledger, subs, cats, tax] = await Promise.all(['ledger.csv', 'subscriptions.csv', 'categories.json', 'tax-rules.json'].map(text));
  return { files, ledger, subs, cats, tax };
}
function typesOf(catsText) {
  try { const c = JSON.parse(catsText || '').categories; if (Array.isArray(c) && c.length) return c.filter(x => x && x.id && x.kind && x.label); } catch { /* the fixed list */ }
  return Object.entries(TYPE_IDS).flatMap(([kind, ids]) => ids.map(id => ({ id, kind, label: capital(id.replace(/-/g, ' ')) })));
}
function accountingOf(raw) {
  if (raw.ledger === null) return { notSetUp: true };
  const types = typesOf(raw.cats);
  const { entries, problems } = parseLedger(raw.ledger, types);
  const periods = parseSubscriptions(raw.subs || '');
  const tax = raw.tax === null ? null : parseTaxRules(raw.tax);
  return { notSetUp: false, types, entries, problems, wrongHeader: problems.length === 1 && problems[0].reason === WRONG_HEADER, periods, tax, files: raw.files };
}
function loadAccounting() {
  const d = state.data;
  if (state.acc?.data === d) return state.acc.promise;
  const promise = readFinance(state.gh).then(accountingOf);
  state.acc = { data: d, promise, value: null };
  const mine = state.acc;
  promise.then(v => { mine.value = v; }, () => { if (state.acc === mine) state.acc = null; }); // a failed read is tried again
  return promise;
}
const dropAccounting = () => { state.acc = null; };

// The period's dates: { from, to } (null = all time).
function periodRange(key, now) {
  const y = Number(now.slice(0, 4)), month1 = `${now.slice(0, 7)}-01`;
  if (key === 'this-month') return { from: month1, to: now };
  if (key === 'last-3-months') return { from: addMonths(month1, -2), to: now };
  if (key === 'last-year') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  if (key === 'all-time') return { from: null, to: null };
  return { from: `${y}-01-01`, to: now };
}
const accProduct = slug => (slug ? productName(slug) : 'Company');
const typeLabel = (v, id) => v.types.find(t => t.id === id)?.label || id;
const signed = e => (e.kind === 'income' ? `+${formatDkk(e.amount_dkk)}` : formatDkk(-e.amount_dkk));
const plainCents = c => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
const aboutDkk = c => `≈ ${formatDkk(Math.round(c / 100) * 100, { tile: true })}`;
const domainOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const sourceLinks = list => (list || []).filter(s => /^https:\/\//.test(s)).map(s => el('a', { href: s, target: '_blank', rel: 'noopener' }, `${domainOf(s)} ↗`));

function financeAskDialog(heading, prefill) {
  const text = el('textarea', { id: 'acc-ask', style: 'min-height:140px' });
  text.value = prefill;
  openDialog(close => [
    el('h2', {}, heading),
    el('p', { class: 'muted small' }, 'The Chief of Staff gets this as a command and asks the finance agent or the tax advisor. They change the files in a pull request for you to merge; questions come back in the conversation.'),
    el('label', {}, 'Your message', text),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const t = text.value.trim();
        if (!t) { toast('Write your message first.', true); return; }
        const issue = await sendCommand(`[factory] ${t.split('\n')[0].slice(0, 70)}`, t, e.currentTarget);
        if (issue) { close(); location.hash = `#thread-${issue.number}`; }
      } }, 'Send'))
  ]);
  text.focus(); text.setSelectionRange(text.value.length, text.value.length);
}
const askFinance = () => financeAskDialog('Ask the finance agent', '/finance record: ');
const notRight = e => financeAskDialog(`Entry ${e.id} is not right`, `Entry ${e.id} (${e.description}) is not right: `);

// Saving: read the ledger at main's head, change it, and commit on exactly that head. If someone else committed in
// between, the ref update is refused: read again, re-number, and try once more.
async function saveLedger(make, onRetry) {
  const gh = state.gh;
  for (let attempt = 1; ; attempt++) {
    const head = await gh.headSha('main');
    const tree = await gh.tree(head);
    const file = (tree.tree || []).find(t => t.path === `${FIN}ledger.csv`);
    if (!file) throw new Error(NOT_SET_UP);
    const { files, message, result } = make(await gh.blob(file.sha));
    if (!files) return result; // nothing to write: already saved
    try { await gh.commit('main', files, message, { parent: head }); return result; }
    catch (e) {
      if (e.conflict && attempt === 1) { onRetry(); continue; }
      // R-5: the answer was lost. If main now points at our commit, it was saved.
      if (e.uncertain && e.commitSha) {
        try { if (await gh.headSha('main') === e.commitSha) return { ...result, recovered: true }; } catch { /* still not known */ }
      }
      throw e;
    }
  }
}
// R-4: an error that says which entries changed since the CEO looked at them.
function changedError(ids, rest) {
  const e = new Error(`${andList(ids)} changed in the meantime (someone else updated ${ids.length === 1 ? 'it' : 'them'}), so ${rest}. Close this and press Refresh to see the accounts as they are now.`);
  e.changed = true;
  return e;
}
function saveError(e, what) {
  const button = what === 'entry' ? 'Save entry' : 'Confirm entry';
  if (e?.changed) return e.message;
  if (e?.uncertain) return `GitHub didn't answer, so it isn't certain your ${what} was saved. Press ${button} again: the app checks the accounts first and never saves it twice.`;
  if (e?.conflict) return `Someone else changed the accounts at the same time, so your ${what} was not saved. Your form is kept: press ${what === 'entry' ? 'Save entry' : 'Confirm entry'} to try again.`;
  if (e instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) return `Couldn't reach GitHub. Nothing was saved. Check your connection and press ${what === 'entry' ? 'Save entry' : 'Confirm entry'} again.`;
  if (e instanceof GitHubError && e.status === 403) return "GitHub refused: the token can't write. Check it in Settings.";
  return errText(e);
}
async function base64Of(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
// UX note 7: photos over 3 MB become a JPEG of at most 2000 px, so the private repository stays small.
async function prepareReceipt(file) {
  if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size > 3 * 1024 * 1024 && typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close?.();
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
      if (blob) return { blob, name: `${file.name.replace(/\.[^.]*$/, '') || 'receipt'}.jpg`, type: 'image/jpeg', size: blob.size, scaled: true };
    } catch { /* keep the original */ }
  }
  return { blob: file, name: file.name, type: file.type, size: file.size };
}
const sizeText = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ACC-5-12: the receipt picker. onChange(prepared | null).
function receiptPicker(onChange) {
  let urls = [];
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
  const choose = el('input', { type: 'file', accept: 'image/*,application/pdf', class: 'sr', tabindex: '-1', 'aria-hidden': 'true' });
  const photo = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'sr', tabindex: '-1', 'aria-hidden': 'true' });
  const preview = el('div', { class: 'receiptpick', hidden: true });
  const error = el('p', { class: 'bad small', role: 'alert', hidden: true });
  let pending = Promise.resolve();
  const set = input => { pending = pick(input); return pending; };
  const pick = async input => {
    const f = input.files?.[0]; input.value = '';
    if (!f) return;
    const prepared = await prepareReceipt(f);
    const url = URL.createObjectURL(prepared.blob); urls.push(url);
    preview.replaceChildren(
      /^image\//.test(prepared.type) && !/^image\/hei[cf]$/.test(prepared.type) ? el('img', { src: url, alt: '', class: 'thumb' }) : el('span', { class: 'pill quiet' }, /pdf/.test(prepared.type) ? 'PDF' : 'File'),
      el('span', { class: 'small' }, `${prepared.name} · ${sizeText(prepared.size)}${prepared.scaled ? ' (made smaller)' : ''}`),
      el('button', { type: 'button', class: 'linkish small', onclick: () => { preview.hidden = true; preview.replaceChildren(); onChange(null); } }, 'Remove'));
    preview.hidden = false;
    onChange(prepared);
  };
  choose.addEventListener('change', () => set(choose));
  photo.addEventListener('change', () => set(photo));
  const node = el('div', { class: 'field' },
    el('span', { class: 'flabel' }, 'Receipt or invoice (optional)'),
    el('div', { class: 'row' },
      coarse ? el('button', { type: 'button', class: 'ghost small', onclick: () => photo.click() }, 'Take a photo') : null,
      el('button', { type: 'button', class: 'ghost small', onclick: () => choose.click() }, 'Choose a file'), choose, photo),
    preview, error,
    el('p', { class: 'help' }, "Don't include anything that shows a full card or bank account number."));
  return { node, error, ready: () => pending, revoke: () => { for (const u of urls) URL.revokeObjectURL(u); urls = []; } };
}

// A form field: its label, the control, a help line and the place for its message (role=alert under the field).
function accField(label, control, help) {
  const msg = el('p', { class: 'bad small fieldmsg', role: 'alert', hidden: true });
  const node = el('div', { class: 'field' }, el('label', { for: control.id }, label), control, help ? el('p', { class: 'help' }, help) : null, msg);
  return { node, msg, control };
}
function showErrors(fields, errors, focus) {
  let first = null;
  for (const [key, f] of Object.entries(fields)) {
    const m = errors[key];
    f.msg.textContent = m || ''; f.msg.hidden = !m;
    if (f.control) { if (m) f.control.setAttribute('aria-invalid', 'true'); else f.control.removeAttribute('aria-invalid'); }
    if (m && !first) first = f;
  }
  if (focus && first) (first.control || first.focus)?.focus();
  return !first;
}
const radioChips = (name, options, value, onChange) => el('div', { class: 'radiochips' }, options.map(([v, text]) => {
  const input = el('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onChange(v) });
  return el('label', { class: 'check chipradio' }, input, text);
}));
function guardDialog(isDirty, cleanup) {
  const dlg = $('dialog');
  const onCancel = e => { if (isDirty() && !window.confirm('Discard this entry?')) e.preventDefault(); };
  dlg.addEventListener('cancel', onCancel);
  dlg.classList.add('sheet');
  dlg.addEventListener('close', () => { dlg.removeEventListener('cancel', onCancel); dlg.classList.remove('sheet'); cleanup?.(); }, { once: true });
}
const noEnter = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); };
function offlineState(button, line) {
  const set = () => { const off = navigator.onLine === false; button.disabled = off; line.hidden = !off; };
  set();
  window.addEventListener('online', set); window.addEventListener('offline', set);
  $('dialog').addEventListener('close', () => { window.removeEventListener('online', set); window.removeEventListener('offline', set); }, { once: true });
}

// ACC-5-11..5-14: add an entry.
async function addEntryDialog() {
  let v;
  try { v = await loadAccounting(); } catch (e) { toast(errText(e), true); return; }
  if (v.notSetUp) { toast(NOT_SET_UP, true); return; }
  const now = today();
  let kind = 'expense', recurring = 'none', receipt = null, tried = false, lastTry = null, maybeSaved = null;
  const ctl = (tag, attrs, kids) => el(tag, attrs, kids);
  const date = ctl('input', { id: 'ae-date', type: 'date', max: now, value: now });
  const category = ctl('select', { id: 'ae-type' });
  const description = ctl('input', { id: 'ae-what', maxlength: '80', placeholder: 'e.g. Claude Pro, December', autocomplete: 'off' });
  const supplier = ctl('input', { id: 'ae-who', autocomplete: 'off' });
  const country = ctl('select', { id: 'ae-country' }, [...COUNTRIES.map(([c, t]) => el('option', { value: c }, t)), el('option', { value: '' }, 'Other…')]);
  const countryOther = ctl('input', { id: 'ae-country-other', maxlength: '2', placeholder: 'e.g. FR', autocomplete: 'off' });
  const amount = ctl('input', { id: 'ae-amount', inputmode: 'decimal', autocomplete: 'off' });
  const currency = ctl('select', { id: 'ae-currency' }, FORM_CURRENCIES.map(c => el('option', { value: c }, c)));
  const dkk = ctl('input', { id: 'ae-dkk', inputmode: 'decimal', autocomplete: 'off' });
  const vat = ctl('input', { id: 'ae-vat', inputmode: 'decimal', value: '0.00', autocomplete: 'off' });
  const product = ctl('select', { id: 'ae-product' }, [el('option', { value: '' }, 'Company (no product)'), ...state.data.products.map(p => el('option', { value: p.slug }, p.name))]);
  const note = ctl('textarea', { id: 'ae-note', placeholder: 'e.g. the price went up this month', style: 'min-height:80px' });
  const f = {
    date: accField('Date paid or invoiced', date), category: accField('Type', category), description: accField('What was it for?', description),
    supplier: accField('Who did you pay?', supplier), supplier_country: accField('Their country', country, 'Matters for VAT later.'),
    amount: accField('Amount', amount), currency: accField('Currency', currency),
    amount_dkk: accField('Amount in DKK, as on your bank or card statement', dkk, 'Use the statement so the totals are exact.'),
    vat_dkk: accField('Danish VAT (moms) included', vat), product: accField('For which product?', product), note: accField('Note (optional)', note)
  };
  const otherBox = accField('Country code (2 letters)', countryOther);
  otherBox.node.hidden = true;
  const vatFill = el('button', { type: 'button', class: 'linkish small', onclick: () => {
    const a = parseAmount(currency.value === 'DKK' ? amount.value : dkk.value);
    if (!a.error) { vat.value = plainCents(Math.round(a.cents * 0.2)); update(); }
  } }, 'It included 25% moms');
  f.vat_dkk.node.insertBefore(vatFill, f.vat_dkk.msg);
  const noVat = el('p', { class: 'help' }, "Foreign suppliers don't charge Danish VAT.");
  const picker = receiptPicker(r => { receipt = r; update(); });
  const fields = { ...f, receipt: { msg: picker.error, control: null } };
  const summary = el('p', { class: 'muted small' });
  const status = el('p', { class: 'small', role: 'status' });
  const alert = el('div', { class: 'item blocks', role: 'alert', hidden: true });
  const offline = el('p', { class: 'small warntext', hidden: true }, "You're offline. You can save when you're back online.");
  const save = el('button', { type: 'button' }, 'Save entry');
  const fillTypes = () => {
    const keep = category.value;
    category.replaceChildren(el('option', { value: '' }, 'Choose a type'), ...v.types.filter(t => t.kind === kind).map(t => el('option', { value: t.id }, t.label)));
    category.value = v.types.some(t => t.kind === kind && t.id === keep) ? keep : '';
    f.supplier.node.querySelector('label').textContent = kind === 'income' ? 'Who paid you?' : 'Who did you pay?';
  };
  const form = () => ({ kind, date: date.value, category: category.value, description: description.value, supplier: supplier.value,
    supplier_country: country.value || countryOther.value, amount: amount.value, currency: currency.value, amount_dkk: currency.value === 'DKK' ? '' : dkk.value,
    vat_dkk: vat.value, product: product.value, recurring, note: note.value, receipt: receipt && { name: receipt.name, type: receipt.type, size: receipt.size } });
  function update() {
    otherBox.node.hidden = country.value !== '';
    f.amount_dkk.node.hidden = currency.value === 'DKK';
    const dk = (country.value || countryOther.value.toUpperCase()) === 'DK';
    f.vat_dkk.node.hidden = !dk; noVat.hidden = dk;
    const a = parseAmount(currency.value === 'DKK' ? amount.value : dkk.value);
    const t = v.types.find(x => x.id === category.value);
    summary.textContent = `Saves: ${kind === 'income' ? 'Money in' : 'Money out'} · ${a.error ? '—' : `${a.value} DKK`} · ${t ? t.label : 'no type yet'} · ${dayText(date.value) || '—'}`;
    if (tried) showErrors(fields, validateEntry(form(), { today: now, categories: v.types }).errors, false);
  }
  const kindChips = radioChips('ae-kind', [['expense', 'Money out'], ['income', 'Money in']], kind, x => { kind = x; fillTypes(); update(); });
  const repeatChips = radioChips('ae-repeats', [['none', 'Once'], ['monthly', 'Every month'], ['yearly', 'Every year']], recurring, x => { recurring = x; update(); });
  fillTypes();
  const body = el('fieldset', { class: 'plainset', onkeydown: noEnter, oninput: update, onchange: update },
    el('fieldset', { class: 'pick' }, el('legend', {}, 'Money out or money in?'), kindChips),
    f.date.node, f.category.node, f.description.node, f.supplier.node, f.supplier_country.node, otherBox.node,
    el('div', { class: 'row amountrow' }, f.amount.node, f.currency.node), f.amount_dkk.node, f.vat_dkk.node, noVat, f.product.node,
    el('fieldset', { class: 'pick' }, el('legend', {}, 'Repeats'), repeatChips, el('p', { class: 'help' }, 'Only to show your monthly costs. Each payment is still its own entry.')),
    picker.node, f.note.node);
  const dirty = () => Boolean(description.value || supplier.value || amount.value || note.value || receipt);
  openDialog(close => [
    el('h2', {}, 'Add an entry'), alert, body, summary, status, offline,
    el('p', { class: 'help' }, 'The entry and its receipt are saved together, never one without the other.'),
    el('div', { class: 'row end sticky' },
      el('button', { class: 'ghost', type: 'button', onclick: () => { if (!dirty() || window.confirm('Discard this entry?')) close(); } }, 'Cancel'), save)
  ]);
  guardDialog(dirty, picker.revoke);
  offlineState(save, offline);
  update();
  // R-9: the first version was saved, but the form changed since: keep the edits and let the CEO choose.
  const savedEarlier = first => {
    const asNew = el('button', { type: 'button', onclick: () => { maybeSaved = null; saveNow(); } }, 'Save as a new entry');
    const discard = el('button', { type: 'button', class: 'ghost', onclick: () => {
      $('dialog').close(); toast(`Your changes were discarded. ${first.id} is saved as it was first sent.`);
      state.accNew = first.id; dropAccounting();
      if ((location.hash.slice(1) || '').startsWith('accounting')) route();
    } }, 'Discard');
    alert.replaceChildren(
      el('p', {}, `The first version was saved after all, as ${first.id}: ${first.row.description}, ${first.row.amount_dkk} DKK. The changes you made since are not saved yet.`),
      el('p', { class: 'small' }, 'Save them as a new entry, or discard them and keep the first version.'),
      el('div', { class: 'row' }, asNew, discard));
    alert.hidden = false; status.textContent = '';
    body.disabled = false; save.disabled = navigator.onLine === false; save.textContent = 'Save entry';
    alert.scrollIntoView?.({ block: 'nearest' });
    asNew.focus();
  };
  const saveNow = async () => {
    tried = true;
    await picker.ready();
    const { errors, row } = validateEntry(form(), { today: now, categories: v.types });
    if (!showErrors(fields, errors, true) || !row) return;
    alert.hidden = true; body.disabled = true; save.disabled = true; save.textContent = 'Saving…';
    status.textContent = receipt ? 'Saving the entry to your Factory repository with its receipt…' : 'Saving the entry to your Factory repository…';
    try {
      const b64 = receipt ? await base64Of(receipt.blob) : null;
      const added = await saveLedger(text => {
        // R-5: after a save whose answer was lost, the row may be there already: then it is not added again.
        if (maybeSaved && `\n${text.replace(/\r\n/g, '\n')}`.includes(`\n${csvLine(maybeSaved.row)}\n`)) {
          const same = maybeSaved.receiptRef === receipt && csvLine({ ...row, id: maybeSaved.id, receipt: maybeSaved.row.receipt }) === csvLine(maybeSaved.row);
          return { files: null, result: { ...maybeSaved, recovered: same, savedEarlier: !same } };
        }
        const r = addEntry(text, row, { receipt: receipt && { name: receipt.name, type: receipt.type } });
        lastTry = { ...r, receiptRef: receipt };
        const files = { [`${FIN}ledger.csv`]: r.text };
        if (r.receiptPath) files[r.receiptPath] = { base64: b64 };
        return { files, message: r.message, result: r };
      }, () => { status.textContent = 'Someone else changed the accounts at the same moment. Trying again…'; });
      if (added.savedEarlier) { savedEarlier(added); return; }
      $('dialog').close();
      toast(`${added.recovered ? 'It was saved' : 'Saved'} as ${added.id}: ${added.row.description}, ${added.row.amount_dkk} DKK.`);
      state.accNew = added.id; dropAccounting();
      if ((location.hash.slice(1) || '').startsWith('accounting')) route();
    } catch (e) {
      if (e?.uncertain && lastTry) maybeSaved = lastTry;
      alert.textContent = saveError(e, 'entry'); alert.hidden = false; status.textContent = '';
      body.disabled = false; save.disabled = navigator.onLine === false; save.textContent = 'Save entry';
      alert.scrollIntoView?.({ block: 'nearest' });
    }
  };
  save.addEventListener('click', saveNow);
}

// ACC-5-15: confirm an entry the finance agent recorded.
function confirmDialog(v, e) {
  const now = today();
  let receipt = null, uncertain = false;
  const date = el('input', { id: 'ce-date', type: 'date', max: now, value: e.date });
  const dkk = el('input', { id: 'ce-dkk', inputmode: 'decimal', value: plainCents(e.amount_dkk), autocomplete: 'off' });
  const vat = el('input', { id: 'ce-vat', inputmode: 'decimal', value: plainCents(e.vat_dkk), autocomplete: 'off' });
  const f = { date: accField('Date paid or invoiced', date), amount_dkk: accField('Amount in DKK, as on your statement', dkk, 'Change it if your statement says something else.'),
    vat_dkk: accField('Danish VAT (moms) included', vat) };
  f.vat_dkk.node.hidden = e.supplier_country !== 'DK';
  const picker = receiptPicker(r => { receipt = r; });
  const fields = { ...f, receipt: { msg: picker.error, control: null } };
  const status = el('p', { class: 'small', role: 'status' });
  const alert = el('div', { class: 'item blocks', role: 'alert', hidden: true });
  const offline = el('p', { class: 'small warntext', hidden: true }, "You're offline. You can save when you're back online.");
  const save = el('button', { type: 'button' }, 'Confirm entry');
  const who = e.source === 'finance-controller' ? 'Recorded by the finance agent' : e.source.startsWith('import:') ? `Imported from ${e.source.slice(7)}` : 'Recorded by you';
  const body = el('fieldset', { class: 'plainset', onkeydown: noEnter }, f.date.node, f.amount_dkk.node, f.vat_dkk.node, picker.node);
  const validate = () => {
    const errors = {};
    if (!isRealDate(date.value) || date.value > now) errors.date = "Use the date you paid or were invoiced. It can't be in the future.";
    const a = parseAmount(dkk.value);
    if (a.error) errors.amount_dkk = a.error;
    let t = { value: plainCents(e.vat_dkk), cents: e.vat_dkk };
    if (!f.vat_dkk.node.hidden && vat.value.trim() !== '') { t = parseAmount(vat.value, { allowZero: true }); if (t.error) errors.vat_dkk = t.error; }
    if (!a.error && !t.error && t.cents > a.cents) errors.vat_dkk = "The VAT can't be more than the amount.";
    if (receipt) {
      const r = validateEntry({ receipt: { name: receipt.name, type: receipt.type, size: receipt.size } }, { today: now }).errors.receipt;
      if (r) errors.receipt = r;
    }
    return { errors, change: { id: e.id, date: date.value, amount_dkk: a.value, vat_dkk: t.value, receipt: receipt && { name: receipt.name, type: receipt.type } } };
  };
  openDialog(close => [
    el('h2', {}, `Confirm ${e.id}`), alert,
    el('div', { class: 'card note' },
      el('p', {}, el('b', {}, e.description)),
      el('p', { class: 'small' }, `${e.supplier} · ${typeLabel(v, e.category)} · ${accProduct(e.product)}`),
      el('p', { class: 'small' }, who),
      e.note ? el('p', { class: 'muted small' }, e.note) : null),
    body, status, offline,
    el('div', { class: 'row spread sticky' },
      el('button', { class: 'ghost', type: 'button', onclick: () => { close(); notRight(e); } }, 'Not right…'),
      el('div', { class: 'row' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'), save))
  ]);
  guardDialog(() => false, picker.revoke);
  offlineState(save, offline);
  save.addEventListener('click', async () => {
    await picker.ready();
    const { errors, change } = validate();
    if (!showErrors(fields, errors, true)) return;
    alert.hidden = true; body.disabled = true; save.disabled = true; save.textContent = 'Saving…';
    status.textContent = receipt ? 'Saving to your Factory repository with the receipt…' : 'Saving to your Factory repository…';
    try {
      const b64 = receipt ? await base64Of(receipt.blob) : null;
      await saveLedger(text => {
        const r = confirmEntries(text, [{ ...change, expect: { amount_dkk: plainCents(e.amount_dkk), date: e.date } }], { today: now });
        if (r.skipped.length) {
          if (uncertain && confirmedToday(v, text, e.id, now)) return { files: null, result: r }; // R-5: it landed last time
          throw changedError(r.skipped, 'nothing was saved');
        }
        const files = { [`${FIN}ledger.csv`]: r.text };
        if (r.receiptPaths[e.id]) files[r.receiptPaths[e.id]] = { base64: b64 };
        return { files, message: r.message, result: r };
      }, () => { status.textContent = 'Someone else changed the accounts at the same moment. Trying again…'; });
      $('dialog').close();
      toast(`${e.id} confirmed.`);
      dropAccounting();
      if ((location.hash.slice(1) || '').startsWith('accounting')) route();
    } catch (err) {
      if (err?.uncertain) uncertain = true;
      alert.textContent = saveError(err, 'confirmation').replace('press Confirmation', 'press Confirm entry'); alert.hidden = false; status.textContent = '';
      body.disabled = false; save.disabled = navigator.onLine === false; save.textContent = 'Confirm entry';
    }
  });
}

// UX note 4: confirm all the same cost of one supplier, as recorded, after showing what changes.
// After a save whose answer was lost: the entry is confirmed now, by the CEO today.
function confirmedToday(v, text, id, now) {
  const x = parseLedger(text, v.types).entries.find(e => e.id === id);
  return Boolean(x && x.status === 'confirmed' && x.note.endsWith(`confirmed by the CEO ${now}`));
}

function confirmAllDialog(g) {
  const n = g.ids.length;
  let uncertain = false;
  const status = el('p', { class: 'small', role: 'status' });
  const alert = el('div', { class: 'item blocks', role: 'alert', hidden: true });
  const go = el('button', { type: 'button' }, `Confirm all ${n} as recorded`);
  openDialog(close => [
    el('h2', {}, `Confirm all ${n} from ${g.supplier}`), alert,
    el('p', {}, `These ${n} entries are marked confirmed with the amounts as the finance agent recorded them. Check them against your statement first.`),
    el('ul', { class: 'plain small' }, g.entries.map(e => el('li', {}, el('b', {}, e.id), ` · ${dayText(e.date)} · ${e.description} · ${formatDkk(e.amount_dkk)}`))),
    el('p', { class: 'muted small' }, 'One change in your Factory repository. A wrong amount: confirm the entries one by one instead.'),
    status,
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'), go)
  ]);
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Saving…'; status.textContent = 'Saving to your Factory repository…'; alert.hidden = true;
    try {
      const now = today();
      const r = await saveLedger(text => {
        // R-4: each entry is confirmed only if it is still unconfirmed, with the amount and date shown here.
        const r = confirmEntries(text, g.entries.map(e => ({ id: e.id, expect: { amount_dkk: plainCents(e.amount_dkk), date: e.date } })), { today: now });
        const already = uncertain ? r.skipped.filter(id => confirmedToday(g.v, text, id, now)) : []; // R-5: they landed last time
        const result = { ...r, done: [...already, ...r.done].sort(), skipped: r.skipped.filter(id => !already.includes(id)) };
        if (!r.done.length) {
          if (!result.skipped.length) return { files: null, result };
          throw changedError(result.skipped, 'nothing was confirmed');
        }
        return { files: { [`${FIN}ledger.csv`]: r.text }, message: r.message, result };
      }, () => { status.textContent = 'Someone else changed the accounts at the same moment. Trying again…'; });
      $('dialog').close();
      if (r.skipped.length) {
        toast(`${andList(r.done)} confirmed. ${andList(r.skipped)} changed in the meantime, so ${r.skipped.length === 1 ? 'it was' : 'they were'} left alone: press Refresh to see ${r.skipped.length === 1 ? 'it' : 'them'}.`, true);
      } else toast(`${n} entries from ${g.supplier} confirmed.`);
      dropAccounting();
      if ((location.hash.slice(1) || '').startsWith('accounting')) route();
    } catch (e) {
      if (e?.uncertain) uncertain = true;
      alert.textContent = e?.conflict ? 'Someone else changed the accounts at the same time, so nothing was confirmed. Press Confirm all to try again.' : saveError(e, 'confirmation');
      alert.hidden = false; status.textContent = ''; go.disabled = false; go.textContent = `Confirm all ${n} as recorded`;
    }
  });
}

// ACC-2-6: a receipt from the API as a Blob URL: images in a dialog, PDFs in a new tab (or a download).
async function openReceipt(v, e, link) {
  const sha = v.files.get(e.receipt);
  if (!sha) { toast('The receipt file is not in your Factory repository.', true); return; }
  const label = link.textContent;
  link.textContent = 'Opening…'; link.disabled = true;
  try {
    const bytes = await state.gh.blobBytes(sha);
    const ext = (/\.([a-z0-9]+)$/i.exec(e.receipt) || [])[1]?.toLowerCase() || '';
    const type = receiptType(ext === 'jpeg' ? 'jpg' : ext);
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    if (/^image\/hei[cf]$/.test(type)) {
      // R-7: most browsers can't show HEIC or HEIF photos: offer the file to download instead of a broken image.
      const name = e.receipt.split('/').pop();
      openDialog(close => [el('h2', {}, `Receipt for ${e.id}`),
        el('p', {}, `This photo is in the ${ext.toUpperCase()} format, which your browser may not be able to show. Download it to open it on your device.`),
        el('p', {}, el('a', { href: url, download: name, class: 'dlbutton' }, `Download the receipt (${name})`)),
        el('div', { class: 'row end' }, el('button', { type: 'button', onclick: close }, 'Close'))]);
      $('dialog').addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
    } else if (type.startsWith('image/')) {
      openDialog(close => [el('h2', {}, `Receipt for ${e.id}`), el('img', { src: url, alt: `Receipt for ${e.id}`, class: 'receiptimg' }),
        el('div', { class: 'row end' }, el('button', { type: 'button', onclick: close }, 'Close'))]);
      $('dialog').addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
    } else {
      const w = window.open(url, '_blank');
      if (!w) { const a = el('a', { href: url, download: `${e.id}-receipt.${ext || 'pdf'}` }); document.body.append(a); a.click(); a.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  } catch (err) { toast(`The receipt could not be opened: ${errText(err)}`, true); }
  finally { link.textContent = label; link.disabled = false; }
}

const recurringSub = (plans, others) => [plans ? `${plans} ${plans === 1 ? 'plan' : 'plans'}` : '', others ? `${others} other repeating ${others === 1 ? 'cost' : 'costs'}` : '']
  .filter(Boolean).join(' and ');
function accTile(title, value, help, { edge = '', valueClass = '', sub = null, href = null, onclick = null } = {}) {
  const kids = [el('h3', {}, title), el('b', { class: `value ${valueClass}`.trim() }, value), sub ? el('p', { class: 'sub small' }, sub) : null, el('p', { class: 'muted small' }, help)];
  return href ? el('a', { class: `tile linktile ${edge}`.trim(), href, onclick }, kids) : el('div', { class: `tile ${edge}`.trim() }, kids);
}

function monthChart(s) {
  const months = s.months;
  if (!s.count) return el('p', { class: 'muted' }, 'Nothing recorded in this period.');
  const max = Math.max(1, ...months.flatMap(m => [m.income, m.expenses]));
  const higher = months.filter(m => m.expenses > m.income).length;
  const top = months.reduce((a, m) => (m.expenses > (a?.expenses || 0) ? m : a), null);
  const caption = `Money out was higher than money in in ${higher} of ${months.length} months.${top ? ` Most out: ${monthText(top.month)}, ${formatDkk(top.expenses, { tile: true })}.` : ''}`;
  const plot = el('div', { class: 'plot', 'aria-hidden': 'true' }, months.map(m => el('div', { class: 'mcol' },
    el('div', { class: 'bars' },
      el('span', { class: 'mbar in', style: `--v:${m.income};--max:${max}`, title: `${monthText(m.month)}: money in ${formatDkk(m.income)}` }),
      el('span', { class: 'mbar out', style: `--v:${m.expenses};--max:${max}`, title: `${monthText(m.month)}: money out ${formatDkk(m.expenses)}` })),
    el('span', { class: 'mlabel' }, MONTHS[Number(m.month.slice(5, 7)) - 1]))));
  const scroller = el('div', { class: 'plotwrap' }, plot);
  requestAnimationFrame(() => { scroller.scrollLeft = scroller.scrollWidth; });
  const rows = months.map(m => el('tr', {}, el('td', {}, monthText(m.month)), el('td', {}, formatDkk(m.income)), el('td', {}, formatDkk(m.expenses)),
    el('td', { class: m.income - m.expenses < 0 ? 'bad' : '' }, `${m.income - m.expenses < 0 ? 'Loss ' : m.income - m.expenses > 0 ? 'Profit ' : ''}${formatDkk(Math.abs(m.income - m.expenses))}`)));
  return el('div', { class: 'stack', style: 'gap:10px' },
    el('figure', { class: 'chart' },
      el('div', { class: 'legend small' }, el('span', {}, el('span', { class: 'swatch s-in' }), ' Money in'), el('span', {}, el('span', { class: 'swatch s-out' }), ' Money out')),
      scroller,
      months.length > 8 ? el('p', { class: 'muted small swipehint' }, 'Swipe for earlier months') : null,
      el('figcaption', { class: 'small' }, caption)),
    el('details', { open: true }, el('summary', {}, 'The numbers'), table(['Month', 'Money in', 'Money out', 'Profit/Loss'], rows)));
}

function shareRows(rows, total, barClass) {
  const top = rows.slice(0, 8), rest = rows.slice(8);
  if (rest.length) top.push({ name: `Other (${rest.length})`, amount: rest.reduce((n, r) => n + r.amount, 0) });
  return el('div', { class: 'shares' }, top.map(r => {
    const share = total ? Math.round(r.amount / total * 100) : 0;
    return el('div', { class: 'share' },
      el('div', { class: 'spread' }, el('span', {}, r.name), el('span', { class: 'nums' }, `${formatDkk(r.amount, { tile: true })} · ${share}%`)),
      el('div', { class: `sbar ${barClass}`, 'aria-hidden': 'true' }, el('span', { style: `width:${Math.max(2, share)}%` })));
  }));
}
function whereSection(s) {
  let by = state.accBy || 'type';
  const list = el('div', {});
  const chips = ['type', 'product'].map(k => el('button', { type: 'button', 'aria-pressed': String(by === k), onclick: () => { by = state.accBy = k; draw(); } }, k === 'type' ? 'By type' : 'By product'));
  function draw() {
    for (const b of chips) b.setAttribute('aria-pressed', String(b.textContent === (by === 'type' ? 'By type' : 'By product')));
    if (!s.count) { list.replaceChildren(el('p', { class: 'muted' }, 'Nothing recorded in this period.')); return; }
    const out = by === 'type'
      ? s.byCategory.filter(c => c.kind === 'expense' && c.amount > 0).map(c => ({ name: c.label, amount: c.amount }))
      : s.byProduct.filter(p => p.expenses > 0).map(p => ({ name: accProduct(p.product === 'Company' ? '' : p.product), amount: p.expenses })).sort((a, b) => b.amount - a.amount);
    const ins = s.byCategory.filter(c => c.kind === 'income' && c.amount > 0).map(c => ({ name: c.label, amount: c.amount }));
    list.replaceChildren(...[
      out.length ? shareRows(out, s.expenses, 'out') : el('p', { class: 'muted' }, 'No money out in this period.'),
      by === 'product' ? el('p', { class: 'muted small' }, '"Company" means not for one product.') : null,
      ins.length ? el('h3', { class: 'subhead' }, 'Where money comes from') : null,
      ins.length ? shareRows(ins, s.income, 'in') : null].filter(Boolean));
  }
  draw();
  return el('section', { class: 'section accwhere' }, el('h2', {}, 'Where the money goes'), el('div', { class: 'chips', role: 'group', 'aria-label': 'Show by' }, chips), list);
}

function plansSection(v, now) {
  const current = currentPlans(v.periods, now);
  const per = p => (p.period === 'yearly' ? 'a year' : 'a month');
  const paid = current.filter(p => p.price > 0).sort((a, b) => b.price - a.price), free = current.filter(p => !(p.price > 0));
  const row = p => el('div', { class: 'planrow' },
    el('div', { class: 'spread' }, el('b', {}, `${p.supplier} · ${p.plan}`), el('span', { class: 'nums' }, `${formatMoney(p.price, p.currency)} ${per(p)}`)),
    el('p', { class: 'small' }, `since ${dayText(p.from)}${p.product ? ` · ${accProduct(p.product)}` : ''}`,
      p.price > 0 ? null : [' ', el('span', { class: 'pill quiet' }, 'Free')], p.status === 'estimate' ? [' ', el('span', { class: 'pill warn' }, 'Unconfirmed')] : null),
    p.note ? el('p', { class: 'muted small' }, p.note) : null);
  const changes = planChanges(v.periods);
  const short = p => `${formatMoney(p.price, p.currency, { short: true })} ${per(p)}`;
  const changeText = c => (c.before && c.after
    ? `${dayText(c.date)} · ${c.supplier}: ${c.before.plan === c.after.plan ? c.after.plan : `${c.before.plan} → ${c.after.plan}`} (${per(c.before) === per(c.after) ? `${formatMoney(c.before.price, c.before.currency, { short: true })} → ${short(c.after)}` : `${short(c.before)} → ${short(c.after)}`})`
    : c.after ? `${dayText(c.date)} · Started: ${c.supplier}, ${c.after.plan} (${short(c.after)})` : `${dayText(c.date)} · Ended: ${c.supplier}, ${c.before.plan}`);
  return el('section', { class: 'section accplans' }, el('h2', {}, 'Your plans'),
    ...(current.length ? [el('div', { class: 'plans' }, [...paid, ...free].map(row))]
      : [el('p', { class: 'muted' }, 'No plans recorded yet. The finance agent lists the services the company uses.'),
        el('div', { class: 'row' }, el('button', { class: 'ghost', type: 'button', onclick: askFinance }, 'Ask the finance agent…'))]),
    changes.length ? el('h3', { class: 'subhead' }, 'Plan changes') : null,
    changes.length ? el('ul', { class: 'plain small changes' }, changes.slice(0, 12).map(c => el('li', {}, changeText(c)))) : null);
}

function taxSection(v, now) {
  const head = el('h2', {}, 'Tax and VAT');
  const ask = () => financeAskDialog('Ask the tax advisor', '/finance tax: write the tax and VAT rules for the company (company/finance/tax-rules.json)');
  if (!v.tax) {
    return el('section', { class: 'section acctax' }, head, el('p', {}, "The tax advisor hasn't written the rules yet."),
      el('div', { class: 'row' }, el('button', { class: 'ghost', type: 'button', onclick: ask }, 'Ask the tax advisor')));
  }
  if (v.tax.problems.length) {
    return el('section', { class: 'section acctax' }, head,
      el('div', { class: 'item blocks' }, el('div', { class: 'what' }, 'The tax rules could not be read:', el('ul', { class: 'errs small' }, v.tax.problems.map(p => el('li', {}, p))))),
      el('div', { class: 'row' }, el('button', { class: 'ghost', type: 'button', onclick: ask }, 'Ask the tax advisor'),
        el('a', { href: ghBlob('main', `${FIN}tax-rules.json`), target: '_blank', rel: 'noopener' }, 'Open the file on GitHub')));
  }
  const rules = v.tax.rules, y = Number(now.slice(0, 4));
  const year = summariseMoney(v.entries, { from: `${y}-01-01`, to: `${y}-12-31`, today: now });
  const last12 = summariseMoney(v.entries, { from: addDays(addMonths(now, -windowMonths(rules)), 1), to: now, today: now });
  const t = taxView(year, rules, { year: y, last12 });
  let vatPart;
  if (t.vat.registered) {
    vatPart = el('p', {}, `VAT to pay this period ${aboutDkk(year.vatCharged - year.vatPaid)} (VAT on sales minus VAT on costs)`);
  } else {
    const label = `Sales in the last ${rules.vat.threshold_window}: ${formatDkk(t.vat.turnover, { tile: true })} of ${formatDkk(t.vat.threshold, { tile: true })} (${t.vat.percent}%)`;
    vatPart = el('div', { class: 'stack', style: 'gap:6px' },
      el('p', { id: 'vat-label' }, label),
      el('p', { class: 'muted small' }, 'Only sales and subscriptions count towards the limit: grants and other income are not counted.'),
      el('div', { class: `meter lv-${t.vat.level}`, role: 'meter', 'aria-labelledby': 'vat-label', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(t.vat.threshold / 100)),
        'aria-valuenow': String(Math.round(t.vat.turnover / 100)), 'aria-valuetext': `${formatDkk(t.vat.turnover, { tile: true })} of ${formatDkk(t.vat.threshold, { tile: true })}, ${t.vat.percent}% of the VAT limit` },
        el('span', { style: `width:${Math.min(100, Math.max(0, t.vat.percent))}%` })),
      t.vat.level === 'close' ? el('p', { class: 'warntext small' }, el('b', {}, 'Getting close: plan to register for VAT')) : null,
      t.vat.level === 'over' ? el('p', { class: 'bad small' }, el('b', {}, 'Over the limit: you must register for VAT')) : null,
      rules.vat.sources?.length ? el('p', { class: 'small row' }, 'Sources: ', sourceLinks(rules.vat.sources)) : null);
  }
  const estimate = e => el('div', { class: 'card estimate' },
    el('div', { class: 'row' }, el('b', {}, e.label), el('span', { class: 'pill info' }, 'Estimate'), e.unverified ? el('span', { class: 'pill warn' }, 'Not verified') : null),
    e.appliesTo === 'profit' && e.base === 0
      ? el('p', {}, 'No profit this year, so no tax on profit (estimate).')
      : [el('b', { class: 'big' }, aboutDkk(e.tax)),
        el('p', { class: 'small' }, `tax on this year's ${e.appliesTo === 'revenue' ? 'money in' : 'profit'} of ${formatDkk(e.base, { tile: true })} at about ${Math.round(e.rate * 1000) / 10}%`)],
    el('p', { class: 'small' }, el('b', {}, 'What this leaves out:'), ' ', e.note),
    e.sources.length ? el('p', { class: 'small row' }, sourceLinks(e.sources)) : null);
  return el('section', { class: 'section acctax' }, head,
    el('div', { class: 'note' }, el('p', {}, el('b', {}, 'Rough estimates to help you plan. Not tax advice: check with an accountant before you decide.')),
      el('p', { class: 'muted small' }, `Rules checked ${dayText(rules.checked)} by the tax advisor`)),
    el('p', {}, el('b', {}, TAX_STATUS_LINE[rules.status] || rules.status)),
    rules.vat.note ? el('p', { class: 'small' }, rules.vat.note) : null,
    vatPart,
    t.estimates.length ? el('div', { class: 'stack estimates', style: 'gap:10px' }, t.estimates.map(estimate)) : null,
    rules.notes.length ? el('ul', { class: 'small notes' }, rules.notes.map(n => el('li', {}, n))) : null);
}

// ACC-5-10: all entries of the period, filtered in place.
function entriesSection(v, list, setPeriod) {
  const F = state.accF;
  const typeSel = el('select', { id: 'acc-type' }, el('option', { value: '' }, 'All types'), v.types.map(t => el('option', { value: t.id }, t.label)));
  const prodSel = el('select', { id: 'acc-product' }, el('option', { value: '' }, 'All products'), el('option', { value: 'company' }, 'Company'),
    state.data.products.map(p => el('option', { value: p.slug }, p.name)));
  const statusSel = el('select', { id: 'acc-status' }, [['', 'All'], ['estimate', 'Unconfirmed'], ['confirmed', 'Confirmed']].map(([x, t]) => el('option', { value: x }, t)));
  const search = el('input', { id: 'acc-search', type: 'search', placeholder: 'Description, supplier or note', autocomplete: 'off' });
  typeSel.value = F.category; prodSel.value = F.product; statusSel.value = F.status; search.value = F.q;
  const kindChips = [['', 'All'], ['expense', 'Money out'], ['income', 'Money in']].map(([k, t]) => el('button', { type: 'button', 'aria-pressed': String(F.kind === k), 'data-kind': k,
    onclick: () => { F.kind = k; draw(); } }, t));
  const clear = el('button', { type: 'button', class: 'linkish small', onclick: () => reset() }, 'Clear');
  const status = el('p', { class: 'muted small', role: 'status' });
  const body = el('div', {});
  let limit = 50;
  const reset = () => { Object.assign(F, { kind: '', category: '', product: '', status: '', q: '' }); typeSel.value = prodSel.value = statusSel.value = search.value = ''; limit = 50; draw(); };
  typeSel.addEventListener('change', () => { F.category = typeSel.value; draw(); });
  prodSel.addEventListener('change', () => { F.product = prodSel.value; draw(); });
  statusSel.addEventListener('change', () => { F.status = statusSel.value; draw(); });
  search.addEventListener('input', () => { F.q = search.value; draw(); });
  const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const row = e => {
    const est = e.status === 'estimate';
    const rec = e.receipt ? el('button', { type: 'button', class: 'linkish small', onclick: ev => openReceipt(v, e, ev.currentTarget) }, 'View receipt') : null;
    const under = [e.currency !== 'DKK' ? formatMoney(e.amount, e.currency) : null, e.vat_dkk > 0 ? `incl. ${plainCents(e.vat_dkk)} VAT` : null].filter(Boolean).join(' · ');
    return el('tr', { class: `${est ? 'unconf' : ''}${state.accNew === e.id ? ' isnew' : ''}`.trim(), 'data-id': e.id, tabindex: state.accNew === e.id ? '-1' : null },
      el('td', { class: 'c-date', 'data-label': 'Date' }, dayText(e.date)),
      el('td', { class: 'c-what', 'data-label': 'What' }, el('b', {}, e.description), el('span', { class: 'muted small' }, [e.supplier, e.supplier_country].filter(Boolean).join(' · ')),
        e.note ? el('span', { class: 'muted small note-line' }, e.note) : null),
      el('td', { class: 'c-type', 'data-label': 'Type' }, e.categoryLabel),
      el('td', { class: 'c-product', 'data-label': 'Product' }, accProduct(e.product)),
      el('td', { class: 'c-amount', 'data-label': 'Amount' }, el('span', { class: e.kind === 'income' ? 'ok amt' : 'amt' }, signed(e)), under ? el('span', { class: 'muted small' }, under) : null),
      el('td', { class: 'c-receipt', 'data-label': 'Receipt' }, rec || el('span', { class: 'muted small' }, '—')),
      el('td', { class: 'c-status', 'data-label': 'Status' },
        el('div', { class: 'row' }, est ? el('span', { class: 'pill warn' }, 'Unconfirmed — recorded by the finance agent') : el('span', { class: 'pill ok' }, 'Confirmed'),
          state.accNew === e.id ? el('span', { class: 'pill info' }, 'New') : null),
        est ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'small', onclick: () => confirmDialog(v, e) }, 'Confirm…'),
          el('button', { type: 'button', class: 'ghost small', onclick: () => notRight(e) }, 'Not right…')) : null));
  };
  function draw() {
    for (const b of kindChips) b.setAttribute('aria-pressed', String(b.dataset.kind === F.kind));
    const q = F.q.trim().toLowerCase();
    const shown = sorted.filter(e => (!F.kind || e.kind === F.kind) && (!F.category || e.category === F.category) && (!F.status || e.status === F.status)
      && (!F.product || (F.product === 'company' ? !e.product : e.product === F.product))
      && (!q || `${e.description}\n${e.supplier}\n${e.note}`.toLowerCase().includes(q)));
    clear.hidden = !(F.kind || F.category || F.product || F.status || q);
    const out = shown.filter(e => e.kind === 'expense').reduce((n, e) => n + e.amount_dkk, 0), inn = shown.filter(e => e.kind === 'income').reduce((n, e) => n + e.amount_dkk, 0);
    status.textContent = `Showing ${shown.length} of ${sorted.length} ${sorted.length === 1 ? 'entry' : 'entries'} · ${formatDkk(out)} out · ${formatDkk(inn)} in`;
    if (!sorted.length) {
      body.replaceChildren(el('p', { class: 'muted' }, 'No entries in this period. '), el('button', { type: 'button', class: 'linkish', onclick: () => setPeriod('all-time') }, 'Show all time'));
      return;
    }
    if (!shown.length) { body.replaceChildren(el('p', { class: 'muted' }, 'No entries match these filters. ', el('button', { type: 'button', class: 'linkish', onclick: reset }, 'Clear filters'))); return; }
    const head = ['Date', 'What', 'Type', 'Product', 'Amount', 'Receipt', 'Status'];
    body.replaceChildren(el('div', { class: 'tablewrap' }, el('table', { class: 'kpitable entries' },
      el('thead', {}, el('tr', {}, head.map(h => el('th', { scope: 'col', class: h === 'Amount' ? 'c-num' : null }, h)))),
      el('tbody', {}, shown.slice(0, limit).map(row)))),
    ...(shown.length > limit ? [el('button', { type: 'button', class: 'ghost', onclick: () => { limit += 50; draw(); } }, 'Show 50 more')] : []));
  }
  draw();
  const groups = confirmGroups(v.entries);
  const node = el('section', { class: 'section accentries', id: 'acc-entries' },
    el('div', { class: 'spread' }, el('h2', {}, 'All entries'), el('button', { type: 'button', onclick: addEntryDialog }, 'Add an entry')),
    groups.length ? el('div', { class: 'row' }, groups.map(g => el('button', { type: 'button', class: 'ghost small', onclick: () => confirmAllDialog({ ...g, v }) },
      `Confirm all ${g.ids.length} from ${g.supplier} as recorded…`))) : null,
    el('div', { class: 'row filters accfilters' },
      el('div', { class: 'chips', role: 'group', 'aria-label': 'Money in or out' }, kindChips),
      labelled('Type', typeSel), labelled('Product', prodSel), labelled('Status', statusSel), labelled('Search', search, 'grow'), clear),
    status, body);
  const showUnconfirmed = () => { reset(); F.status = 'estimate'; statusSel.value = 'estimate'; draw(); node.scrollIntoView({ block: 'start' }); };
  return { node, showUnconfirmed };
}

function viewAccounting(params) {
  const d = state.data; if (!d) return needsSetup();
  const period = ACC_PERIODS.some(([k]) => k === params.get('period')) ? params.get('period') : 'this-year';
  state.accF ||= { kind: '', category: '', product: '', status: '', q: '' };
  const select = el('select', { id: 'acc-period' }, ACC_PERIODS.map(([k, t]) => el('option', { value: k, selected: k === period }, t)));
  const range = el('span', { class: 'muted small' });
  const body = el('div', {}, el('p', { class: 'muted pad', role: 'status' }, 'Reading the accounts…'));
  $('view').setAttribute('aria-busy', 'true');
  const now = today();
  const setPeriod = k => { select.value = k; replaceHash(`#accounting?period=${k}`); show(); };
  select.addEventListener('change', () => setPeriod(select.value));
  const draw = v => {
    $('view').removeAttribute('aria-busy');
    if (v.notSetUp) { range.textContent = ''; body.replaceChildren(el('div', { class: 'card notice' }, el('p', {}, NOT_SET_UP))); return; }
    const { from, to } = periodRange(select.value, now);
    const inPeriod = v.entries.filter(e => (!from || e.date >= from) && (!to || e.date <= to));
    const dates = v.entries.map(e => e.date).sort();
    range.textContent = from ? rangeText(from, to) : dates.length ? rangeText(dates[0], dates.at(-1) > now ? dates.at(-1) : now) : '';
    const current = currentPlans(v.periods, now);
    const s = summariseMoney(v.entries, { from, to, today: now, plans: current });
    const unconfirmed = v.entries.filter(e => e.status === 'estimate');
    let entries = null;
    const banners = [];
    if (v.wrongHeader) {
      banners.push(el('div', { class: 'item blocks', role: 'alert' }, el('div', { class: 'what' }, "The accounts file's columns are not the expected ones. The finance agent can fix it."),
        el('div', { class: 'row' }, el('button', { class: 'ghost small', type: 'button', onclick: () => financeAskDialog('Ask the finance agent', '/finance record: the columns of company/finance/ledger.csv are not the expected ones; please fix the header') }, 'Ask the finance agent…'))));
    } else if (v.problems.length) {
      const n = v.problems.length;
      banners.push(el('div', { class: 'item blocks', role: 'alert' }, el('div', { class: 'what' },
        `${n} ${n === 1 ? 'line in the accounts could not be read and is' : 'lines in the accounts could not be read and are'} left out of the totals:`,
        el('ul', { class: 'errs small' }, v.problems.slice(0, 20).map(p => el('li', {}, `Line ${p.line}: ${p.reason}`))),
        el('a', { href: ghBlob('main', `${FIN}ledger.csv`), target: '_blank', rel: 'noopener' }, 'Open the file on GitHub'))));
    }
    if (unconfirmed.length) {
      banners.push(el('div', { class: 'item late' }, el('div', { class: 'what' },
        `The finance agent recorded ${unconfirmed.length} ${unconfirmed.length === 1 ? 'cost' : 'costs'} it knows about. Check each against your bank or card statement, then confirm it, or say what's wrong.`),
        el('div', { class: 'row' }, el('button', { class: 'small', type: 'button', onclick: () => entries?.showUnconfirmed() }, 'Show them'))));
    }
    const footer = el('footer', { class: 'accfoot' },
      el('p', { class: 'muted small' }, "A management view for you. Not your official bookkeeping: once the company is registered, a registered bookkeeping system is required by law (see the tax advisor's notes)."),
      el('p', { class: 'muted small' }, 'The files: ', ...[['ledger', 'ledger.csv'], ['plans', 'subscriptions.csv'], ['types', 'categories.json'], ['tax rules', 'tax-rules.json']]
        .flatMap(([t, f], i) => [i ? ' · ' : '', el('a', { href: ghBlob('main', FIN + f), target: '_blank', rel: 'noopener' }, t)])));
    if (!v.entries.length) {
      body.replaceChildren(...banners,
        el('div', { class: 'card notice' }, el('h3', {}, 'No money in or out recorded yet.'),
          el('p', {}, 'Add your first cost, for example your Claude subscription, or ask the finance agent to record the costs it already knows.'),
          el('div', { class: 'row' }, el('button', { type: 'button', onclick: addEntryDialog }, 'Add an entry'),
            el('button', { class: 'ghost', type: 'button', onclick: () => financeAskDialog('Ask the finance agent', '/finance record: record the costs you already know (subscriptions, plan changes, hosting)') }, 'Ask the finance agent to record known costs'))),
        el('div', { class: 'duo2' }, plansSection(v, now), taxSection(v, now)), footer);
      return;
    }
    const r = s.result, loss = r < 0;
    const fromPlans = s.recurring.items.filter(i => i.fromPlans);
    entries = entriesSection(v, inPeriod, setPeriod);
    const tiles = el('div', { class: 'tiles five' },
      accTile('Money in', formatDkk(s.income, { tile: true }), 'From sales and other income'),
      accTile('Money out', formatDkk(s.expenses, { tile: true }), 'Everything the company paid'),
      accTile(loss ? 'Loss' : 'Profit', `${r > 0 ? '+' : ''}${formatDkk(r, { tile: true })}`, 'Money in minus money out', { edge: 'edge-line', valueClass: loss ? 'bad' : 'ok' }),
      accTile('Each month', aboutDkk(s.recurring.perMonth), 'Costs that repeat, per month (yearly ones ÷ 12)',
        { sub: s.recurring.items.length ? recurringSub(fromPlans.length, s.recurring.items.length - fromPlans.length) : null }),
      s.unconfirmed.count
        ? accTile('To confirm', `${s.unconfirmed.count} · ${formatDkk(s.unconfirmed.amount, { tile: true })}`, 'Recorded by the finance agent. Check them.',
          { edge: 'edge-warn', href: '#acc-entries', onclick: ev => { ev.preventDefault(); entries.showUnconfirmed(); } })
        : accTile('To confirm', 'All confirmed', 'Every entry in this period is checked.', { edge: 'edge-ok' }));
    body.replaceChildren(...banners, tiles,
      el('div', { class: 'duo3' }, el('section', { class: 'section accmonths' }, el('h2', {}, 'Month by month'), monthChart(s)), whereSection(s)),
      el('div', { class: 'duo2' }, plansSection(v, now), taxSection(v, now)),
      entries.node, footer);
    if (state.accNew) {
      const tr = body.querySelector(`tr[data-id="${state.accNew}"]`);
      if (tr) requestAnimationFrame(() => { tr.focus({ preventScroll: false }); });
    }
  };
  const show = () => loadAccounting().then(draw, e => {
    $('view').removeAttribute('aria-busy');
    body.replaceChildren(el('p', { class: 'muted' }, `The accounts could not be read. Press Refresh. (${errText(e)})`));
  });
  show();
  return el('div', { class: 'accounting' },
    el('h1', {}, 'Accounting'),
    el('p', { class: 'muted lead' }, 'Money in and out of the company, your plans, and a rough look at tax. A view for you, not your official bookkeeping.'),
    el('div', { class: 'row filters accactions' }, labelled('Period', select), range,
      el('button', { type: 'button', class: 'addbtn', onclick: addEntryDialog }, 'Add an entry'),
      el('button', { type: 'button', class: 'ghost', onclick: askFinance }, 'Ask the finance agent…')),
    body);
}

// ACC-5-17: the Overview's Money card, read in the background after the Overview has drawn.
function moneyCard() {
  const lines = el('div', { class: 'stack', style: 'gap:6px' }, el('p', { class: 'muted small' }, 'Reading the accounts…'));
  const card = el('div', { class: 'card perf money' }, el('div', { class: 'spread' }, el('h2', {}, 'Money'), el('a', { href: '#accounting?period=this-year' }, 'See accounting')), lines);
  setTimeout(() => loadAccounting().then(v => {
    if (v.notSetUp) { lines.replaceChildren(el('p', { class: 'muted small' }, 'Accounting is not set up yet.')); return; }
    if (!v.entries.length) { lines.replaceChildren(el('p', { class: 'muted small' }, 'Nothing recorded yet.'), el('p', {}, el('a', { href: '#accounting' }, 'Add your first cost'))); return; }
    const now = today(), y = now.slice(0, 4);
    const s = summariseMoney(v.entries, { from: `${y}-01-01`, to: now, today: now, plans: currentPlans(v.periods, now) });
    const n = v.entries.filter(e => e.status === 'estimate').length;
    lines.replaceChildren(
      el('p', {}, el('b', { class: s.result < 0 ? 'bad' : '' }, `${s.result < 0 ? 'Loss' : 'Profit'} this year: ${formatDkk(Math.abs(s.result), { tile: true })}`)),
      el('p', {}, el('b', {}, aboutDkk(s.recurring.perMonth)), ' a month in repeating costs'),
      n ? el('p', { class: 'warntext' }, `${n} ${n === 1 ? 'entry' : 'entries'} to confirm`) : null);
  }, () => lines.replaceChildren(el('p', { class: 'muted small' }, 'Could not read the accounts. Open Accounting to try again.'))), 0);
  return card;
}

// ---------- Plan: when the apps will be ready, and where the Actions minutes go ----------
// company/plan.json on main, written by the project manager. Read once per load of the company, like the accounts.
const PLAN_PATH = 'company/plan.json';
const GATE_NAME = { preview: 'First preview', G3: 'G3', alpha: 'Internal alpha', G4: 'G4', G5: 'G5' };
const SCENARIO_NAME = { fast: 'Fast track', current: 'Current process' };
const KIND_NAME = { build: 'Build', harden: 'Harden', gate: 'Gate', alpha: 'Alpha', testing: 'Testing', launch: 'Launch', preview: 'Early version', done: 'Done' };
const scenarioName = s => SCENARIO_NAME[s] || s;
const minutesText = n => `${Math.round(n).toLocaleString('en-US')} min`;
const usdText = n => `$${n.toFixed(2)}`;

async function readPlan(gh) {
  let file;
  try { file = await gh.file(PLAN_PATH); } catch (e) { if (e.status === 404) return { missing: true }; throw e; }
  try { return { plan: parsePlan(file.text) }; } catch (e) { return { problem: e.message }; }
}
function loadPlan() {
  const d = state.data;
  if (state.plan?.data === d) return state.plan.promise;
  const promise = readPlan(state.gh);
  state.plan = { data: d, promise, value: null };
  const mine = state.plan;
  promise.then(v => { mine.value = v; }, () => { if (state.plan === mine) state.plan = null; }); // a failed read is tried again
  return promise;
}

// AM: the Actions minutes actually used, read once per load of the company (Refresh reads them again), by the Plan and
// the Overview. GitHub API calls only: reading them costs no Actions minutes.
function loadMinutes() {
  const d = state.data;
  if (state.minutes?.data === d) return state.minutes.promise;
  let storage = null;
  try { storage = window.localStorage; } catch { /* private mode: runs are counted each time */ }
  const promise = minutesUsed(state.gh, { today: new Date(), storage });
  state.minutes = { data: d, promise, value: null, error: null };
  const mine = state.minutes;
  promise.then(v => { mine.value = v; }, e => { mine.error = e; if (state.minutes === mine) state.minutes = null; }); // tried again next time
  return promise;
}
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = ym => MONTH_FULL[Number(ym.slice(5, 7)) - 1];
const countText = n => Math.round(n).toLocaleString('en-US');
// The pace of this month against the included minutes and the target, from usageSummary.
function usagePill(sum) {
  return sum.over ? el('span', { class: 'pill bad' }, 'On pace to go over the included minutes')
    : sum.near ? el('span', { class: 'pill warn' }, 'On pace to go over the target') : null;
}
const SOURCE_TEXT = {
  billing: 'From GitHub billing.',
  record: 'From the team\'s monthly record.',
  runs: 'Counted from this repository\'s runs this month (each job rounded up to a minute, as GitHub bills); may differ slightly from GitHub\'s billing page. ' +
    'The included minutes are shared by all your private repositories; minutes used by other repositories are not counted here.'
};
const PLAN_READ_HELP = 'For GitHub\'s exact figure, give your token the account permission Plan: read (GitHub → Settings → Developer settings → ' +
  'Fine-grained tokens → your token → Account permissions). Until then the app counts the minutes from the runs.';
function appName(slug, plan) {
  if (slug === 'company') return 'Company (shared checks)';
  return plan?.apps?.find(a => a.slug === slug)?.name || state.data?.products?.find(p => p.slug === slug)?.name || slug;
}
// AM-3: "Used in January: 312 of 3,000 minutes (10%) · 2,688 left · on pace for about 967 by 31 January", where the
// figure comes from, the cost with billing, and the minutes per app.
function usedBlock(u, b, plan) {
  const now = new Date(), sum = usageSummary({ used: u.used, included: b.included_minutes, target: b.target_minutes, today: now });
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const name = monthName(u.month);
  const left = sum.left >= 0 ? `${countText(sum.left)} left` : `${countText(-sum.left)} over the included minutes`;
  const bits = [
    el('p', { class: 'usedline' }, el('b', {}, `Used in ${name}: ${countText(u.used)} of ${countText(b.included_minutes)} minutes (${Math.round(sum.pct)}%)`),
      ` · ${left}`, sum.early ? '' : ` · on pace for about ${countText(sum.projected)} by ${days} ${name}`, usagePill(sum) ? ' ' : null, usagePill(sum)),
    el('p', { class: 'muted small' }, SOURCE_TEXT[u.source] || '')
  ];
  if (u.billing) {
    const covered = u.billing.net < 0.005 ? ', covered by your plan' : u.billing.discount >= 0.005 ? `, ${usdText(u.billing.discount)} covered by your plan` : '';
    bits.push(el('p', { class: 'small' }, `Cost this month: ${usdText(u.billing.net)} (gross ${usdText(u.billing.gross)}${covered})`));
  }
  if (u.billingRefused) bits.push(el('p', { class: 'muted small' }, PLAN_READ_HELP));
  if (u.inProgress) bits.push(el('p', { class: 'muted small' }, u.inProgress === 1 ? '1 run is still in progress and is not counted yet.' : `${u.inProgress} runs are still in progress and are not counted yet.`));
  if (u.truncated) bits.push(el('p', { class: 'warntext small' }, 'This month has more than 1,000 runs: only the newest 1,000 are counted, so the real figure is higher.'));
  if (u.recordBad) bits.push(el('p', { class: 'warntext small' }, `${u.recordBad === 1 ? '1 line' : `${u.recordBad} lines`} of the team's record could not be read and ${u.recordBad === 1 ? 'was' : 'were'} skipped.`));
  const apps = Object.entries(u.byApp || {}).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  if (apps.length) bits.push(el('div', { class: 'usedapps' }, el('h3', {}, `Per app in ${name}`),
    table(['App', 'Minutes'], apps.map(([slug, n]) => el('tr', {}, el('th', { scope: 'row' }, appName(slug, plan)), el('td', { class: 'ev-min' }, countText(n)))))));
  return el('div', { class: 'usedbox' }, bits);
}

// "3 Feb", with the year when it is not this year.
function shortDay(iso, withYear = iso.slice(0, 4) !== today().slice(0, 4)) {
  const [y, m, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}
// "~3 Feb (27 Jan–10 Feb)"
function estimateText(m) {
  const range = m.earliest && m.latest ? ` (${shortDay(m.earliest, false)}–${shortDay(m.latest, false)})` : '';
  return `~${shortDay(m.date)}${range}`;
}

function milestonesSection(plan, shown) {
  const rows = milestoneTable(plan).map(r => el('tr', {}, el('th', { scope: 'row' }, r.app), el('td', {}, GATE_NAME[r.gate]),
    shown.map(s => el('td', {}, r[s] ? estimateText(r[s]) : '—'))));
  return el('section', { class: 'section' }, el('h2', {}, 'Milestones'),
    el('p', { class: 'muted small' }, 'First preview: the first time you can see and try the app. G3: internal release. Internal alpha: an early version for you to try. G4: external testing. G5: launch. The range is the earliest and latest likely date.'),
    rows.length ? table(['App', 'Milestone', ...shown.map(scenarioName)], rows) : el('p', { class: 'muted' }, 'No milestones in the plan.'));
}

// The Gantt chart: a lane per app, a bar per task, gates as diamonds. Drawn with the DOM; it scrolls sideways on phones.
function ganttSection(plan, scenario) {
  const g = ganttRows(plan, scenario);
  const drops = dropList(plan, scenario, today());
  const head = [el('h2', {}, 'When the work happens')];
  if (!g.from) return el('section', { class: 'section' }, ...head, el('p', { class: 'muted' }, 'No tasks in this scenario.'));
  const marks = [...g.rows.flatMap(r => r.milestones).flatMap(m => [m.date, m.earliest, m.latest]), ...drops.filter(x => g.rows.some(r => r.slug === x.slug)).map(x => x.date)]
    .filter(Boolean).map(dayNumber);
  const startD = Math.min(dayNumber(g.from), ...marks), endD = Math.max(dayNumber(g.to), ...marks);
  // Whole months, so the grid starts and ends on a month line.
  const first = dayNumber(`${dateOfDay(startD).slice(0, 8)}01`);
  const endMonth = new Date(endD * 86400000), last = Date.UTC(endMonth.getUTCFullYear(), endMonth.getUTCMonth() + 1, 0) / 86400000;
  const total = last - first + 1;
  const at = day => `${((day - first) / total) * 100}%`;
  const span = days => `${(days / total) * 100}%`;
  const months = [];
  for (let d = first; d <= last;) {
    const dt = new Date(d * 86400000);
    months.push({ day: d, label: `${MONTHS[dt.getUTCMonth()]}${dt.getUTCMonth() === 0 || d === first ? ` ${dt.getUTCFullYear()}` : ''}` });
    d = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) / 86400000;
  }
  const now = dayNumber(today());
  const grid = el('div', { class: 'ggrid' }, months.map(m => el('span', { class: 'gmonth', style: `left:${at(m.day)}` })),
    now >= first && now <= last ? el('span', { class: 'gtoday', style: `left:${at(now)}` }, el('span', {}, 'Today')) : null);
  const axis = el('div', { class: 'gaxis' }, months.map(m => el('span', { style: `left:${at(m.day)}` }, m.label)));
  const lanes = g.rows.map(r => el('div', { class: 'glane' },
    el('div', { class: 'ghead' }, el('b', {}, r.name),
      r.milestones.flatMap(m => {
        const day = dayNumber(m.date), tip = `${r.name} ${GATE_NAME[m.gate]}: ${estimateText(m)}`;
        return [m.earliest && m.latest ? el('span', { class: 'grange', style: `left:${at(dayNumber(m.earliest))};width:${span(dayNumber(m.latest) - dayNumber(m.earliest) + 1)}`, title: tip }) : null,
          el('span', { class: 'gdiamond', style: `left:${at(day + 0.5)}`, title: tip }, el('span', {}, m.gate === 'preview' ? 'Preview' : m.gate))];
      }),
      // PL-3: the test drops, the moments worth installing a new version.
      drops.filter(x => x.slug === r.slug).map(x => el('span', { class: `gdrop${x.next ? ' next' : ''}`, style: `left:${at(dayNumber(x.date) + 0.5)}`,
        title: `${r.name} ${x.name}: ~${shortDay(x.date)}${x.features.length ? ` · ${x.features.join(', ')}` : ''}` }))),
    r.tasks.map(t => {
      const day = dayNumber(t.start), left = (day - first) / total, right = (day - first + t.days) / total;
      const tip = `${t.label}: ${rangeText(t.start, t.end)}${t.minutes ? ` · ${minutesText(t.minutes)} of Actions` : ''}`;
      const text = [t.label.toLowerCase() === KIND_NAME[t.kind].toLowerCase() ? t.label : `${KIND_NAME[t.kind]} · ${t.label}`, t.minutes > 0 ? el('span', { class: 'gmin' }, ` ⏱ ${minutesText(t.minutes)}`) : null];
      return el('div', { class: 'gtask' },
        el('span', { class: `gbar k-${t.kind}`, style: `left:${at(day)};width:${span(t.days)}`, title: tip }),
        el('span', { class: 'glabel', style: left > 0.55 ? `right:${(1 - right) * 100}%;text-align:right` : `left:${left * 100}%`, title: tip }, text));
    })));
  const chart = el('div', { class: 'gantt', style: `--days:${total}`, 'aria-hidden': 'true' }, axis, el('div', { class: 'gbody' }, grid, lanes));
  const scroller = el('div', { class: 'ganttwrap' }, chart);
  const kinds = [...new Set(g.rows.flatMap(r => r.tasks.map(t => t.kind)))];
  const legend = el('div', { class: 'legend small' }, kinds.map(k => el('span', {}, el('span', { class: `swatch k-${k}` }), ` ${KIND_NAME[k]}`)),
    el('span', {}, el('span', { class: 'swatch gdia' }), ' Milestone (shaded: likely range)'),
    drops.length ? el('span', {}, el('span', { class: 'swatch gdropsw' }), ' Test drop (to install)') : null, el('span', {}, '⏱ Actions minutes'));
  const rows = g.rows.flatMap(r => r.tasks.map(t => el('tr', {}, el('th', { scope: 'row' }, r.name), el('td', {}, t.label), el('td', {}, KIND_NAME[t.kind]),
    el('td', {}, rangeText(t.start, t.end)), el('td', {}, t.days === 1 ? '1 day' : `${t.days} days`), el('td', {}, t.minutes ? minutesText(t.minutes) : '—'))));
  return el('section', { class: 'section' }, ...head,
    el('figure', { class: 'chart' }, legend, scroller, el('p', { class: 'muted small swipehint' }, 'Swipe to see later months'),
      el('figcaption', { class: 'small' }, `${scenarioName(scenario)}: ${rangeText(g.from, g.to)}.`)),
    el('details', {}, el('summary', {}, 'The tasks'), table(['App', 'Task', 'Kind', 'Dates', 'Length', 'Actions minutes'], rows)));
}

// PL-3: when each app can first be seen, and the drops worth installing to try a few features at a time.
function installSection(plan, scenario) {
  const now = today();
  const drops = dropList(plan, scenario, now);
  const apps = [...new Map(plan.apps.filter(a => (a.scenario || 'current') === scenario || (a.drops || []).some(x => x.scenario === scenario)
    || (a.milestones || []).some(m => m.gate === 'preview' && m.scenario === scenario)).map(a => [a.slug, a.name || a.slug])).entries()];
  const preview = slug => milestoneTable(plan).find(r => r.slug === slug && r.gate === 'preview')?.[scenario] || null;
  const cards = apps.map(([slug, name]) => {
    const mine = drops.filter(x => x.slug === slug), first = preview(slug);
    if (!mine.length && !first) return null;
    return el('div', { class: 'card installcard' },
      el('h3', {}, name),
      el('p', {}, el('b', {}, 'First preview: '), first ? `${estimateText(first)}${first.date < now ? ' (already out)' : ''}` : 'not estimated yet'),
      mine.length ? el('ol', { class: 'drops' }, mine.map(x => el('li', { class: `drop${x.next ? ' next' : ''}${x.date < now ? ' past' : ''}` },
        el('div', {}, el('b', {}, `${x.name} — ~${shortDay(x.date)}`), x.next ? el('span', { class: 'pill acc' }, 'Next to install') : null,
          x.date < now ? el('span', { class: 'pill quiet' }, 'Out') : null),
        x.features.length ? el('p', { class: 'small' }, `What's new: ${x.features.join(', ')}.`) : null,
        x.what_to_test.length ? el('p', { class: 'small' }, `Try: ${x.what_to_test.join('; ')}.`) : null,
        x.minutes ? el('p', { class: 'muted small' }, `⏱ about ${minutesText(x.minutes)} of Actions`) : null)))
        : el('p', { class: 'muted small' }, 'No test drops planned yet.'));
  }).filter(Boolean);
  return el('section', { class: 'section' }, el('h2', {}, 'When to install'),
    el('p', { class: 'muted small' }, 'Install the app when it is first ready to see, then again at each drop: a few features at a time, so you test small groups instead of everything at once.'),
    cards.length ? el('div', { class: 'installs' }, cards) : el('p', { class: 'muted' }, 'The plan has no first preview or test drops for this scenario yet.'));
}

// Actions minutes per month: the plan's estimates against the included minutes and the target, and beside each the
// minutes actually used (AM-3). used: { value } once read, { error } when it failed, {} while reading. Without a plan
// (plan null), the used minutes alone.
function minutesSection(plan, scenario, used = {}) {
  const months = plan ? monthTotals(plan, scenario) : [], b = budgetOf(plan || {}), u = used.value || null;
  const head = [el('h2', {}, 'GitHub Actions minutes per month'),
    el('p', { class: 'muted small' }, `Your plan includes ${minutesText(b.included_minutes)} a month; the target is ${minutesText(b.target_minutes)}, to keep a margin. ` +
      `Minutes over the included ones are priced at $${PRICE_PER_MINUTE} a minute (an assumption: Linux runners). Your limit is $${b.monthly_usd_limit} a month.`),
    u ? usedBlock(u, b, plan)
      : used.error ? el('p', { class: 'warntext small', role: 'alert' }, `The minutes used could not be read: ${errText(used.error)} Press Refresh to try again.`)
        : el('p', { class: 'muted small', role: 'status' }, 'Reading the minutes used…')];
  const usedMonths = u ? u.months : {};
  const cols = [...new Set([...months.map(m => m.month), ...Object.keys(usedMonths)])].sort();
  if (!cols.length) return el('section', { class: 'section' }, ...head, el('p', { class: 'muted' }, plan ? 'No minutes estimated in this scenario.' : 'No minutes used yet.'));
  const byMonth = new Map(months.map(m => [m.month, m]));
  const max = Math.max(b.included_minutes * 1.15, ...months.map(m => m.total), ...Object.values(usedMonths));
  const pctOf = v => `${(v / max) * 100}%`;
  const plot = el('div', { class: 'minplot', 'aria-hidden': 'true' },
    el('span', { class: 'mline included', style: `bottom:${pctOf(b.included_minutes)}` }, el('span', {}, `${b.included_minutes.toLocaleString('en-US')} included`)),
    el('span', { class: 'mline target', style: `bottom:${pctOf(b.target_minutes)}` }, el('span', {}, `${b.target_minutes.toLocaleString('en-US')} target`)),
    cols.map(month => {
      const m = byMonth.get(month), spent = usedMonths[month];
      const est = m ? el('span', { class: `minbar${m.over ? ' over' : m.near ? ' near' : ''}`, style: `height:${pctOf(m.total)}`, title: `${monthText(month)}: ${minutesText(m.total)} estimated` },
        el('span', { class: 'minval' }, m.total.toLocaleString('en-US'))) : null;
      const bar = spent !== undefined ? el('span', { class: 'minbar used', style: `height:${pctOf(spent)}`, title: `${monthText(month)}: ${minutesText(spent)} used` },
        m ? null : el('span', { class: 'minval' }, countText(spent))) : null;
      return el('div', { class: `mincol${est && bar ? ' both' : ''}` }, el('div', { class: 'minbars' }, est, bar),
        el('span', { class: 'minlabel' }, `${MONTHS[Number(month.slice(5, 7)) - 1]}${month.slice(5, 7) === '01' ? ` ${month.slice(2, 4)}` : ''}`));
    }));
  const over = months.filter(m => m.over).length, near = months.filter(m => m.near && !m.over).length;
  const caption = !months.length ? 'The minutes used per month.' : over ? `${over} ${over === 1 ? 'month goes' : 'months go'} over the included minutes.`
    : near ? `${near} ${near === 1 ? 'month goes' : 'months go'} over the target, but stays within the included minutes.` : 'Every month stays within the target.';
  const names = Object.fromEntries((plan?.apps || []).map(a => [a.slug, a.name || a.slug]));
  const details = months.map(m => {
    const extra = extraUsd(m.total, b.included_minutes);
    const pill = m.over ? el('span', { class: 'pill bad' }, `Over the included minutes · ≈ ${usdText(extra)} if paid`)
      : m.near ? el('span', { class: 'pill warn' }, 'Over the target') : el('span', { class: 'pill ok' }, 'Within the target');
    const events = m.events.map(e => el('tr', {}, el('td', { class: 'ev-date' }, shortDay(e.date)), el('td', { class: 'ev-app' }, names[e.app] || e.app || '—'),
      el('td', { class: 'ev-what' }, e.what || ''), el('td', { class: 'ev-min' }, minutesText(e.minutes))));
    const spent = usedMonths[m.month];
    return el('div', { class: `card minmonth${m.over ? ' over' : m.near ? ' near' : ''}` },
      el('div', { class: 'spread' }, el('h3', {}, monthText(m.month)), el('b', { class: 'nums' }, minutesText(m.total))), el('div', {}, pill),
      spent !== undefined ? el('p', { class: 'small' }, `Used: ${minutesText(spent)}${u && m.month === u.month ? ' so far' : ''}`) : null,
      m.mismatch ? el('p', { class: 'warntext small' }, `The file says ${minutesText(m.fileTotal)}; its events add up to ${minutesText(m.total)}, which is shown.`) : null,
      events.length ? el('div', { class: 'evtable' }, table(['Date', 'App', 'What', 'Minutes'], events)) : el('p', { class: 'muted small' }, 'No events listed for this month.'));
  });
  const legend = el('div', { class: 'legend small' },
    months.length ? [el('span', {}, el('span', { class: 'swatch minbar' }), ' Within the target'), el('span', {}, el('span', { class: 'swatch minbar near' }), ' Over the target'),
      el('span', {}, el('span', { class: 'swatch minbar over' }), ' Over the included minutes')] : null,
    u ? el('span', {}, el('span', { class: 'swatch minbar used' }), ' ', el('span', {}, 'Used')) : null);
  return el('section', { class: 'section' }, ...head,
    el('figure', { class: 'chart' }, legend, el('div', { class: 'plotwrap' }, plot), el('figcaption', { class: 'small' }, caption)),
    details.length ? el('div', { class: 'minmonths' }, details) : null);
}

function listSection(title, items, empty) {
  const list = (Array.isArray(items) ? items : []).map(x => (typeof x === 'string' ? x : JSON.stringify(x)));
  return el('section', { class: 'section' }, el('h2', {}, title),
    list.length ? el('ul', { class: 'planlist' }, list.map(x => el('li', {}, x))) : el('p', { class: 'muted' }, empty));
}

const PLAN_REQUEST = 'Project manager: please write company/plan.json (the Plan screen in Factory Control): when each app reaches G3, ' +
  'the internal alpha, G4 and G5, for the fast track and the current process, estimated from the delivery pace so far, and where GitHub Actions ' +
  'minutes will be used each month and about how many (3,000 included a month, target 2,700, at most $4 a month).';
async function askForPlan(button, problem) {
  const issue = await sendCommand(problem ? '[factory] Fix the plan in company/plan.json' : '[factory] Plan: estimate when the apps will be ready',
    problem ? `Project manager: company/plan.json could not be read by Factory Control: ${problem} Please fix it.` : PLAN_REQUEST, button);
  if (issue) location.hash = `#thread-${issue.number}`;
}

function viewPlan(params) {
  const d = state.data; if (!d) return needsSetup();
  const intro = el('p', { class: 'muted lead' }, 'When the apps will be ready, and where GitHub Actions minutes will be used.');
  const switcher = el('div', { class: 'chips', role: 'group', 'aria-label': 'Scenario' });
  const body = el('div', {}, el('p', { class: 'muted pad', role: 'status' }, 'Reading the plan…'));
  $('view').setAttribute('aria-busy', 'true');
  // AM-3: the minutes used are read beside the plan; their section is drawn again once they arrive.
  let used = {}, minutesEl = null, minutesArgs = [null, null];
  const minutesPart = (plan, scenario) => { minutesArgs = [plan, scenario]; minutesEl = minutesSection(plan, scenario, used); return minutesEl; };
  const usedArrived = next => {
    used = next;
    if (minutesEl?.isConnected) { const fresh = minutesSection(...minutesArgs, used); minutesEl.replaceWith(fresh); minutesEl = fresh; }
  };
  loadMinutes().then(value => usedArrived({ value }), error => usedArrived({ error }));
  const draw = v => {
    $('view').removeAttribute('aria-busy');
    if (v.missing) {
      body.replaceChildren(el('div', { class: 'card notice' }, el('p', {}, 'No plan yet. Ask the project manager for one.'),
        el('div', { class: 'row' }, el('button', { type: 'button', onclick: e => askForPlan(e.currentTarget) }, 'Ask the project manager'))), minutesPart(null, null));
      return;
    }
    if (v.problem) {
      body.replaceChildren(el('div', { class: 'card blocks', role: 'alert' }, el('h3', {}, 'The plan could not be read'), el('p', {}, v.problem),
        el('div', { class: 'row' }, el('a', { href: ghBlob('main', PLAN_PATH), target: '_blank', rel: 'noopener' }, 'Open the file on GitHub'),
          el('button', { class: 'ghost small', type: 'button', onclick: e => askForPlan(e.currentTarget, v.problem) }, 'Ask the project manager to fix it'))), minutesPart(null, null));
      return;
    }
    const plan = v.plan, all = scenarios(plan);
    let scenario = all.includes(params.get('scenario')) ? params.get('scenario') : all[0];
    intro.textContent = `Estimated ${dayText(plan.as_of)} by the project manager, from the delivery pace so far.`;
    const drawScenario = () => {
      for (const b of switcher.children) b.setAttribute('aria-pressed', String(b.dataset.scenario === scenario));
      body.replaceChildren(
        milestonesSection(plan, all.filter(s => s === 'fast' || s === 'current')),
        installSection(plan, scenario),
        ganttSection(plan, scenario),
        minutesPart(plan, scenario),
        el('div', { class: 'planlists' },
          listSection('Decisions for you', plan.decisions_for_ceo, 'Nothing to decide.'),
          listSection('Risks', plan.risks, 'No risks listed.'),
          listSection('Assumptions', plan.assumptions, 'No assumptions listed.')));
    };
    switcher.replaceChildren(...(all.length > 1 ? all.map(s => el('button', { type: 'button', 'data-scenario': s, onclick: () => {
      scenario = s; replaceHash(`#plan?scenario=${s}`); drawScenario();
    } }, scenarioName(s))) : []));
    drawScenario();
  };
  loadPlan().then(draw, e => {
    $('view').removeAttribute('aria-busy');
    body.replaceChildren(el('p', { class: 'muted' }, `The plan could not be read. Press Refresh. (${errText(e)})`), minutesPart(null, null));
  });
  return el('div', { class: 'plan' }, el('h1', {}, 'Plan'), intro, switcher, body);
}

// The Overview's one line: the next drop to install, else the next milestone, when there is a plan.
function planLine() {
  const line = el('a', { class: 'card planline', href: '#plan', hidden: true });
  setTimeout(() => loadPlan().then(v => {
    const drop = v.plan && nextDrop(v.plan, today());
    if (drop) {
      line.replaceChildren(el('b', {}, 'Next install: '), `${drop.app} ${drop.name} ~${shortDay(drop.date)} (${scenarioName(drop.scenario).toLowerCase()})`, el('span', { class: 'muted small' }, ' · See the plan'));
      line.hidden = false;
      return;
    }
    const next = v.plan && nextMilestone(v.plan, today());
    if (!next) return;
    line.replaceChildren(el('b', {}, 'Next milestone: '), `${next.app} ${GATE_NAME[next.gate]} ~${shortDay(next.date)} (${scenarioName(next.scenario).toLowerCase()})`, el('span', { class: 'muted small' }, ' · See the plan'));
    line.hidden = false;
  }, () => {}), 0);
  return line;
}

// AM-4: the Overview's line on the Actions minutes used this month, under the plan line. It opens the Plan.
function minutesLine() {
  const line = el('a', { class: 'card planline', href: '#plan', hidden: true });
  // The included minutes and the target come from the plan when there is one.
  setTimeout(() => Promise.all([loadMinutes(), loadPlan().catch(() => null)]).then(([u, v]) => {
    const b = budgetOf(v?.plan || {});
    const sum = usageSummary({ used: u.used, included: b.included_minutes, target: b.target_minutes, today: new Date() });
    const pill = usagePill(sum);
    line.replaceChildren(el('b', {}, 'Actions: '), `${countText(u.used)} of ${countText(b.included_minutes)} minutes used in ${monthName(u.month)} (${Math.round(sum.pct)}%)`,
      pill ? ' ' : null, pill, el('span', { class: 'muted small' }, ' · See the plan'));
    line.hidden = false;
  }, e => {
    line.replaceChildren(el('b', {}, 'Actions: '), `the minutes used could not be read (${errText(e)})`, el('span', { class: 'muted small' }, ' · See the plan'));
    line.hidden = false;
  }), 0);
  return line;
}

// ---------- Settings ----------
function viewSettings() {
  const c = state.cfg;
  const owner = el('input', { id: 's-owner', value: c.owner || '', placeholder: 'GitHub user or organisation' });
  const repo = el('input', { id: 's-repo', value: c.repo || 'Factory', placeholder: 'Repository' });
  const token = el('input', { id: 's-token', type: 'password', value: c.token || '', placeholder: 'github_pat_…', autocomplete: 'off' });
  const result = el('div', { class: 'stack small', id: 'setup-result' });
  return el('div', { class: 'stack' },
    el('h1', {}, 'Settings'),
    el('div', { class: 'card' },
      el('h3', {}, 'GitHub connection'),
      el('label', {}, 'Owner', owner), el('label', {}, 'Repository', repo), el('label', {}, 'Fine-grained personal access token', token),
      el('p', { class: 'muted small' }, 'The token is stored only in this browser on this device. Anyone with access to this device and browser profile can use it.'),
      el('div', { class: 'row end' },
        c.token ? el('button', { class: 'ghost', type: 'button', onclick: () => { saveCfg({}); connect(); state.data = null; toast('Token removed from this device.'); route(); } }, 'Forget token') : null,
        el('button', { type: 'button', onclick: async e => {
          const fields = { owner: owner.value.trim(), repo: repo.value.trim(), token: token.value.trim() };
          const problem = connectionProblem(fields);
          if (problem) { toast(problem, true); return; }
          saveCfg(fields); connect();
          const ok = await busy(e.currentTarget, async () => { const me = await state.gh.me(); saveCfg({ ...state.cfg, login: me.login }); return true; });
          if (ok) { toast(`Connected to ${state.cfg.owner}/${state.cfg.repo} as ${state.cfg.login}.`); await refresh(true); checkSetup($('setup-result')); }
        } }, 'Save and test'))),
    el('div', { class: 'card' }, el('h3', {}, 'Setup check'), result,
      el('div', { class: 'row' }, el('button', { class: 'ghost small', type: 'button', onclick: () => checkSetup(result) }, 'Run the check'))),
    setupGuide());
}

async function checkSetup(out) {
  if (!state.gh) { out.replaceChildren(el('p', {}, connectionProblem(state.cfg) || 'Press Save and test first.')); return; }
  const line = (ok, text) => el('p', {}, ok ? '✓ ' : '✗ ', text);
  const rows = [];
  try {
    const info = await state.gh.repoInfo();
    rows.push(line(true, `Repository ${info.full_name} (${info.private ? 'private' : 'public'}).`));
    rows.push(line(info.permissions?.push, info.permissions?.push ? 'The token can write to it.' : 'The token cannot write: give it Contents, Issues and Pull requests write access.'));
    if (!info.private) rows.push(line(false, 'The repository is public: your plans are visible to anyone. Consider making it private.'));
    const tree = await state.gh.tree(info.default_branch);
    const has = p => tree.tree.some(t => t.path === p);
    rows.push(line(has('company/org.json'), has('company/org.json') ? 'Factory company files found.' : 'company/org.json is missing: is this the Factory repository?'));
    rows.push(line(has('.github/workflows/factory-command.yml'), has('.github/workflows/factory-command.yml') ? 'Command workflow installed.' : 'The factory-command workflow is not on the default branch yet.'));
    const runs = await state.gh.runs().catch(() => null);
    rows.push(line(!!runs, runs ? 'GitHub Actions results are readable.' : 'Can’t read Actions results (optional: give the token Actions read access).'));
    rows.push(el('p', { class: 'muted' }, 'Can’t be checked from here: the CLAUDE_CODE_OAUTH_TOKEN secret and the Claude GitHub app (steps 4 and 5 below).'));
  } catch (e) { rows.push(line(false, errText(e))); }
  out.replaceChildren(...rows);
}

function setupGuide() {
  const s = (title, ...body) => el('li', {}, el('b', {}, title), ' ', ...body);
  return el('div', { class: 'card' },
    el('h3', {}, 'One-time setup'),
    el('ol', { class: 'steps' },
      s('Install this app.', 'On Android: open this page in Chrome → menu → "Install app" (or "Add to Home screen"). On Windows or Mac: the install icon in Chrome’s or Edge’s address bar.'),
      s('Make Factory private (recommended).', 'GitHub → Factory → Settings → General → Danger Zone → Change visibility.'),
      s('Create a GitHub token.', 'GitHub → Settings → Developer settings → Fine-grained tokens → Generate. Repository access: only Factory. Permissions: Contents, Issues and Pull requests: Read and write; Actions: Read. Choose an expiry, then paste it above.'),
      s('Connect Claude (free with Pro).', 'On your computer, install Claude Code and run ', el('code', {}, 'claude setup-token'), '. In GitHub → Factory → Settings → Secrets and variables → Actions, add a secret named ', el('code', {}, 'CLAUDE_CODE_OAUTH_TOKEN'), ' with that value.'),
      s('Install the Claude GitHub app on Factory.', el('a', { href: 'https://github.com/apps/claude', target: '_blank', rel: 'noopener' }, 'github.com/apps/claude'), ' → Install → only the Factory repository.'),
      s('Send a test command.', 'Team → "Company status report" → Send. A reply should appear in a few minutes.')),
    el('p', { class: 'muted small' }, 'Commands use your Claude Pro usage limits and GitHub Actions minutes (2,000 a month free for private repositories).'));
}

// ---------- Workflows ----------
const workflowById = id => state.wf?.workflows.find(w => w.id === id);
const roleName = (who, agents) => (who === 'ceo' ? 'CEO' : who === 'chief' ? 'Chief of Staff' : agents[who]?.title || who);

function selectWorkflow(id) {
  state.wfSel = id; route();
  requestAnimationFrame(() => document.getElementById('wf-panel')?.scrollIntoView({ block: 'start' }));
}

function wfChanged() {
  state.wfDirty = true;
  state.wfErrors = validateWorkflows(state.wf, state.data.rules, state.data.org);
  route();
}

function viewWorkflows() {
  const d = state.data; if (!d) return needsSetup();
  if (!state.wf || !d.rules) {
    return el('div', { class: 'stack' }, el('h1', {}, 'Workflows'),
      el('p', { class: 'muted' }, 'This Factory has no company/workflows.json yet. Merge the pull request that adds workflows, then press Refresh.'));
  }
  const wfs = state.wf.workflows;
  if (!wfs.some(w => w.id === state.wfSel)) state.wfSel = wfs[0]?.id;
  const w = workflowById(state.wfSel);
  return el('div', {},
    el('div', { class: 'spread' }, el('h1', {}, 'Workflows'),
      el('div', { class: 'row' },
        el('button', { class: 'ghost', type: 'button', onclick: () => askClaudeDialog({ heading: 'Ask Claude to change how the company works', examples: ASK_EXAMPLES.workflows, dirty: state.wfDirty }) }, 'Ask Claude'),
        state.wfEdit ? el('button', { class: 'ghost', type: 'button', onclick: newWorkflowDialog }, 'New workflow') : null,
        el('button', { class: state.wfEdit ? '' : 'ghost', type: 'button', 'aria-pressed': String(state.wfEdit),
          onclick: () => { state.wfEdit = !state.wfEdit; route(); } }, state.wfEdit ? 'Done editing' : 'Edit workflows'))),
    el('p', { class: 'muted', style: 'margin:8px 0 0;max-width:72ch' }, 'Who does what, in which order and when. The Chief of Staff follows these workflows; you can change them here, or describe a change to Claude (Ask Claude), who also updates the instructions behind it. Rules that protect the company (gates, tests before code, at most 3 rounds) are checked before you save.'),
    el('section', { class: 'section' }, el('h2', {}, 'How the company works'), architecture(d)),
    el('section', { class: 'section', id: 'wf-panel' }, el('h2', {}, 'Workflows'), workflowGuide(), workflowPicker(wfs), w ? workflowPanel(w) : null),
    el('section', { class: 'section' }, el('h2', {}, 'Who works with whom'), whoWorksWithWhom()),
    unsavedWorkflowsBar());
}

function workflowGuide() {
  return el('details', { class: 'card guide' },
    el('summary', {}, el('b', {}, 'How to read and change a workflow')),
    el('div', { class: 'stack small', style: 'margin-top:12px' },
      el('p', {}, 'A workflow is a list of steps, done from top to bottom. Each row is one step; the coloured columns show who takes part. Under each step, a sentence says in plain words what happens.'),
      el('ul', { class: 'plain' },
        Object.entries(KIND_LABELS).map(([k, l]) => el('li', {}, el('span', { class: `chip k-${k}` }, l), ' ', KIND_HELP[k]))),
      el('ul', {},
        el('li', {}, el('b', {}, 'Only if'), ': the step happens only when its condition holds, for example “the product handles personal data”.'),
        el('li', {}, el('b', {}, 'At the same time'), ': team members in one step can work in parallel, and a step can start together with the one before it.'),
        el('li', {}, el('b', {}, 'Needs and produces'), ': the documents a step reads and writes. The product pages use them to show what each department needs and delivers.'),
        el('li', {}, el('b', {}, 'Go back and try again'), ': a step can send the work back to an earlier step, for example when a review asks for changes, at most a set number of times.'),
        el('li', {}, el('b', {}, 'required'), ': a step that protects the company (gates, tests before code, reviews). You can rename and describe it, but not remove it.')),
      el('p', {}, 'To change one: press “Edit workflows”, then Edit, ↑ ↓, “+ Step after” or Delete on a step, and Save. Or describe the change in words with “Ask Claude”.')));
}

function architecture(d) {
  const agents = Object.values(agentsOf(d.org)), active = agents.filter(a => a.active).length;
  const depts = d.org.departments.filter(x => x.id !== 'executive');
  const open = d.commands.filter(i => i.state === 'open').length;
  const box = (title, sub, extra) => el('div', { class: 'abox' }, el('b', {}, title), el('span', { class: 'muted small' }, sub), extra || null);
  const layer = (name, ...boxes) => el('div', { class: 'alayer' }, el('div', { class: 'aname' }, name), el('div', { class: 'aboxes' }, boxes));
  const arrow = (...labels) => el('div', { class: 'aarrow' }, labels.map(l => el('span', {}, l)));
  return el('div', { class: 'arch' },
    layer('You',
      box('Factory Control', 'this app, on your phone or computer'),
      box('Claude Code', 'optional: a session on your computer')),
    arrow('↓ commands', '↓ changes to the organisation and workflows', '↓ merges'),
    layer('GitHub',
      box('Commands', `${open} open · issues labelled factory-command`),
      box('Company files', `org.json · workflows.json (${state.wf.workflows.length} workflows) · apps/ · studio/`),
      box('Pull requests', `${d.pulls.length} open · the team’s work, waiting for you`)),
    arrow('↓ GitHub Actions start the Chief of Staff on your Claude plan', '↑ work arrives as pull requests'),
    layer('The team',
      box('Chief of Staff', 'follows the workflows, delegates, runs the checks, asks you at gates'),
      box(`${depts.length} departments`, `${active} of ${agents.length} agents active`,
        el('div', { class: 'chips mini' }, depts.map(dep => el('span', { class: isDeptActive(dep) ? '' : 'off' },
          `${dep.name} ${dep.members.filter(m => m.kind === 'agent').length}`)))),
      box('Guard hooks', 'block silenced staff, test tampering and risky commands')));
}

function workflowPicker(wfs) {
  const groups = state.data.rules.groups || Object.keys(GROUP_LABELS);
  return el('div', { class: 'wpick' }, groups.filter(g => wfs.some(w => w.group === g)).map(g => el('div', { class: 'wgroup' },
    el('span', { class: 'muted small' }, GROUP_LABELS[g] || g),
    el('div', { class: 'chips' }, wfs.filter(w => w.group === g).map(w =>
      el('button', { type: 'button', 'aria-pressed': String(w.id === state.wfSel), onclick: () => { state.wfSel = w.id; route(); } }, w.name))))));
}

function agentChip(a, agents) {
  const info = agents[a];
  return el('span', { class: `chip${info?.active === false ? ' off' : ''}`, title: info ? info.deptName : 'not in the organisation' },
    info?.title || a, info?.active === false ? ' (silenced)' : '');
}

function laneChips(s, lane, agents) {
  if (lane.id === 'ceo' && (s.kind === 'ceo' || s.kind === 'gate')) {
    return [el('span', { class: `chip k-${s.kind}` }, s.kind === 'gate' ? `Approves ${s.gate}` : 'Decides or acts')];
  }
  if (lane.id === 'chief' && s.kind === 'chief') return [el('span', { class: 'chip k-chief' }, 'Runs checks')];
  if (lane.id === 'chief' && s.kind === 'workflow') {
    return [el('button', { type: 'button', class: 'chip k-workflow', onclick: () => selectWorkflow(s.workflow) }, `Runs ${workflowById(s.workflow)?.name || s.workflow} →`)];
  }
  return (s.agents || []).filter(a => agents[a]?.dept === lane.id).map(a => agentChip(a, agents));
}

function whoInline(s, agents) {
  if (s.kind === 'agents') return (s.agents || []).map(a => agentChip(a, agents));
  if (s.kind === 'workflow') return [el('button', { type: 'button', class: 'chip k-workflow', onclick: () => selectWorkflow(s.workflow) }, `Runs ${workflowById(s.workflow)?.name || s.workflow} →`)];
  if (s.kind === 'chief') return [el('span', { class: 'chip k-chief' }, 'Chief of Staff')];
  return [el('span', { class: `chip k-${s.kind}` }, s.kind === 'gate' ? `CEO approves ${s.gate}` : 'CEO')];
}

function workflowPanel(w) {
  const org = state.data.org, agents = agentsOf(org), lanes = lanesFor(w, org), rules = state.data.rules, steps = w.steps || [];
  const callers = callersOf(state.wf, w.id).map(id => workflowById(id)?.name || id);
  return el('div', { class: 'card wpanel' },
    el('div', { class: 'spread' }, el('h3', {}, w.name),
      el('div', { class: 'row' },
        state.wfEdit ? el('button', { class: 'ghost small', type: 'button', onclick: () => workflowSettingsDialog(w) }, 'Workflow settings') : null,
        el('button', { class: 'ghost small', type: 'button', onclick: () => askClaudeDialog({ heading: `Ask Claude to change “${w.name}”`,
          about: [{ kind: 'workflow', id: w.id, name: w.name }], examples: ASK_EXAMPLES.workflow(w), dirty: state.wfDirty }) }, 'Ask Claude…'),
        el('button', { class: 'small', type: 'button', onclick: () => runWorkflowDialog(w) }, 'Run…'))),
    w.summary ? el('p', {}, w.summary) : null,
    el('p', { class: 'muted small' }, el('b', {}, 'When: '), w.trigger || 'when you run it',
      callers.length ? ` · Part of: ${callers.join(', ')}` : '', w.guide ? ` · How: ${w.guide}` : ''),
    el('div', { class: 'legend small' }, Object.entries(KIND_LABELS).map(([k, l]) => el('span', { class: `chip k-${k}` }, l))),
    steps.length ? el('div', { class: 'swim', style: `--lanes:${lanes.length}` },
      el('div', { class: 'srow shead' }, el('div', {}, 'Step'), lanes.map(l => el('div', { class: l.active === false ? 'off' : '' }, l.name))),
      steps.map((s, i) => stepRow(w, s, i, lanes, agents, rules))) : el('p', { class: 'muted' }, 'No steps yet.'),
    state.wfEdit ? el('div', { class: 'row' }, el('button', { class: 'ghost small', type: 'button', onclick: () => stepDialog(w, null, steps.length) }, '+ Add a step at the end')) : null);
}

function stepRow(w, s, i, lanes, agents, rules) {
  const req = requiredRule(rules, w.id, s.id), steps = w.steps;
  const together = s.alongside_previous && i > 0;
  const loopTo = s.loop && steps.find(x => x.id === s.loop.back_to);
  const silenced = (s.agents || []).filter(a => agents[a]?.active === false);
  const info = el('div', { class: 'sinfo' },
    el('div', { class: 'sname' }, el('span', { class: `num k-${s.kind}` }, i + 1), el('b', {}, s.name),
      req ? el('span', { class: 'lock', title: `Required: ${req.why}` }, 'required') : null,
      s.parallel && (s.agents || []).length > 1 ? el('span', { class: 'lock' }, 'in parallel') : null),
    together ? el('div', { class: 'small muted' }, '⇉ starts together with the step above') : null,
    el('div', { class: 'small plainstep' }, describeStep(s, agents, steps, state.wf.workflows)),
    s.run?.length ? el('details', { class: 'small muted' }, el('summary', {}, 'Checks it runs'), s.run.map(c => el('div', {}, el('code', {}, c)))) : null,
    loopTo ? el('div', { class: 'small loopnote' }, `↺ May go back to “${loopTo.name}”${s.loop.max ? `, at most ${s.loop.max} time${s.loop.max === 1 ? '' : 's'}` : ''}`) : null,
    silenced.length ? el('div', { class: 'small warn' }, `Silenced: ${silenced.map(a => agents[a].title).join(', ')}. Skipped until you switch them on.`) : null,
    el('div', { class: 'who-inline' }, whoInline(s, agents)),
    state.wfEdit ? el('div', { class: 'row stools' },
      el('button', { class: 'ghost small', type: 'button', onclick: () => stepDialog(w, i) }, 'Edit'),
      el('button', { class: 'ghost small', type: 'button', 'aria-label': `Move ${s.name} up`, disabled: i === 0, onclick: () => { w.steps = moveItem(steps, i, -1); wfChanged(); } }, '↑'),
      el('button', { class: 'ghost small', type: 'button', 'aria-label': `Move ${s.name} down`, disabled: i === steps.length - 1, onclick: () => { w.steps = moveItem(steps, i, 1); wfChanged(); } }, '↓'),
      el('button', { class: 'ghost small', type: 'button', onclick: () => stepDialog(w, null, i + 1) }, '+ Step after'),
      el('button', { class: 'ghost small', type: 'button', disabled: !!req, title: req ? `Required: ${req.why}` : null,
        onclick: () => { if (window.confirm(`Delete the step “${s.name}”?`)) { w.steps = steps.filter((_, k) => k !== i); wfChanged(); } } }, 'Delete')) : null);
  return el('div', { class: `srow k-${s.kind}${together ? ' together' : ''}` }, info, lanes.map(l => el('div', { class: 'cell' }, laneChips(s, l, agents))));
}

const csv = text => text.split(',').map(x => x.trim()).filter(Boolean);

function stepDialog(w, index, insertAt) {
  const rules = state.data.rules, org = state.data.org, editing = index !== null && index !== undefined;
  const s = editing ? clone(w.steps[index]) : { kind: 'agents', agents: [] };
  const req = editing ? requiredRule(rules, w.id, s.id) : null;
  const f = {
    name: el('input', { id: 'st-name', value: s.name || '', placeholder: 'e.g. Quick UX sketch' }),
    kind: el('select', { id: 'st-kind', disabled: !!req }, Object.keys(rules.kinds).map(k => el('option', { value: k, selected: s.kind === k }, KIND_LABELS[k] || k))),
    gate: el('input', { id: 'st-gate', value: s.gate || '', placeholder: 'e.g. G1, or Video', disabled: !!req?.gate }),
    workflow: el('select', { id: 'st-workflow', disabled: !!req?.workflow_ref }, state.wf.workflows.filter(x => x.id !== w.id).map(x => el('option', { value: x.id, selected: s.workflow === x.id }, x.name))),
    run: el('textarea', { id: 'st-run', placeholder: 'One command per line, e.g. scripts/gate.sh apps/<slug>' }),
    does: el('textarea', { id: 'st-does', placeholder: 'One sentence, e.g. Sketches the two main screens to test the idea.' }),
    when: el('input', { id: 'st-when', value: s.when || '', placeholder: 'e.g. the product handles personal data. Leave empty if it always happens.' }),
    reads: el('input', { id: 'st-reads', value: (s.reads || []).join(', '), placeholder: 'e.g. docs/prd.md, docs/market.md' }),
    writes: el('input', { id: 'st-writes', value: (s.writes || []).join(', '), placeholder: 'e.g. docs/ux.md' })
  };
  f.run.value = (s.run || []).join('\n'); f.does.value = s.does || '';
  const check = (id, on, text) => { const c = el('input', { type: 'checkbox', id }); c.checked = !!on; return [c, el('label', { class: 'check' }, c, text)]; };
  const [parallel, parallelL] = check('st-parallel', s.parallel, 'They work at the same time (otherwise one after another)');
  const [alongside, alongsideL] = check('st-alongside', s.alongside_previous, 'Start together with the step before, without waiting for it');
  const [hasLoop, hasLoopL] = check('st-loop', s.loop, 'If it isn’t good enough, go back and try again');
  const agentBoxes = [];
  const agentsField = el('fieldset', { class: 'pick' }, el('legend', {}, 'Who does it?'),
    org.departments.filter(d => d.members.some(m => m.kind === 'agent')).map(d => el('div', {},
      el('div', { class: 'small muted' }, d.name),
      el('div', { class: 'row' }, d.members.filter(m => m.kind === 'agent').map(m => {
        const c = el('input', { type: 'checkbox', value: m.id, disabled: !!req?.agents?.includes(m.id) });
        c.checked = (s.agents || []).includes(m.id); agentBoxes.push(c);
        return el('label', { class: 'check' }, c, m.title, isMemberActive(d, m) ? '' : ' (silenced)');
      })))));
  const before = editing ? w.steps.slice(0, index) : w.steps.slice(0, insertAt);
  const backTo = el('select', { id: 'st-back' }, before.map(x => el('option', { value: x.id, selected: s.loop?.back_to === x.id }, `Back to: ${x.name}`)),
    el('option', { value: '__self', selected: editing && s.loop?.back_to === s.id }, 'Do this step again'));
  const loopWhen = el('input', { id: 'st-loop-when', value: s.loop?.when || '', placeholder: 'e.g. the review asks for changes' });
  const loopMax = el('select', { id: 'st-loop-max' }, [['', 'No limit (once for each item, e.g. each story)'], ['1', 'At most 1 more try'], ['2', 'At most 2 tries'], ['3', 'At most 3 tries']]
    .map(([v, t]) => el('option', { value: v, selected: String(s.loop?.max ?? '') === v }, t)));
  const L = (label, field, help) => el('label', {}, label, field, help ? el('span', { class: 'help' }, help) : null);
  const sections = {
    agents: el('div', { class: 'stack' }, agentsField, parallelL),
    gate: L('Which gate?', f.gate, 'For example G1. Only you can approve it.'), workflow: L('Which workflow runs here?', f.workflow),
    chief: L('Checks Claude runs (optional)', f.run, 'Commands, one per line. Leave empty if Claude just coordinates or records.')
  };
  const kindHelp = el('span', { class: 'help' });
  const loopBox = el('div', { class: 'stack' }, L('Go back to', backTo), L('When?', loopWhen), L('How many times at most?', loopMax, 'The company rule is at most 3 tries; then the Chief of Staff asks you.'));
  const preview = el('p', { class: 'plainstep preview' });
  const skipNote = el('span', { class: 'help skipnote' });
  const draft = () => {
    const x = { ...s, name: f.name.value.trim() || 'this step', kind: f.kind.value };
    for (const k of ['agents', 'parallel', 'gate', 'workflow', 'run', 'does', 'when', 'reads', 'writes', 'alongside_previous', 'loop']) delete x[k];
    if (x.kind === 'agents') { x.agents = agentBoxes.filter(c => c.checked).map(c => c.value); if (parallel.checked) x.parallel = true; }
    if (x.kind === 'gate') x.gate = f.gate.value.trim();
    if (x.kind === 'workflow') x.workflow = f.workflow.value;
    if (x.kind === 'chief') { const run = f.run.value.split('\n').map(y => y.trim()).filter(Boolean); if (run.length) x.run = run; }
    if (f.does.value.trim()) x.does = f.does.value.trim().replace(/\s+/g, ' ');
    if (f.when.value.trim()) x.when = f.when.value.trim();
    if (alongside.checked) x.alongside_previous = true;
    if (csv(f.reads.value).length) x.reads = csv(f.reads.value);
    if (csv(f.writes.value).length) x.writes = csv(f.writes.value);
    if (hasLoop.checked) {
      x.loop = { back_to: backTo.value === '__self' ? x.id || '__self' : backTo.value, when: loopWhen.value.trim() };
      if (loopMax.value) x.loop.max = Number(loopMax.value);
    }
    return x;
  };
  const sync = () => {
    for (const [k, node] of Object.entries(sections)) node.hidden = f.kind.value !== k;
    loopBox.hidden = !hasLoop.checked;
    kindHelp.textContent = KIND_HELP[f.kind.value] || '';
    const x = draft();
    preview.textContent = describeStep(x, agentsOf(org), w.steps, state.wf.workflows);
    // skip_rules: the project manager may skip a step with a condition, so steps it never skips keep none.
    const note = stepSkipNote(x, w.id, rules.skip_rules);
    skipNote.hidden = !note;
    skipNote.classList.toggle('warn', Boolean(note?.warn));
    skipNote.textContent = note ? note.text : '';
  };
  openDialog(close => [
    el('h2', {}, editing ? `Edit “${s.name}”` : `Add a step to ${w.name}`),
    req ? el('p', { class: 'small note' }, el('b', {}, 'Required step. '), req.why, ' You can rename it, describe it, add agents and set conditions, but not remove it or change what kind of step it is.') : null,
    el('div', { class: 'card previewbox' }, el('span', { class: 'muted small' }, 'In plain words'), preview),
    L('Step name', f.name), el('label', {}, 'What kind of step is it?', f.kind, kindHelp), ...Object.values(sections),
    L('What happens in this step?', f.does),
    el('label', {}, 'Only do it if… (optional)', f.when, el('span', { class: 'help' }, 'A condition in plain words. Leave empty if the step always happens.'), skipNote), alongsideL,
    L('Needs these documents (optional)', f.reads, 'Paths inside the product folder, separated by commas. A folder ends with /.'),
    L('Produces these documents (optional)', f.writes, 'They show up as what each department delivers on the product pages.'),
    hasLoopL, loopBox,
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        const name = f.name.value.trim();
        if (!name) { toast('Give the step a name.', true); return; }
        const out = { ...s, name, kind: f.kind.value };
        out.id = s.id || uniqueId(name, w.steps.map(x => x.id));
        for (const k of ['agents', 'parallel', 'gate', 'workflow', 'run', 'does', 'when', 'reads', 'writes', 'alongside_previous', 'loop']) delete out[k];
        if (out.kind === 'agents') {
          out.agents = agentBoxes.filter(c => c.checked).map(c => c.value);
          if (parallel.checked) out.parallel = true;
        }
        if (out.kind === 'gate') out.gate = f.gate.value.trim();
        if (out.kind === 'workflow') out.workflow = f.workflow.value;
        if (out.kind === 'chief') { const run = f.run.value.split('\n').map(x => x.trim()).filter(Boolean); if (run.length) out.run = run; }
        if (f.does.value.trim()) out.does = f.does.value.trim().replace(/\s+/g, ' ');
        if (f.when.value.trim()) out.when = f.when.value.trim();
        if (alongside.checked) out.alongside_previous = true;
        if (csv(f.reads.value).length) out.reads = csv(f.reads.value);
        if (csv(f.writes.value).length) out.writes = csv(f.writes.value);
        if (hasLoop.checked) {
          out.loop = { back_to: backTo.value === '__self' ? out.id : backTo.value, when: loopWhen.value.trim() };
          if (loopMax.value) out.loop.max = Number(loopMax.value);
        }
        if (editing) w.steps[index] = out; else w.steps.splice(insertAt, 0, out);
        close(); wfChanged();
      } }, editing ? 'Apply' : 'Add step'))
  ]);
  for (const x of [...Object.values(f), parallel, alongside, hasLoop, backTo, loopWhen, loopMax, ...agentBoxes]) {
    x.addEventListener('input', sync); x.addEventListener('change', sync);
  }
  sync();
}

function workflowSettingsDialog(w) {
  const rules = state.data.rules;
  const name = el('input', { id: 'wf-name', value: w.name || '' });
  const group = el('select', { id: 'wf-group' }, (rules.groups || []).map(g => el('option', { value: g, selected: w.group === g }, GROUP_LABELS[g] || g)));
  const trigger = el('input', { id: 'wf-trigger', value: w.trigger || '', placeholder: 'e.g. Every Monday, or when a product reaches internal alpha' });
  const summary = el('textarea', { id: 'wf-summary' }); summary.value = w.summary || '';
  const guide = el('input', { id: 'wf-guide', value: w.guide || '', placeholder: 'Optional: a skill file with how-to detail' });
  const callers = callersOf(state.wf, w.id), protectedBy = (rules.required || []).some(r => r.workflow === w.id);
  openDialog(close => [
    el('h2', {}, 'Workflow settings'),
    el('label', {}, 'Name', name), el('label', {}, 'Group', group), el('label', {}, 'When it runs', trigger),
    el('label', {}, 'Summary', summary), el('label', {}, 'How-to guide', guide),
    el('p', { class: 'muted small' }, `Id: ${w.id}`),
    el('div', { class: 'row end' },
      el('button', { class: 'danger small', type: 'button', disabled: protectedBy || callers.length > 0,
        title: protectedBy ? 'This workflow has required steps.' : callers.length ? `Used by: ${callers.join(', ')}` : null,
        onclick: () => {
          if (!window.confirm(`Delete the workflow “${w.name}”?`)) return;
          state.wf.workflows = state.wf.workflows.filter(x => x !== w); state.wfSel = state.wf.workflows[0]?.id; close(); wfChanged();
        } }, 'Delete workflow'),
      el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        if (!name.value.trim()) { toast('Give the workflow a name.', true); return; }
        Object.assign(w, { name: name.value.trim(), group: group.value, trigger: trigger.value.trim(), summary: summary.value.trim().replace(/\s+/g, ' ') });
        if (guide.value.trim()) w.guide = guide.value.trim(); else delete w.guide;
        close(); wfChanged();
      } }, 'Apply'))
  ]);
}

function newWorkflowDialog() {
  const name = el('input', { id: 'nw-name', placeholder: 'e.g. Weekly video' });
  const trigger = el('input', { id: 'nw-trigger', placeholder: 'e.g. Every Monday' });
  const summary = el('textarea', { id: 'nw-summary', placeholder: 'What it is for' });
  const copyFrom = el('select', { id: 'nw-copy' }, el('option', { value: '' }, 'Start empty'), state.wf.workflows.map(w => el('option', { value: w.id }, `Copy the steps of: ${w.name}`)));
  openDialog(close => [
    el('h2', {}, 'New workflow'),
    el('label', {}, 'Name', name), el('label', {}, 'When it runs', trigger), el('label', {}, 'Summary', summary), el('label', {}, 'Steps', copyFrom),
    el('p', { class: 'muted small' }, 'The team runs it when you send the command “Run a workflow”, or from its Run… button.'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        if (!name.value.trim()) { toast('Give the workflow a name.', true); return; }
        const id = uniqueId(name.value, state.wf.workflows.map(w => w.id));
        const source = workflowById(copyFrom.value);
        state.wf.workflows.push({ id, name: name.value.trim(), group: 'custom', trigger: trigger.value.trim(), summary: summary.value.trim(),
          steps: source ? clone(source.steps) : [] });
        state.wfSel = id; state.wfEdit = true; close(); wfChanged();
      } }, 'Create'))
  ]);
}

function runWorkflowDialog(w) {
  if (state.wfDirty) { toast('Save or discard your workflow changes first, so the team runs what you see.', true); return; }
  const d = state.data;
  const subject = el('select', { id: 'run-subject' }, el('option', { value: '' }, 'No product or video'),
    d.products.map(p => el('option', { value: p.slug }, `Product: ${p.name}`)), d.videos.map(v => el('option', { value: v.slug }, `Video: ${v.title}`)));
  const notes = el('textarea', { id: 'run-notes', placeholder: 'Optional: anything the team should know' });
  openDialog(close => [
    el('h2', {}, `Run “${w.name}”`),
    el('label', {}, 'On', subject), el('label', {}, 'Notes', notes),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: async e => {
        const issue = await sendCommand(`[factory] Run workflow ${w.id}${subject.value ? ` on ${subject.value}` : ''}`,
          COMMANDS.find(c => c.id === 'workflow').text({ workflow: w.id, subject: subject.value, notes: notes.value.trim() }), e.currentTarget);
        if (issue) { close(); location.hash = `#thread-${issue.number}`; }
      } }, 'Send to the team'))
  ]);
}

function whoWorksWithWhom() {
  const org = state.data.org, agents = agentsOf(org);
  if (!agents[state.wfAgent]) state.wfAgent = Object.keys(agents)[0];
  const select = el('select', { id: 'w-agent' }, org.departments.filter(d => d.members.some(m => m.kind === 'agent')).map(d =>
    el('optgroup', { label: d.name }, d.members.filter(m => m.kind === 'agent').map(m => el('option', { value: m.id, selected: m.id === state.wfAgent }, m.title)))));
  select.addEventListener('change', () => { state.wfAgent = select.value; route(); });
  const r = interactions(state.wf, org, state.wfAgent);
  const list = (title, items, empty) => el('div', { class: 'card' }, el('h3', {}, title),
    items.length ? el('ul', { class: 'plain' }, items.map(e => el('li', {},
      el('b', {}, roleName(e.who, agents)), agents[e.who]?.active === false ? ' (silenced)' : '',
      el('div', { class: 'small muted' }, e.where.join(' · ')),
      e.files?.length ? el('div', { class: 'small' }, `Files: ${e.files.join(', ')}`) : null)))
      : el('p', { class: 'muted small' }, empty));
  return el('div', { class: 'stack' },
    el('label', { style: 'max-width:420px' }, 'Agent', select),
    el('p', { class: 'small' }, r.steps.length ? `${roleName(state.wfAgent, agents)} works in ${r.steps.length} step${r.steps.length > 1 ? 's' : ''}: ` : 'Not in any workflow yet.',
      ...r.steps.flatMap((st, k) => [k ? ' · ' : '', el('button', { type: 'button', class: 'linkish', onclick: () => selectWorkflow(st.workflow) }, `${st.workflowName} › ${st.name}`)])),
    el('div', { class: 'grid' },
      list('Gets work from', r.from, 'Nobody: it starts its workflows.'),
      list('Works alongside', r.alongside, 'Works alone in its steps.'),
      list('Hands work to', r.to, 'Nobody: its steps end a workflow.')));
}

function unsavedWorkflowsBar() {
  if (!state.wfDirty) return null;
  const errs = state.wfErrors;
  return el('div', { class: 'unsaved' },
    el('div', { class: 'stack', style: 'gap:6px' },
      el('span', {}, errs.length ? `Fix ${errs.length === 1 ? 'this problem' : `these ${errs.length} problems`} before saving:` : 'Unsaved changes to the workflows'),
      errs.length ? el('ul', { class: 'errs small' }, errs.slice(0, 5).map(e => el('li', {}, e)), errs.length > 5 ? el('li', {}, `and ${errs.length - 5} more`) : null) : null),
    el('div', { class: 'row' },
      el('button', { class: 'ghost small', type: 'button', style: 'color:inherit', onclick: () => {
        state.wf = clone(state.data.workflows); state.wfDirty = false; state.wfErrors = []; route();
      } }, 'Discard'),
      el('button', { class: 'small', type: 'button', disabled: errs.length > 0, onclick: e => saveWorkflows(e.currentTarget) }, 'Save')));
}

async function saveWorkflows(button) {
  const ok = await busy(button, async () => {
    const errs = validateWorkflows(state.wf, state.data.rules, state.data.org);
    if (errs.length) throw new Error(errs[0]);
    const current = await state.gh.file('company/workflows.json');
    if (current.sha !== state.data.wfSha) throw new Error('Someone changed the workflows on GitHub since you loaded them. Refresh, then redo your changes.');
    await state.gh.commit('main', { 'company/workflows.json': JSON.stringify(state.wf, null, 2) + '\n' }, 'chore(company): CEO updates the workflows (Factory Control)');
    toast('Workflows saved. The team follows them from its next step; the diagrams on GitHub refresh in a minute.');
    return true;
  });
  if (!ok) return;
  state.wfDirty = false;
  refresh(true);
}

// ---------- routing ----------
const MORE_TABS = ['quality', 'kpis', 'plan', 'accounting', 'organisation', 'workflows', 'settings'];
async function route() {
  const hash = location.hash.slice(1) || 'overview';
  const tab = hash.startsWith('thread-') ? 'team' : /^(product-|video-|doc\?|company-docs$|board$)/.test(hash) ? 'projects' : hash.split('?')[0];
  for (const a of document.querySelectorAll('#tabs a')) {
    if ((a.dataset.tab || a.dataset.more) === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  // Below 900px Quality, KPIs, Organisation, Workflows and Settings sit behind More, which then shows as current.
  if (MORE_TABS.includes(tab)) $('more').setAttribute('aria-current', 'page'); else $('more').removeAttribute('aria-current');
  updateQuestionsTab();
  const view = $('view');
  if (!state.gh && tab !== 'settings') { view.replaceChildren(needsSetup()); return; }
  if (state.loading && tab !== 'settings') view.replaceChildren(el('p', { class: 'muted pad' }, 'Loading the company…'));
  const views = { overview: viewOverview, organisation: viewOrganisation, workflows: viewWorkflows, projects: viewProjects, team: viewTeam, kpis: viewKpis, settings: viewSettings,
    quality: viewQuality };
  const node = hash.startsWith('thread-') ? await viewThread(Number(hash.slice(7)))
    : hash.startsWith('product-') ? viewProduct(decodeURIComponent(hash.slice(8)))
    : hash.startsWith('video-') ? viewVideo(decodeURIComponent(hash.slice(6)))
    : hash.startsWith('doc?') ? viewDoc(new URLSearchParams(hash.slice(4)))
    : hash === 'company-docs' ? viewCompanyDocs()
    : hash === 'board' ? viewBoard()
    : tab === 'questions' ? viewQuestions(new URLSearchParams(hash.split('?')[1] || ''))
    : tab === 'accounting' ? viewAccounting(new URLSearchParams(hash.split('?')[1] || ''))
    : tab === 'plan' ? viewPlan(new URLSearchParams(hash.split('?')[1] || ''))
    : (views[tab] || viewOverview)();
  view.replaceChildren(node);
}

// A new page: close the More menu, draw it, and start at its top.
let routedHash = null;
// Rewrite the address without drawing again, and remember it as drawn: typing the old address again then still draws it.
function replaceHash(hash) { history.replaceState(null, '', hash); routedHash = location.hash; }
function go() {
  routedHash = location.hash;
  try { if ($('more-menu').matches(':popover-open')) $('more-menu').hidePopover(); } catch { /* no popover support */ }
  route(); $('view').focus({ preventScroll: true }); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (location.hash !== routedHash) go(); });
// A link within the app draws its page at once, not when the browser's hashchange event comes (a moment later).
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="#"]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
  const href = a.getAttribute('href');
  if (href.length < 2 || href === location.hash) return;
  e.preventDefault();
  location.hash = href;
  go();
});
window.addEventListener('beforeunload', e => { if (state.orgDirty || state.wfDirty) { e.preventDefault(); e.returnValue = ''; } });
$('refresh').addEventListener('click', () => refresh());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

connect();
route();
if (state.gh) refresh(true);
