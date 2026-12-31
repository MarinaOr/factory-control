// Test helper (not a test file): Factory's real files, for the tests that check the app against them.
//
// Where the files are: FACTORY_DIR, or ../factory next to this repository's working directory.
// - FACTORY_DIR set: the real-data tests always run. A missing file makes them FAIL; they never skip silently.
// - FACTORY_DIR not set and ../factory missing (as in CI, which cannot read the private Factory repository): they are
//   skipped, and the skip prints why.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const FACTORY = process.env.FACTORY_DIR || '../factory';

// Options for test(): { skip: '<reason>' } when the files can't be there, else {} (the test runs).
export function needsFactory(...paths) {
  if (process.env.FACTORY_DIR) return {};
  const missing = paths.find(p => !existsSync(join(FACTORY, p)));
  return missing === undefined ? {} : {
    skip: `FACTORY_DIR is not set and ${join(FACTORY, missing)} is missing: real-data test skipped (CI cannot read the private Factory repository)`
  };
}

// A file from the Factory checkout. Throws (so the test fails) when it is missing.
export function readFactory(path) {
  const file = join(FACTORY, path);
  if (!existsSync(file)) throw new Error(`FACTORY_DIR=${FACTORY} is set, but ${path} is missing there`);
  return readFileSync(file, 'utf8');
}
export const factoryJson = path => JSON.parse(readFactory(path));

// Which light path Factory's scripts/workflows.py allows: 'main' (build-story › audit) or 'early' (harden › audit,
// the fast track, CEO decision 2026-12-31). Throws when it allows neither or both.
export function lightPathGeneration() {
  const py = readFactory('scripts/workflows.py');
  const early = /ALLOWED_PATH_EXCEPTIONS = \{\("harden", "audit", "test-auditor"\)/.test(py);
  const main = /ALLOWED_PATH_EXCEPTIONS = \{\("build-story", "audit", "test-auditor"\)/.test(py);
  if (early === main) throw new Error(`fixture check: ${join(FACTORY, 'scripts/workflows.py')} must allow exactly one of the two known light-path keys`);
  return early ? 'early' : 'main';
}

// Every file of a Factory template folder (e.g. templates/app), rendered with the given values:
// Map of path relative to the folder → text.
export function templateFiles(dir, values) {
  const root = join(FACTORY, dir);
  if (!existsSync(root)) throw new Error(`FACTORY_DIR=${FACTORY} is set, but ${dir} is missing there`);
  const out = new Map();
  const walk = rel => {
    for (const name of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(join(root, r)).isDirectory()) walk(r);
      else out.set(r, Object.entries(values).reduce((t, [k, v]) => t.split(`{{${k}}}`).join(v), readFileSync(join(root, r), 'utf8')));
    }
  };
  walk('');
  return out;
}

// A new product as Factory creates it from templates/app.
export const newProductFiles = (slug = 'tidy-tasks') =>
  templateFiles('templates/app', { APP_SLUG: slug, APP_IDEA: 'A shared to-do list for small households', DATE: '2026-12-10' });

// Filled-in versions of documents, as the team would leave them.
export const WRITTEN = {
  summary: (text, summary) => text.replace(/## Summary\n[\s\S]*?(?=\n## |\n?$)/, `## Summary\n${summary}\n`),
  backlog: text => `${text.trimEnd()}\n| 1 | STORY-001 Add a task | S | ready | | |\n`,
  story: '# STORY-001: Add a task\n\n- **Status:** ready\n- **Size:** S\n- **Covers:** FR-1\n\n## Acceptance criteria\n- **AC-001-1:** Given an empty list, when I add "Buy milk", then it is listed.\n',
  adr: '# ADR-0001: Use a static web app\n\n- **Status:** accepted\n\nOne page, no server.\n',
  // The design system once the CEO chose a direction (Factory main since 2026-12-26: Design writes docs/ux/).
  designSystem: text => text.replace('| Keywords (3–5) | | |', '| Keywords (3–5) | calm, tidy, friendly | bold, playful, bright |')
    .replace(/\*\*Chosen:\*\* _A or B, CEO, YYYY-MM-DD_/, '**Chosen:** A, CEO, 2026-12-12'),
  mockup: '<!doctype html>\n<title>Tidy Tasks, direction A</title>\n<main><h1>Your list</h1></main>\n',
  // The project manager's resource plan (Factory's KPI branch: Plan writes docs/resources.md), with one saving.
  resources: text => WRITTEN.summary(text, 'Three small stories: the scope review is skipped.')
    .replace(/(\| Date \| Step skipped or shrunk[^\n]*\n\|[-| ]+\|\n)/, '$1| 2026-12-12 | Scope review skipped | 3 stories only | 12,000 | 15 |\n')
};

// Fills in the resource plan when the template has one (Factory's KPI branch), so Plan's first step can be done on either
// version of Factory. files: Map of rel → text (changed in place and returned).
export function withResourcePlan(files) {
  if (files.has('docs/resources.md')) files.set('docs/resources.md', WRITTEN.resources(files.get('docs/resources.md')));
  return files;
}
