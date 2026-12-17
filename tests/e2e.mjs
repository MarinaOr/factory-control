// End-to-end check: runs the app in Chromium against an in-memory fake of the GitHub API seeded with a Factory checkout.
// Run: FACTORY_DIR=../factory node tests/e2e.mjs   (screenshots go to SHOTS_DIR, default tests/screenshots)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
// Playwright comes from the machine (global install) or node_modules; ES imports can't see a global one, require can.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const FACTORY = resolve(process.env.FACTORY_DIR || join(ROOT, '../factory'));
const SHOTS = resolve(process.env.SHOTS_DIR || join(ROOT, 'tests/screenshots'));
mkdirSync(SHOTS, { recursive: true });

// ---------- fake git ----------
const sha1 = s => createHash('sha1').update(s).digest('hex');
const blobs = new Map(), trees = new Map(), commits = new Map(), refs = new Map();
const putBlob = text => { const s = sha1('blob' + text); blobs.set(s, text); return s; };
function putTree(map) { const s = sha1('tree' + JSON.stringify([...map].sort())); trees.set(s, new Map(map)); return s; }
function putCommit(tree, parents, message) { const s = sha1('commit' + tree + parents.join() + message + Math.random()); commits.set(s, { tree, parents, message }); return s; }
const treeOf = ref => { const c = refs.get(ref) || ref; return commits.get(c)?.tree || (trees.has(ref) ? ref : null); };
const filesAt = ref => trees.get(treeOf(ref));
const textAt = (ref, path) => blobs.get(filesAt(ref).get(path));
function branchFrom(base, name, files, message) {
  const map = new Map(filesAt(base));
  for (const [p, t] of Object.entries(files)) t === null ? map.delete(p) : map.set(p, putBlob(t));
  refs.set(name, putCommit(putTree(map), [refs.get(base)].filter(Boolean), message));
}

// Seed main from the Factory checkout (tracked files, as on GitHub).
const tracked = execFileSync('git', ['ls-files'], { cwd: FACTORY, encoding: 'utf8' }).split('\n').filter(Boolean);
const main = new Map();
for (const p of tracked) { try { main.set(p, putBlob(readFileSync(join(FACTORY, p), 'utf8'))); } catch { /* binary or missing */ } }
refs.set('main', putCommit(putTree(main), [], 'seed'));

const render = (dir, dest, values) => Object.fromEntries([...filesAt('main')].filter(([p]) => p.startsWith(dir + '/'))
  .map(([p, s]) => [dest + p.slice(dir.length), Object.entries(values).reduce((t, [k, v]) => t.split(`{{${k}}}`).join(v), blobs.get(s))]));
const product = (slug, idea, stage, type, stories = []) => {
  const f = render('templates/app', `apps/${slug}`, { APP_SLUG: slug, APP_IDEA: idea, DATE: '2026-12-10' });
  f[`apps/${slug}/docs/status.md`] = f[`apps/${slug}/docs/status.md`].replace('- **Stage:** discover', `- **Stage:** ${stage}`);
  const fj = JSON.parse(f[`apps/${slug}/factory.json`]); Object.assign(fj, { name: slug === 'pureskin' ? 'PureSkin' : 'Recipe Planner', type, domain: 'consumer' });
  f[`apps/${slug}/factory.json`] = JSON.stringify(fj, null, 2);
  stories.forEach((st, i) => { f[`apps/${slug}/docs/stories/STORY-00${i + 1}.md`] = `# STORY-00${i + 1}\n- **Status:** ${st}\n`; });
  return f;
};
// PureSkin: an older copy on main, the live copy on a session branch.
branchFrom('main', 'main', { ...product('pureskin', 'Skin care tracker', 'discover', 'mobile app'),
  ...render('templates/video', 'studio/launch-teaser', { VIDEO_SLUG: 'launch-teaser', VIDEO_IDEA: 'A teaser for PureSkin', DATE: '2026-12-11' }),
  'company/proposals.md': textAt('main', 'company/proposals.md').trimEnd() + '\n\n## P-001 · finance · Keep CI on the free tier\n- Status: pending\n- Proposed by: finance-controller · 2026-12-12\n- Proposal: stay within 2,000 free minutes\n- Decision: _CEO, YYYY-MM-DD, and any conditions_\n' }, 'seed products');
{ const s = textAt('main', 'studio/launch-teaser/status.md').replace('- **Stage:** brief', '- **Stage:** awaiting-approval'); branchFrom('main', 'main', { 'studio/launch-teaser/status.md': s }, 'video'); }
branchFrom('main', 'claude/kind-ritchie', product('pureskin', 'Skin care tracker', 'plan', 'mobile app', ['done', 'ready', 'draft']), 'pureskin plan');
// The live PureSkin copy has a written PRD and stories, as the product owner and project manager would leave them.
branchFrom('claude/kind-ritchie', 'claude/kind-ritchie', {
  'apps/pureskin/docs/prd.md': textAt('claude/kind-ritchie', 'apps/pureskin/docs/prd.md')
    .replace(/## Summary\n[^\n]*\n/, '## Summary\nPureSkin helps people with **sensitive skin** track products and reactions. Must scope: a product diary and a reaction log. See [the market](market.md) and [requirements](#5-functional-requirements).\n')
    .replace('| FR-1 | The system shall … | E1 | Must |', '| FR-1 | The user can log a product with its ingredients | E1 | Must |\n| FR-2 | The user can record a skin reaction <script>window.__pwned = 1</script> | E1 | Must |'),
  'apps/pureskin/docs/open-questions.md': textAt('claude/kind-ritchie', 'apps/pureskin/docs/open-questions.md').trimEnd() +
    '\n\n## Q-001 [blocking] Should the alpha include photos?\n(a) yes (b) no. Recommendation: (b).\n',
  'apps/pureskin/docs/stories/STORY-001.md': '# STORY-001: Log a product\n\n- **Status:** done\n- **Size:** S\n- **Covers:** FR-1\n\n## Acceptance criteria\n- **AC-001-1:** Given an empty diary, when I add "Calm Cream", then it is listed with today\'s date.\n- **AC-001-2:** Given a product, when I add ingredients, then they are saved.\n'
}, 'pureskin prd');
branchFrom('main', 'app/recipe-planner', product('recipe-planner', 'Plan weekly meals from what is in the fridge', 'awaiting-G1', 'web app'), 'recipe');
branchFrom('main', 'feature/ignored', { 'apps/ghost/docs/status.md': '- **Stage:** build\n' }, 'not scanned');

// ---------- fake GitHub API ----------
const labels = new Set(), issues = [], comments = new Map(), merged = [];
issues.push({ number: 3, title: '[factory] Next step for pureskin', body: 'Run the /factory skill for pureskin.', state: 'open', labels: [{ name: 'factory-command' }],
  user: { login: 'ceo' }, comments: 1, created_at: '2026-12-15T09:00:00Z', updated_at: '2026-12-15T09:20:00Z', html_url: 'https://github.com/o/Factory/issues/3' });
comments.set(3, [{ user: { login: 'claude[bot]' }, body: 'Question 1: should the alpha include photos? (a) yes (b) no. Recommendation: (b).', updated_at: '2026-12-15T09:20:00Z' }]);
labels.add('factory-command');
const pulls = [{ number: 5, title: 'feat(pureskin): plan stage', state: 'open', mergeable: true, head: { ref: 'claude/kind-ritchie', sha: 'abc' }, base: { ref: 'main' },
  user: { login: 'claude[bot]' }, html_url: 'https://github.com/o/Factory/pull/5' }];
const b64 = t => Buffer.from(t, 'utf8').toString('base64');
const calls = [];

function api(method, path, query, body) {
  const R = '/repos/o/Factory';
  if (path === '/user') return [200, { login: 'ceo' }];
  if (!path.startsWith(R)) return [404, { message: 'Not Found' }];
  const p = decodeURIComponent(path.slice(R.length)); let m;
  if (p === '') return [200, { full_name: 'o/Factory', private: true, default_branch: 'main', permissions: { push: true } }];
  if (p === '/branches') return [200, query.get('page') === '1' ? [...refs].map(([name, sha]) => ({ name, commit: { sha } })) : []];
  if ((m = /^\/git\/trees\/(.+)$/.exec(p)) && method === 'GET') {
    const t = treeOf(m[1]); if (!t) return [404, { message: 'Not Found' }];
    return [200, { sha: t, tree: [...trees.get(t)].map(([path, sha]) => ({ path, sha, type: 'blob', mode: '100644' })) }];
  }
  if ((m = /^\/git\/blobs\/(\w+)$/.exec(p))) return blobs.has(m[1]) ? [200, { content: b64(blobs.get(m[1])), encoding: 'base64' }] : [404, {}];
  if ((m = /^\/contents\/(.+)$/.exec(p))) {
    const s = filesAt(query.get('ref') || 'main').get(m[1]);
    return s ? [200, { content: b64(blobs.get(s)), sha: s, path: m[1] }] : [404, { message: 'Not Found' }];
  }
  if ((m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) return refs.has(m[1]) ? [200, { object: { sha: refs.get(m[1]) } }] : [404, {}];
  if ((m = /^\/git\/commits\/(\w+)$/.exec(p))) return [200, { sha: m[1], tree: { sha: commits.get(m[1]).tree } }];
  if (p === '/git/trees' && method === 'POST') {
    const map = new Map(trees.get(body.base_tree));
    for (const it of body.tree) it.sha === null ? map.delete(it.path) : map.set(it.path, putBlob(it.content));
    return [201, { sha: putTree(map) }];
  }
  if (p === '/git/commits' && method === 'POST') return [201, { sha: putCommit(body.tree, body.parents, body.message) }];
  if ((m = /^\/git\/refs\/heads\/(.+)$/.exec(p)) && method === 'PATCH') {
    if (commits.get(body.sha).parents[0] !== refs.get(m[1])) return [422, { message: 'Update is not a fast forward' }];
    refs.set(m[1], body.sha); calls.push(['commit', m[1], commits.get(body.sha).message]); return [200, {}];
  }
  if (p === '/issues' && method === 'GET') return [200, issues.filter(i => i.labels.some(l => l.name === query.get('labels')))];
  if (p === '/issues' && method === 'POST') {
    const i = { number: 10 + issues.length, title: body.title, body: body.body, state: 'open', labels: body.labels.map(name => ({ name })), user: { login: 'ceo' },
      comments: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), html_url: 'https://github.com/o/Factory/issues/x' };
    issues.unshift(i); calls.push(['issue', i.title, i.body]); return [201, i];
  }
  if ((m = /^\/issues\/(\d+)$/.exec(p))) {
    const i = issues.find(x => x.number === +m[1]); if (!i) return [404, {}];
    if (method === 'PATCH') { Object.assign(i, body); calls.push(['issue-state', i.number, body.state]); }
    return [200, i];
  }
  if ((m = /^\/issues\/(\d+)\/comments$/.exec(p))) {
    const list = comments.get(+m[1]) || [];
    if (method === 'POST') { list.push({ user: { login: 'ceo' }, body: body.body, updated_at: new Date().toISOString() }); comments.set(+m[1], list); calls.push(['comment', +m[1], body.body]); }
    return [method === 'POST' ? 201 : 200, list];
  }
  if ((m = /^\/labels\/(.+)$/.exec(p))) return labels.has(m[1]) ? [200, { name: m[1] }] : [404, { message: 'Not Found' }];
  if (p === '/labels') { labels.add(body.name); return [201, body]; }
  if (p === '/pulls') return [200, pulls.filter(x => x.state === 'open')];
  if ((m = /^\/pulls\/(\d+)$/.exec(p))) return [200, pulls.find(x => x.number === +m[1])];
  if ((m = /^\/pulls\/(\d+)\/merge$/.exec(p))) { const pr = pulls.find(x => x.number === +m[1]); pr.state = 'closed'; merged.push(pr.number); return [200, { merged: true }]; }
  if (p === '/actions/runs') return [200, { workflow_runs: [] }];
  return [404, { message: `fake: no route for ${method} ${p}` }];
}

// ---------- static server for the app ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  try { res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'text/plain' }).end(readFileSync(join(ROOT, path))); }
  catch { res.writeHead(404).end(); }
}).listen(0);
const URL0 = `http://127.0.0.1:${server.address().port}/`;

// ---------- the scenario ----------
const browser = await chromium.launch();
const errors = [];
async function newPage(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    assert.equal(req.headers().authorization, 'Bearer github_pat_TEST');
    const [status, json] = api(req.method(), u.pathname, u.searchParams, req.postData() ? JSON.parse(req.postData()) : null);
    await route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(json) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Fine by me' : undefined));
  return page;
}
const step = async (name, fn) => { process.stdout.write(`- ${name} … `); await fn(); console.log('ok'); };

const page = await newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await page.goto(URL0);

await step('first run asks to connect', async () => {
  await page.getByRole('heading', { name: 'Connect your company' }).waitFor();
  await page.getByRole('button', { name: 'Open Settings' }).click();
  await page.locator('#s-token').fill('github_pat_TEST');
  await page.getByRole('button', { name: 'Save and test' }).click(); // owner left empty, as a CEO once did
  await page.getByText('Fill in Owner: your GitHub user name').waitFor();
  await page.locator('#s-owner').fill('o');
  await page.locator('#s-token').fill('github_pat_TEST');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await page.getByText('Connected to o/Factory as ceo.').waitFor(); // replaces the earlier warning
  await page.getByText('Command workflow installed.').waitFor();
  await page.getByText('Factory company files found.').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('factory-control:config')).login), 'ceo');
  await page.screenshot({ path: join(SHOTS, 'settings.png'), fullPage: true });
});

await step('overview shows stage, waiting items, PRs and threads', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
  await page.getByText('Recipe Planner: approve gate G1').waitFor();
  await page.getByText('Video launch-teaser: approve the final cut').waitFor();
  await page.getByText('P-001 (finance): Keep CI on the free tier').waitFor();
  await page.getByText('feat(pureskin): plan stage').waitFor();
  await page.getByText('Next step for pureskin').waitFor();
  assert.equal(await page.getByText('ghost', { exact: true }).count(), 0, 'feature/ branches are not scanned');
  await page.screenshot({ path: join(SHOTS, 'overview.png'), fullPage: true });
});

await step('projects grouped by type, newest copy of each product', async () => {
  await page.getByRole('link', { name: 'Projects' }).click();
  await page.getByRole('heading', { name: 'mobile app' }).waitFor();
  await page.getByRole('heading', { name: 'web app' }).waitFor();
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'PureSkin' }) });
  await card.getByText('Stage: plan · 1/3 stories done').waitFor();
  await card.getByText(/Branch: claude\/kind-ritchie \(also on main, app\/recipe-planner\)/).waitFor();
  await page.getByRole('button', { name: 'web app (1)' }).click();
  assert.equal(await page.getByRole('heading', { name: 'PureSkin' }).count(), 0);
  await page.getByRole('button', { name: /^All/ }).click();
  await page.screenshot({ path: join(SHOTS, 'projects.png'), fullPage: true });
});

await step('read the requirements and the documents', async () => {
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'PureSkin' }) });
  await card.getByRole('link', { name: 'Requirements and documents' }).click();
  await page.getByRole('heading', { name: 'PureSkin', level: 1 }).waitFor();
  await page.locator('.card .md').getByText('helps people with sensitive skin', { exact: false }).waitFor();
  await page.getByText('Stories (3)').waitFor();
  await page.getByText('AC-001-1', { exact: true }).waitFor({ state: 'attached' });
  await page.locator('details.story', { hasText: 'Log a product' }).locator('summary').click();
  await page.getByText('then it is listed with today\'s date.', { exact: false }).waitFor();
  const market = page.locator('a.docrow', { hasText: 'docs/market.md' });
  await market.getByText('Not written yet').waitFor();
  await page.screenshot({ path: join(SHOTS, 'product.png'), fullPage: true });
  await page.getByRole('link', { name: 'Read the full PRD' }).click();
  await page.getByRole('cell', { name: 'The user can log a product with its ingredients' }).waitFor();
  await page.getByText('<script>window.__pwned = 1</script>', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  assert.match(page.url(), /#doc\?b=claude%2Fkind-ritchie&p=apps%2Fpureskin%2Fdocs%2Fprd\.md$/);
  await page.screenshot({ path: join(SHOTS, 'doc.png'), fullPage: true });
  await page.locator('.md').getByRole('link', { name: 'the market' }).click();
  await page.waitForURL(/p=apps%2Fpureskin%2Fdocs%2Fmarket\.md/);
  await page.getByText('apps/pureskin/docs/market.md · branch claude/kind-ritchie', { exact: false }).waitFor();
  await page.getByRole('link', { name: '← PureSkin' }).click();
  await page.getByText('Requirements at a glance').waitFor();
  await page.getByRole('link', { name: '← Projects' }).click();
  await page.getByRole('link', { name: 'Brief, script and storyboard' }).click();
  await page.locator('a.docrow', { hasText: 'brief.md' }).waitFor();
  await page.getByRole('link', { name: '← Projects' }).click();
  await page.getByRole('link', { name: /Proposals, growth and finance reports/ }).click();
  await page.getByRole('heading', { name: 'Decisions for you' }).waitFor();
  await page.locator('a.docrow', { hasText: 'company/proposals.md' }).click();
  await page.getByText('Keep CI on the free tier', { exact: false }).first().waitFor();
});

await step('portfolio, product cockpit and department board', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('heading', { name: 'Your software' }).waitFor();
  const pure = page.locator('a.prow', { hasText: 'PureSkin' }), recipe = page.locator('a.prow', { hasText: 'Recipe Planner' });
  await pure.getByText('Needs you').waitFor();
  await recipe.getByText('Waiting for you: approve gate G1').waitFor();
  await page.screenshot({ path: join(SHOTS, 'portfolio.png'), fullPage: true });
  await pure.click();
  await page.locator('.nowcard').getByText('answer 1 open question (1 blocking)', { exact: false }).first().waitFor();
  const product = page.locator('.card.dept', { has: page.getByRole('heading', { name: 'Product', exact: true }) });
  await product.getByText('Done so far').waitFor();
  await product.locator('a.doc-chip', { hasText: 'prd.md' }).waitFor();
  assert.match(await product.locator('a.doc-chip', { hasText: 'prd.md' }).getAttribute('class'), /\bok\b/, 'the written PRD is marked written');
  const marketing = page.locator('.card.dept', { has: page.getByRole('heading', { name: 'Marketing', exact: true }) });
  assert.doesNotMatch(await marketing.locator('a.doc-chip', { hasText: 'market.md' }).first().getAttribute('class'), /\bok\b/, 'the template market.md is not written');
  await page.locator('ol.timeline li.st-active').first().waitFor();
  await page.screenshot({ path: join(SHOTS, 'cockpit.png'), fullPage: true });
  await product.locator('a.doc-chip', { hasText: 'prd.md' }).click();
  await page.getByRole('cell', { name: 'The user can log a product with its ingredients' }).waitFor();

  await page.goto(URL0 + '#board');
  const ceo = page.locator('.bcol', { has: page.getByRole('heading', { name: /You \(CEO\)/ }) });
  await ceo.locator('a.bcard', { hasText: 'Approve gate G1' }).waitFor();
  await ceo.locator('a.bcard', { hasText: 'Answer 1 open question (1 blocking)' }).waitFor();
  await ceo.locator('a.bcard', { hasText: 'Approve the final cut' }).waitFor(); // the video awaits approval
  await page.screenshot({ path: join(SHOTS, 'board.png'), fullPage: true });
  await page.locator('#board-filter').selectOption('recipe-planner');
  await ceo.locator('a.bcard', { hasText: 'Approve gate G1' }).waitFor();
  assert.equal(await page.locator('a.bcard', { hasText: 'open question' }).count(), 0);
  await page.locator('#board-next').check();
  await page.locator('#board-filter').selectOption('all');
  await page.locator('a.bcard .tstate', { hasText: 'Next' }).first().waitFor();
  await page.locator('#board-next').uncheck();
});

await step('silence a department and an agent, add an agent, save as one commit', async () => {
  await page.getByRole('link', { name: 'Organisation' }).click();
  await page.getByRole('switch', { name: 'Department Marketing active', exact: true }).click();
  await page.getByRole('switch', { name: 'Developer active', exact: true }).click();
  await page.getByRole('button', { name: 'Add agent' }).click();
  await page.locator('#a-title').fill('Data Analyst');
  await page.locator('#a-dept').selectOption('product');
  await page.locator('#a-desc').fill('Use to analyse usage metrics of internal alphas.');
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  await page.getByText('Unsaved changes to the organisation').waitFor();
  await page.screenshot({ path: join(SHOTS, 'organisation-unsaved.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Sent to the team as', { exact: false }).waitFor(); // follows "Organisation saved."
  const org = JSON.parse(textAt('main', 'company/org.json'));
  const dept = id => org.departments.find(d => d.id === id);
  assert.equal(dept('marketing').active, false);
  assert.equal(org.departments.flatMap(d => d.members).find(m => m.id === 'developer').active, false);
  assert.ok(dept('product').members.some(m => m.id === 'data-analyst'));
  assert.match(textAt('main', '.claude/agents/data-analyst.md'), /^---\nname: data-analyst\n/);
  const ask = calls.findLast(c => c[0] === 'issue');
  assert.equal(ask[1], "[factory] Change the setup: complete the new Data Analyst's instructions");
  assert.match(ask[2], /\/change-setup[\s\S]*- Agent: Data Analyst \(`data-analyst`\)/);
  await page.locator('.card.off', { has: page.getByRole('heading', { name: 'Marketing' }) }).waitFor();
  await page.screenshot({ path: join(SHOTS, 'organisation.png'), fullPage: true });
});

await step('a stale org.json is refused, changes stay', async () => {
  branchFrom('main', 'main', { 'company/org.json': textAt('main', 'company/org.json').replace('"active": false', '"active": true') }, 'someone else');
  await page.getByRole('switch', { name: /^Finance Controller/ }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Someone changed the organisation/).waitFor();
  await page.getByText('Unsaved changes to the organisation').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
});

await step('workflows: architecture, swimlanes and who works with whom', async () => {
  await page.getByRole('link', { name: 'Workflows' }).click();
  await page.getByRole('heading', { name: 'How the company works' }).waitFor();
  await page.locator('.abox', { hasText: 'Chief of Staff' }).waitFor();
  await page.getByRole('button', { name: 'Discover', exact: true }).click();
  const swim = page.locator('.swim');
  await swim.locator('.shead', { hasText: 'Marketing' }).waitFor();
  await swim.locator('.cell').getByText('Market Analyst (silenced)').waitFor();
  await swim.locator('.cell').getByText('Approves G1').waitFor();
  await page.locator('#w-agent').selectOption('developer');
  const from = page.locator('.card', { has: page.getByRole('heading', { name: 'Gets work from' }) });
  await from.getByText('Test Engineer').waitFor();
  await page.screenshot({ path: join(SHOTS, 'workflows.png'), fullPage: true });
});

await step('edit a workflow: change agents, add a step; rules block a bad change', async () => {
  await page.getByText('How to read and change a workflow').click();
  await page.getByText('Only you can approve it', { exact: false }).count();
  await page.locator('details.guide').getByText('Nothing goes further until you say yes.').waitFor();
  await page.getByRole('button', { name: 'Edit workflows' }).click();
  const row = name => page.locator('.srow', { has: page.locator('.sname', { hasText: name }) });
  await row('Draft the PRD and market view').getByText('Product Owner, Market Analyst and Pricing Strategist work on it at the same time', { exact: false }).waitFor();
  assert.ok(await row('Gate G1: PRD approved').getByRole('button', { name: 'Delete' }).isDisabled(), 'gates cannot be deleted');
  await row('Draft the PRD and market view').getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByLabel('Pricing Strategist').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await row('Draft the PRD and market view').getByRole('button', { name: '+ Step after' }).click();
  await page.locator('#st-name').fill('Quick UX sketch');
  await page.getByRole('dialog').getByLabel('UX Designer').check();
  await page.locator('#st-does').fill('Two screens to test the idea with the CEO.');
  await page.locator('.previewbox').getByText('UX Designer does it: two screens to test the idea with the CEO.').waitFor();
  assert.equal(await page.getByText('Which workflow runs here?').isVisible(), false, 'fields of other kinds of step stay hidden');
  await page.screenshot({ path: join(SHOTS, 'workflow-step-dialog.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Add step' }).click();
  await row('Quick UX sketch').waitFor();
  await page.getByText('Unsaved changes to the workflows').waitFor();
  // A change that breaks a rule: code before tests.
  await page.getByRole('button', { name: 'Build one story (TDD loop)', exact: true }).click();
  await row('Red: failing tests').getByRole('button', { name: 'Move Red: failing tests down' }).click();
  await page.getByText(/keep red → green → checks → audit → review in this order/).waitFor();
  assert.ok(await page.locator('.unsaved').getByRole('button', { name: 'Save' }).isDisabled(), 'cannot save while a rule is broken');
  await page.screenshot({ path: join(SHOTS, 'workflow-rule-broken.png') });
  await row('Red: failing tests').getByRole('button', { name: 'Move Red: failing tests up' }).click();
  await page.getByText('Unsaved changes to the workflows').waitFor();
  await page.locator('.unsaved').getByRole('button', { name: 'Save' }).click();
  await page.locator('.unsaved').waitFor({ state: 'detached' });
  await page.getByText('Workflows saved.', { exact: false }).waitFor();
  const saved = JSON.parse(textAt('main', 'company/workflows.json'));
  const discover = saved.workflows.find(w => w.id === 'discover');
  assert.deepEqual(discover.steps[0].agents, ['product-owner', 'market-analyst']);
  assert.deepEqual([discover.steps[1].id, discover.steps[1].agents], ['quick-ux-sketch', ['ux-designer']]);
  assert.deepEqual(saved.workflows.find(w => w.id === 'build-story').steps.map(s => s.id).slice(0, 2), ['red', 'green']);
});

await step('create a workflow from a copy and run it', async () => {
  await page.getByRole('button', { name: 'Done editing' }).waitFor(); // still editing after a save
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.locator('#nw-name').fill('Weekly video');
  await page.locator('#nw-trigger').fill('Every Monday');
  await page.locator('#nw-copy').selectOption('video');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.locator('.wpanel').getByRole('heading', { name: 'Weekly video' }).waitFor();
  await page.locator('.unsaved').getByRole('button', { name: 'Save' }).click();
  await page.locator('.unsaved').waitFor({ state: 'detached' });
  await page.getByText('Workflows saved.', { exact: false }).waitFor();
  const saved = JSON.parse(textAt('main', 'company/workflows.json'));
  const weekly = saved.workflows.find(w => w.id === 'weekly-video');
  assert.equal(weekly.group, 'custom'); assert.equal(weekly.steps.length, 9);
  await page.getByRole('button', { name: 'Weekly video', exact: true }).click();
  await page.locator('.wpanel').getByRole('button', { name: 'Run…' }).click();
  await page.locator('#run-notes').fill('Topic: three skin-care myths.');
  await page.getByRole('dialog').getByRole('button', { name: 'Send to the team' }).click();
  await page.getByRole('heading', { name: 'Run workflow weekly-video' }).waitFor();
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Run workflow weekly-video');
  assert.match(body, /Run the `\/workflow` skill \(\.claude\/skills\/workflow\/SKILL\.md\) for workflow `weekly-video`\. Topic: three skin-care myths\./);
});

await step('an agent still used in a workflow cannot be removed', async () => {
  await page.getByRole('link', { name: 'Organisation' }).click();
  await page.locator('.member', { hasText: 'Scriptwriter' }).getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Take these agents out of the workflows first/).waitFor();
  assert.ok(JSON.parse(textAt('main', 'company/org.json')).departments.some(d => d.members.some(m => m.id === 'scriptwriter')));
  await page.getByRole('button', { name: 'Discard' }).click();
});

await step('decide a proposal', async () => {
  await page.getByRole('link', { name: 'Overview' }).click();
  await page.locator('.item', { hasText: 'P-001' }).getByRole('button', { name: 'Accept' }).click();
  await page.getByText('P-001 accepted.').waitFor();
  assert.match(textAt('main', 'company/proposals.md'), /## P-001[^]*- Status: accepted[^]*- Decision: CEO, \d{4}-\d{2}-\d{2}, accepted: Fine by me/);
});

await step('approve a gate sends a command', async () => {
  await page.locator('.item', { hasText: 'Recipe Planner' }).getByRole('button', { name: 'Approve G1' }).click();
  await page.getByText(/Sent to the team as #/).waitFor();
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Approve G1 for recipe-planner');
  assert.match(body, /I, the CEO, approve gate G1 for product `recipe-planner`/);
});

await step('merge a pull request', async () => {
  await page.locator('.item', { hasText: 'feat(pureskin)' }).getByRole('button', { name: 'Merge' }).click();
  await page.getByText('Merged #5.').waitFor();
  assert.deepEqual(merged, [5]);
});

await step('create a product from the template', async () => {
  await page.getByRole('link', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New product' }).click();
  await page.locator('#p-name').fill('Habit Coach');
  await page.locator('#p-idea').fill('A coach that keeps\nyou on track.');
  await page.locator('#p-who').fill('Busy people who drop habits');
  await page.locator('#p-type').selectOption('mobile app');
  await page.locator('#p-domain').fill('health');
  await page.locator('#p-reg').check();
  await page.screenshot({ path: join(SHOTS, 'new-product.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.locator('.card', { has: page.getByRole('heading', { name: 'Habit Coach' }) }).waitFor();
  const fj = JSON.parse(textAt('main', 'apps/habit-coach/factory.json'));
  assert.deepEqual([fj.name, fj.type, fj.domain, fj.regulated, fj.personal_data], ['Habit Coach', 'mobile app', 'health', true, true]);
  assert.match(textAt('main', 'apps/habit-coach/docs/status.md'), /- \*\*Idea:\*\* A coach that keeps you on track\./);
  assert.match(textAt('main', 'apps/habit-coach/docs/decisions.md'), /Q-001 \(\d{4}-\d{2}-\d{2}, CEO\): Who it is for and the problem: Busy people who drop habits/);
  assert.ok(![...filesAt('main').keys()].some(p => p.startsWith('apps/habit-coach/') && /\{\{\w+\}\}/.test(textAt('main', p))), 'no placeholders left');
  assert.equal(calls.findLast(c => c[0] === 'issue')[1], '[factory] Start discovery for habit-coach');
});

await step('refuse to create over an existing product', async () => {
  await page.getByRole('button', { name: 'New product' }).click();
  await page.locator('#p-name').fill('Habit Coach');
  await page.locator('#p-idea').fill('again');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.getByText('apps/habit-coach already exists.').waitFor();
  assert.ok(await page.getByRole('dialog').isVisible(), 'the dialog stays open');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
});

await step('create a video', async () => {
  await page.getByRole('button', { name: 'New video' }).click();
  await page.locator('#v-slug').fill('habit-tips');
  await page.locator('#v-idea').fill('Three tips to keep a habit');
  await page.locator('#v-platform').selectOption('TikTok');
  await page.locator('#v-product').selectOption('pureskin');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await page.locator('.card', { has: page.getByRole('heading', { name: 'habit-tips' }) }).waitFor();
  const s = textAt('main', 'studio/habit-tips/status.md');
  assert.match(s, /- \*\*Platform:\*\* TikTok/); assert.match(s, /- \*\*Product:\*\* pureskin/);
});

await step('send a command and reply in its thread', async () => {
  await page.getByRole('link', { name: 'Team' }).click();
  await page.locator('#t-cmd').selectOption('free');
  await page.locator('#t-text').fill('Ask Growth for free tools that would help the studio.');
  await page.getByRole('button', { name: 'Send to the team' }).click();
  await page.getByRole('heading', { name: 'Ask Growth for free tools that would help the studio.' }).waitFor();
  await page.goto(URL0 + '#thread-3');
  await page.getByText(/Question 1: should the alpha include photos/).waitFor();
  await page.locator('#reply').fill('(b), no photos in the alpha.');
  await page.screenshot({ path: join(SHOTS, 'thread.png'), fullPage: true });
  await page.getByRole('button', { name: 'Send reply' }).click();
  await page.getByText('@claude (b), no photos in the alpha.').waitFor();
  assert.deepEqual(calls.findLast(c => c[0] === 'comment'), ['comment', 3, '@claude (b), no photos in the alpha.']);
});

await step('ask Claude to change a workflow and the organisation', async () => {
  await page.getByRole('link', { name: 'Workflows' }).click();
  await page.locator('#wf-panel').getByRole('button', { name: 'Ask Claude…' }).waitFor();
  const wfName = await page.locator('#wf-panel h3').first().textContent();
  await page.locator('#wf-panel').getByRole('button', { name: 'Ask Claude…' }).click();
  await page.getByRole('dialog').getByRole('heading', { name: `Ask Claude to change “${wfName}”` }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Send to Claude' }).click();
  await page.getByText('Describe the change first.').waitFor();
  await page.locator('#ask-text').fill('Have the compliance officer review every story that touches personal data.');
  await page.screenshot({ path: join(SHOTS, 'ask-claude.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Send to Claude' }).click();
  await page.getByRole('heading', { name: 'Change the setup: Have the compliance officer review every story that touches…' }).waitFor();
  const [, title, body] = calls.findLast(c => c[0] === 'issue');
  assert.equal(title, '[factory] Change the setup: Have the compliance officer review every story that touches…');
  assert.match(body, /^Run the `\/change-setup` skill/);
  assert.match(body, /> Have the compliance officer review every story that touches personal data\./);
  assert.match(body, /- Workflow: /);

  await page.getByRole('link', { name: 'Organisation' }).click();
  await page.getByRole('switch', { name: 'Developer active', exact: true }).click();
  await page.getByRole('button', { name: 'Ask Claude', exact: true }).click();
  await page.getByText('Save or discard your changes first').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('button', { name: 'Ask Claude', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Split the developer/ }).click();
  assert.equal(await page.locator('#ask-text').inputValue(), 'Split the developer into a frontend developer and a backend developer');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('link', { name: 'Team' }).click();
  await page.locator('#t-cmd').selectOption('setup');
  await page.locator('#t-text').fill('Add a Legal team that checks contracts before each release');
  await page.getByRole('button', { name: 'Send to the team' }).click();
  await page.getByRole('heading', { name: 'Change the setup: Add a Legal team that checks contracts before each release' }).waitFor();
  assert.match(calls.findLast(c => c[0] === 'issue')[2], /\/change-setup[\s\S]*> Add a Legal team/);
});

await step('phone layout', async () => {
  const phone = await newPage({ ...devices['Pixel 7'] });
  await phone.goto(URL0);
  await phone.evaluate(() => localStorage.setItem('factory-control:config', JSON.stringify({ owner: 'o', repo: 'Factory', token: 'github_pat_TEST', login: 'ceo' })));
  await phone.goto(URL0 + '#overview'); await phone.reload();
  await phone.getByRole('heading', { name: /^Stage 1 of 5/ }).waitFor();
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `no sideways scrolling (overflow ${overflow}px)`);
  await phone.screenshot({ path: join(SHOTS, 'phone-overview.png'), fullPage: true });
  await phone.getByRole('link', { name: 'Organisation' }).click();
  await phone.getByRole('heading', { name: 'Organisation' }).waitFor();
  await phone.screenshot({ path: join(SHOTS, 'phone-organisation.png') });
  await phone.getByRole('link', { name: 'Projects' }).click();
  await phone.getByRole('heading', { name: 'Projects' }).waitFor();
  await phone.screenshot({ path: join(SHOTS, 'phone-projects.png') });
  await phone.getByRole('link', { name: 'Workflows' }).click();
  await phone.getByRole('button', { name: 'Build one story (TDD loop)', exact: true }).click();
  await phone.locator('.who-inline', { hasText: 'Test Engineer' }).first().waitFor();
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(wide <= 0, `workflows: no sideways scrolling (overflow ${wide}px)`);
  await phone.screenshot({ path: join(SHOTS, 'phone-workflows.png'), fullPage: true });
});

await step('manifest and icons load', async () => {
  const man = await (await fetch(URL0 + 'manifest.webmanifest')).json();
  for (const i of man.icons) assert.equal((await fetch(URL0 + i.src)).status, 200, i.src);
});

await browser.close(); server.close();
const real = errors.filter(e => !/Failed to load resource/.test(e));
assert.deepEqual(real, [], 'no console errors');
console.log(`\nAll e2e steps passed. Screenshots: ${SHOTS}`);
