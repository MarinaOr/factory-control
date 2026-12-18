// MF-7: correctness found by the reviews: story status, markdown attribute safety, and the document link policy.
//
// Interface the developer adds (spec MF-7-3): linkFor moves from app.js into js/markdown.js as a pure export:
//   linkFor({ owner, repo }, branch, docPath) → href => target
//     target: { href, external: true }   a web or mail link, or a file shown on GitHub
//             { href: '#doc?b=…&p=…[&h=…]' }   another Markdown document, opened in the app
//             { anchor }                  a heading in the same document
//             null                        not a link (javascript:, data:, http(s): without //, other schemes)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as markdown from '../js/markdown.js';

const { renderMarkdown, parseStory } = markdown;
const linkFor = (...args) => markdown.linkFor(...args); // namespace call: fails with "not a function" until it exists
const CFG = { owner: 'o', repo: 'Factory' };
const DOC = 'apps/tidy-tasks/docs/prd.md';

// Every <a> tag's attributes, parsed strictly: name="value" pairs and nothing else.
function anchors(html) {
  return [...html.matchAll(/<a\b([^>]*)>/g)].map(([tag, attrs]) => {
    const out = {}; let rest = attrs;
    for (let m; (m = /^\s+([a-z-]+)="([^"]*)"/.exec(rest)); rest = rest.slice(m[0].length)) out[m[1]] = m[2];
    assert.equal(rest.trim(), '', `unexpected text in ${tag}`);
    return out;
  });
}
const ALLOWED = new Set(['href', 'target', 'rel', 'data-anchor']);
const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function assertSafe(html) {
  const all = anchors(html);
  for (const a of all) for (const name of Object.keys(a)) assert.ok(ALLOWED.has(name), `extra attribute ${name} in ${html}`);
  return all;
}

test('MF-7-1: parseStory takes only the first word of the status', () => {
  const md = s => `# STORY-004: Share a list\n\n- **Status:** ${s}\n- **Size:** S\n`;
  assert.equal(parseStory(md('ready (DoR met)'), 'docs/stories/STORY-004.md').status, 'ready');
  assert.equal(parseStory(md('In-progress since Monday'), 'docs/stories/STORY-004.md').status, 'in-progress');
  assert.equal(parseStory(md('done'), 'docs/stories/STORY-004.md').status, 'done');
  assert.equal(parseStory('# STORY-005: x\n', 'docs/stories/STORY-005.md').status, 'draft');
});

test('MF-7-2: a quote in a link URL never adds an attribute', () => {
  const html = renderMarkdown('[a](https://x"onmouseover="alert(1))');
  assertSafe(html);
  const [a] = anchors(html);
  if (a) assert.equal(decode(a.href), 'https://x"onmouseover="alert(1', 'the quote stays inside the value, escaped');
});

test('MF-7-2: a quote in an in-page anchor never adds an attribute', () => {
  const html = renderMarkdown('[a](#x"onclick="alert(1))');
  assertSafe(html);
  const [a] = anchors(html);
  if (a) assert.equal(decode(a['data-anchor'] || ''), 'x"onclick="alert(1', 'the anchor keeps its text, escaped');
});

test('MF-7-2: a quote through a custom link function never adds an attribute', () => {
  const custom = renderMarkdown('[a](doc.md)', { link: () => ({ href: '#doc?p=x" onmouseover="alert(1)' }) });
  assertSafe(custom);
  assert.equal(decode(anchors(custom)[0].href), '#doc?p=x" onmouseover="alert(1)');
  const ext = renderMarkdown('[a](doc.md)', { link: () => ({ href: 'https://x/"onfocus="alert(1)', external: true }) });
  assertSafe(ext);
  const anchor = renderMarkdown('[a](doc.md)', { link: () => ({ anchor: 'y" onclick="alert(1)' }) });
  assertSafe(anchor);
  assert.equal(decode(anchors(anchor)[0]['data-anchor']), 'y" onclick="alert(1)');
});

test('MF-7-2: & is escaped in text, labels and URLs', () => {
  const html = renderMarkdown('Tom & Jerry: [Q&A](https://x.com/?a=1&b=2)');
  assert.match(html, /Tom &amp; Jerry/);
  assert.match(html, /href="https:\/\/x\.com\/\?a=1&amp;b=2"/);
  assert.match(html, />Q&amp;A<\/a>/);
  assert.doesNotMatch(html.replace(/&(amp|lt|gt|quot|#39);/g, ''), /&/, 'no bare &');
});

test('MF-7-2: raw HTML with an event handler stays text', () => {
  const html = renderMarkdown('| FR-2 | <img src=x onerror="window.__pwned=1"> |\n|---|---|\n| a | b |\n\n<img src=x onerror="window.__pwned=1">');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=&quot;window\.__pwned=1&quot;&gt;/);
});

test('MF-7-3: linkFor opens relative Markdown links in the app, on the same branch', () => {
  const link = linkFor(CFG, 'claude/kind-ritchie', DOC);
  const t = link('market.md#personas');
  assert.ok(t && !t.external, JSON.stringify(t));
  assert.ok(t.href.startsWith('#doc?'), t.href);
  const q = new URLSearchParams(t.href.slice(5));
  assert.deepEqual([q.get('b'), q.get('p'), q.get('h')], ['claude/kind-ritchie', 'apps/tidy-tasks/docs/market.md', 'personas']);
  const up = new URLSearchParams(link('../../../docs/process.md').href.slice(5));
  assert.deepEqual([up.get('b'), up.get('p'), up.has('h')], ['claude/kind-ritchie', 'docs/process.md', false]);
  assert.equal(new URLSearchParams(link('/CLAUDE.md').href.slice(5)).get('p'), 'CLAUDE.md');
});

test('MF-7-3: linkFor sends other relative files to GitHub', () => {
  const t = linkFor(CFG, 'claude/kind-ritchie', DOC)('../src/app.js');
  assert.deepEqual(t, { href: 'https://github.com/o/Factory/blob/claude%2Fkind-ritchie/apps/tidy-tasks/src/app.js', external: true });
});

test('MF-7-3: linkFor keeps web and mail links as they are', () => {
  const link = linkFor(CFG, 'main', DOC);
  assert.deepEqual(link('https://example.com/a?b=1'), { href: 'https://example.com/a?b=1', external: true });
  assert.deepEqual(link('http://example.com'), { href: 'http://example.com', external: true });
  assert.deepEqual(link('mailto:team@example.com'), { href: 'mailto:team@example.com', external: true });
});

test('MF-7-3: linkFor refuses https: and http: without //', () => {
  const link = linkFor(CFG, 'main', DOC);
  assert.equal(link('https:example.com'), null);
  assert.equal(link('http:/example.com'), null);
  assert.equal(link('HTTPS:evil.example'), null);
});

test('MF-7-3: linkFor refuses javascript:, data: and other schemes', () => {
  const link = linkFor(CFG, 'main', DOC);
  for (const href of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:msgbox(1)', 'file:///etc/passwd']) {
    assert.equal(link(href), null, href);
  }
});

test('MF-7-3: linkFor turns #anchors into in-page anchors', () => {
  const link = linkFor(CFG, 'main', DOC);
  assert.deepEqual(link('#5-functional-requirements'), { anchor: '5-functional-requirements' });
  assert.deepEqual(link('#fr-1'), { anchor: 'fr-1' });
});

test('MF-7-2: documents rendered with linkFor never get an extra attribute', () => {
  const link = linkFor(CFG, 'main', DOC);
  const html = renderMarkdown('[a](https://x"onmouseover="alert(1)) [b](#y"onclick="z) [c](a"b.md) [d](x"onfocus="y.js) [e](javascript:alert(1))', { link });
  assertSafe(html);
  assert.doesNotMatch(html, /javascript:/i);
});
