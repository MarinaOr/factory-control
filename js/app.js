import { GitHub, GitHubError } from './github.js';
import {
  PRODUCT_PHASES, VIDEO_STAGES, PRODUCT_TYPES, AGENT_TOOLS, COMMANDS, SLUG_RE, RING_BY_STAGE,
  parseStatus, storyStatus, pickNewest, companyStage, currentMode, isDeptActive, isMemberActive, phaseOf, videoPhase,
  waitingGate, parseProposals, decideProposal, renderTemplate, setFactoryFields, agentMarkdown, removeMember, waitingItems, known
} from './model.js';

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
  org: null, orgDirty: false, newFiles: {}, typeFilter: 'all'
};

function loadCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch { return {}; } }
function saveCfg(cfg) { state.cfg = cfg; try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* storage unavailable */ } }
function connect() { state.gh = state.cfg.token && state.cfg.owner && state.cfg.repo ? new GitHub(state.cfg) : null; }

// ---------- loading the company from GitHub ----------
const BRANCH_RE = /^(main|app\/|studio\/|claude\/|company\/)/;

async function load() {
  const gh = state.gh; if (!gh) return null;
  const sync = $('sync');
  sync.textContent = 'Reading the organisation…';
  const [orgFile, proposalsFile, branches, pulls, commands] = await Promise.all([
    gh.file('company/org.json'),
    gh.file('company/proposals.md').catch(e => (e.status === 404 ? { text: '', sha: null } : Promise.reject(e))),
    gh.branches(),
    gh.pulls().catch(() => []),
    gh.issues(COMMAND_LABEL).catch(() => [])
  ]);
  const scan = branches.filter(b => BRANCH_RE.test(b.name)).slice(0, 40);
  sync.textContent = `Scanning ${scan.length} branches…`;
  const products = new Map(), videos = new Map();
  await pool(scan, 4, async b => {
    const tree = await gh.tree(b.commit.sha);
    const paths = new Map(tree.tree.filter(t => t.type === 'blob').map(t => [t.path, t.sha]));
    for (const [path, sha] of paths) {
      let m;
      if ((m = /^apps\/([^/]+)\/docs\/status\.md$/.exec(path))) {
        const stories = [...paths].filter(([p]) => p.startsWith(`apps/${m[1]}/docs/stories/STORY-`)).map(([, s]) => s);
        const copies = products.get(m[1]) || []; copies.push({ slug: m[1], branch: b.name, sha, factory: paths.get(`apps/${m[1]}/factory.json`), stories });
        products.set(m[1], copies);
      } else if ((m = /^studio\/([^/]+)\/status\.md$/.exec(path))) {
        const copies = videos.get(m[1]) || []; copies.push({ slug: m[1], branch: b.name, sha });
        videos.set(m[1], copies);
      }
    }
  });
  sync.textContent = 'Reading products…';
  const productList = await pool([...products.values()], 4, async copies => {
    const parsed = await Promise.all(copies.map(async c => ({ ...parseStatus(await gh.blob(c.sha)), ...c })));
    const best = pickNewest(parsed);
    let factory = {};
    if (best.factory) { try { factory = JSON.parse(await gh.blob(best.factory)); } catch { /* keep defaults */ } }
    const statuses = await pool(best.stories, 6, async s => storyStatus(await gh.blob(s)));
    return {
      ...best, name: factory.name || best.slug, type: known(factory.type) || '', domain: known(factory.domain) || '',
      regulated: factory.regulated, personalData: factory.personal_data,
      branches: copies.map(c => c.branch), storiesTotal: statuses.length, storiesDone: statuses.filter(s => s === 'done').length
    };
  });
  const videoList = await pool([...videos.values()], 4, async copies => {
    const parsed = await Promise.all(copies.map(async c => ({ ...parseStatus(await gh.blob(c.sha)), ...c })));
    const best = parsed.sort((a, b) => videoPhase(b.stage) - videoPhase(a.stage))[0];
    return { ...best, title: best.title || best.slug, branches: copies.map(c => c.branch) };
  });
  const proposals = parseProposals(proposalsFile.text);
  const data = {
    org: JSON.parse(orgFile.text), orgSha: orgFile.sha, proposalsText: proposalsFile.text, proposalsSha: proposalsFile.sha,
    proposals, products: productList.sort((a, b) => a.name.localeCompare(b.name)), videos: videoList,
    pulls, commands: commands.filter(i => !i.pull_request), loadedAt: new Date()
  };
  data.stage = companyStage(data.products);
  data.waiting = waitingItems(data.products, data.videos, proposals);
  sync.textContent = `Updated ${data.loadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  return data;
}

async function refresh(force = false) {
  if (!state.gh) { route(); return; }
  if (state.orgDirty && !force && !window.confirm('You have unsaved organisation changes. Refresh and lose them?')) return;
  state.loading = load();
  try {
    state.data = await state.loading;
    state.org = clone(state.data.org); state.orgDirty = false; state.newFiles = {};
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
  toast(`Sent to the team as #${issue.number}. The Chief of Staff starts in a minute.`);
  state.data?.commands.unshift(issue);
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
  const waiting = d.waiting.map(w => el('div', { class: 'item' },
    el('div', { class: 'what' }, w.text),
    el('div', { class: 'row' }, ...waitingActions(w))));
  const openCommands = d.commands.filter(i => i.state === 'open');
  return el('div', {},
    el('p', { class: 'muted small' }, `${d.org.company || 'Company'} · ${state.cfg.owner}/${state.cfg.repo}`),
    el('h1', {}, `Stage ${s.n} of ${stages.at(-1)?.n ?? 5}: ${s.name}`),
    el('p', { class: 'muted', style: 'margin-top:10px;max-width:62ch' }, s.meaning, ' Includes products still on their branches.'),
    el('div', { class: 'kpis' },
      [[d.org.departments.length, 'departments'], [active === agents.length ? agents.length : `${active}/${agents.length}`, 'agents active'],
       [d.products.length, 'products'], [d.videos.length, 'videos'], [d.waiting.length + d.pulls.length, 'decisions and PRs for you'],
       [`Ring ${maxRing}`, `furthest release: ${ringName(d, maxRing).toLowerCase()}`]].map(([v, l]) => el('div', { class: 'kpi' }, el('b', {}, v), el('span', {}, l)))),
    el('div', { class: 'ladder', style: 'margin-top:18px' }, stages.map(x => el('div', { class: x.n < s.n ? 'past' : x.n === s.n ? 'now' : '' }, `${x.n} · ${x.name}`))),
    el('section', { class: 'section' },
      el('h2', {}, d.waiting.length ? `Waiting for you: ${d.waiting.length}` : 'Nothing is waiting for you'),
      ...(waiting.length ? waiting : [el('p', { class: 'muted' }, 'All gates, videos and proposals are decided.')])),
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

function waitingActions(w) {
  if (w.kind === 'gate') {
    const gate = waitingGate(w.product.stage);
    return [el('button', { class: 'small', type: 'button', onclick: e => {
      if (!window.confirm(`Approve ${gate} for ${w.product.name}? The Chief of Staff records it and continues.`)) return;
      sendCommand(`[factory] Approve ${gate} for ${w.product.slug}`, COMMANDS.find(c => c.id === 'gate').text({ product: w.product.slug, gate }), e.currentTarget);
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
        el('button', { class: 'ghost', type: 'button', onclick: () => addDepartmentDialog(changed) }, 'Add department'),
        el('button', { type: 'button', onclick: () => addAgentDialog(changed) }, 'Add agent'))),
    el('p', { class: 'muted', style: 'margin:8px 0 20px;max-width:70ch' }, 'Switch agents or whole departments on and off, edit roles, move or add staff. Changes are saved to company/org.json together when you press Save. A silenced agent is blocked from running.'),
    exec ? el('div', { class: 'card', style: 'margin-bottom:16px' },
      el('h3', {}, exec.name), ...exec.members.map(m => el('div', {}, el('b', {}, m.title), el('div', { class: 'muted small' }, m.role)))) : null,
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
          el('div', { class: 'row', style: 'grid-column:1/-1' },
            el('button', { class: 'ghost small', type: 'button', onclick: () => editMemberDialog(dep, m, changed) }, 'Edit'),
            el('span', { class: 'muted small' }, m.id))))
      );
    })),
    state.orgDirty ? el('div', { class: 'unsaved' },
      el('span', {}, 'Unsaved changes to the organisation'),
      el('div', { class: 'row' },
        el('button', { class: 'ghost small', type: 'button', style: 'color:inherit', onclick: () => { state.org = clone(d.org); state.orgDirty = false; state.newFiles = {}; route(); } }, 'Discard'),
        el('button', { class: 'small', type: 'button', onclick: e => saveOrg(e.currentTarget) }, 'Save'))) : null);
}

function toggle(checked, label, onChange, disabled = false, disabledText = '') {
  const input = el('input', { type: 'checkbox', role: 'switch', 'aria-label': label, disabled });
  input.checked = checked && !disabled;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, input, el('span', {}, disabled && disabledText ? disabledText : checked ? 'On' : 'Silenced'));
}

async function saveOrg(button) {
  const ok = await busy(button, async () => {
    const current = await state.gh.file('company/org.json');
    if (current.sha !== state.data.orgSha) throw new Error('Someone changed the organisation on GitHub since you loaded it. Refresh, then redo your changes.');
    const files = { 'company/org.json': JSON.stringify(state.org, null, 2) + '\n', ...state.newFiles };
    await state.gh.commit('main', files, 'chore(company): CEO updates the organisation (Factory Control)');
    toast('Organisation saved. The dashboard refreshes on GitHub in a minute.');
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
    el('p', { class: 'muted small' }, `The agent's full instructions are in .claude/agents/${m.id}.md; change those through the team ("Team" tab).`),
    el('div', { class: 'row end' },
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
  openDialog(close => [
    el('h2', {}, 'Add a department'),
    el('label', {}, 'Name', name), el('label', {}, 'Short id (lowercase, dashes)', id), el('label', {}, 'Mission', mission),
    el('p', { class: 'muted small' }, 'A department needs at least one agent before it does anything: add one next.'),
    el('div', { class: 'row end' }, el('button', { class: 'ghost', type: 'button', onclick: close }, 'Cancel'),
      el('button', { type: 'button', onclick: () => {
        const did = id.value.trim() || name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        if (!SLUG_RE.test(did) || state.org.departments.some(x => x.id === did)) { toast('Choose a new id: lowercase letters, digits and dashes.', true); return; }
        state.org.departments.push({ id: did, name: name.value.trim() || did, mission: mission.value.trim(), members: [] });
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
  const tools = AGENT_TOOLS.map(t => { const c = el('input', { type: 'checkbox', value: t }); c.checked = ['Read', 'Grep', 'Glob', 'Write', 'Edit'].includes(t); return el('label', { class: 'check' }, c, t); });
  f.title.addEventListener('input', () => { if (!f.id.dataset.touched) f.id.value = f.title.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); });
  f.id.addEventListener('input', () => { f.id.dataset.touched = '1'; });
  openDialog(close => [
    el('h2', {}, 'Add an agent'),
    el('label', {}, 'Title', f.title), el('label', {}, 'Id (file name)', f.id), el('label', {}, 'Department', f.dept),
    el('label', {}, 'Role', f.role), el('label', {}, 'When to use it', f.desc),
    el('div', {}, el('span', { class: 'muted small' }, 'Tools it may use'), el('div', { class: 'row' }, tools)),
    el('label', {}, 'Instructions', f.instructions),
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
        close(); changed();
      } }, 'Add'))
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
        el('button', { class: 'ghost', type: 'button', onclick: newVideoDialog }, 'New video'),
        el('button', { type: 'button', onclick: newProductDialog }, 'New product'))),
    el('div', { class: 'chips', style: 'margin:16px 0' },
      ['all', ...types].map(t => el('button', { type: 'button', 'aria-pressed': String(filter === t), onclick: () => { state.typeFilter = t; route(); } },
        t === 'all' ? `All (${d.products.length})` : `${t} (${d.products.filter(p => (p.type || 'Type not set') === t).length})`))),
    ...(d.products.length ? groups.map(([t, list]) => el('section', { class: 'section' }, el('h2', {}, t),
      el('div', { class: 'grid' }, list.map(productCard))))
      : [el('p', { class: 'muted' }, 'No products yet. Start one with "New product".')]),
    el('section', { class: 'section' }, el('h2', {}, `Videos (${d.videos.length})`),
      d.videos.length ? el('div', { class: 'grid' }, d.videos.map(videoCard)) : el('p', { class: 'muted' }, 'No videos yet.')));
}

function productCard(p) {
  const d = state.data, gate = waitingGate(p.stage);
  return el('div', { class: 'card' },
    el('div', { class: 'spread' }, el('h3', {}, p.name), el('span', { class: `pill${(RING_BY_STAGE[p.stage] || 0) > 1 ? ' acc' : ''}` }, ringName(d, RING_BY_STAGE[p.stage] || 0))),
    p.idea ? el('p', { class: 'muted small' }, p.idea.length > 180 ? p.idea.slice(0, 177) + '…' : p.idea) : null,
    pipeline(PRODUCT_PHASES, phaseOf(p.stage)),
    el('p', { class: 'small' }, `Stage: ${p.stage}`, gate ? ` · waiting for you: ${gate}` : '',
      p.storiesTotal ? ` · ${p.storiesDone}/${p.storiesTotal} stories done` : ''),
    el('p', { class: 'muted small' }, [p.domain, p.regulated ? 'regulated' : '', p.personalData ? 'personal data' : ''].filter(Boolean).join(' · ') || ' '),
    el('p', { class: 'muted small' }, `Branch: ${p.branch}${p.branches.length > 1 ? ` (also on ${p.branches.filter(b => b !== p.branch).join(', ')})` : ''}`, p.owner ? ` · Owner: ${p.owner}` : ''),
    el('div', { class: 'row' },
      gate ? el('button', { class: 'small', type: 'button', onclick: e => { if (window.confirm(`Approve ${gate} for ${p.name}?`)) sendCommand(`[factory] Approve ${gate} for ${p.slug}`, COMMANDS.find(c => c.id === 'gate').text({ product: p.slug, gate }), e.currentTarget); } }, `Approve ${gate}`) : null,
      el('button', { class: gate ? 'ghost small' : 'small', type: 'button', onclick: e => sendCommand(`[factory] Next step for ${p.slug}`, COMMANDS.find(c => c.id === 'next').text({ product: p.slug }), e.currentTarget) }, 'Next step'),
      el('a', { href: `https://github.com/${state.cfg.owner}/${state.cfg.repo}/tree/${encodeURIComponent(p.branch)}/apps/${p.slug}`, target: '_blank', rel: 'noopener' }, 'Files')));
}

function videoCard(v) {
  return el('div', { class: 'card' },
    el('h3', {}, v.title), el('p', { class: 'muted small' }, [v.platform, v.product].filter(Boolean).join(' · ') || ' '),
    pipeline(VIDEO_STAGES.map(([, l]) => l), videoPhase(v.stage)),
    el('div', { class: 'row' }, el('button', { class: 'small', type: 'button', onclick: e => sendCommand(`[factory] Move video ${v.slug} forward`, COMMANDS.find(c => c.id === 'video').text({ video: v.slug }), e.currentTarget) }, 'Next step')));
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
  const text = el('textarea', { id: 't-text', style: 'min-height:150px' });
  const pLabel = el('label', {}, 'Product', product), vLabel = el('label', {}, 'Video', video), gLabel = el('label', {}, 'Gate', gate);
  const sync = () => {
    const c = COMMANDS.find(x => x.id === cmd.value);
    pLabel.hidden = !c.needs.includes('product'); vLabel.hidden = !c.needs.includes('video'); gLabel.hidden = !c.needs.includes('gate');
    text.value = c.text({ product: product.value, video: video.value, gate: gate.value });
    text.placeholder = 'Write your instruction to the Chief of Staff';
  };
  [cmd, product, video, gate].forEach(x => x.addEventListener('change', sync));
  sync();
  return el('div', {},
    el('h1', {}, 'Team'),
    el('p', { class: 'muted', style: 'margin:8px 0 20px;max-width:70ch' }, 'Send a command to the Chief of Staff. It runs on GitHub with your Claude subscription, works on its own branch, asks questions as replies and opens a pull request for you to merge.'),
    el('div', { class: 'card' }, el('label', {}, 'Command', cmd), pLabel, vLabel, gLabel, el('label', {}, 'Instruction', text),
      el('div', { class: 'row end' }, el('button', { type: 'button', onclick: async e => {
        if (!text.value.trim()) { toast('Write an instruction first.', true); return; }
        const c = COMMANDS.find(x => x.id === cmd.value);
        const title = c.id === 'free' ? text.value.trim().split('\n')[0].slice(0, 70) : `${c.label}${c.needs.includes('product') ? ` · ${product.value}` : ''}${c.needs.includes('video') ? ` · ${video.value}` : ''}`;
        const issue = await sendCommand(`[factory] ${title}`, text.value.trim(), e.currentTarget);
        if (issue) location.hash = `#thread-${issue.number}`;
      } }, 'Send to the team'))),
    el('section', { class: 'section' }, el('h2', {}, 'Conversations'),
      ...(d.commands.length ? d.commands.map(commandRow) : [el('p', { class: 'muted' }, 'No commands sent yet.')])));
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
          saveCfg({ owner: owner.value.trim(), repo: repo.value.trim(), token: token.value.trim() }); connect();
          const ok = await busy(e.currentTarget, async () => { const me = await state.gh.me(); saveCfg({ ...state.cfg, login: me.login }); return true; });
          if (ok) { await refresh(true); checkSetup($('setup-result')); }
        } }, 'Save and test'))),
    el('div', { class: 'card' }, el('h3', {}, 'Setup check'), result,
      el('div', { class: 'row' }, el('button', { class: 'ghost small', type: 'button', onclick: () => checkSetup(result) }, 'Run the check'))),
    setupGuide());
}

async function checkSetup(out) {
  if (!state.gh) { out.replaceChildren(el('p', {}, 'Add a token first.')); return; }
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

// ---------- routing ----------
async function route() {
  const hash = location.hash.slice(1) || 'overview';
  const tab = hash.startsWith('thread-') ? 'team' : hash;
  for (const a of document.querySelectorAll('#tabs a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const view = $('view');
  if (!state.gh && tab !== 'settings') { view.replaceChildren(needsSetup()); return; }
  if (state.loading && tab !== 'settings') view.replaceChildren(el('p', { class: 'muted pad' }, 'Loading the company…'));
  const views = { overview: viewOverview, organisation: viewOrganisation, projects: viewProjects, team: viewTeam, settings: viewSettings };
  const node = hash.startsWith('thread-') ? await viewThread(Number(hash.slice(7))) : (views[tab] || viewOverview)();
  view.replaceChildren(node);
}

window.addEventListener('hashchange', () => { route(); $('view').focus({ preventScroll: true }); window.scrollTo(0, 0); });
window.addEventListener('beforeunload', e => { if (state.orgDirty) { e.preventDefault(); e.returnValue = ''; } });
$('refresh').addEventListener('click', () => refresh());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

connect();
route();
if (state.gh) refresh(true);
