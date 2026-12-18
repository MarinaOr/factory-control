// A small, safe Markdown renderer for the team's documents (GitHub-flavoured subset: headings, paragraphs, lists and task
// lists, tables, code, quotes, rules, links, bold, italic, strikethrough). All text is escaped first; links go through
// options.link, which decides where each one may point. Raw HTML in the source is shown as text, never run.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ESC[c]);

// GitHub's heading anchors: lower case, punctuation dropped, spaces to dashes.
export const anchorOf = text => text.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');

function defaultLink(href) {
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return { href, external: true };
  if (href.startsWith('#')) return { anchor: href.slice(1) };
  return null;
}

function inline(text, link) {
  const stash = [];
  const keep = html => `\u0000${stash.push(html) - 1}\u0000`;
  let s = text.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${escapeHtml(c)}</code>`));
  s = s.replace(/!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, href) => {
    const target = link(href);
    const inner = inline(label, link);
    if (!target) return keep(inner);
    if (target.anchor !== undefined) return keep(`<a href="#" data-anchor="${escapeHtml(target.anchor)}">${inner}</a>`);
    if (target.external) return keep(`<a href="${escapeHtml(target.href)}" target="_blank" rel="noopener">${inner}</a>`);
    return keep(`<a href="${escapeHtml(target.href)}">${inner}</a>`);
  });
  s = escapeHtml(s)
    .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?=\S)(.+?)__/g, '<strong>$1</strong>')
    .replace(/~~(?=\S)(.+?)~~/g, '<del>$1</del>')
    .replace(/(^|[^\w*])\*(?=\S)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)(.+?)_(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[+i]);
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])(?:\s+(.*))?$/;
const isTableSep = line => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
const startsBlock = (line, next) => /^\s*(#{1,6}\s|```|~~~|>|(-{3,}|\*{3,}|_{3,})\s*$)/.test(line) || LIST_RE.test(line) ||
  (/^\s*\|/.test(line) && next !== undefined && isTableSep(next));

function renderList(items, link) {
  // items: [{ indent, ordered, text }]; nested by indentation.
  const out = [], base = items[0].indent;
  const tag = items[0].ordered ? 'ol' : 'ul';
  out.push(`<${tag}>`);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const children = [];
    while (i + 1 < items.length && items[i + 1].indent > base) children.push(items[++i]);
    const task = /^\[([ xX])\]\s+(.*)$/.exec(it.text);
    const body = task ? `<span class="task${task[1] === ' ' ? '' : ' done'}" aria-hidden="true">${task[1] === ' ' ? '☐' : '☑'}</span> ${inline(task[2], link)}` : inline(it.text, link);
    out.push(`<li${task ? ' class="tasklist"' : ''}>${body}${children.length ? renderList(children, link) : ''}</li>`);
  }
  out.push(`</${tag}>`);
  return out.join('');
}

export function renderMarkdown(md, options = {}) {
  const link = options.link || defaultLink;
  const lines = String(md).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const out = [], used = new Map();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^\s*(```|~~~)\s*([\w+-]*)/.exec(line))) {
      const fence = m[1], code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
      const html = inline(m[2], link);
      let id = anchorOf(html);
      const n = used.get(id) || 0; used.set(id, n + 1); if (n) id = `${id}-${n}`;
      out.push(`<h${m[1].length} id="md-${escapeHtml(id)}">${html}</h${m[1].length}>`);
      i++; continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      const td = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(c, link)}</${tag}>`;
      out.push(`<div class="tablewrap"><table><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>${
        rows.map(r => `<tr>${head.map((_, k) => td('td', r[k] ?? '', k)).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'), { link })}</blockquote>`);
      continue;
    }
    if (LIST_RE.test(line)) {
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        if ((m = LIST_RE.exec(l))) {
          const item = { indent: m[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m[2]), text: m[3] || '' };
          if (items.length && item.indent <= items[0].indent && item.ordered !== items[0].ordered) break;
          items.push(item); i++; continue;
        }
        if (l.trim() && /^\s{2,}\S/.test(l) && items.length) { items.at(-1).text += ` ${l.trim()}`; i++; continue; }
        break;
      }
      const filled = items.filter(x => x.text.trim()); // a bare "-" is a template's empty slot, not content
      if (filled.length) out.push(renderList(filled, link));
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !(para.length && startsBlock(lines[i], lines[i + 1])); i++) para.push(lines[i].trim());
    out.push(`<p>${inline(para.join(' '), link)}</p>`);
  }
  return out.join('\n');
}

// ---- Reading the team's documents ----

// The first "# " heading, without the product or video id the templates add ("PRD — demo" → "PRD"); else the file name.
export function docTitle(md, path) {
  const m = /^#\s+(.+)$/m.exec(md || '');
  const name = path.split('/').pop().replace(/\.md$/, '');
  if (!m) return name.replace(/[-_]/g, ' ');
  const slug = (/^(?:apps|studio)\/([^/]+)\//.exec(path) || [])[1];
  const title = m[1].replace(/\s+—\s+\{\{.*\}\}$/, '').trim();
  return slug && title.endsWith(` — ${slug}`) ? title.slice(0, -slug.length - 3).trim() || title : title;
}

// The text of the "## Summary" section, or '' when it is missing or still the template's italic placeholder.
export function summaryOf(md) {
  const m = /^##\s+Summary\s*$([\s\S]*?)(?=^#{1,2}\s|(?![\s\S]))/m.exec(md || '');
  if (!m) return '';
  const text = m[1].replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!text || /^_[^_][\s\S]*_$/.test(text) && !text.slice(1, -1).includes('_')) return '';
  return text;
}

// A story file: id, title, status, what it covers, and its acceptance criteria.
export function parseStory(md, path = '') {
  const head = /^#\s+(STORY-[\w-]+?):\s*(.+)$/m.exec(md || '');
  const field = name => (new RegExp(`^-\\s+\\*\\*${name}:\\*\\*\\s*(.+)$`, 'mi').exec(md || '') || [])[1]?.trim() || '';
  const acs = [...(md || '').matchAll(/^\s*-\s+\*\*(AC-[\w-]+):\*\*\s*(.+)$/gm)].map(([, id, text]) => ({ id, text: text.trim() }));
  const fileId = (/(STORY-\d+)/.exec(path) || [])[1] || '';
  const id = head ? head[1] : fileId, fallback = docTitle(md, path);
  // The KPI fields (Factory's docs/process.md, "KPIs"). Read outside comments, where the template shows examples; a
  // placeholder ("feature | bug", "_set by the Chief of Staff…_", "STORY-NNN") or "none" counts as not set.
  const visible = (md || '').replace(/<!--[\s\S]*?(-->|$)/g, '');
  const kpiField = name => {
    const value = (new RegExp(`^-\\s+\\*\\*${name}:\\*\\*[ \\t]*(.*)$`, 'mi').exec(visible) || [])[1]?.trim() || '';
    return value.includes('|') || /^_/.test(value) || /^none\b/i.test(value) ? '' : value;
  };
  const type = (/^(feature|bug)\b/.exec(kpiField('Type').toLowerCase()) || [''])[0];
  const foundAfter = ((/^STORY-\d+\b/i.exec(kpiField('Found after')) || [''])[0]).toUpperCase();
  const foundIn = (/^[a-z][a-z-]*/.exec(kpiField('Found in').toLowerCase()) || [''])[0];
  const rounds = /^(\d+)\b/.exec(kpiField('Build rounds'));
  return { id, title: head ? head[2].trim() : fallback === id ? '' : fallback, status: (/^[a-z-]+/.exec(field('Status').toLowerCase()) || ['draft'])[0],
    size: field('Size'), covers: field('Covers'), acs, type, foundAfter, foundIn, buildRounds: rounds ? Number(rounds[1]) : null };
}

// Where each of a product's documents belongs, for a reader rather than a file browser.
const GROUPS = [
  ['Requirements', [/^docs\/prd\.md$/, /^docs\/prd\//, /^docs\/backlog\.md$/, /^docs\/stories\//, /^docs\/traceability\.md$/]],
  ['Users and market', [/^docs\/market\.md$/, /^docs\/market\//, /^docs\/pricing\.md$/, /^docs\/marketing-plan\.md$/, /^docs\/beta-plan\.md$/]],
  ['Design and architecture', [/^docs\/ux\.md$/, /^docs\/ux\//, /^docs\/architecture\.md$/, /^docs\/architecture\//, /^docs\/adr\//]],
  ['Quality and compliance', [/^docs\/compliance\.md$/, /^docs\/compliance\//, /^docs\/audits\//, /^docs\/reviews\//, /^docs\/alpha-log\.md$/]],
  ['Status and decisions', [/^docs\/status\.md$/, /^docs\/open-questions\.md$/, /^docs\/decisions\.md$/, /^CHANGELOG\.md$/, /^docs\/releases?\//]]
];
const ORDER = ['docs/prd.md', 'docs/backlog.md', 'docs/traceability.md', 'docs/market.md', 'docs/pricing.md', 'docs/marketing-plan.md',
  'docs/beta-plan.md', 'docs/ux.md', 'docs/architecture.md', 'docs/compliance.md', 'docs/alpha-log.md', 'docs/status.md',
  'docs/open-questions.md', 'docs/decisions.md', 'CHANGELOG.md'];
const TEMPLATE_FILE = /(^|\/)(_template|0000-template)\.md$/;

// files: [[path, sha]] of every file under base (e.g. "apps/demo/"). Returns [{ name, docs: [{ path, rel, sha }] }].
export function groupDocs(files, base) {
  const docs = files.filter(([p]) => p.startsWith(base) && p.endsWith('.md') && !TEMPLATE_FILE.test(p))
    .map(([path, sha]) => ({ path, rel: path.slice(base.length), sha }));
  const rank = d => { const k = ORDER.indexOf(d.rel); return k < 0 ? ORDER.length : k; };
  const out = GROUPS.map(([name]) => ({ name, docs: [] })), other = { name: 'Other documents', docs: [] };
  for (const d of docs) {
    const g = GROUPS.findIndex(([, res]) => res.some(r => r.test(d.rel)));
    (g < 0 ? other : out[g]).docs.push(d);
  }
  for (const g of [...out, other]) g.docs.sort((a, b) => rank(a) - rank(b) || a.rel.localeCompare(b.rel, undefined, { numeric: true }));
  return [...out, other].filter(g => g.docs.length);
}

// Resolve a relative link in a document at docPath ("apps/x/docs/prd.md" + "../README.md" → "apps/x/README.md").
export function resolvePath(docPath, href) {
  const [path, hash = ''] = href.split('#');
  if (!path) return { path: docPath, hash };
  const parts = path.startsWith('/') ? [] : docPath.split('/').slice(0, -1);
  for (const seg of path.replace(/^\//, '').split('/')) {
    if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg);
  }
  return { path: parts.join('/'), hash };
}

// Where a document opens: #doc?b=<branch>&p=<path>[&h=<heading>] in the app.
export const docHref = (branch, path, hash = '') => `#doc?${new URLSearchParams({ b: branch, p: path, ...(hash ? { h: hash } : {}) })}`;

// The link policy for a document at docPath on a branch of cfg's repository ({ owner, repo }), for renderMarkdown's
// options.link. Web and mail links stay as they are; #anchors scroll within the page; other Markdown documents open in
// the app on the same branch; any other relative file opens on GitHub. Anything else (javascript:, data:, "https:"
// without "//") is not a link.
export function linkFor(cfg, branch, docPath) {
  return href => {
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return { href, external: true };
    if (href.startsWith('#')) return { anchor: href.slice(1) };
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
    const { path, hash } = resolvePath(docPath, href);
    if (path.endsWith('.md')) return { href: docHref(branch, path, hash) };
    return { href: `https://github.com/${cfg.owner}/${cfg.repo}/blob/${encodeURIComponent(branch)}/${path}`, external: true };
  };
}
