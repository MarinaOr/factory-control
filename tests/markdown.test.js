// Tests for the document reader: run with `npm test` (node --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, summaryOf, parseStory, groupDocs, docTitle, resolvePath, anchorOf } from '../js/markdown.js';
import { needsFactory, readFactory } from './factory-files.mjs';

test('renders headings with anchors, emphasis, code and quotes', () => {
  const html = renderMarkdown('# Title\n\n## 5. Functional requirements\nSome **bold**, _italic_, ~~old~~ and `a<b`.\n\n> a quote');
  assert.match(html, /<h1 id="md-title">Title<\/h1>/);
  assert.match(html, /<h2 id="md-5-functional-requirements">/);
  assert.match(html, /<strong>bold<\/strong>, <em>italic<\/em>, <del>old<\/del> and <code>a&lt;b<\/code>/);
  assert.match(html, /<blockquote><p>a quote<\/p><\/blockquote>/);
  assert.equal(anchorOf('5. Functional requirements'), '5-functional-requirements');
});

test('raw HTML in a document is shown as text, never run', () => {
  const html = renderMarkdown('Hi <script>alert(1)</script> <img src=x onerror=alert(1)>\n\n| a |\n|---|\n| <b>x</b> |');
  assert.doesNotMatch(html, /<script|<img|<b>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('links: only the schemes the reader allows become links', () => {
  const html = renderMarkdown('[web](https://example.com) [mail](mailto:a@b.c) [js](javascript:alert) [doc](market.md) [here](#fr-1)');
  assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noopener">web<\/a>/);
  assert.match(html, /<a href="mailto:a@b\.c"/);
  assert.match(html, /<a href="#" data-anchor="fr-1">here<\/a>/);
  assert.doesNotMatch(html, /javascript:alert"/);
  const custom = renderMarkdown('[doc](market.md)', { link: href => ({ href: `#doc?p=${href}` }) });
  assert.match(custom, /<a href="#doc\?p=market\.md">doc<\/a>/);
});

test('lists: nesting, task lists, numbered after bulleted, empty template slots dropped', () => {
  const html = renderMarkdown('- a\n  - b\n- [x] done\n- [ ] todo\n1. one\n2. two\n\n**Goals**\n-\n');
  assert.match(html, /<ul><li>a<ul><li>b<\/li><\/ul><\/li><li class="tasklist"><span class="task done" aria-hidden="true">☑<\/span> done<\/li>/);
  assert.match(html, /☐<\/span> todo<\/li><\/ul>\n<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(html, /<p><strong>Goals<\/strong><\/p>$/);
});

test('tables, alignment and fenced code', () => {
  const html = renderMarkdown('| ID | Requirement | n |\n|---|:---:|--:|\n| FR-1 | Log a product | 3 |\n\n```js\nconst a = "<b>";\n```');
  assert.match(html, /<th>ID<\/th><th style="text-align:center">Requirement<\/th><th style="text-align:right">n<\/th>/);
  assert.match(html, /<td>FR-1<\/td><td style="text-align:center">Log a product<\/td>/);
  assert.match(html, /<pre><code>const a = &quot;&lt;b&gt;&quot;;<\/code><\/pre>/);
});

test('summaries: the real text, or nothing while it is the template placeholder', () => {
  assert.equal(summaryOf('# PRD\n\n## Summary\n_At most 150 words._\n\n## 1. Problem\nx'), '');
  assert.equal(summaryOf('# PRD\n\n## Summary\nA shared list for **small households**.\n\n## 1. Problem\nx'), 'A shared list for **small households**.');
  assert.equal(summaryOf('## Summary\nLast section.'), 'Last section.');
  assert.equal(summaryOf('# No summary'), '');
});

test('the Factory PRD template reads as not written yet', needsFactory('templates/app/docs/prd.md'), () => {
  assert.equal(summaryOf(readFactory('templates/app/docs/prd.md')), '');
});

test('stories: id, title, status and acceptance criteria', () => {
  const s = parseStory('# STORY-001: Log a product\n\n- **Status:** Done\n- **Size:** S\n- **Covers:** FR-1\n\n## Acceptance criteria\n- **AC-001-1:** Given x, when y, then z.\n- **AC-001-2:** Given a, then b.\n', 'apps/p/docs/stories/STORY-001-log.md');
  const { id, title, status, size, covers, acs } = s; // KPI-1-3 adds the KPI fields (tests/kpi.test.js)
  assert.deepEqual({ id, title, status, size, covers, acs }, { id: 'STORY-001', title: 'Log a product', status: 'done', size: 'S', covers: 'FR-1',
    acs: [{ id: 'AC-001-1', text: 'Given x, when y, then z.' }, { id: 'AC-001-2', text: 'Given a, then b.' }] });
  assert.deepEqual(parseStory('# STORY-002\n', 'docs/stories/STORY-002.md').title, '');
});

test('titles drop the product id the templates add', () => {
  assert.equal(docTitle('# PRD — tidy-tasks\n', 'apps/tidy-tasks/docs/prd.md'), 'PRD');
  assert.equal(docTitle('# Brief — teaser\n', 'studio/teaser/brief.md'), 'Brief');
  assert.equal(docTitle('# Budget\n', 'company/finance/budget.md'), 'Budget');
  assert.equal(docTitle('no heading', 'company/growth/org-review.md'), 'org review');
});

test('documents are grouped for a reader, templates left out', () => {
  const files = ['docs/status.md', 'docs/prd.md', 'docs/stories/STORY-010.md', 'docs/stories/STORY-002.md', 'docs/stories/_template.md',
    'docs/adr/0000-template.md', 'docs/adr/0001-stack.md', 'docs/market.md', 'README.md', 'src/app.js'].map(p => [`apps/x/${p}`, p]);
  const groups = groupDocs(files, 'apps/x/');
  assert.deepEqual(groups.map(g => [g.name, g.docs.map(d => d.rel)]), [
    ['Requirements', ['docs/prd.md', 'docs/stories/STORY-002.md', 'docs/stories/STORY-010.md']],
    ['Users and market', ['docs/market.md']],
    ['Design and architecture', ['docs/adr/0001-stack.md']],
    ['Status and decisions', ['docs/status.md']],
    ['Other documents', ['README.md']]
  ]);
});

test('relative links resolve against the document', () => {
  assert.deepEqual(resolvePath('apps/x/docs/prd.md', 'market.md#personas'), { path: 'apps/x/docs/market.md', hash: 'personas' });
  assert.deepEqual(resolvePath('apps/x/docs/prd.md', '../../../docs/process.md'), { path: 'docs/process.md', hash: '' });
  assert.deepEqual(resolvePath('apps/x/docs/prd.md', '/CLAUDE.md'), { path: 'CLAUDE.md', hash: '' });
});
