// Test helper (not a test file): the KPI fixture shared by tests/kpi.test.js and tests/e2e.mjs.
// Eight CEO commands (factory-command issues #201-#208), their pull requests and the runs run-metrics.py recorded,
// dated back from `now` so the 30- and 90-day periods hold the same changes whenever the tests run.
//
// kpiData(now) → { issues, pulls, runSpecs } (runSpecs: for runsJsonl in tests/runs-fixture.mjs)
// EXPECTED: what the KPI definitions in Factory's docs/process.md ("KPIs") give for it (worked out by hand below).
const H = 3600e3, D = 24 * H;
const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

export const XSS_TITLE = '[factory] Change the setup: <img src=x onerror="window.__kpiPwned=1"> a Legal team';

export function kpiData(now = Date.now()) {
  const at = days => Math.floor((now - days * D) / H) * H; // on the hour, `days` before now
  const issue = (number, title, days, { state = 'closed', closedAfter = 1 * H } = {}) => ({
    number, title, state, labels: [{ name: 'factory-command' }], user: { login: 'ceo' }, comments: 0, body: 'A command.',
    created_at: iso(at(days)), updated_at: iso(at(days) + closedAfter), closed_at: state === 'closed' ? iso(at(days) + closedAfter) : null,
    html_url: `https://github.com/o/Factory/issues/${number}`
  });
  const pull = (number, head, created, mergedAfter) => ({
    number, title: `fix: change ${number}`, state: 'closed', head: { ref: head, sha: `s${number}` }, base: { ref: 'main' }, user: { login: 'claude[bot]' },
    created_at: iso(created), closed_at: iso(created + (mergedAfter ?? 1 * H)), merged_at: mergedAfter === null ? null : iso(created + mergedAfter),
    html_url: `https://github.com/o/Factory/pull/${number}`
  });
  const issues = [
    issue(201, '[factory] Next step for tidy-tasks', 5),
    issue(202, '[factory] Next step for budget-buddy', 10),
    issue(203, '[factory] Company status report', 2, { state: 'open' }),
    issue(204, '[factory] Approve gate G1 for recipe-planner', 20, { closedAfter: 24 * H }),
    issue(205, '[factory] Next step for tidy-tasks', 60, { closedAfter: 48 * H }),
    issue(206, '[factory] Next step for tidy-tasks', 200, { closedAfter: 2 * H }),
    issue(207, '[factory] Next step for tidy-tasks', 3),
    issue(208, XSS_TITLE, 1),
    // A pull request carrying the label: GitHub lists it among the issues; it is not a change.
    { ...issue(299, '[factory] Next step for tidy-tasks', 4), pull_request: { url: 'https://api.github.com/repos/o/Factory/pulls/299' } }
  ];
  const pulls = [
    pull(301, 'claude/issue-201-20261213-1000', at(5), 4 * H), // merged 4 h after the issue was opened
    pull(311, 'claude/issue-201-20261214-0900', at(5) + 2 * H, 30 * H), // merged later: the earliest merge wins
    pull(312, 'claude/issue-202-20261208-0900', at(10), null), // closed without merging: ignored
    pull(302, 'claude/issue-202-20261208-1000', at(10), 10 * H),
    pull(305, 'claude/issue-205-20261019-0800', at(60), 48 * H),
    pull(306, 'claude/issue-206-20260601-0800', at(200), 2 * H),
    pull(307, 'claude/issue-207-20261215-0800', at(3), 1 * H),
    pull(320, 'claude/issue-2010-20261216-0800', at(1), 1 * H), // issue #2010, not #201
    pull(321, 'feature/issue-204-by-hand', at(20), 3 * H) // not the action's branch: #204 stays unmerged
  ];
  const t = n => issues.find(i => i.number === n).title;
  const runSpecs = [
    { issue: 201, title: t(201), started: iso(at(5)), ms: 600000, input: 1000, output: 2000, cacheRead: 50000, cacheWrite: 5000, cost: 0.5 },
    { issue: 201, title: t(201), event: 'issue_comment', runId: 2201, started: iso(at(5) + H), conclusion: 'failure', ms: 120000, input: 100, output: 200, cacheRead: 3000, cacheWrite: 0, cost: 0.05 },
    { issue: 202, title: t(202), started: iso(at(10)), ms: 1200000, input: 2000, output: 3000, cacheRead: 100000, cacheWrite: 10000, cost: 1.2 },
    { issue: 203, title: t(203), started: iso(at(2)), ms: 300000, input: 500, output: 500, cacheRead: 9000, cacheWrite: 0, cost: 0.1 },
    { issue: 204, title: t(204), started: iso(at(20)), conclusion: 'failure', noResult: true },
    { issue: 205, title: t(205), started: iso(at(60)), ms: 1800000, input: 20000, output: 30000, cacheRead: 140000, cacheWrite: 10000, cost: 2 }
  ];
  return { issues, pulls, runSpecs };
}

// Per change: [hours to merge, runs, agent minutes, tokens, cost, failed runs, state, slug, kind].
//   201  4 h, 2 runs, 12 min, 61,300 tokens (1,100 in, 2,200 out, 53,000 cache read, 5,000 cache write), 0.55, 1 failed
//   202 10 h, 1 run, 20 min, 115,000, 1.20        203 open, 1 run, 5 min, 10,000, 0.10 (Company)
//   204 abandoned, 1 run with no numbers, 1 failed  205 48 h, 1 run, 30 min, 200,000, 2.00 (60 days ago)
//   206  2 h, no runs (200 days ago)               207 1 h, no runs                208 abandoned, no runs (Company)
export const EXPECTED = {
  d30: { changes: 6, merged: 3, open: 1, abandoned: 2, hoursMedian: 4, hoursAverage: 5, agentMinutesMedian: 12, agentMinutes: 37,
    tokensMedian: 61300, tokensTotal: 186300, cost: 1.85, runs: 5, failedRuns: 2 },
  d90: { changes: 7, merged: 4, hoursMedian: 7, hoursAverage: 15.75, tokensMedian: 88150, tokensTotal: 386300 },
  all: { changes: 8, merged: 5, hoursMedian: 4, hoursAverage: 13, tokensTotal: 386300 }
};
