// TH-1 and TH-2: the emerald look. Static checks of css/app.css, index.html, manifest.webmanifest, the icons and sw.js:
// the tokens, their WCAG 2.2 contrast in light and dark mode (computed here from the token values), the rules that
// keep it passing, the theme colour, the navigation markup and no new network requests.
// Layout and behaviour (the More menu, the badge, the screens) are checked in tests/e2e.mjs.
//
// Assumptions the tests make about the markup (index.html), beyond the spec's own names:
//   - the tabs stay static links in <nav id="tabs">, each with data-tab, in TH-2-11's order;
//   - the More button and <div id="more-menu" popover> are in index.html, the menu's links with their help lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CSS = read('css/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const HTML = read('index.html');

// ---------- tokens ----------
const hex = v => { const h = v.trim().toLowerCase().replace(/^#/, ''); return '#' + (h.length === 3 ? [...h].map(c => c + c).join('') : h); };
function tokens() {
  const root = (/:root\s*\{([^}]*)\}/.exec(CSS) || [])[1] || '';
  const out = {};
  for (const [, name, value] of root.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+)/g)) {
    const ld = /^light-dark\(\s*([^,]+),\s*([^)]+)\)$/.exec(value.trim());
    out[name] = ld ? { light: hex(ld[1]), dark: hex(ld[2]) } : value.trim();
  }
  return out;
}
const TABLE = {
  bg: ['#ffffff', '#0b1413'], ink: ['#10211e', '#e5eeeb'], mute: ['#4d605c', '#a0b4af'], line: ['#dbe5e2', '#213330'],
  edge: ['#71857f', '#5e7973'], soft: ['#f2f7f5', '#111f1d'], tint: ['#e4f3ee', '#0f2b26'], acc: ['#08705d', '#3fd0ae'],
  'acc-strong': ['#065a4b', '#6fe0c5'], on: ['#ffffff', '#06201a'], ok: ['#2b7a34', '#7bd88f'], 'ok-tint': ['#e8f5e9', '#10291a'],
  warn: ['#8a5300', '#f0c05a'], 'warn-tint': ['#fff3dc', '#2b2210'], bad: ['#b3261e', '#ff8a80'], 'bad-tint': ['#fdecea', '#2e1513'],
  'on-bad': ['#ffffff', '#06201a'], bar: ['#0c3b34', '#0f2a26'], 'bar-ink': ['#ffffff', '#e5eeeb'], 'bar-mute': ['#cfe6df', '#a8c4bd']
};

// WCAG 2.2 relative luminance and contrast ratio.
const lum = h => {
  const c = [1, 3, 5].map(i => parseInt(hex(h).slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

// TH-2-2: [foreground, background, light, dark, minimum]
const PAIRS = [
  ['ink', 'bg', 16.69, 15.81, 4.5], ['ink', 'soft', 15.42, 14.35, 4.5], ['ink', 'tint', 14.59, 12.74, 4.5],
  ['ink', 'ok-tint', 14.84, 13.12, 4.5], ['ink', 'warn-tint', 15.18, 13.26, 4.5], ['ink', 'bad-tint', 14.59, 14.41, 4.5],
  ['mute', 'bg', 6.68, 8.58, 4.5], ['mute', 'soft', 6.17, 7.79, 4.5], ['mute', 'tint', 5.84, 6.92, 4.5],
  ['mute', 'warn-tint', 6.08, 7.20, 4.5], ['mute', 'bad-tint', 5.84, 7.82, 4.5],
  ['acc', 'bg', 6.02, 9.65, 4.5], ['acc', 'soft', 5.56, 8.76, 4.5], ['acc', 'tint', 5.26, 7.78, 4.5],
  ['on', 'acc', 6.02, 8.82, 4.5], ['on', 'acc-strong', 8.17, 10.69, 4.5],
  ['ok', 'bg', 5.34, 10.73, 4.5], ['ok', 'ok-tint', 4.74, 8.91, 4.5],
  ['warn', 'bg', 6.33, 11.03, 4.5], ['warn', 'warn-tint', 5.76, 9.25, 4.5],
  ['bad', 'bg', 6.54, 8.19, 4.5], ['bad', 'soft', 6.04, 7.43, 4.5], ['bad', 'bad-tint', 5.72, 7.46, 4.5],
  ['on-bad', 'bad', 6.54, 7.48, 4.5], ['bar-ink', 'bar', 12.42, 12.88, 4.5], ['bar-mute', 'bar', 9.49, 8.19, 4.5],
  ['edge', 'bg', 3.92, 3.97, 3], ['edge', 'soft', 3.62, 3.60, 3], ['edge', 'tint', 3.42, 3.20, 3],
  ['edge', 'warn-tint', 3.56, 3.33, 3], ['edge', 'bad-tint', 3.42, 3.62, 3]
];

test('TH-2-1: the tokens in :root are the emerald light-dark() pairs', () => {
  const t = tokens();
  for (const [name, [light, dark]] of Object.entries(TABLE)) {
    assert.deepEqual(t[name], { light, dark }, `--${name}`);
  }
});

test('TH-2-2 / TH-1-1: every text and UI pair passes WCAG 2.2 AA in light and dark mode, computed from the tokens', () => {
  const t = tokens();
  const bad = [];
  for (const [fg, bg, light, dark, min] of PAIRS) {
    for (const [mode, want] of [['light', light], ['dark', dark]]) {
      const a = t[fg]?.[mode], b = t[bg]?.[mode];
      if (!a || !b) { bad.push(`--${fg} on --${bg} (${mode}): token missing`); continue; }
      const r = ratio(a, b);
      if (r < min) bad.push(`--${fg} on --${bg} (${mode}): ${r.toFixed(2)} < ${min}`);
      if (Math.abs(r - want) > 0.05) bad.push(`--${fg} on --${bg} (${mode}): ${r.toFixed(2)}, the design says ${want}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('TH-2-2: the contrast helper agrees with WCAG\'s own examples', () => {
  assert.equal(ratio('#000000', '#ffffff').toFixed(2), '21.00');
  assert.equal(ratio('#767676', '#ffffff').toFixed(2), '4.54');
  assert.equal(ratio('#ffffff', '#ffffff').toFixed(2), '1.00');
});

test('TH-1-1: the old blue accent is gone everywhere', () => {
  for (const [file, text] of [['css/app.css', CSS], ['index.html', HTML], ['manifest.webmanifest', read('manifest.webmanifest')]]) {
    assert.doesNotMatch(text.toLowerCase(), /#1d2bd8|#8a93ff/, file);
  }
});

// ---------- CSS rules (minified: one `selector{declarations}` per rule, @media blocks flattened) ----------
function rules() {
  const out = [];
  let src = CSS;
  // Innermost blocks first: each `selector{decls}` without braces inside.
  for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim().replace(/^@[^{]*$/, '');
    if (!sel || sel.startsWith('@')) continue;
    out.push({ sel, decl: m[2].replace(/\s*([:;,()])\s*/g, '$1').replace(/\s+/g, ' ').trim() });
  }
  void src;
  return out;
}
const selectorsOf = r => r.sel.split(',').map(s => s.trim());
const declOf = (r, prop) => { const m = new RegExp(`(?:^|;)${prop}:([^;]+)`).exec(r.decl); return m ? m[1].trim() : null; };
const has = (selRe, declRe) => rules().some(r => selectorsOf(r).some(s => selRe.test(s)) && declRe.test(r.decl));

test('TH-2-3: the focus ring is 3px solid --acc with a 2px offset, and --bar-ink inside the top bar', () => {
  assert.ok(has(/:focus-visible$/, /outline:3px solid var\(--acc\)/) && has(/:focus-visible$/, /outline-offset:2px/), 'the focus ring');
  assert.ok(has(/^\.bar\b.*:focus-visible$/, /outline(-color)?:[^;]*var\(--bar-ink\)/), 'inside .bar');
});

test('TH-2-3: text on --bad is --on-bad, text on --acc is --on, and no colour is a literal outside the tokens', () => {
  const problems = [];
  for (const r of rules()) {
    if (r.sel.startsWith(':root')) continue;
    const bg = declOf(r, 'background') || declOf(r, 'background-color') || '';
    // Text on a solid colour: buttons, toasts, pills and badges (not switch tracks or bar segments, which hold no text).
    const text = selectorsOf(r).some(x => /button|toast|pill|badge/.test(x) && !/::?(before|after)\b|input/.test(x));
    if (text && /^var\(--bad\)$/.test(bg) && !/(?:^|;)color:var\(--on-bad\)/.test(r.decl)) problems.push(`${r.sel}: on --bad without color:var(--on-bad)`);
    if (text && /^var\(--acc\)$/.test(bg) && !/(?:^|;)color:var\(--on\)/.test(r.decl)) problems.push(`${r.sel}: on --acc without color:var(--on)`);
    if (/(?:^|;)(color|background|background-color|border(-[a-z]+)?|outline(-color)?):[^;]*(#[0-9a-f]{3,8}\b|\bwhite\b|\bblack\b)/i.test(r.decl)) problems.push(`${r.sel}: a literal colour: ${r.decl}`);
  }
  assert.deepEqual(problems, []);
});

test('TH-2-3 / TH-2-9: inputs, selects, textareas and ghost buttons have an --edge border, not --line', () => {
  for (const el of ['input', 'select', 'textarea', 'button.ghost']) {
    const own = rules().filter(r => selectorsOf(r).includes(el));
    assert.ok(own.some(r => /border(-color)?:[^;]*var\(--edge\)/.test(r.decl)), `${el} has a var(--edge) border`);
    assert.ok(!own.some(r => /border(-color)?:[^;]*var\(--line\)/.test(r.decl)), `${el} has no var(--line) border`);
  }
});

test('TH-2-6: the radius tokens', () => {
  const t = tokens();
  assert.deepEqual([t['r-sm'], t.r, t['r-pill']], ['6px', '10px', '999px']);
});

test('TH-2-5 / TH-2-7: the top bar and waiting items use the new tokens', () => {
  assert.ok(has(/^\.bar$/, /background(-color)?:var\(--bar\)/), '.bar background');
  assert.ok(has(/^\.(bar )?\.?brand$/, /(?:^|;)color:var\(--bar-ink\)/), 'brand text');
  assert.ok(has(/^\.(bar )?\.?sync$/, /(?:^|;)color:var\(--bar-mute\)/), '"Updated…" text');
  assert.ok(!rules().some(r => selectorsOf(r).some(s => /^\.(bar )?\.?sync$/.test(s)) && /opacity:/.test(r.decl)), 'no opacity on the sync text');
  assert.ok(has(/^\.item$/, /background(-color)?:var\(--tint\)/), '.item has the tint background');
  assert.ok(has(/^\.item$/, /border-left:4px solid var\(--acc\)/), '.item has the 4px accent edge');
});

test('TH-2-8: one pill component with seven kinds, each a background / text pair', () => {
  const pill = (sel, bg, fg) => {
    const own = rules().filter(r => selectorsOf(r).includes(sel));
    assert.ok(own.length, `${sel} exists`);
    assert.ok(own.some(r => new RegExp(`background(-color)?:var\\(--${bg}\\)`).test(r.decl)), `${sel}: background var(--${bg})`);
    assert.ok(own.some(r => new RegExp(`(?:^|;)color:var\\(--${fg}\\)`).test(r.decl)), `${sel}: color var(--${fg})`);
  };
  pill('.pill', 'soft', 'ink');
  pill('.pill.acc', 'acc', 'on');
  pill('.pill.info', 'tint', 'acc');
  pill('.pill.ok', 'ok-tint', 'ok');
  pill('.pill.warn', 'warn-tint', 'warn');
  pill('.pill.bad', 'bad-tint', 'bad');
  pill('.pill.quiet', 'bg', 'mute');
  const base = rules().filter(r => selectorsOf(r).includes('.pill')).map(r => r.decl).join(';');
  assert.match(base, /font-size:13px/);
  assert.match(base, /font-weight:600/);
  assert.match(base, /border-radius:var\(--r-sm\)/);
});

test('TH-2-9: primary buttons are --acc with --on text and --acc-strong on hover; pressed chips are tinted', () => {
  assert.ok(has(/^button$/, /background(-color)?:var\(--acc\)/) && has(/^button$/, /(?:^|;)color:var\(--on\)/), 'button');
  assert.ok(has(/^button:hover/, /background(-color)?:var\(--acc-strong\)/), 'button:hover');
  assert.ok(has(/\[aria-pressed="?true"?\]/, /background(-color)?:var\(--tint\)/), 'aria-pressed=true chips are tinted');
});

// ---------- TH-2-4 theme colour and icons ----------

test('TH-2-4 / TH-1-2: theme-color in index.html (light and dark) and the manifest match the top bar', () => {
  const metas = [...HTML.matchAll(/<meta\s+name="theme-color"([^>]*)>/g)].map(m => m[1]);
  const plain = metas.find(m => !/media=/.test(m)), dark = metas.find(m => /media="\(prefers-color-scheme:\s*dark\)"/.test(m));
  assert.match(plain || '', /content="#0c3b34"/i, 'the light theme colour');
  assert.match(dark || '', /content="#0f2a26"/i, 'the dark theme colour');
  const man = JSON.parse(read('manifest.webmanifest'));
  assert.equal(man.theme_color.toLowerCase(), '#0c3b34');
  assert.equal(man.background_color.toLowerCase(), '#ffffff');
});

// A minimal PNG reader for 8-bit RGB or RGBA images, no interlace (as the icons are).
function png(file) {
  const d = readFileSync(new URL(`../${file}`, import.meta.url));
  let pos = 8, w, h, ct, idat = [];
  while (pos < d.length) {
    const n = d.readUInt32BE(pos), type = d.toString('latin1', pos + 4, pos + 8), body = d.subarray(pos + 8, pos + 8 + n);
    if (type === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); ct = body[9]; assert.equal(body[8], 8, `${file}: 8-bit`); assert.equal(body[12], 0, `${file}: not interlaced`); }
    if (type === 'IDAT') idat.push(body);
    pos += 12 + n;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : assert.fail(`${file}: colour type ${ct}`);
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, at: (x, y) => [...px.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)] };
}
const near = (rgb, h, tol = 6) => rgb.every((v, i) => Math.abs(v - parseInt(hex(h).slice(1 + 2 * i, 3 + 2 * i), 16)) <= tol);

test('TH-2-4 / TH-1-2: the icons are the white mark on an emerald #08705d square', () => {
  for (const file of ['icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png']) {
    const img = png(file);
    const corner = img.at(Math.floor(img.w * 0.12), Math.floor(img.h * 0.12));
    assert.ok(near(corner, '#08705d'), `${file}: the square is #08705d (found rgb(${corner}))`);
    let white = 0;
    for (let y = 0; y < img.h; y += 2) for (let x = 0; x < img.w; x += 2) if (near(img.at(x, y), '#ffffff', 30)) white++;
    assert.ok(white > 20, `${file}: the white mark is there`);
  }
});

test('TH-2-4: in the maskable icon the mark stays inside the central 80% safe zone', () => {
  const img = png('icons/icon-maskable-512.png'), r = img.w * 0.4, c = img.w / 2;
  const outside = [];
  for (let y = 0; y < img.h; y += 2) for (let x = 0; x < img.w; x += 2) {
    if (Math.hypot(x - c, y - c) > r && near(img.at(x, y), '#ffffff', 60)) outside.push([x, y]);
  }
  assert.deepEqual(outside.slice(0, 5), [], 'no white pixel outside the safe circle');
});

// ---------- TH-1-3 / TH-1-4 / TH-2-10 release and network ----------

test('TH-1-3 / ACC-4-2: the service worker caches version v10 (v9 was the emerald look), with every module in js/', () => {
  const sw = read('sw.js');
  assert.match(sw, /const CACHE = 'factory-control-v10';/);
  const shell = (/const SHELL = \[([\s\S]*?)\];/.exec(sw) || [])[1] || '';
  for (const f of readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js'))) {
    assert.match(shell, new RegExp(`'(\\./)?js/${f.replace('.', '\\.')}'`), `js/${f} is in SHELL`);
  }
  assert.match(shell, /'(\.\/)?js\/quality\.js'/, 'the new quality module is cached');
});

test('TH-1-4 / TH-2-10: no new network requests: no new fonts, images or libraries', () => {
  const hosts = new Set([...HTML.matchAll(/(?:href|src)="https?:\/\/([^/"]+)/g)].map(m => m[1]));
  assert.deepEqual([...hosts].filter(h => !['fonts.googleapis.com', 'fonts.gstatic.com'].includes(h)), [], 'index.html');
  assert.doesNotMatch(CSS, /@import|url\(\s*['"]?https?:/i, 'css/app.css loads nothing');
  const sw = read('sw.js');
  const shell = (/const SHELL = \[([\s\S]*?)\];/.exec(sw) || [])[1] || '';
  assert.doesNotMatch(shell, /https?:/, 'the shell is the app\'s own files');
  for (const f of readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js'))) {
    const js = read(`js/${f}`);
    assert.doesNotMatch(js, /\bimport\s[^;]*from\s*['"]https?:/, `js/${f} imports no library from the web`);
    const urls = [...js.matchAll(/['"`]https?:\/\/([a-z0-9.-]+)/gi)].map(m => m[1]).filter(h => !['api.github.com', 'github.com'].includes(h));
    assert.deepEqual(urls, [], `js/${f} talks only to GitHub`);
  }
});

// ---------- TH-2-11 / TH-2-12 navigation markup ----------

// The inside of the element that the opening-tag pattern finds, by counting its nested tags of the same name.
function inner(html, open, tag) {
  const m = open.exec(html); if (!m) return '';
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g'); re.lastIndex = m.index + m[0].length;
  for (let depth = 1, t; (t = re.exec(html));) if ((depth += t[1] ? -1 : 1) === 0) return html.slice(m.index + m[0].length, t.index);
  return html.slice(m.index + m[0].length);
}
const MENU_OPEN = /<div\b(?=[^>]*\bid="more-menu")(?=[^>]*\bpopover\b)[^>]*>/;
const menu = () => inner(HTML, MENU_OPEN, 'div');
const nav = () => { const n = inner(HTML, /<nav\b[^>]*\bid="tabs"[^>]*>/, 'nav'); const m = menu(); return m ? n.replace(m, '') : n; };

test('TH-2-11 / ACC-5-3 / PL-2: the sections are in the order the CEO needs them: Plan after KPIs, then Accounting', () => {
  const order = [...nav().matchAll(/<a\b[^>]*data-tab="([a-z-]+)"/g)].map(m => m[1]);
  assert.deepEqual(order, ['overview', 'questions', 'projects', 'team', 'quality', 'kpis', 'plan', 'accounting', 'organisation', 'workflows', 'settings']);
  assert.match(nav(), /<a href="#plan" data-tab="plan" class="wide">Plan<\/a>/, 'Plan is a wide tab (in the More menu on a phone)');
  assert.match(nav(), /<a\b[^>]*href="#accounting"/);
  assert.match(nav(), /<a\b[^>]*href="#questions"/);
  assert.match(nav(), /<a\b[^>]*href="#quality"/);
});

test('TH-2-12 / ACC-3-1 / PL-2: a More button opens a popover menu with Quality, KPIs, Plan, Accounting, Organisation, Workflows and Settings, each with its help line', () => {
  assert.match(HTML, /<button\b(?=[^>]*\bpopovertarget="more-menu")(?=[^>]*\baria-haspopup="true")[^>]*>[\s\S]*?More[\s\S]*?<\/button>/, 'the More button');
  assert.match(HTML, MENU_OPEN, 'the popover <div id="more-menu" popover>');
  const links = [...menu().matchAll(/<a\b[^>]*href="#([a-z]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]);
  assert.deepEqual(links.map(l => l[0]), ['quality', 'kpis', 'plan', 'accounting', 'organisation', 'workflows', 'settings']);
  assert.match(menu(), /<a href="#plan" data-more="plan">Plan<span class="help">/, 'the Plan link, like the others');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /const MORE_TABS = \['quality', 'kpis', 'plan', 'accounting', 'organisation', 'workflows', 'settings'\];/, 'MORE_TABS has plan, in the menu\'s order');
  const help = { quality: 'Tests done and problems found', kpis: 'Speed, cost and savings', plan: 'When apps are ready, and Actions minutes', accounting: 'Money in and out, tax', organisation: 'Departments and agents, on or off', workflows: 'Who does what, and when', settings: 'GitHub connection' };
  for (const [id, text] of links) assert.ok(text.includes(help[id]), `${id}: "${help[id]}" in "${text}"`);
});

test('TH-2-12: the short tab labels ("Org", "Flows") are gone', () => {
  assert.doesNotMatch(nav(), /class="short"/);
});
