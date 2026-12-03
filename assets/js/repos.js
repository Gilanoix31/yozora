/* Yozora — extension repository manager.
 *
 * The three bundled repositories publish Aniyomi-style index.min.json files.
 * Each entry describes a *compiled APK* extension. Yozora runs a sandboxed
 * JavaScript source engine, so these APKs cannot be executed here; this module
 * lets you browse the catalogues, inspect their metadata and download the APKs
 * through the native segmented downloader with an explicit compatibility note.
 * JavaScript sources that actually run in Yozora are managed in sources.js.
 */
import { state, save, emit, DEFAULT_REPOS } from './store.js';
import { proxyJson, proxied } from './api.js';
import { openExternal, copyText, toast } from './core.js';

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();
let inFlight = new Map();

export function listRepos() {
  if (!Array.isArray(state.repos)) state.repos = DEFAULT_REPOS.map(r => ({ ...r }));
  return state.repos;
}

function hashId(url) {
  let h = 2166136261;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'r' + (h >>> 0).toString(36);
}

export function addRepo(url, name = '') {
  const u = String(url || '').trim().replace(/\s+/g, '');
  if (!/^https?:\/\/\S+$/i.test(u)) throw new Error('Enter a valid http(s) index URL');
  const repos = listRepos();
  if (repos.some(r => r.url === u)) throw new Error('That repository is already added');
  const host = (() => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'repository'; } })();
  const repo = { id: hashId(u), name: String(name || '').trim().slice(0, 48) || host, url: u };
  repos.push(repo);
  save(true);
  emit('repos', { action: 'add', repo });
  cache.delete(u);
  return repo;
}

export function removeRepo(id) {
  const repos = listRepos();
  const i = repos.findIndex(r => r.id === id);
  if (i < 0) return false;
  const [gone] = repos.splice(i, 1);
  cache.delete(gone.url);
  save(true);
  emit('repos', { action: 'remove', repo: gone });
  return true;
}

export function resetRepos() {
  state.repos = DEFAULT_REPOS.map(r => ({ ...r }));
  cache.clear();
  save(true);
  emit('repos', { action: 'reset' });
  return listRepos();
}

export function cachedRepo(url) { return cache.get(url) || null; }

export function shortHost(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return String(url || ''); }
}

function normalize(raw, repo) {
  if (!raw || typeof raw !== 'object') return null;
  const pkg = String(raw.pkg || '').trim();
  if (!pkg) return null;
  const name = String(raw.name || pkg.split('.').pop() || 'Extension').trim();
  const sources = Array.isArray(raw.sources) ? raw.sources.map(s => ({
    name: String(s?.name || name),
    lang: String(s?.lang || raw.lang || 'all'),
    baseUrl: String(s?.baseUrl || ''),
    id: String(s?.id || '')
  })) : [];
  return {
    id: pkg,
    pkg,
    repoId: repo.id,
    repoName: repo.name,
    name,
    displayName: name.replace(/^Aniyomi:\s*/i, '').replace(/^Tachiyomi:\s*/i, ''),
    apk: String(raw.apk || ''),
    lang: String(raw.lang || sources[0]?.lang || 'all'),
    version: String(raw.version || '1.0'),
    code: Number(raw.code || 0),
    nsfw: !!raw.nsfw,
    torrent: !!raw.torrent,
    sources
  };
}

/** Fetch and normalise one repository index. Results are cached in memory. */
export async function fetchRepo(repo, force = false) {
  const hit = cache.get(repo.url);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.items;
  if (inFlight.has(repo.url)) return inFlight.get(repo.url);
  const job = (async () => {
    const data = await proxyJson(repo.url, { nocache: force });
    if (!Array.isArray(data)) throw new Error('Index is not a list');
    const items = data.map(x => normalize(x, repo)).filter(Boolean)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    cache.set(repo.url, { at: Date.now(), items });
    return items;
  })();
  inFlight.set(repo.url, job);
  try { return await job; }
  catch (e) {
    if (!force && hit) return hit.items;
    throw e;
  } finally { inFlight.delete(repo.url); }
}

/** Fetch all repositories, never rejecting because one host is down. */
export async function fetchAll(force = false) {
  return Promise.all(listRepos().map(async repo => {
    try {
      const items = await fetchRepo(repo, force);
      return { repo, ok: true, items, error: '' };
    } catch (e) {
      return { repo, ok: false, items: cache.get(repo.url)?.items || [], error: String(e?.message || e) };
    }
  }));
}

export function extensionCount() {
  return listRepos().reduce((n, r) => n + (cache.get(r.url)?.items.length || 0), 0);
}

/** Candidate download URLs. Aniyomi repos usually keep binaries in apk/
 *  next to index.min.json, but older repos put them beside the index. */
export function apkCandidates(repo, ext) {
  const apk = String(ext?.apk || '').trim();
  if (!apk) return [];
  if (/^https?:\/\//i.test(apk)) return [apk];
  const file = apk.replace(/^\.?\//, '');
  const out = [];
  const add = u => { if (u && !out.includes(u)) out.push(u); };
  try {
    const root = new URL('.', repo.url);
    if (repo.apkBase !== '') add(new URL((repo.apkBase || 'apk/') + file, root).href);
    add(new URL(file, root).href);
    add(new URL(apk, repo.url).href);
  } catch (e) { add(apk); }
  return out;
}

export function apkUrl(repo, ext) { return apkCandidates(repo, ext)[0] || ''; }

const probeCache = new Map();

/** HEAD-check candidates through the local proxy; returns the first live URL. */
export async function resolveApk(repo, ext) {
  const key = repo.url + '|' + ext.id + '|' + ext.apk;
  if (probeCache.has(key)) return probeCache.get(key);
  const result = await (async () => {
    for (const url of apkCandidates(repo, ext)) {
      try {
        const r = await fetch(proxied(url, { nocache: true }), { method: 'HEAD' });
        if (r.ok) return { url, ok: true, status: r.status };
      } catch (e) { /* try the next layout */ }
    }
    return { url: apkUrl(repo, ext), ok: false, status: 0 };
  })();
  probeCache.set(key, result);
  return result;
}

export function sourceUrl(ext) { return ext?.sources?.[0]?.baseUrl || ''; }

export function filterExtensions(results, opts = {}) {
  const q = String(opts.q || '').trim().toLowerCase();
  const lang = opts.lang || 'all';
  const allowNsfw = !!opts.nsfw;
  const out = [];
  for (const r of results || []) {
    if (!r.ok && !r.items.length) continue;
    for (const x of r.items) {
      if (lang !== 'all' && x.lang !== lang && !x.sources.some(s => s.lang === lang)) continue;
      if (x.nsfw && !allowNsfw) continue;
      if (q && !(x.displayName + ' ' + x.name + ' ' + x.pkg + ' ' + x.sources.map(s => s.name).join(' ')).toLowerCase().includes(q)) continue;
      out.push(x);
    }
  }
  return out;
}

export function languageCounts(results) {
  const m = new Map();
  for (const r of results || []) for (const x of r.items || []) {
    if (x.nsfw && !state.settings.nsfw) continue;
    m.set(x.lang, (m.get(x.lang) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

/** Hand a compiled extension APK to the native segmented downloader. */
export function downloadApk(repo, ext, urlOverride = '') {
  const url = urlOverride || apkUrl(repo, ext);
  if (!url) { toast('This entry has no APK URL'); return false; }
  if (!window.Android?.download) {
    openExternal(url);
    toast('Opened the APK in your browser', 'external');
    return true;
  }
  let id = '';
  try {
    id = window.Android.download(JSON.stringify({
      title: ext.displayName.replace(/\.apk$/i, '') + '.apk',
      url,
      series: 'Extensions',
      seriesId: 'extensions',
      epLabel: 'v' + ext.version,
      conns: state.settings.turbo ? (state.settings.conns || 4) : 1
    }));
  } catch (e) { id = ''; }
  if (!id) { openExternal(url); return true; }
  toast('Downloading ' + ext.displayName, 'download');
  try { window.dispatchEvent(new CustomEvent('yozora:downloads')); } catch (e) {}
  return true;
}

export async function copyApkUrl(repo, ext, urlOverride = '') {
  const url = urlOverride || apkUrl(repo, ext);
  if (!url) return false;
  return copyText(url);
}
