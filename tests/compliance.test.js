// MF-1: no real product is named in this public repository (products stay internal until G4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
// Written in pieces so that this file does not contain the words it looks for.
const BANNED = [['pure', 'skin'], ['skin', ' care'], ['sensitive', ' skin']].map(p => p.join(''));
const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.md', '.json', '.webmanifest', '.yml', '.txt', '']);
const SKIP_DIRS = new Set(['node_modules', 'screenshots', '.git']);

function files(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return TEXT.has(extname(path)) ? [path] : [];
  return readdirSync(path).filter(n => !SKIP_DIRS.has(n)).flatMap(n => files(join(path, n)));
}

test('MF-1-1: no file in js/, tests/, css/, README.md, index.html or sw.js names the internal product', () => {
  const scanned = ['js', 'tests', 'css', 'README.md', 'index.html', 'sw.js'].flatMap(p => files(join(ROOT, p)));
  assert.ok(scanned.some(f => f.endsWith('js/markdown.js')) && scanned.some(f => f.endsWith('tests/e2e.mjs')), 'the scan reaches the app and its tests');
  const hits = [];
  for (const f of scanned) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      for (const word of BANNED) if (line.toLowerCase().includes(word)) hits.push(`${f.slice(ROOT.length)}:${i + 1}: "${word}"`);
    });
  }
  assert.deepEqual(hits, [], `use the demo product "Tidy Tasks" (tidy-tasks) instead:\n${hits.join('\n')}`);
});

test('MF-1-1: the demo product is "Tidy Tasks" and the markdown comment uses "PRD — demo"', () => {
  const e2e = readFileSync(join(ROOT, 'tests/e2e.mjs'), 'utf8');
  assert.match(e2e, /'tidy-tasks'/);
  assert.match(e2e, /Tidy Tasks/);
  assert.match(e2e, /A shared to-do list for small households/);
  assert.match(e2e, /Recipe Planner/, 'the second demo stays');
  assert.match(readFileSync(join(ROOT, 'js/markdown.js'), 'utf8'), /"PRD — demo"/);
});
