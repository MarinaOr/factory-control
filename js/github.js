// Minimal GitHub REST client for Factory Control. Runs in the browser with the CEO's token; nothing else is contacted.

export class GitHubError extends Error {
  constructor(status, message, body) { super(message); this.status = status; this.body = body; }
}

const enc = new TextEncoder(), dec = new TextDecoder();
export const fromBase64 = b64 => dec.decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
export const toBase64 = text => { let s = ''; for (const b of enc.encode(text)) s += String.fromCharCode(b); return btoa(s); };

export class GitHub {
  constructor({ token, owner, repo, api = 'https://api.github.com' }) {
    Object.assign(this, { token, owner, repo, api });
    this.blobCache = new Map();
  }

  get base() { return `${this.api}/repos/${this.owner}/${this.repo}`; }

  async request(method, url, body) {
    const res = await fetch(url.startsWith('http') ? url : this.base + url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new GitHubError(res.status, (data && data.message) || res.statusText, data);
    return data;
  }

  get(url) { return this.request('GET', url); }
  post(url, body) { return this.request('POST', url, body); }
  patch(url, body) { return this.request('PATCH', url, body); }
  put(url, body) { return this.request('PUT', url, body); }

  repoInfo() { return this.get(''); }
  me() { return this.request('GET', `${this.api}/user`); }

  async branches() {
    const all = [];
    for (let page = 1; page < 10; page++) {
      const batch = await this.get(`/branches?per_page=100&page=${page}`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  tree(ref) { return this.get(`/git/trees/${encodeURIComponent(ref)}?recursive=1`); }

  async blob(sha) {
    if (!this.blobCache.has(sha)) {
      // A failed read is not kept, so Refresh tries again.
      this.blobCache.set(sha, this.get(`/git/blobs/${sha}`).then(b => fromBase64(b.content), e => { this.blobCache.delete(sha); throw e; }));
    }
    return this.blobCache.get(sha);
  }

  // A blob's bytes (a receipt photo or PDF), not cached: figures and receipts are read fresh each time.
  async blobBytes(sha) {
    const b = await this.get(`/git/blobs/${sha}`);
    return Uint8Array.from(atob(String(b.content || '').replace(/\s/g, '')), c => c.charCodeAt(0));
  }

  async file(path, ref = 'main') {
    const f = await this.get(`/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
    return { text: fromBase64(f.content), sha: f.sha };
  }

  async headSha(branch) { return (await this.get(`/git/ref/heads/${encodeURIComponent(branch)}`)).object.sha; }

  createBranch(name, sha) { return this.post('/git/refs', { ref: `refs/heads/${name}`, sha }); }
  // A new file on a branch through the contents API (one request; used for report screenshots on factory-reports).
  // The branch is required: without one, GitHub would write on the default branch (main), where a push starts CI runs.
  putFile(path, base64, message, branch) {
    if (typeof branch !== 'string' || !branch.trim()) return Promise.reject(new Error('putFile needs a branch: it never writes on the default branch.'));
    return this.put(`/contents/${path.split('/').map(encodeURIComponent).join('/')}`, { message, content: base64, branch });
  }
  // The branch, created from main's head when it is missing.
  async ensureBranch(name, from = 'main') {
    try { await this.get(`/git/ref/heads/${encodeURIComponent(name)}`); }
    catch (e) {
      if (e.status !== 404) throw e;
      try { await this.createBranch(name, await this.headSha(from)); }
      catch (e2) { if (e2.status !== 422) throw e2; } // made at the same moment by someone else
    }
  }

  // Commit several files at once. files: { path: text, otherPath: null (delete) }.
  // parent: the commit the change was made from (default: the branch's head now). When the branch has moved on since,
  // the ref update is refused and the error says conflict: true, so the caller can read again and retry.
  async commit(branch, files, message, { parent: from } = {}) {
    const parent = from || await this.headSha(branch);
    const parentCommit = await this.get(`/git/commits/${parent}`);
    // A binary file ({ base64 }, e.g. a receipt) is made as a blob first and goes in the tree by its sha.
    const items = [];
    for (const [path, content] of Object.entries(files)) {
      if (content === null) items.push({ path, mode: '100644', type: 'blob', sha: null });
      else if (typeof content === 'object' && typeof content.base64 === 'string') {
        const blob = await this.post('/git/blobs', { content: content.base64, encoding: 'base64' });
        items.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      } else items.push({ path, mode: '100644', type: 'blob', content });
    }
    const tree = await this.post('/git/trees', { base_tree: parentCommit.tree.sha, tree: items });
    const commit = await this.post('/git/commits', { message, tree: tree.sha, parents: [parent] });
    try { await this.patch(`/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha }); }
    catch (e) {
      if (e instanceof GitHubError && (e.status === 409 || e.status === 422)) e.conflict = true;
      // No answer (a timeout, the connection lost) or a server error: the update may have landed. commitSha lets the
      // caller read the branch again and see.
      else if (!(e instanceof GitHubError) || e.status >= 500) { e.uncertain = true; e.commitSha = commit.sha; }
      throw e;
    }
    return commit;
  }

  issues(label, state = 'all') { return this.get(`/issues?labels=${encodeURIComponent(label)}&state=${state}&per_page=50&sort=updated`); }
  issue(n) { return this.get(`/issues/${n}`); }
  comments(n) { return this.get(`/issues/${n}/comments?per_page=100`); }
  // The latest comment of an issue with count comments (GitHub lists them oldest first).
  async lastComment(n, count) { return (await this.get(`/issues/${n}/comments?per_page=1&page=${count}`))[0] || null; }
  createIssue(title, body, labels) { return this.post('/issues', { title, body, labels }); }
  comment(n, body) { return this.post(`/issues/${n}/comments`, { body }); }
  closeIssue(n) { return this.patch(`/issues/${n}`, { state: 'closed' }); }

  async ensureLabel(name, color, description) {
    try { await this.get(`/labels/${encodeURIComponent(name)}`); }
    catch (e) { if (e.status === 404) await this.post('/labels', { name, color, description }); else throw e; }
  }

  // Up to max items of a list, newest first, 100 per page (url already has a query string).
  async pages(url, max = 300) {
    const all = [];
    for (let page = 1; all.length < max; page++) {
      const batch = await this.get(`${url}&per_page=100&page=${page}`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all.slice(0, max);
  }
  // For the KPIs: every command (open and closed) and the closed pull requests, up to 300 of each.
  allIssues(label) { return this.pages(`/issues?labels=${encodeURIComponent(label)}&state=all&sort=created&direction=desc`); }
  // The CEO's problem reports (all apps, open and closed): one call per refresh.
  reports(label) { return this.get(`/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100&sort=created&direction=desc`); }
  closedPulls() { return this.pages('/pulls?state=closed&sort=created&direction=desc'); }

  pulls() { return this.get('/pulls?state=open&per_page=50'); }
  pull(n) { return this.get(`/pulls/${n}`); }
  merge(n, sha) { return this.put(`/pulls/${n}/merge`, { merge_method: 'merge', sha }); }
  runs() { return this.get('/actions/runs?per_page=10'); }
}
