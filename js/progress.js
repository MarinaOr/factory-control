// What is going on with each product and video: which step of its workflow it is in, which departments have work on it,
// which tasks, and what each department needs (inputs) and delivers (outputs). Worked out from company/workflows.json
// (who does each step and what it reads and writes) and from the files the team has written. No network, no DOM.

import { agentsOf, pendingApproval, testersInvited } from './model.js';
import { summaryOf } from './markdown.js';

export const STAGE_WORKFLOW = {
  discover: 'discover', 'awaiting-G1': 'discover', design: 'design', 'awaiting-G2': 'design', plan: 'plan', build: 'build',
  release: 'release', 'awaiting-G3': 'release', 'internal-alpha': 'internal-alpha', 'awaiting-G4': 'readiness',
  'external-testing': 'external-testing', 'awaiting-G5': 'readiness'
};
// Every workflow a product passes through, in order (for each department's inputs and outputs).
// harden: the hardening batch of the fast track (Factory's early-preview workflows), part of Build.
export const PRODUCT_WORKFLOWS = ['discover', 'design', 'plan', 'build-story', 'harden', 'release', 'internal-alpha', 'readiness', 'external-testing'];

export const CEO = { id: 'ceo', name: 'You (CEO)' };
export const CHIEF = { id: 'chief', name: 'Chief of Staff' };

// Everyone may add questions; they aren't anyone's deliverable, and adding one writes nothing.
const SHARED = new Set(['docs/open-questions.md']);
// Files the templates copy so the team has a pattern to follow: they never count as work done.
const TEMPLATE_FILE = /(^|\/)(_template\.md|0000-template\.md|\.gitkeep)$/;
// Documents that start as an empty frame: written once they hold what the team adds to them.
const WRITTEN_WHEN = {
  'docs/backlog.md': t => /STORY-\d+/.test(t), // it lists a story
  'docs/alpha-log.md': t => /^\|\s*20\d\d-\d\d-\d\d/m.test(t), // a session row starts with a date
  'CHANGELOG.md': t => /^##\s*\[\d/m.test(t), // a released version, not just [Unreleased]
  'docs/decisions.md': t => /^-\s*Q-\d+/m.test(t), // a decision line
  'docs/traceability.md': t => t.includes('AC-'), // it names an acceptance criterion
  // The design system: the template's style directions are empty and its choice is an italic placeholder
  // ("_A or B, CEO, YYYY-MM-DD_"); written once a direction is chosen and the directions are filled in.
  'docs/ux/design-system.md': t => /^\*\*Chosen:\*\*[ \t]*(?!_)\S/m.test(t) && /^\|\s*Keywords[^|\n]*\|[ \t]*[^|\s]/m.test(t),
  // A video's brief and script (paths relative to studio/<slug>/): the template leaves every field and hook empty,
  // or shows an italic example ("_e.g. Instagram Reels_").
  'brief.md': t => /^\s*-\s*\*\*[^*\n]+:\*\*[ \t]*(?!_)\S/m.test(t),
  'script.md': t => /^\s*\d+\.[ \t]*\S/m.test(t)
};

// Has the team written this file, rather than the template copied it? rel: the path relative to the product folder
// (e.g. 'docs/backlog.md'); text: its content. A main document (one with a "## Summary") is written once its Summary is.
export function isWritten(rel, text = '') {
  if (TEMPLATE_FILE.test(rel) || SHARED.has(rel)) return false;
  if (/^##\s+Summary\s*$/m.test(text)) return Boolean(summaryOf(text));
  const rule = WRITTEN_WHEN[rel];
  return rule ? rule(text) : true;
}

// Is a step's output written? true / false, or null when the app can't tell (code folders, files named by pattern).
// docs: Map of path (relative to the product folder) → { written }. A folder is written once it holds a written file
// other than the template's.
export function outputState(path, docs) {
  if (path.includes('<')) return null;
  if (path.endsWith('/')) {
    if (!path.startsWith('docs/')) return null;
    return [...docs].some(([rel, d]) => rel.startsWith(path) && d.written && !TEMPLATE_FILE.test(rel));
  }
  if (!path.endsWith('.md')) return null;
  const d = docs.get(path);
  return d ? d.written : false;
}

// Evidence that a step wrote a file. Like outputState, except that open questions are no one's output, and a document
// named by a pattern (docs/audits/release-<version>.md) counts once a written document matches it.
function wrote(path, docs) {
  if (SHARED.has(path)) return null;
  if (!path.includes('<') || !path.startsWith('docs/')) return outputState(path, docs);
  const re = new RegExp(`^${path.split(/<[^>]*>/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
  return [...docs].some(([rel, d]) => re.test(rel) && d.written);
}

// Where each step of the stage's workflow stands: done, active, upcoming, or optional (a step with a condition that
// hasn't started). The active step is the first whose outputs aren't written yet; at an awaiting-G stage it is the gate.
// The CEO's steps are never guessed done: a step that reads the open questions is done when none are left, inviting
// the testers when status.md's Log says so (testersInvited), any other when the file it writes is written. Until then it is the active step (once the steps before it are done) and the
// steps after it wait. A Chief of Staff step has no evidence of its own: it is done once a later step is reached.
export function stepStates(workflow, docs, stage, { questions = [], invited = false } = {}) {
  const steps = workflow?.steps || [];
  const complete = steps.map(s => {
    const outs = (s.writes || []).map(p => wrote(p, docs)).filter(x => x !== null);
    if (s.kind === 'agents') return outs.length ? outs.every(Boolean) : null;
    if (s.kind !== 'ceo') return null;
    if ((s.reads || []).includes('docs/open-questions.md')) return !questions.length;
    if (workflow.id === 'external-testing' && s.id === 'invite') return invited;
    return outs.length > 0 && outs.every(Boolean);
  });
  let active = -1;
  if (String(stage).startsWith('awaiting-')) active = steps.findIndex(s => s.kind === 'gate');
  if (active < 0) active = steps.findIndex((s, i) => complete[i] === false && !s.when);
  if (active < 0) {
    const lastDone = complete.lastIndexOf(true);
    active = steps.findIndex((s, i) => i > lastDone && complete[i] !== true && !s.when);
    if (active < 0) active = Math.max(0, Math.min(lastDone + 1, steps.length - 1));
  }
  return steps.map((step, i) => {
    let state = i < active ? 'done' : i === active ? 'active' : 'upcoming';
    if (step.when && state !== 'active' && complete[i] !== true) state = 'optional'; // the app can't tell whether its condition held
    return { step, state, complete: complete[i] };
  });
}

// Who owns each document (the "_Owner:" line in Factory's templates). When several agents share a step, an output goes to
// its owner if the owner is in the step; otherwise everyone in the step shares it.
export const OWNERS = {
  'docs/prd.md': 'product-owner', 'docs/market.md': 'market-analyst', 'docs/pricing.md': 'pricing-strategist',
  'docs/marketing-plan.md': 'campaign-manager', 'docs/beta-plan.md': 'market-analyst', 'docs/ux.md': 'ux-designer',
  'docs/architecture.md': 'architect', 'docs/adr/': 'architect', 'docs/compliance.md': 'compliance-officer',
  'docs/backlog.md': 'project-manager', 'docs/stories/': 'project-manager', 'docs/audits/': 'test-auditor',
  'docs/reviews/': 'code-reviewer', 'CHANGELOG.md': 'release-engineer', 'docs/release-notes.md': 'release-engineer'
};
const folderOf = p => (p.includes('<') ? p.replace(/[^/]*<[^>]*>[^/]*$/, '') : p);
export function outputsOf(step, agentIds) {
  return (step.writes || []).filter(w => {
    if (SHARED.has(w)) return false;
    const owner = OWNERS[folderOf(w)];
    return !owner || !(step.agents || []).includes(owner) || agentIds.includes(owner);
  });
}

const TASK_STATE = { done: 'done', active: 'doing', upcoming: 'next', optional: 'if needed', skipped: 'skipped' };
// Work that should be under way but whose people are all silenced (themselves or their department) is blocked.
const unlessSilenced = (who, state) => (state === 'doing' && who.length && who.every(w => w.active === false) ? 'blocked' : state);

// People in a step, grouped by department: [{ dept, deptName, who: [{ id, title, active }] }].
function byDepartment(ids, agents) {
  const out = new Map();
  for (const id of ids || []) {
    const a = agents[id] || { title: id, dept: 'unknown', deptName: 'Not in the org chart', active: true };
    if (!out.has(a.dept)) out.set(a.dept, { dept: a.dept, deptName: a.deptName, who: [] });
    out.get(a.dept).who.push({ id, title: a.title, active: a.active });
  }
  return [...out.values()];
}

/**
 * Tasks for one product. Input:
 *   product: { slug, name, stage, currentStory, round, gates, log }  (gates and log as parseStatus reads them)
 *   docs: Map rel → { written }   (the product's documents, relative to apps/<slug>/)
 *   stories: [{ id, title, status }]
 *   questions: [{ id, blocking, title }]  (open questions)
 *   workflows: company/workflows.json, org: company/org.json
 * Returns { workflow, steps, tasks, now } where each task is
 *   { key, product, productName, dept, deptName, who: [{ id, title, active }], what, state, outputs, inputs, story? }
 * and state is one of doing, waiting (for the CEO), blocked (everyone on it is silenced), next, if needed, done, skipped.
 */
export function productTasks({ product, docs, stories = [], questions = [], workflows, org }) {
  const agents = agentsOf(org);
  const wid = STAGE_WORKFLOW[product.stage];
  const byId = new Map((workflows?.workflows || []).map(w => [w.id, w]));
  const workflow = byId.get(wid) || null;
  const base = { product: product.slug, productName: product.name || product.slug };
  const tasks = [];
  const add = t => tasks.push({ ...base, outputs: [], inputs: [], who: [], ...t, key: `${product.slug}:${tasks.length}` });
  let steps = [];

  if (product.stage === 'build') {
    // Build: the stories are the tasks; build-story says who works on each.
    const bs = byId.get('build-story');
    const agentSteps = (bs?.steps || []).filter(s => s.kind === 'agents');
    const depts = byDepartment([...new Set(agentSteps.flatMap(s => s.agents || []))], agents);
    const first = agentSteps[0];
    const open = stories.filter(s => s.status !== 'done');
    for (const s of open) {
      const current = s.id === product.currentStory || s.status === 'in-progress';
      if (current) {
        const round = s.id === product.currentStory && product.round ? ` · round ${product.round.n} of ${product.round.max}` : '';
        for (const d of depts) {
          const roles = agentSteps.filter(st => (st.agents || []).some(a => d.who.some(w => w.id === a))).map(st => st.name.toLowerCase());
          add({ dept: d.dept, deptName: d.deptName, who: d.who, what: `${s.id} ${s.title}: ${roles.join(', ')}${round}`, state: unlessSilenced(d.who, 'doing'),
            story: s.id, outputs: agentSteps.flatMap(st => outputsOf(st, d.who.map(w => w.id))) });
        }
      } else if (s.status === 'ready' && first) {
        for (const d of byDepartment(first.agents, agents)) {
          add({ dept: d.dept, deptName: d.deptName, who: d.who, what: `${s.id} ${s.title}: ${first.name.toLowerCase()}`, state: 'next', story: s.id, outputs: outputsOf(first, d.who.map(w => w.id)) });
        }
      }
    }
    if (stories.length && !open.length) add({ dept: CHIEF.id, deptName: CHIEF.name, what: 'All stories are done: prepare the internal release', state: 'next' });
    if (!stories.length) add({ dept: CHIEF.id, deptName: CHIEF.name, what: 'No stories yet: the plan has to come first', state: 'next' });
    steps = (bs?.steps || []).map(step => ({ step, state: 'upcoming', complete: null }));
  } else if (workflow) {
    steps = stepStates(workflow, docs, product.stage, { questions, invited: testersInvited(product) });
    for (const { step, state } of steps) {
      const st = TASK_STATE[state];
      if (step.kind === 'agents') {
        for (const d of byDepartment(step.agents, agents)) {
          add({ dept: d.dept, deptName: d.deptName, who: d.who, what: step.name, does: step.does || '', state: unlessSilenced(d.who, st),
            outputs: outputsOf(step, d.who.map(w => w.id)), inputs: step.reads || [] });
        }
      } else if (step.kind === 'gate' || step.kind === 'ceo') {
        const gate = step.kind === 'gate' ? (/G\d/.exec(product.stage) || [])[0] || step.gate || '' : '';
        add({ dept: CEO.id, deptName: CEO.name, what: gate ? `Approve gate ${gate}` : step.name, state: state === 'active' ? 'waiting' : st,
          outputs: step.writes || [], inputs: step.reads || [] });
      } else {
        add({ dept: CHIEF.id, deptName: CHIEF.name, what: step.kind === 'workflow' ? `Runs “${byId.get(step.workflow)?.name || step.workflow}”` : step.name,
          state: st, outputs: step.writes || [], inputs: step.reads || [] });
      }
    }
  }
  // Open questions wait for the CEO at any step; when the step for answering them is the one waiting, it says so already.
  const blocking = questions.filter(q => q.blocking).length;
  const answering = tasks.some(t => t.state === 'waiting' && t.inputs.includes('docs/open-questions.md'));
  if (questions.length && !answering) {
    add({ dept: CEO.id, deptName: CEO.name, what: `Answer ${questions.length} open question${questions.length === 1 ? '' : 's'}${blocking ? ` (${blocking} blocking)` : ''}`,
      state: 'waiting', outputs: ['docs/decisions.md'], inputs: ['docs/open-questions.md'] });
  }
  return { workflow: product.stage === 'build' ? byId.get('build') || null : workflow, steps, tasks, now: nowLine(product, tasks) };
}

// One sentence: what is happening on this product right now.
export function nowLine(product, tasks) {
  if (product.stage === 'launched') return 'Launched. New work starts as a new version in Plan.';
  const waiting = tasks.filter(t => t.state === 'waiting');
  const doing = tasks.filter(t => t.state === 'doing');
  const parts = [];
  if (doing.length) {
    const depts = [...new Set(doing.map(t => t.deptName))];
    const what = [...new Set(doing.map(t => t.story || t.what))];
    parts.push(`${depts.join(', ')}: ${what.slice(0, 2).join('; ')}${what.length > 2 ? ` and ${what.length - 2} more` : ''}`);
  }
  if (waiting.length) parts.push(`waiting for you: ${waiting.map(t => t.what.replace(/^./, c => c.toLowerCase())).join('; ')}`);
  return parts.length ? parts.join(' · ').replace(/^./, c => c.toUpperCase()) : 'Nothing in progress.';
}

// Each department's part in a product, across every product workflow: the documents it needs and delivers (with whether
// each is written), what it's doing now, and its state: working, blocked (its current work waits on silenced staff),
// next, missing (a document it owed at an earlier stage is not written), done so far, later (not involved yet) or
// silenced. A document only a conditional step writes (one with `when`, such as the compliance review) is never owed:
// the app can't tell whether the condition held.
export function departmentParts({ product, docs, tasks, workflows, org }) {
  const agents = agentsOf(org);
  const byId = new Map((workflows?.workflows || []).map(w => [w.id, w]));
  const parts = new Map();
  for (const dep of org.departments || []) {
    if (dep.id === 'executive') continue;
    parts.set(dep.id, { dept: dep.id, deptName: dep.name, active: dep.active !== false, outputs: new Map(), inputs: new Map(), tasks: [] });
  }
  const isDoc = p => p.startsWith('docs/') || p.endsWith('.md');
  // at: the first stage that writes it; due: the first stage that must (Infinity when only conditional steps do).
  const addOutput = (outputs, path, at, required) => {
    const o = outputs.get(path) || { at, due: Infinity };
    if (required) o.due = Math.min(o.due, at);
    outputs.set(path, o);
  };
  PRODUCT_WORKFLOWS.forEach((wid, at) => {
    for (const step of byId.get(wid)?.steps || []) {
      if (step.kind !== 'agents') continue;
      for (const id of step.agents || []) {
        const part = parts.get(agents[id]?.dept); if (!part) continue;
        for (const w of outputsOf(step, [id])) if (isDoc(w)) addOutput(part.outputs, folderOf(w), at, !step.when);
        for (const r of step.reads || []) if (isDoc(r) && !part.inputs.has(folderOf(r))) part.inputs.set(folderOf(r), at);
      }
    }
  });
  const now = PRODUCT_WORKFLOWS.indexOf(product.stage === 'build' ? 'build-story' : STAGE_WORKFLOW[product.stage] || '');
  const past = product.stage === 'launched' ? PRODUCT_WORKFLOWS.length : now;
  for (const t of tasks) parts.get(t.dept)?.tasks.push(t);
  const out = [];
  for (const part of parts.values()) {
    const outputs = [...part.outputs].map(([path, { at, due }]) => ({ path, at, due, written: outputState(path, docs) }));
    const inputs = [...part.inputs].filter(([p]) => !part.outputs.has(p)).map(([path, at]) => ({ path, at, written: outputState(path, docs) }));
    if (!outputs.length && !inputs.length && !part.tasks.length) continue;
    const has = s => part.tasks.some(t => t.state === s);
    const earlier = outputs.some(o => o.at < past && o.written !== false) || has('done');
    const missing = outputs.filter(o => o.due < past && o.written === false).map(o => o.path);
    const state = !part.active ? 'silenced' : has('doing') ? 'working' : has('blocked') ? 'blocked'
      : has('next') ? 'next' : missing.length ? 'missing' : earlier ? 'done so far' : 'later';
    out.push({ dept: part.dept, deptName: part.deptName, state, tasks: part.tasks, outputs, inputs, missing });
  }
  const order = { working: 0, blocked: 1, next: 2, missing: 3, 'done so far': 4, later: 5, silenced: 6 };
  return out.sort((a, b) => order[a.state] - order[b.state]);
}

// A video's task: who works on it at its stage (docs/studio-process.md), or the CEO's approval it waits for.
const VIDEO_WORK = {
  brief: ['content-strategist', 'Write the brief', 'brief.md'], script: ['scriptwriter', 'Write the script', 'script.md'],
  storyboard: ['video-producer', 'Storyboard and prompts', 'storyboard.md'], production: ['video-producer', 'Produce the video', 'output/'],
  review: ['brand-reviewer', 'Brand and rights review', 'review.md']
};
export function videoTasks(video, org) {
  const agents = agentsOf(org);
  const base = { product: video.slug, productName: video.title || video.slug, kind: 'video', key: `video:${video.slug}` };
  if (video.stage === 'awaiting-approval') return [{ ...base, dept: CEO.id, deptName: CEO.name, who: [], what: 'Approve the final cut', state: 'waiting', outputs: [], inputs: ['review.md'] }];
  if (video.stage === 'approved') return [{ ...base, dept: CEO.id, deptName: CEO.name, who: [], what: 'Post it (only you post)', state: 'waiting', outputs: [], inputs: [] }];
  const approval = pendingApproval(video);
  if (approval) return [{ ...base, dept: CEO.id, deptName: CEO.name, who: [], what: `Approve the ${approval}`, state: 'waiting', outputs: [], inputs: [`${approval}.md`] }];
  const w = VIDEO_WORK[video.stage];
  if (!w) return [];
  const a = agents[w[0]] || { title: w[0], dept: 'studio', deptName: 'Media Studio', active: true };
  return [{ ...base, dept: a.dept, deptName: a.deptName, who: [{ id: w[0], title: a.title, active: a.active }], what: w[1], state: 'doing', outputs: [w[2]], inputs: [] }];
}
