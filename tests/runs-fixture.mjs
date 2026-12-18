// Test helper (not a test file): lines of metrics/runs.jsonl made by Factory's own scripts/run-metrics.py (`record`,
// without --push), so the fixture's format cannot drift from what factory-command.yml records.
//
// recordRun(spec) → one JSON line (string). spec:
//   { issue, title, event = 'issues', runId, attempt = 1, started, conclusion = 'success', branch,
//     model = 'claude-opus-4-1', turns = 12, input, output, cacheRead, cacheWrite, ms, cost, noResult = false }
//   noResult: the run left no execution file (it failed early or was cancelled), so every number is null.
//   root: the checkout run-metrics.py looks in for apps/<slug> and studio/<slug> (default: the Factory export).
// runsJsonl(specs) → the file: one line per spec, each ending in "\n".
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FACTORY } from './factory-files.mjs';

const SCRIPT = 'scripts/run-metrics.py';

export function recordRun(spec) {
  const script = join(resolve(FACTORY), SCRIPT), root = spec.root || resolve(FACTORY);
  if (!existsSync(script)) throw new Error(`FACTORY_DIR=${FACTORY} is set, but ${SCRIPT} is missing there`);
  const dir = mkdtempSync(join(tmpdir(), 'fc-run-'));
  const exec = join(dir, 'execution.json');
  if (!spec.noResult) {
    writeFileSync(exec, JSON.stringify([
      { type: 'system', subtype: 'init', model: spec.model || 'claude-opus-4-1', session_id: 'x' },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'never recorded' }] } },
      { type: 'result', subtype: spec.conclusion === 'failure' ? 'error_during_execution' : 'success', is_error: spec.conclusion === 'failure',
        num_turns: spec.turns ?? 12, duration_ms: spec.ms, total_cost_usd: spec.cost, result: 'never recorded',
        usage: { input_tokens: spec.input, output_tokens: spec.output, cache_read_input_tokens: spec.cacheRead, cache_creation_input_tokens: spec.cacheWrite } }
    ]));
  }
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME || dir,
    GITHUB_RUN_ID: String(spec.runId ?? 1000 + spec.issue), GITHUB_RUN_ATTEMPT: String(spec.attempt ?? 1), GITHUB_REPOSITORY: 'o/Factory',
    GITHUB_SERVER_URL: 'https://github.com', GITHUB_EVENT_NAME: spec.event || 'issues',
    FACTORY_ISSUE_NUMBER: String(spec.issue), FACTORY_ISSUE_TITLE: spec.title, FACTORY_BRANCH: spec.branch || `claude/issue-${spec.issue}-20261201-0900`,
    FACTORY_RUN_STARTED_AT: spec.started || '2026-12-01T09:00:00Z', FACTORY_CONCLUSION: spec.conclusion || 'success', FACTORY_BILLING: 'subscription'
  };
  const r = spawnSync('python3', [script, 'record', '--execution-file', spec.noResult ? join(dir, 'missing.json') : exec, '--root', root],
    { env, encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw new Error(`run-metrics.py record failed (${r.status}): ${r.stderr || r.error}`);
  const line = r.stdout.split('\n').find(l => l.startsWith('{'));
  if (!line) throw new Error(`run-metrics.py record printed no record: ${r.stdout}`);
  return line;
}

export const runsJsonl = specs => specs.map(s => `${recordRun(s)}\n`).join('');

// run-metrics.py's parse_title(title) for each title, with no checkout to look in: [[kind, slug | null], …].
export function parseTitles(titles) {
  const script = join(resolve(FACTORY), SCRIPT);
  if (!existsSync(script)) throw new Error(`FACTORY_DIR=${FACTORY} is set, but ${SCRIPT} is missing there`);
  const code = 'import importlib.util, json, sys\n' +
    'spec = importlib.util.spec_from_file_location("rm", sys.argv[1]); rm = importlib.util.module_from_spec(spec); spec.loader.exec_module(rm)\n' +
    'print(json.dumps([list(rm.parse_title(t)) for t in json.load(sys.stdin)]))';
  const r = spawnSync('python3', ['-I', '-c', code, script], { input: JSON.stringify(titles), encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw new Error(`parse_title failed: ${r.stderr || r.error}`);
  return JSON.parse(r.stdout);
}

// Factory's own scripts/workflows.py validate(data, rules, org): its list of errors.
export function pythonValidate(data, rules, org) {
  const script = join(resolve(FACTORY), 'scripts/workflows.py');
  if (!existsSync(script)) throw new Error(`FACTORY_DIR=${FACTORY} is set, but scripts/workflows.py is missing there`);
  const code = 'import importlib.util, json, sys\n' +
    'spec = importlib.util.spec_from_file_location("wf", sys.argv[1]); wf = importlib.util.module_from_spec(spec); spec.loader.exec_module(wf)\n' +
    'd = json.load(sys.stdin); print(json.dumps(wf.validate(d["data"], d["rules"], d["org"])))';
  const r = spawnSync('python3', ['-I', '-c', code, script], { input: JSON.stringify({ data, rules, org }), encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw new Error(`workflows.py validate failed: ${r.stderr || r.error}`);
  return JSON.parse(r.stdout);
}
