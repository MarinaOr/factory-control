// Department modes: one-click presets of the departments' `active` flags in company/org.json, kept in Factory's
// company/modes.json. Pure functions: no DOM, no network. A mode only sets `active` flags; Factory's guard hook stops an
// agent of a silenced department, and the team stops or skips the step as the workflows say.
import { isDeptActive, isMemberActive } from './model.js';

const EXECUTIVE = 'executive';

// Offered when Factory has no company/modes.json; saving them creates the file.
export const BUILT_IN_MODES = [
  { id: 'full', name: 'Full company', about: 'Every department works: products, marketing, videos, finance and growth.',
    departments: { product: true, marketing: true, design: true, engineering: true, quality: true, studio: true, finance: true, bizdev: true } },
  { id: 'build', name: 'Just build software', about: 'Only the teams that make software: product, design, engineering and quality. Marketing, videos, finance and growth rest.',
    departments: { product: true, marketing: false, design: true, engineering: true, quality: true, studio: false, finance: false, bizdev: false } },
  { id: 'launch', name: 'Launch', about: 'Ship and tell people: product, marketing, engineering, quality, videos and finance. Design and growth rest.',
    departments: { product: true, marketing: true, design: false, engineering: true, quality: true, studio: true, finance: true, bizdev: false } }
];

// A new org with the mode's departments switched on or off. Members keep their own flags; departments the mode doesn't
// list keep their state; the Executive Office is never turned off. A department switched on that had no `active` key
// keeps none, so org.json changes only where it must.
export function applyMode(org, mode) {
  const next = JSON.parse(JSON.stringify(org));
  const wanted = mode?.departments || {};
  for (const d of next.departments || []) {
    if (!(d.id in wanted) || typeof wanted[d.id] !== 'boolean') continue;
    const on = d.id === EXECUTIVE || wanted[d.id];
    if (!on) d.active = false;
    else if ('active' in d) d.active = true;
  }
  return next;
}

// The first mode that lists departments and whose listed departments all match org.json (members don't count), or
// null: "Custom". A mode listing none would match any org, so it is never current.
export function currentMode(org, modes) {
  const byId = new Map((org.departments || []).map(d => [d.id, d]));
  return (modes || []).find(m => Object.keys(m.departments || {}).length > 0 && Object.entries(m.departments).every(([id, on]) => byId.has(id) && isDeptActive(byId.get(id)) === (on || id === EXECUTIVE))) || null;
}

// What a switch from org to nextOrg stops, skips or brings back, in plain words for the preview.
export function modeImpact(org, nextOrg, workflows, rules = {}) {
  const depts = org.departments || [], nextById = new Map((nextOrg.departments || []).map(d => [d.id, d]));
  const member = (o, id) => { for (const d of o.departments || []) for (const m of d.members || []) if (m.id === id) return [d, m]; return null; };
  const activeIn = (o, id) => { const x = member(o, id); return x ? isMemberActive(...x) : false; };
  const required = new Set((rules.required || []).map(r => `${r.workflow} › ${r.step}`));
  const never = new Set(rules.skip_rules?.never_agents || []);
  const agentSteps = (workflows?.workflows || []).flatMap(w => (w.steps || []).filter(s => s.kind === 'agents' && (s.agents || []).length).map(s => [w, s]));

  const silenced = depts.filter(d => isDeptActive(d) && nextById.has(d.id) && !isDeptActive(nextById.get(d.id))).map(d => {
    const mine = new Set((d.members || []).filter(m => isMemberActive(d, m)).map(m => m.id)); // newly silenced by this switch
    const steps = agentSteps.filter(([, s]) => s.agents.some(a => mine.has(a))).map(([w, s]) => {
      const whole = s.agents.every(a => !activeIn(nextOrg, a));
      // A required step, or one whose never-skipped agent (tests, audits, review, compliance) is off, can't go on without
      // them: the team stops there, even when others on the step are still on.
      const stops = required.has(`${w.id} › ${s.id}`) || s.agents.some(a => never.has(a) && !activeIn(nextOrg, a));
      return { workflow: w.id, workflowName: w.name || w.id, step: s.id, stepName: s.name || s.id, agents: s.agents.filter(a => mine.has(a)), whole,
        outcome: stops ? 'stops here' : 'skipped and reported' };
    });
    return { dept: d.id, name: d.name || d.id, steps };
  });
  const backOn = depts.filter(d => !isDeptActive(d) && nextById.has(d.id) && isDeptActive(nextById.get(d.id))).map(d => ({ dept: d.id, name: d.name || d.id }));

  // What the workflows can't show: the company-wide effects, from the departments and agents this switch silences.
  const off = id => silenced.some(s => s.dept === id);
  const agentOff = id => activeIn(org, id) && !activeIn(nextOrg, id);
  const effects = [];
  if (off('finance')) effects.push('No cost notes: anything that costs money waits for you without one (rule 10)');
  if (off('bizdev') || agentOff('org-designer')) effects.push('The monthly KPI review stops before its proposals', 'Ask Claude changes that need a design stop and tell you');
  if (off('studio')) effects.push('Videos pause');
  if (off('quality')) effects.push("Building stops: tests, test audits and code review can't run");
  return { silenced, backOn, effects };
}
