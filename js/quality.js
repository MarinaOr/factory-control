// Test audits (docs/audits/STORY-*.md, by the test auditor) and code reviews (docs/reviews/STORY-*.md, by the code
// reviewer): what each check found, in what round, and how it ended. Pure functions: no DOM, no network.
// Reports are free text written by agents, so everything here reads defensively. Two finding formats are known:
//   old: "**F-1 — severity: High (blocking) — owner: test-engineer**" (or a "### Major" heading above "**M-1 — title**")
//   new (Factory PR #14): "**A-1 — major — Category: Weak or missing tests — owner: test-engineer** — tests/x.test.ts:18"

export const FINDING_CATEGORIES = [
  { name: 'Security', about: 'Ways someone could break in, see data they should not, or misuse the product.' },
  { name: 'Compliance & privacy', about: 'Personal data, consent and the rules the product must follow.' },
  { name: 'Weak or missing tests', about: 'Tests that could not catch a mistake, or parts of the work with no test at all.' },
  { name: 'Correctness', about: 'The product does the wrong thing, crashes or gives a wrong result.' },
  { name: 'UX & accessibility', about: 'Hard to use, hard to read, or not usable with a keyboard or a screen reader.' },
  { name: 'Architecture & design', about: 'How the parts fit together, and the design decisions behind them.' },
  { name: 'Documentation', about: 'Documents that are missing, wrong or out of date.' },
  { name: 'Maintainability', about: 'Code that works but is harder than it needs to be to change later.' },
  { name: 'Other', about: 'Anything that fits none of the types above.' }
];
export const SEVERITIES = ['blocker', 'major', 'minor', 'nit', 'unrated'];

// Keyword rules for review findings, in order; the first that matches wins. Whole words only, an optional plural "s";
// a word joined to another by a hyphen still counts ("login-CSRF", "XSS-safe"), and a space in a keyword also
// matches a hyphen ("session-fixation").
const RULES = [
  ['Security', ['security', 'xss', 'injection', 'secret', 'token leak', 'csrf', 'ssrf', 'owasp', 'authentication', 'access control', 'session fixation']],
  ['Compliance & privacy', ['gdpr', 'privacy', 'consent', 'compliance', 'regulation', 'legal', /c-\d\d/, 'personal data']],
  ['Weak or missing tests', ['mutant', 'mutation', 'cannot fail', "can't fail", 'fake test', 'tamper', 'property test', 'no test', 'untested', 'assert', 'coverage']],
  ['Correctness', ['crash', 'wrong', 'off-by-one', 'null', 'race', 'bypass', 'fails open', 'fail-open', 'error path', 'incorrect', 'bug']],
  ['UX & accessibility', ['accessibility', 'a11y', 'contrast', 'focus', 'screen reader', 'label', 'copy', 'ux.md', 'wcag']],
  ['Architecture & design', ['adr', 'architecture', 'design gap', 'module', 'boundary', 'coupling', 'architect']],
  ['Documentation', ['docs drift', 'documentation', 'readme', 'architecture.md says', 'out of date']],
  ['Maintainability', ['duplication', 'naming', 'dead code', 'readability', 'refactor', 'complexity']]
].map(([name, words]) => [name, words.map(w => new RegExp(`(?<!\\w)${typeof w === 'string' ? w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+') : w.source}s?(?!\\w)`, 'i'))]);

const categoryNamed = name => FINDING_CATEGORIES.find(c => c.name.toLowerCase() === String(name || '').trim().toLowerCase())?.name;
// The agent ids in an owner text such as "test-engineer (contract case), developer (unit case)", in order, without
// repeats. With agents ([{ id, title }], org.json's members) only those count, named by id or title in any case, a
// hyphen and a space alike; the longest name wins where two overlap. Without agents, the first word of each part.
const nameRe = name => new RegExp(`(?<![\\w-])${String(name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-\s]+/g, '[-\\s]+')}(?![\\w-])`, 'gi');
export function ownerIds(owner, agents) {
  const text = String(owner || '');
  if (!Array.isArray(agents)) {
    return [...new Set(text.split(/,|\band\b|\//).map(part => (/^\s*([a-z][a-z0-9]*(?:-[a-z0-9]+)*)/i.exec(part) || [])[1]?.toLowerCase())
      .filter(id => id && !['via', 'the', 'see', 'with', 'both'].includes(id)))];
  }
  const hits = [];
  for (const a of agents) {
    for (const name of new Set([a?.id, a?.title].filter(n => typeof n === 'string' && /\w/.test(n)))) {
      for (const m of text.matchAll(nameRe(name))) hits.push({ at: m.index, end: m.index + m[0].length, id: a.id });
    }
  }
  hits.sort((x, y) => x.at - y.at || (y.end - y.at) - (x.end - x.at));
  const out = [];
  let end = -1;
  for (const h of hits) {
    if (h.at < end) continue;
    end = h.end;
    if (!out.includes(h.id)) out.push(h.id);
  }
  return out;
}

// The type of a finding. "Category: X" wins when X is a known type. Else an audit finding is about the tests (or about
// the design when only the architect owns it), and a review finding goes by the first keyword rule that matches.
export function categorise(text, { kind = 'review', owner = '' } = {}) {
  const named = /\bcategory\s*:\s*\**\s*([^\n*]+?)\s*(?:\s[—–]\s|\*\*|$)/im.exec(String(text || ''));
  const known = named && categoryNamed(named[1]);
  if (known) return known;
  if (kind === 'audit') {
    const ids = ownerIds(owner);
    return ids.length === 1 && ids[0] === 'architect' ? 'Architecture & design' : 'Weak or missing tests';
  }
  for (const [name, res] of RULES) if (res.some(re => re.test(text))) return name;
  return 'Other';
}

const SEV_WORD = { critical: 'blocker', blocker: 'blocker', high: 'blocker', major: 'major', medium: 'major', minor: 'minor', low: 'minor', nit: 'nit', info: 'nit', note: 'nit' };
const SEV_RE = '(critical|blocker|high|major|medium|minor|low|nit|info|note)';
const HEADING_SEV = { blocker: 'blocker', major: 'major', minor: 'minor', nit: 'nit', nits: 'nit' };
const LETTER_SEV = { B: 'blocker', M: 'major', m: 'minor', n: 'nit', N: 'nit' };
const VERDICT = w => {
  const v = String(w || '').toUpperCase();
  return /^PASS/.test(v) ? 'PASS' : /^FAIL/.test(v) ? 'FAIL' : /^APPROV/.test(v) ? 'APPROVE' : /^(CHANGE|REQUEST)/.test(v) ? 'CHANGES' : v || null;
};
const VERDICT_RE = /\bverdict\s*:?\s*\**\s*:?\s*\**\s*([A-Za-z]+)/i;
const FINDING_START = /^\s*(?:[-*]\s+)?\*\*\s*([A-Za-z]{1,3}\d*-\d+)\b(.*)$/;
// A numbered finding: "1. **minor — `src/a.ts:18`, the title.** Body…". A numbered line with no severity first
// ("1. **Unit tests:** 48 pass.") is a check, not a finding.
const NUMBERED_START = new RegExp(`^\\s*(\\d+)\\.\\s+\\*\\*\\s*${SEV_RE}\\s*[—–-]\\s*(.*)$`, 'i');
const isStart = l => FINDING_START.test(l) || NUMBERED_START.test(l);
const RESOLUTION = /^[\s,:;.()—–-]*(?:is\s+|was\s+|now\s+)?(resolved|closed|fixed|addressed|done)\b/i;

// Plain text: no markdown marks, links as their text.
const plainText = t => String(t || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/(^|[^\w*])[*_](?=\S)([^*_\n]*?\S)[*_](?![\w*])/g, '$1$2').replace(/\s+/g, ' ').trim();
const firstSentence = t => { const m = /^(.*?[.!?])(?=\s|$)/.exec(t); return (m ? m[1] : t).trim(); };
const clip = (t, n = 160) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const PATH = /^(?:\.{0,2}\/)?(?:[\w.@~+-]+\/)*[\w@~+-][\w.@~+-]*\.[A-Za-z0-9]{1,5}(?::\d+(?:[-–]\d+)?)?$|^(?:[\w.@~+-]+\/)+[\w.@~+-]*(?::\d+)?$/;
const looksLikePath = t => PATH.test(t) && !/^\d+(\.\d+)*$/.test(t);

// The rounds of a report: one per h1 heading that has a verdict (a heading without one belongs to the round before).
function roundsOf(text) {
  const lines = String(text || '').split('\n');
  const rounds = [];
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const h = /^#\s+(.*)$/.exec(lines[i]);
    if (h) {
      const v = VERDICT_RE.exec(h[1]);
      if (v || !cur) { cur = { heading: h[1], verdict: v ? VERDICT(v[1]) : null, lines: [] }; rounds.push(cur); continue; }
    }
    if (!cur) { cur = { heading: '', verdict: null, lines: [] }; rounds.push(cur); }
    cur.lines.push(lines[i]);
  }
  for (const r of rounds) {
    if (!r.verdict) { const v = r.lines.map(l => /^\s*[-*]?\s*\**\s*verdict\b/i.test(l) ? VERDICT_RE.exec(l) : null).find(Boolean); if (v) r.verdict = VERDICT(v[1]); }
  }
  const judged = rounds.filter(r => r.verdict);
  // Text before the first round with a verdict (a preamble) is part of that round.
  if (judged.length && rounds[0] !== judged[0]) judged[0].lines = [...rounds.slice(0, rounds.indexOf(judged[0])).flatMap(r => r.lines), ...judged[0].lines];
  return judged.length ? judged : rounds.slice(0, 1).map(r => ({ ...r, lines: rounds.flatMap(x => x.lines) }));
}

// Markdown tables: [{ head: [..], rows: [[..]] }].
function tablesOf(lines) {
  const out = [];
  let cur = null;
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => plainText(c));
  for (const l of lines) {
    if (/^\s*\|/.test(l)) {
      if (!cur) { cur = { head: cells(l), rows: [] }; out.push(cur); }
      else if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(l)) cur.rows.push(cells(l));
    } else cur = null;
  }
  return out;
}

function findingsOf(rounds, kind) {
  const found = [];
  rounds.forEach((round, r) => {
    let sev = null;
    const cands = [];
    const lines = round.lines;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const h = /^(#{2,6})\s+(.*)$/.exec(line);
      if (h) { sev = h[1].length >= 3 ? HEADING_SEV[h[2].trim().toLowerCase().replace(/[^a-z]/g, '')] || null : null; continue; }
      const n = NUMBERED_START.exec(line), m = n ? null : FINDING_START.exec(line);
      if (!m && !n) continue;
      const after = n ? `${n[2]} — ${n[3]}` : m[2], close = after.indexOf('**');
      const header = close >= 0 ? after.slice(0, close) : after, rest = close >= 0 ? after.slice(close + 2) : '';
      if (m && RESOLUTION.test(header)) continue;
      const word = n ? [n[0], n[2]] : new RegExp(`[—–:-]\\s*(?:severity\\s*:\\s*)?\\(?${SEV_RE}\\b`, 'i').exec(header);
      if (!word && !sev) continue;
      // The paragraph: up to the next finding, heading or rule, or a blank line followed by a line of plain text (not
      // indented, not a list item), such as the review's closing words.
      const body = [];
      for (let j = i + 1; j < lines.length && !isStart(lines[j]) && !/^#{1,6}\s|^\s*(---|\*\*\*)\s*$/.test(lines[j]); j++) {
        if (!lines[j].trim() && body.some(l => l.trim()) && /^\S/.test(lines[j + 1] || '') && !/^(?:[-*+]|\d+[.)])\s/.test(lines[j + 1])) break;
        body.push(lines[j]);
      }
      cands.push({ id: n ? `#${n[1]}` : m[1], numbered: Boolean(n), bullet: /^\s*[-*]\s/.test(line), line, header, rest, body: body.join('\n').trim(), headingSev: sev, word: word && SEV_WORD[word[1].toLowerCase()] });
    }
    // A summary bullet ("- **F-1 (major):** …") does not count when the finding is written out in the same round.
    const byId = new Map();
    for (const c of cands) { const had = byId.get(c.id); if (!had || (had.bullet && !c.bullet)) byId.set(c.id, c); }
    for (const c of byId.values()) {
      if (!c.numbered && found.some(f => f.id === c.id)) continue; // a later round restating an earlier finding (numbers start again each round)
      const severity = c.word || c.headingSev || LETTER_SEV[c.id[0]] || 'unrated';
      const owner = (/\bowners?\s*:\s*([^.*\n]+?)\s*(?:\.|\*\*|$)/i.exec(c.header) || /\bowners?\s*:\s*([^.*\n]+?)\s*(?:\.|\*\*|$)/im.exec(c.body) || [])[1]?.trim() || '';
      const restPath = /^\s*[—–-]?\s*`?([^\s`]+)`?/.exec(c.rest)?.[1];
      const ticked = [...`${c.header}\n${c.rest}\n${c.body}`.matchAll(/`([^`\n]+)`/g)].map(x => x[1].trim()).find(looksLikePath);
      const file = (restPath && looksLikePath(restPath) ? restPath : ticked) || '';
      // A leading `path` (with its comma or colon) says where, not what.
      const dropPath = t => t.replace(/^\s*`([^`]+)`\s*[,.:;]?\s*/, (m, x) => (looksLikePath(x) ? '' : m));
      // The title: what the bold heading says after its labels, else the first sentence after the heading.
      const labels = c.header.replace(/^\s*[—–:-]\s*/, '').split(/\s[—–-]\s/).map(s => s.trim())
        .map(s => dropPath(s.replace(new RegExp(`^(?:severity\\s*:\\s*)?${SEV_RE}\\b(\\s*\\([^)]*\\))?\\s*[.:—–-]?\\s*`, 'i'), ''))
          .replace(/\.?\s*\b(owners?|category)\s*:.*$/i, '').trim())
        .filter(s => /\w/.test(s) && !/^(category|owners?|severity)\s*:/i.test(s) && !/^\([^)]*\)$/.test(s));
      const after = [c.rest.replace(/^\s*[—–-]?\s*`?[^\s`]+`?\s*/, x => (looksLikePath(x.replace(/[\s`—–-]/g, '')) ? '' : x)), c.body].join('\n')
        .split('\n').map(l => dropPath(l.replace(/^\s*[-*]\s+/, '').replace(/^\s*[:—–-]\s*/, '')).replace(/^\s*[—–-]\s*/, ''))
        .filter(l => /\w/.test(l.replace(/`[^`]*`/g, '')) && !/^where\s*:/i.test(l)).map(l => l.replace(/^problem\s*:\s*/i, '')).join(' ');
      const title = clip(plainText(labels.join(' — ')) || firstSentence(plainText(after)));
      const blocking = /\(blocking/i.test(c.line) || severity === 'blocker' || (kind === 'review' && severity === 'major');
      found.push({ id: c.id, numbered: c.numbered, round: r + 1, severity, blocking, owner, file, title,
        category: categorise(`${c.line}\n${c.body}`, { kind, owner }), status: 'open' });
    }
  });
  return found;
}

// Was the finding marked fixed in a later round: "- **F-1 resolved.**", "- **F-2, closed.**", a status table row?
function resolvedLater(rounds, f) {
  const id = f.id.replace(/[-]/g, '\\-');
  const bullet = new RegExp(`^\\s*[-*]\\s+\\**\\s*${id}\\b([^\\n]*)`);
  // A status row: its first cell starts with the id (a numbered finding's "#" may be left out), any title after it;
  // only the next cell, the status, is read.
  const row = new RegExp(`^\\s*\\|\\s*\\**\\s*${f.numbered ? `#?${f.id.slice(1)}` : id}(?![\\w-])[^|]*\\|([^|]*)`);
  return rounds.slice(f.round).some(r => r.lines.some(l => {
    const b = bullet.exec(l);
    if (b) { const head = b[1].includes('**') ? b[1].slice(0, b[1].indexOf('**')) : b[1].slice(0, 60); return RESOLUTION.test(head) || /^[^a-z]*\b(resolved|closed|fixed|addressed)\b/i.test(head); }
    const t = row.exec(l);
    return Boolean(t) && /\b(resolved|closed|fixed|addressed|done)\b/i.test(t[1]) && !/\bnot\s+(resolved|closed|fixed|addressed|done)\b/i.test(t[1]);
  }));
}

const MUTATION_RES = [
  /\bmutation(?:\s+score)?\b[\s:*]*(\d+(?:\.\d+)?)\s?%/gi,
  /\bmutation summary\b[^\n%]*?\bscore\s*:?\s*\**\s*(\d+(?:\.\d+)?)\s?%/gi,
  /^#+\s*(?:round[- ]\d+\s+)?mutation summary[^\n]*\n+[^\n%]*?\**(\d+(?:\.\d+)?)\s?%/gim
];

// The AC ids of a table's first cell: "AC-005-1", or a range "AC-005-2 … AC-005-4" (also "..", "–", "—", "to").
function acIds(cell) {
  const t = String(cell || '').trim();
  if (/^AC-[\w-]+$/.test(t)) return [t];
  const r = /^(AC-(?:\w+-)*?)(\d+)(?:\s*(?:…|\.{2,3}|[–—])\s*|\s+(?:-|to)\s+)(?:(AC-(?:\w+-)*?))?(\d+)$/.exec(t);
  if (!r || (r[3] && r[3] !== r[1])) return [];
  const from = Number(r[2]), to = Number(r[4]);
  if (!(to > from) || to - from > 200) return [];
  return Array.from({ length: to - from + 1 }, (_, i) => `${r[1]}${from + i}`);
}

// One report file. kind: 'audit' | 'review'; file: its path, for the story id when no heading names one.
export function parseReport(text, kind = 'audit', file = '') {
  const src = String(text || '');
  const rounds = roundsOf(src);
  const verdict = rounds.at(-1)?.verdict || null;
  const story = (/STORY-\d+/.exec(rounds[0]?.heading || '') || /STORY-\d+/.exec(file) || /STORY-\d+/.exec(src) || [])[0] || '';
  let mutation = null, at = -1;
  for (const re of MUTATION_RES) for (const m of src.matchAll(re)) if (m.index >= at) { at = m.index; mutation = Number(m[1]); }
  const acTables = tablesOf(src.split('\n')).map(t => ({ t, v: t.head.findIndex(h => /^verdict$/i.test(h.trim())) }))
    .filter(({ t, v }) => v > 0 && t.rows.some(row => acIds(row[0]).length));
  const last = acTables.at(-1);
  const acs = last ? last.t.rows.flatMap(row => acIds(row[0]).map(id => ({ id, verdict: (/[A-Za-z]+/.exec(row[last.v] || '') || [''])[0].toUpperCase() }))) : [];
  const passed = verdict === 'PASS' || verdict === 'APPROVE';
  const findings = findingsOf(rounds, kind);
  for (const f of findings) {
    f.status = resolvedLater(rounds, f) ? 'fixed' : !passed ? 'open' : f.blocking ? 'fixed' : 'accepted';
  }
  return { story, rounds: verdict ? rounds.length : 0, verdict, passed, mutation, acs, findings, kind, file };
}

const median = xs => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const emptyRow = () => ({ total: 0, open: 0, blocker: 0, major: 0, minor: 0, nit: 0, unrated: 0 });

// The headline numbers over parsed reports, each with `product` (its name) and `kind` added.
// agents: org.json's members ([{ id, title }]); with them, "by owner" counts those agents only, and a finding that names
// none of them as "unassigned".
export function qualitySummary(reports = [], { agents } = {}) {
  const key = r => `${r.product}\u0000${r.story}`;
  const audits = reports.filter(r => r.kind === 'audit'), reviews = reports.filter(r => r.kind === 'review');
  const stories = new Map();
  for (const r of reports) {
    const s = stories.get(key(r)) || { product: r.product, story: r.story };
    s[r.kind] = r; stories.set(key(r), s);
  }
  const both = [...stories.values()].filter(s => s.audit && s.review);
  const first = both.filter(s => [s.audit, s.review].every(r => r.rounds === 1 && r.passed)).length;
  let checked = 0, failed = 0;
  for (const s of stories.values()) {
    const acs = s.audit?.acs?.length ? s.audit.acs : s.review?.acs || [];
    checked += acs.length; failed += acs.filter(a => a.verdict !== 'PASS').length;
  }
  const scores = reports.map(r => r.mutation).filter(n => typeof n === 'number' && Number.isFinite(n));
  const byCategory = {}, byStatus = { open: 0, fixed: 0, accepted: 0 }, byOwner = {}, byProduct = {};
  for (const r of reports) {
    byProduct[r.product] ||= { total: 0, open: 0, blocking: 0 };
    for (const f of r.findings) {
      const c = (byCategory[f.category] ||= emptyRow());
      c.total++; c[f.severity]++;
      if (f.status === 'open') { c.open++; byProduct[r.product].open++; if (f.blocking) byProduct[r.product].blocking++; }
      byStatus[f.status]++;
      byProduct[r.product].total++;
      const who = ownerIds(f.owner, agents);
      for (const id of who.length || !agents ? who : ['unassigned']) byOwner[id] = (byOwner[id] || 0) + 1;
    }
  }
  const notThrough = [];
  for (const s of stories.values()) {
    for (const kind of ['audit', 'review']) {
      const r = s[kind];
      if (r && !r.passed) notThrough.push({ product: s.product, story: s.story, kind, verdict: r.verdict, rounds: r.rounds, file: r.file,
        open: r.findings.filter(f => f.status === 'open').length });
    }
  }
  const open = reports.flatMap(r => r.findings).filter(f => f.status === 'open');
  return {
    storiesAudited: new Set(audits.map(key)).size, storiesReviewed: new Set(reviews.map(key)).size,
    rounds: reports.reduce((n, r) => n + r.rounds, 0),
    firstPass: { stories: both.length, passed: first, rate: both.length ? first / both.length : null },
    acs: { checked, failed },
    mutation: { median: median(scores), latest: scores.length ? scores.at(-1) : null },
    byCategory, byStatus, byOwner, byProduct, notThrough,
    open: open.length, openBlocking: open.filter(f => f.blocking).length
  };
}
