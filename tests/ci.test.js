// MF-8-5: the tests on Factory's real files fail when FACTORY_DIR points nowhere, instead of skipping silently.
// Without FACTORY_DIR (CI cannot read the private Factory repository) they are skipped, and the skip says why.
// Each test file below is run in a child `node --test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TESTS = new URL('.', import.meta.url).pathname;
const REAL_DATA = ['model.test.js', 'markdown.test.js', 'written.test.js', 'ceo-steps.test.js', 'departments.test.js', 'waiting.test.js', 'review2.test.js', 'kpi.test.js', 'modes.test.js', 'models.test.js', 'questions.test.js', 'accounting.test.js', 'acc-r2.test.js', 'pathex.test.js', 'pathex-early.test.js'];
// Files whose tests all pass today, so their exit code shows the FACTORY_DIR handling alone.
const STABLE = ['model.test.js', 'markdown.test.js'];

function runFile(file, factoryDir) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // a child run must report on its own, not to this runner
  delete env.FACTORY_DIR;
  if (factoryDir !== undefined) env.FACTORY_DIR = factoryDir;
  // Run from an empty folder so that the default ../factory does not exist either.
  const cwd = join(mkdtempSync(join(tmpdir(), 'fc-ci-')), 'repo'); mkdirSync(cwd);
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join(TESTS, file)], { cwd, env, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('MF-8-5: with FACTORY_DIR set to a missing folder, the real-data tests fail', () => {
  for (const file of REAL_DATA) {
    const r = runFile(file, '/nonexistent/factory');
    assert.notEqual(r.status, 0, `${file} must fail`);
    assert.match(r.out, /^not ok /m, `${file}: a test fails`);
    assert.match(r.out, /FACTORY_DIR=\/nonexistent\/factory is set, but .+ is missing/, `${file}: the failure says what is missing`);
    assert.doesNotMatch(r.out, /# SKIP/, `${file}: nothing is skipped`);
  }
});

test('MF-8-5: without FACTORY_DIR, the real-data tests are skipped with a clear reason', () => {
  for (const file of REAL_DATA) {
    const r = runFile(file, undefined);
    const skips = r.out.split('\n').filter(l => /# SKIP/.test(l));
    assert.ok(skips.length > 0, `${file}: its real-data tests are skipped`);
    for (const line of skips) assert.match(line, /# SKIP FACTORY_DIR is not set and .*factory.* is missing/, `${file}: the skip says why: ${line}`);
  }
  for (const file of STABLE) assert.equal(runFile(file, undefined).status, 0, `${file} passes in CI`);
});
