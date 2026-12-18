// The KPIs, exactly as Factory's docs/process.md ("KPIs") defines them. Pure functions: no DOM, no network.
//   Data: metrics/runs.jsonl on the branch factory-metrics (one line per command run on GitHub, written by
//   scripts/run-metrics.py), the factory-command issues and their pull requests, story files and resources.md.

const SCHEMA = 1;
const SLUG = /^[a-z][a-z0-9-]{1,40}$/;
const TOKEN_FIELDS = { input: 'input_tokens', output: 'output_tokens', cacheRead: 'cache_read_input_tokens', cacheWrite: 'cache_creation_input_tokens' };
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// Σ of the numbers in values, or null when there is none (a missing number is never read as 0).
const sum = values => { const nums = values.filter(isNum); return nums.length ? nums.reduce((a, b) => a + b, 0) : null; };
const median = values => {
  const nums = values.filter(isNum).sort((a, b) => a - b), n = nums.length;
  return n ? (n % 2 ? nums[(n - 1) / 2] : (nums[n / 2 - 1] + nums[n / 2]) / 2) : null;
};
const average = values => { const nums = values.filter(isNum); return nums.length ? sum(nums) / nums.length : null; };
const ratio = (a, b) => (b ? a / b : null);

// ---------- runs.jsonl ----------
// → { runs: [record], skipped }. Blank lines are ignored; broken lines and records of another schema are skipped and counted.
export function parseRuns(text) {
  const runs = []; let skipped = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let r;
    try { r = JSON.parse(line); } catch { skipped++; continue; }
    if (!r || typeof r !== 'object' || Array.isArray(r) || r.schema !== SCHEMA) { skipped++; continue; }
    runs.push(r);
  }
  return { runs, skipped };
}

// The command kind and the product or video slug of an issue title, as run-metrics.py's parse_title does.
// slugs: the products and videos known (run-metrics.py looks for apps/<word> and studio/<word> in its checkout).
export function parseTitle(title, slugs = null) {
  const text = String(title || '').replace(/^\s*\[factory\]\s*/i, '').trim();
  let slug = null, head, rest;
  const slash = /^\/([a-z][a-z0-9-]*)\s*(.*)$/.exec(text);
  if (slash) {
    [, head, rest] = slash;
    const first = (rest.split(/\s+/).filter(Boolean)[0] || '').toLowerCase();
    if ((head === 'new-app' || head === 'new-video') && SLUG.test(first)) slug = first;
  } else {
    const colon = /[:\u2014\u2013]/.exec(text);
    const m = /^(.*?)\s+for\s+(\S+)/i.exec(colon ? text.slice(0, colon.index) : text);
    if (m) {
      head = m[1]; rest = text.slice(m[1].length);
      const candidate = m[2].replace(/^[`'".,:;()]+|[`'".,:;()]+$/g, '').toLowerCase();
      slug = SLUG.test(candidate) ? candidate : null;
    } else {
      head = text.split(/[:\u2014\u2013]/)[0]; rest = text;
    }
  }
  if (slug === null && slugs) slug = (rest.toLowerCase().match(/[a-z][a-z0-9-]{1,40}/g) || []).find(w => slugs.has(w)) || null;
  const trim = s => s.replace(/^-+|-+$/g, '');
  const kind = trim(trim(head.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 40)) || 'command';
  return { kind, slug };
}

// ---------- changes ----------
// One change per CEO command (a factory-command issue). slugs (optional): known product and video slugs, to find the
// product a title names without "for <slug>", as run-metrics.py does in its checkout.
export function changesFrom({ issues = [], pulls = [], runs = [], slugs = null }) {
  const runsOf = new Map();
  for (const r of runs) {
    if (!isNum(r.issue_number)) continue;
    if (!runsOf.has(r.issue_number)) runsOf.set(r.issue_number, []);
    runsOf.get(r.issue_number).push(r);
  }
  const merged = pulls.filter(p => p.merged_at && typeof p.head?.ref === 'string')
    .sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at));
  return issues.filter(i => !i.pull_request).map(issue => {
    const n = issue.number, own = runsOf.get(n) || [];
    const parsed = parseTitle(issue.title, slugs);
    const kind = own.find(r => r.kind)?.kind || parsed.kind;
    const slug = own.find(r => r.slug)?.slug || parsed.slug || null;
    const pr = merged.find(p => p.head.ref.startsWith(`claude/issue-${n}-`)) || null;
    const tokens = { total: sum(own.map(r => sum(Object.values(TOKEN_FIELDS).map(f => r[f])))) };
    for (const [k, f] of Object.entries(TOKEN_FIELDS)) tokens[k] = sum(own.map(r => r[f]));
    const ms = sum(own.map(r => r.duration_ms));
    return {
      number: n, title: issue.title || '', slug, kind, created: issue.created_at, pr, merged: pr ? pr.merged_at : null,
      state: pr ? 'merged' : issue.state === 'closed' ? 'abandoned' : 'open',
      hours: pr ? (Date.parse(pr.merged_at) - Date.parse(issue.created_at)) / 3600e3 : null,
      runs: own.length, agentMinutes: ms === null ? null : ms / 60000, tokens, cost: sum(own.map(r => r.cost_usd_equivalent)),
      failedRuns: own.filter(r => r.conclusion === 'failure').length
    };
  });
}

// ---------- the headline numbers ----------
function totals(changes) {
  const merged = changes.filter(c => c.state === 'merged');
  const tokenKind = k => sum(changes.map(c => c.tokens?.[k]));
  return {
    changes: changes.length, merged: merged.length,
    open: changes.filter(c => c.state === 'open').length, abandoned: changes.filter(c => c.state === 'abandoned').length,
    hoursMedian: median(merged.map(c => c.hours)), hoursAverage: average(merged.map(c => c.hours)),
    agentMinutesMedian: median(changes.map(c => c.agentMinutes)), agentMinutes: sum(changes.map(c => c.agentMinutes)),
    tokensMedian: median(changes.map(c => c.tokens?.total)), tokensTotal: sum(changes.map(c => c.tokens?.total)),
    tokenKinds: { input: tokenKind('input'), output: tokenKind('output'), cacheRead: tokenKind('cacheRead'), cacheWrite: tokenKind('cacheWrite') },
    cost: sum(changes.map(c => c.cost)), runs: changes.reduce((a, c) => a + c.runs, 0), failedRuns: changes.reduce((a, c) => a + c.failedRuns, 0)
  };
}

const groupBy = (list, key) => {
  const out = new Map();
  for (const x of list) { const k = key(x); if (!out.has(k)) out.set(k, []); out.get(k).push(x); }
  return out;
};

// The numbers for changes created on or after since (a Date or a time; null: all time), in total, per product (slug
// null: the Company, for changes that name no product) and per kind of command.
export function summarise(changes, { since = null } = {}) {
  const from = since === null || since === undefined ? null : +since;
  const inPeriod = changes.filter(c => from === null || Date.parse(c.created) >= from);
  return {
    ...totals(inPeriod),
    byProduct: [...groupBy(inPeriod, c => c.slug ?? null)].map(([slug, list]) => ({ slug, ...totals(list) })),
    byKind: [...groupBy(inPeriod, c => c.kind)].map(([kind, list]) => ({ kind, ...totals(list) }))
  };
}

// ---------- stories ----------
// Defects after completion and first-pass yield. stories: parseStory results. A story without a Type is a feature.
export function storyKpis(stories) {
  const done = stories.filter(s => s.status === 'done');
  const defects = stories.filter(s => s.type === 'bug' && s.foundAfter).length;
  const doneFeatures = done.filter(s => s.type !== 'bug').length;
  const withRounds = done.filter(s => isNum(s.buildRounds)).length;
  const firstPass = done.filter(s => s.buildRounds === 1).length;
  return { defects, doneFeatures, defectRate: ratio(defects, doneFeatures), firstPass, withRounds,
    firstPassYield: ratio(firstPass, withRounds), noRounds: done.length - withRounds };
}

// ---------- the project manager's savings ----------
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
const isTableRow = line => /^\s*\|/.test(line);
const isRule = line => /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes('-');
const amount = cell => { const t = cell.replace(/[,\s\u00a0\u202f']/g, ''); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null; };

// Σ of the "Est. tokens saved" and "Est. minutes saved" columns of resources.md's Decisions table, and its row count.
// Columns are found by their header names; cells that aren't numbers are skipped (the row still counts).
export function parseResources(text) {
  const out = { tokens: 0, minutes: 0, rows: 0 };
  let cols = null;
  for (const line of String(text || '').split('\n')) {
    if (!isTableRow(line)) { cols = null; continue; }
    if (!cols) {
      const head = cells(line).map(c => c.toLowerCase());
      const tokens = head.findIndex(c => /tokens saved/.test(c)), minutes = head.findIndex(c => /minutes saved/.test(c));
      cols = tokens >= 0 || minutes >= 0 ? { tokens, minutes } : { none: true };
      continue;
    }
    if (cols.none || isRule(line)) continue;
    const row = cells(line);
    out.rows++;
    for (const k of ['tokens', 'minutes']) {
      const v = cols[k] >= 0 ? amount(row[cols[k]] ?? '') : null;
      if (v !== null) out[k] += v;
    }
  }
  return out;
}

// ---------- plain words ----------
// 1234 → "1.2k", 61300 → "61.3k", 1250000 → "1.3M".
export function formatCount(n) {
  if (!isNum(n)) return '—';
  const one = x => String(Math.round(x * 10) / 10);
  if (Math.abs(n) < 1000) return one(n);
  if (Math.abs(n) < 999950) return `${one(n / 1000)}k`;
  return `${one(n / 1e6)}M`;
}
// Minutes in minutes, hours or days: 12 → "12 min", 240 → "4 h", 4320 → "3 days".
export function formatMinutes(min) {
  if (!isNum(min)) return '—';
  const one = x => String(Math.round(x * 10) / 10);
  if (min < 59.95) return `${one(min)} min`;
  if (min < 48 * 60) return `${one(min / 60)} h`;
  const days = one(min / 1440);
  return `${days} ${days === '1' ? 'day' : 'days'}`;
}
export const formatHours = h => (isNum(h) ? formatMinutes(h * 60) : '—');
export const formatPercent = f => (isNum(f) ? `${Math.round(f * 100)}%` : '—');
export const formatCost = c => (isNum(c) ? `$${c.toFixed(2)}` : '—');
// 'next-step' → "Next step", 'approve-gate-g1' → "Approve gate G1".
export const kindName = kind => {
  const words = String(kind || 'command').split('-').filter(Boolean).map(w => (/^g\d$/.test(w) ? w.toUpperCase() : w));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
