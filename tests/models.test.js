// MODEL-1 and MODEL-3: which model each agent runs on, from the `model:` line of its .claude/agents/<id>.md front matter.
// Run on Factory's real agent files and docs/process.md ("Models"), as set by Factory PR #13.
//
// Signatures chosen for these tests (js/model.js):
//   agentModel(markdown) → 'opus' | 'sonnet' | 'haiku' | 'inherit' | … the `model:` value of the front matter, trimmed;
//     '' when there is no front matter or it names no model. A `model:` line in the body does not count.
//   MODEL_LABEL → { opus: 'Opus (strongest)', sonnet: 'Sonnet', haiku: 'Haiku (light)', inherit: 'Same as your session' }
//   agentMarkdown({ … }) (exists) → the new agent's file, now with `model: sonnet` (MODEL-3-1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../js/model.js';
import { needsFactory, readFactory, factoryJson } from './factory-files.mjs';

const agentModel = md => {
  if (typeof model.agentModel !== 'function') throw new Error('js/model.js has no function agentModel');
  return model.agentModel(md);
};
const label = () => {
  if (!model.MODEL_LABEL || typeof model.MODEL_LABEL !== 'object') throw new Error('js/model.js has no MODEL_LABEL');
  return model.MODEL_LABEL;
};
const agentFile = (model = 'opus', extra = '') => `---\nname: test-engineer\ndescription: Test engineer.\ntools: Read, Write\n${model === null ? '' : `model: ${model}\n`}${extra}---\n\nYou are the Test Engineer.\n`;

// ---------- MODEL-1-1 agentModel ----------

test('MODEL-1-1: agentModel reads the model of the front matter', () => {
  for (const m of ['opus', 'sonnet', 'haiku', 'inherit']) assert.equal(agentModel(agentFile(m)), m);
  assert.equal(agentModel(agentFile('sonnet  ')), 'sonnet', 'trailing spaces are not part of it');
  assert.equal(agentModel(agentFile('haiku').replace(/\n/g, '\r\n')), 'haiku', 'Windows line endings');
  assert.equal(agentModel('---\nmodel: opus\nname: x\n---\nBody\n'), 'opus', 'wherever it is in the front matter');
});

test('MODEL-1-1: agentModel returns \'\' when the front matter names no model', () => {
  assert.equal(agentModel(agentFile(null)), '');
  assert.equal(agentModel(agentFile(null) + '\nmodel: opus\n'), '', 'a model: line in the body does not count');
  assert.equal(agentModel('# Notes\n\nmodel: opus\n'), '', 'no front matter');
  assert.equal(agentModel('---\nname: x\nmodel:\n---\n'), '', 'an empty model');
  assert.equal(agentModel(''), '');
});

const NEEDS = needsFactory('company/org.json', 'docs/process.md', '.claude/agents/test-engineer.md');
const agents = () => factoryJson('company/org.json').departments.flatMap(d => d.members).filter(m => m.kind === 'agent');
// docs/process.md "## Models": | `opus` (strongest) | architect, test-engineer, … | why |
function processModels() {
  const doc = readFactory('docs/process.md');
  const part = doc.slice(doc.indexOf('\n## Models\n'), doc.indexOf('\n## ', doc.indexOf('\n## Models\n') + 5));
  const out = {};
  for (const row of part.split('\n').filter(l => /^\| `[a-z]+`/.test(l))) {
    const [, m, list] = /^\| `([a-z]+)`[^|]*\| ([^|]+)\|/.exec(row);
    for (const id of list.split(',').map(s => s.trim()).filter(Boolean)) out[id] = m;
  }
  return out;
}

test('MODEL-1-1: every agent file of Factory names the model docs/process.md gives it', NEEDS, () => {
  const table = processModels(), list = agents();
  assert.ok(list.length >= 20 && Object.keys(table).length === list.length, `fixture check: process.md lists every agent (${Object.keys(table).length} of ${list.length})`);
  for (const a of list) assert.equal(agentModel(readFactory(`.claude/agents/${a.id}.md`)), table[a.id], a.id);
});

test('MODEL-1-1: the real models of the test engineer, the developer and the tools scout', NEEDS, () => {
  assert.equal(agentModel(readFactory('.claude/agents/test-engineer.md')), 'opus');
  assert.equal(agentModel(readFactory('.claude/agents/developer.md')), 'sonnet');
  assert.equal(agentModel(readFactory('.claude/agents/tools-scout.md')), 'haiku');
});

// ---------- MODEL-1-2 MODEL_LABEL ----------

test('MODEL-1-2: MODEL_LABEL names each model in plain words', () => {
  const l = label();
  assert.deepEqual({ opus: l.opus, sonnet: l.sonnet, haiku: l.haiku, inherit: l.inherit },
    { opus: 'Opus (strongest)', sonnet: 'Sonnet', haiku: 'Haiku (light)', inherit: 'Same as your session' });
});

test('MODEL-1-2: every model Factory uses has a label', NEEDS, () => {
  const l = label();
  for (const a of agents()) {
    const m = agentModel(readFactory(`.claude/agents/${a.id}.md`));
    assert.ok(typeof l[m] === 'string' && l[m].length, `${a.id}: ${m}`);
  }
});

// ---------- MODEL-3-1 a new agent ----------

test('MODEL-3-1: a new agent made in the app runs on sonnet, not inherit', () => {
  const md = model.agentMarkdown({ id: 'data-analyst', title: 'Data Analyst', description: 'Use for metrics.', tools: ['Read', 'Grep'], department: 'Product', mission: '', instructions: '' });
  assert.match(md, /^---\n[\s\S]*?\nmodel: sonnet\n[\s\S]*?---\n/);
  assert.doesNotMatch(md, /model: inherit/);
  assert.equal(agentModel(md), 'sonnet');
});
