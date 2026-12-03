/* Yozora — Sources & extensions */
import {
  $, $$, esc, icon, toast, sheet, confirmDialog, fmtAgo, openExternal, haptic, emptyState
} from '../core.js';
import {
  listRepos, addRepo, removeRepo, resetRepos, cachedRepo, shortHost,
  fetchRepo, fetchAll, extensionCount, apkUrl, resolveApk, filterExtensions,
  languageCounts, downloadApk, copyApkUrl
} from '../repos.js';
import { state, save, emit } from '../store.js';
import {
  BUILTINS, allSources, enabledSources, sourceEnabled, toggleSource,
  testSource, clearSourceCache, getSource
} from '../sources.js';
import { runExtension } from '../ext.js';
import { proxyText } from '../api.js';

const BUILTIN_META = {
  archive: { tag: 'Internet Archive', note: 'Early Japanese animation & public-domain cartoons. Direct MP4s with Range support.' },
  animeclassics: { tag: 'Internet Archive', note: 'Curated classics with hand-checked filenames and posters.' },
  opencinema: { tag: 'Open movie', note: 'Blender Foundation open movies — CC BY licensed.' },
  demolab: { tag: 'Test streams', note: 'Public HLS test streams used to validate adaptive playback.' },
  bettyboop: { tag: 'Internet Archive', note: 'Public-domain Betty Boop cartoons with direct MP4s.' },
  popeye: { tag: 'Internet Archive', note: 'Public-domain Popeye the Sailor cartoons with direct MP4s.' },
  felix: { tag: 'Internet Archive', note: 'Public-domain Felix the Cat shorts with direct MP4s.' },
  nasa: { tag: 'NASA', note: 'Apollo, shuttle, Earth and space videos as direct MP4s.' },
  commons: { tag: 'Wikimedia', note: 'Freely licensed video from Wikimedia Commons.' }
};

const TEMPLATE = `/* Yozora extension template.
   Every exported function receives ctx as its first argument.
   ctx.fetch(url, opts) -> { status, ok, body }
   ctx.text / ctx.json / ctx.parse / ctx.abs / ctx.log
   Return plain JSON only. No DOM, no localStorage, no eval.

   Available methods: home, search, details, episodes, streams
*/
const CATALOGUE = [
  {
    id: 'bunny',
    title: 'Big Buck Bunny',
    year: 2008,
    cover: 'https://peach.blender.org/wp-content/uploads/title_anouncement.jpg',
    description: 'A public-domain-friendly Blender Foundation short.'
  }
];

async function home(ctx) {
  return { rows: [{ title: 'Demo catalogue', items: CATALOGUE }] };
}

async function search(ctx, query) {
  const q = String(query || '').toLowerCase();
  return CATALOGUE.filter(x => x.title.toLowerCase().includes(q));
}

async function details(ctx, id) {
  return CATALOGUE.find(x => x.id === id) || {};
}

async function episodes(ctx, series) {
  return [{
    id: 'full',
    number: 1,
    title: 'Full short',
    url: 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4'
  }];
}

async function streams(ctx, series, episode) {
  return [{ url: episode.url, type: 'mp4', quality: '720p', label: 'Direct MP4' }];
}
`;

const SCHEMA_NOTE = `<div class="ext-note" style="line-height:1.7">
  <p style="margin-top:0"><b style="color:var(--text)">Extension API.</b> A source is a JavaScript object with up to five async functions, each called as <code>fn(ctx, ...args)</code>:</p>
  <ul style="padding-left:18px;margin:6px 0 10px">
    <li><code>home(ctx)</code> → <code>{ rows: [{ title, items }] }</code></li>
    <li><code>search(ctx, query, page)</code> → <code>[{ id, title, cover, year }]</code></li>
    <li><code>details(ctx, id)</code> → one item object</li>
    <li><code>episodes(ctx, series)</code> → <code>[{ id, number, title, url }]</code></li>
    <li><code>streams(ctx, series, episode)</code> → <code>[{ url, type: 'mp4'|'hls', quality, referer }]</code></li>
  </ul>
  <p>Network access goes through <code>ctx.fetch</code>, which is proxied by the app (CORS-free, referer override). The code runs in a sandboxed iframe with an opaque origin — it cannot read your library or touch the app UI.</p>
  <p style="margin-bottom:0">Add only sources you have the right to use. Yozora is not a piracy directory and ships no scrapers.</p>
</div>`;

function installed() { return Array.isArray(state.extensions) ? state.extensions : []; }

function saveExtensions(list) {
  state.extensions = list;
  save(true);
  clearSourceCache();
  emit('sources', { reload: true });
}

function builtinCard(src) {
  const on = sourceEnabled(src.id);
  const meta = BUILTIN_META[src.id] || {};
  return `<div class="ext-card" data-builtin="${esc(src.id)}">
    <div class="ext-ico">${esc(src.icon || '🧩')}</div>
    <div class="ext-body">
      <div class="et"><b>${esc(src.name)}</b><span class="badge ${on ? 'good' : ''}">${meta.tag || 'Built-in'}</span></div>
      <p>${esc(meta.note || src.description || 'Bundled source.')}</p>
      <div class="ext-foot">
        <button class="btn sm ${on ? 'soft' : ''}" data-toggle-builtin="${esc(src.id)}">${on ? 'Enabled' : 'Disabled'}</button>
        <button class="btn sm" data-test-builtin="${esc(src.id)}">${icon('zap')} Test</button>
      </div>
    </div>
  </div>`;
}

function extCard(x, i) {
  const on = x.enabled !== false;
  return `<div class="ext-card" data-ext="${esc(x.id)}">
    <div class="ext-ico">${x.icon && /^https?:/i.test(x.icon) ? `<img src="${esc(x.icon)}" alt="">` : esc(x.icon || '🧩')}</div>
    <div class="ext-body">
      <div class="et"><b>${esc(x.name || x.id)}</b><span class="badge ${on ? 'good' : ''}">${on ? 'Active' : 'Off'}</span></div>
      <p>${esc(x.description || 'User-supplied JavaScript source.')}</p>
      <div class="ext-foot">
        <button class="btn sm ${on ? 'soft' : ''}" data-toggle-ext="${esc(x.id)}">${on ? 'On' : 'Off'}</button>
        <button class="btn sm" data-edit-ext="${esc(x.id)}">${icon('edit')} Edit</button>
        <button class="btn sm" data-test-ext="${esc(x.id)}">${icon('zap')} Test</button>
        <button class="btn sm danger" data-del-ext="${esc(x.id)}">${icon('trash')}</button>
      </div>
    </div>
  </div>`;
}

const REPO_NOTE = `<div class="ext-note" style="line-height:1.7">
  These are third-party <b style="color:var(--text)">Aniyomi-format repositories</b>. Their indexes list compiled APK extensions, so Yozora can browse and download them but cannot run them here — they need an Aniyomi/Anikku-compatible host. Sources that do run inside Yozora are JavaScript and are managed above. Add only catalogues you have the right to use.
</div>`;

function repoCard(r) {
  const hit = cachedRepo(r.url);
  const n = hit?.items.length;
  const fresh = hit && Date.now() - hit.at < 10 * 60 * 1000;
  return `<div class="repo-card" data-repo="${esc(r.id)}">
    <div class="repo-top">
      <div class="ext-ico" style="width:36px;height:36px;font-size:16px">${icon('database')}</div>
      <div style="flex:1;min-width:0">
        <div class="et"><b>${esc(r.name)}</b>${fresh ? '<span class="badge good">Loaded</span>' : ''}</div>
        <p>${esc(shortHost(r.url))}${n != null ? ' · ' + n + ' extensions' : ' · not loaded yet'}</p>
      </div>
    </div>
    <div class="ext-foot">
      <button class="btn sm soft" data-repo-browse="${esc(r.id)}">${icon('compass')} Browse</button>
      <button class="btn sm" data-repo-refresh="${esc(r.id)}">${icon('refresh')}</button>
      <button class="btn sm danger" data-repo-del="${esc(r.id)}">${icon('trash')}</button>
    </div>
  </div>`;
}

function catRow(x) {
  const tags = [x.lang.toUpperCase(), 'v' + x.version];
  if (x.nsfw) tags.push('18+');
  if (x.torrent) tags.push('torrent');
  return `<button class="lv-item" data-cat-ext="${esc(x.id)}" data-repo-id="${esc(x.repoId)}">
    <div class="ext-ico" style="width:38px;height:38px;font-size:16px">${icon('code')}</div>
    <div class="lv-body">
      <div class="lv-title" style="font-size:12.5px">${esc(x.displayName)}</div>
      <div class="lv-sub">${esc(tags.join(' · '))} · ${esc(x.repoName)}</div>
    </div>
    ${icon('chevron-right')}
  </button>`;
}

export function mount(view) {
  let alive = true;
  let onClick = null;

  function render() {
    const list = installed();
    view.innerHTML = `<div class="page">
      <header class="topbar">
        <button class="iconbtn" data-back aria-label="Back">${icon('arrow-left')}</button>
        <div class="greet" style="flex:1"><small>Sources</small><b>Extensions</b></div>
        <button class="iconbtn" id="addExt" aria-label="Add extension">${icon('plus')}</button>
      </header>

      <div class="section">
        <p class="ext-note" style="font-size:11.5px;line-height:1.65;margin:0 0 16px">
          Yozora ships with legal public-domain catalogues. Community sources are JavaScript that runs sandboxed — you add them, you are responsible for them. No pirate scrapers are bundled.
        </p>

        <div class="section-head"><div class="h2">Built in <span class="count">${BUILTINS.filter(b => !b.bulk).length}</span></div>
          <button class="btn sm" id="testAll">${icon('zap')} Test built-ins</button></div>
        ${BUILTINS.filter(b => !b.bulk).map(builtinCard).join('')}

        ${BUILTINS.some(b => b.bulk && !b.metadataOnly) ? `<div class="section-head mt24"><div class="h2">Official YouTube anime <span class="count">${BUILTINS.filter(b => b.bulk && !b.metadataOnly).length}</span></div></div>
        <div class="ext-card">
          <div class="ext-ico">▶️</div>
          <div class="ext-body">
            <div class="et"><b>${BUILTINS.filter(b => b.bulk && !b.metadataOnly).length} official playlists</b><span class="badge good">Playable</span></div>
            <p>Full series published by Muse Asia, Ani-One, Crunchyroll, HIDIVE, RetroCrush, Netflix Anime, Aniplex and more. Each playlist is its own Browse source and plays through YouTube's embedded player.</p>
            <div class="ext-foot">
              <a class="btn sm soft" href="#/browse">${icon('compass')} Open Discover</a>
              <span class="dim" style="font-size:11px">Then tap the grid icon → Official YouTube anime</span>
            </div>
          </div>
        </div>` : ''}

        ${BUILTINS.some(b => b.metadataOnly) ? `<div class="section-head mt24"><div class="h2">AniList catalogues <span class="count">${BUILTINS.filter(b => b.metadataOnly).length}</span></div></div>
        <div class="ext-card">
          <div class="ext-ico">🌸</div>
          <div class="ext-body">
            <div class="et"><b>${BUILTINS.filter(b => b.metadataOnly).length} curated shelves</b><span class="badge">Official links</span></div>
            <p>Genre, tag, licensor, year, format and ranking shelves backed by AniList. They show artwork and the official streaming links AniList records, then hand off to a playable source with <b>Find sources</b>.</p>
            <div class="ext-foot">
              <a class="btn sm soft" href="#/browse">${icon('compass')} Open Discover</a>
              <span class="dim" style="font-size:11px">Then tap the grid icon → AniList catalogues</span>
            </div>
          </div>
        </div>` : ''}

        <div class="section-head mt24"><div class="h2">Repositories <span class="count">${listRepos().length}</span></div>
          <button class="btn sm" id="addRepoBtn">${icon('plus')} Add</button></div>
        ${REPO_NOTE}
        <div class="repo-list mt8">${listRepos().map(repoCard).join('')}</div>
        <button class="btn soft block mt8" id="browseRepos">${icon('compass')} Browse all catalogues${extensionCount() ? ' · ' + extensionCount() : ''}</button>

        <div class="section-head mt24"><div class="h2">Your extensions <span class="count">${list.length}</span></div>
          <button class="btn sm soft" id="addExt2">${icon('plus')} Add</button></div>
        ${list.length ? list.map(extCard).join('') : `<div class="ext-card">
          <div class="ext-ico">${icon('code')}</div>
          <div class="ext-body"><div class="et"><b>No extensions yet</b></div>
          <p>Paste a JavaScript source, import a .json file, or start from the commented template. Your own legal catalogue is welcome.</p>
          <div class="ext-foot"><button class="btn sm soft" id="addExt3">${icon('plus')} Add your first</button></div></div>
        </div>`}

        <div class="settings-group mt24">
          <div class="gh">How it works</div>
          <div class="settings-card">${SCHEMA_NOTE}</div>
        </div>
        <div style="height:30px"></div>
      </div>
    </div>`;

    bind();
  }

  function bind() {
    view.querySelector('[data-back]')?.addEventListener('click', () => {
      if (history.length > 1) history.back(); else location.hash = '#/settings';
    });
    ['#addExt', '#addExt2', '#addExt3'].forEach(sel => view.querySelector(sel)?.addEventListener('click', addSheet));
    view.querySelector('#testAll')?.addEventListener('click', testAllBuiltins);
    view.querySelector('#addRepoBtn')?.addEventListener('click', addRepoSheet);
    view.querySelector('#browseRepos')?.addEventListener('click', () => browseRepos(false));

    if (onClick) view.removeEventListener('click', onClick);
    onClick = async e => {
      const rb = e.target.closest('[data-repo-browse]');
      if (rb) {
        const repo = listRepos().find(r => r.id === rb.dataset.repoBrowse);
        if (repo) await browseRepos(false, repo);
        return;
      }
      const rr = e.target.closest('[data-repo-refresh]');
      if (rr) {
        const repo = listRepos().find(r => r.id === rr.dataset.repoRefresh);
        if (!repo) return;
        const old = rr.innerHTML;
        rr.disabled = true;
        rr.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span>';
        try {
          const items = await fetchRepo(repo, true);
          toast(repo.name + ': ' + items.length + ' extensions', 'check');
        } catch (err) { toast('Could not refresh: ' + String(err.message || err).slice(0, 90)); }
        rr.disabled = false;
        rr.innerHTML = old;
        render();
        return;
      }
      const rd = e.target.closest('[data-repo-del]');
      if (rd) {
        const repo = listRepos().find(r => r.id === rd.dataset.repoDel);
        if (!repo) return;
        if (await confirmDialog('Remove repository?', `“${repo.name}” will be removed from the catalogue. Downloaded APKs stay on your device.`, 'Remove', true)) {
          removeRepo(repo.id);
          toast('Repository removed', 'trash');
          render();
        }
        return;
      }

      const tb = e.target.closest('[data-toggle-builtin]');
      if (tb) {
        const id = tb.dataset.toggleBuiltin;
        const on = !sourceEnabled(id);
        toggleSource(id, on);
        toast((getSource(id)?.name || 'Source') + (on ? ' enabled' : ' disabled'), on ? 'check' : 'x');
        render();
        return;
      }
      const tB = e.target.closest('[data-test-builtin]');
      if (tB) { await testOne(tB.dataset.testBuiltin, tB); return; }

      const te = e.target.closest('[data-test-ext]');
      if (te) { await testOne(te.dataset.testExt, te); return; }

      const tg = e.target.closest('[data-toggle-ext]');
      if (tg) {
        const list = installed();
        const x = list.find(v => v.id === tg.dataset.toggleExt);
        if (!x) return;
        x.enabled = x.enabled === false;
        saveExtensions(list);
        render();
        toast(x.name + (x.enabled ? ' enabled' : ' disabled'), x.enabled ? 'check' : 'x');
        return;
      }
      const ed = e.target.closest('[data-edit-ext]');
      if (ed) { editSheet(installed().find(v => v.id === ed.dataset.editExt)); return; }

      const de = e.target.closest('[data-del-ext]');
      if (de) {
        const x = installed().find(v => v.id === de.dataset.delExt);
        if (!x) return;
        if (await confirmDialog('Delete extension?', `“${x.name}” will be removed from this device.`, 'Delete', true)) {
          saveExtensions(installed().filter(v => v.id !== x.id));
          toast('Extension deleted', 'trash');
          render();
        }
      }
    };
    view.addEventListener('click', onClick);
  }

  async function testOne(id, btn) {
    const src = getSource(id);
    if (!src) { toast('Source not found'); return; }
    const old = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span>';
    const r = await testSource(id);
    btn.disabled = false;
    btn.innerHTML = old;
    toast(r.ok ? `${src.name}: OK in ${r.ms} ms` : `${src.name}: ${r.error || 'failed'}`, r.ok ? 'check' : 'warning');
  }

  async function testAllBuiltins() {
    const srcs = enabledSources().filter(s => !s.bulk);
    const body = `<div class="ext-note" style="margin-bottom:12px">Each source gets one live search. Extensions may be slow if their upstream is slow.</div>
      <div class="list-view">${srcs.map(s => `<div class="lv-item" data-row="${esc(s.id)}">
        <div class="ext-ico" style="width:38px;height:38px;font-size:17px">${esc(s.icon || '🧩')}</div>
        <div class="lv-body"><div class="lv-title" style="font-size:12.5px">${esc(s.name)}</div><div class="lv-sub" data-res>Waiting…</div></div>
      </div>`).join('')}</div>`;
    const sh = sheet({ title: 'Source check', body });
    for (const s of srcs) {
      if (!alive) break;
      const row = sh.panel.querySelector(`[data-row="${s.id}"]`);
      const r = await testSource(s.id);
      if (!row) continue;
      row.querySelector('[data-res]').textContent = r.ok ? `OK · ${r.ms} ms · ${r.count} result${r.count === 1 ? '' : 's'}` : 'Failed · ' + (r.error || 'no response');
      row.style.borderColor = r.ok ? 'color-mix(in srgb, var(--good) 35%, var(--line))' : 'color-mix(in srgb, var(--bad) 35%, var(--line))';
    }
  }

  function addRepoSheet() {
    sheet({
      title: 'Add repository',
      body: `<div class="form-field"><label>Index URL (index.min.json)</label>
          <input id="repoUrl" type="url" spellcheck="false" autocomplete="off" placeholder="https://raw.githubusercontent.com/…/index.min.json"></div>
        <div class="form-field"><label>Display name (optional)</label>
          <input id="repoName" maxlength="48" placeholder="My extension repo"></div>
        <button class="btn primary block" data-add-repo>${icon('plus')} Add &amp; load</button>
        <button class="btn block mt8" data-reset-repos>${icon('refresh')} Restore the three bundled repositories</button>
        <div class="ext-note mt12">The URL must return a JSON array of Aniyomi-style extension entries. It is fetched through Yozora's local proxy so GitHub and similar hosts work without CORS problems.</div>`,
      onMount(panel, close) {
        panel.querySelector('[data-add-repo]').addEventListener('click', async () => {
          const btn = panel.querySelector('[data-add-repo]');
          let repo;
          try {
            repo = addRepo($('#repoUrl', panel).value, $('#repoName', panel).value);
          } catch (e) { toast(String(e.message || e)); return; }
          btn.disabled = true;
          btn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span> Loading';
          try {
            const items = await fetchRepo(repo, true);
            toast(repo.name + ': ' + items.length + ' extensions', 'check');
            close(); render(); browseRepos(false, repo);
          } catch (e) {
            toast('Added, but loading failed: ' + String(e.message || e).slice(0, 90));
            close(); render();
          }
        });
        panel.querySelector('[data-reset-repos]').addEventListener('click', () => {
          resetRepos(); close(); render(); toast('Bundled repositories restored', 'refresh');
        });
      }
    });
  }

  function extDetailSheet(repo, x) {
    let resolved = { url: apkUrl(repo, x), ok: false };
    let repoRoot = '';
    try {
      const parts = new URL(repo.url).pathname.split('/').filter(Boolean);
      if (parts.length >= 3) {
        const branch = (parts[2] === 'refs' && parts[3] === 'heads') ? parts[4] : parts[2];
        repoRoot = `https://github.com/${parts[0]}/${parts[1]}/tree/${branch}`;
      } else repoRoot = repo.url;
    } catch (e) { repoRoot = repo.url; }
    const sources = x.sources.map(s => `<div class="setting" style="display:block">
        <b style="font-size:12.5px">${esc(s.name)}</b>
        <div class="sub" style="font-size:10.5px;margin-top:3px">${esc(s.lang.toUpperCase())}${s.baseUrl ? ' · ' + esc(shortHost(s.baseUrl)) : ''}</div>
        ${s.baseUrl ? `<a class="btn sm mt8" href="${esc(s.baseUrl)}">${icon('external')} Open site</a>` : ''}
      </div>`).join('') || '<div class="ext-note">No source sites were listed.</div>';
    sheet({
      title: x.displayName,
      body: `<div class="repo-detail">
          <div class="et"><b>${esc(x.name)}</b><span class="badge ${x.nsfw ? 'warn' : 'accent'}">${esc(x.lang.toUpperCase())}</span></div>
          <div class="lv-sub mt8">v${esc(x.version)} · code ${esc(x.code || '—')} · ${esc(repo.name)}</div>
          <div class="lv-sub" style="margin-top:3px;font-size:10px;word-break:break-all">${esc(x.pkg)}</div>
        </div>
        <div class="settings-card mt12">${sources}</div>
        <button class="btn primary block mt12" data-dl-apk>${icon('download')} Download APK</button>
        <div class="ext-note mt8" data-apk-status>Checking APK availability…</div>
        <a class="btn soft block mt8" href="#/downloads">${icon('folder')} Open downloads to install</a>
        <button class="btn block mt8" data-copy-apk>${icon('copy')} Copy download link</button>
        ${repoRoot ? `<a class="btn block mt8" href="${esc(repoRoot)}">${icon('external')} Repository home</a>` : ''}
        <div class="ext-note mt12" style="line-height:1.7">
          <b style="color:var(--text)">Compatibility:</b> this is a compiled Aniyomi extension. Yozora can fetch the APK but its sandboxed JavaScript engine cannot load it — you need an Aniyomi/Anikku-compatible app to use it. When the download finishes, open Downloads and tap the code icon to install. Yozora's own JavaScript sources are installed with “Add a source” above.
        </div>`,
      onMount(panel, close) {
        const dl = panel.querySelector('[data-dl-apk]');
        const status = panel.querySelector('[data-apk-status]');
        dl.addEventListener('click', () => {
          if (!resolved.ok) { toast('This repository does not host that APK'); return; }
          downloadApk(repo, x, resolved.url);
          close();
        });
        panel.querySelector('[data-copy-apk]').addEventListener('click', async () => {
          const ok = await copyApkUrl(repo, x, resolved.url);
          toast(ok ? 'Download link copied' : 'No link to copy', ok ? 'check' : 'warning');
        });
        resolveApk(repo, x).then(r => {
          resolved = r;
          if (!alive || !panel.isConnected) return;
          if (r.ok) status.textContent = 'APK available from this repository.';
          else {
            status.innerHTML = '<b style="color:var(--warn)">APK not hosted by this repository.</b> Use “Repository home” to look for an official release.';
            dl.disabled = true;
            dl.textContent = 'APK unavailable';
          }
        }).catch(() => { if (status) status.textContent = 'Availability check failed.'; });
      }
    });
  }

  async function browseRepos(force = false, onlyRepo = null) {
    const sh = sheet({
      title: 'Extension catalogue',
      body: `<div class="search" style="margin-bottom:8px">${icon('search')}<input id="repoQ" placeholder="Search ${extensionCount() || 'all'} extensions…" autocomplete="off"></div>
        <div class="repo-filters" id="repoLangs"></div>
        <div class="ext-note" id="repoStatus" style="margin:8px 0"><span class="spinner" style="width:14px;height:14px;display:inline-block;vertical-align:-3px"></span> Loading catalogues…</div>
        <div id="repoResults" class="list-view"></div>`
    });
    const panel = sh.panel;
    const qEl = $('#repoQ', panel);
    const statusEl = $('#repoStatus', panel);
    const langsEl = $('#repoLangs', panel);
    const resultsEl = $('#repoResults', panel);
    const opts = { q: '', lang: 'all', nsfw: !!state.settings.nsfw };
    let results = [];

    function paint() {
      const shown = filterExtensions(results, opts);
      const counts = languageCounts(results);
      langsEl.innerHTML = `<button class="repo-chip ${opts.lang === 'all' ? 'active' : ''}" data-lang="all">All</button>` +
        counts.map(([l, n]) => `<button class="repo-chip ${opts.lang === l ? 'active' : ''}" data-lang="${esc(l)}">${esc(l.toUpperCase())} <i>${n}</i></button>`).join('');
      const failed = results.filter(r => !r.ok).length;
      statusEl.textContent = shown.length
        ? `${shown.length} extension${shown.length === 1 ? '' : 's'}${failed ? ' · ' + failed + ' repo(s) unreachable' : ''}`
        : (failed && !results.some(r => r.ok) ? 'No repository could be reached. Check your connection or the repo URLs.' : 'No matches. Try another language or search term.');
      resultsEl.innerHTML = shown.length ? shown.map(catRow).join('') : '';
    }

    langsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-lang]');
      if (!b) return;
      opts.lang = b.dataset.lang;
      paint();
      haptic(4);
    });
    qEl.addEventListener('input', () => { opts.q = qEl.value; paint(); });
    resultsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-cat-ext]');
      if (!b) return;
      const repo = listRepos().find(r => r.id === b.dataset.repoId);
      const x = results.flatMap(r => r.items).find(v => v.id === b.dataset.catExt);
      if (repo && x) extDetailSheet(repo, x);
    });

    results = await fetchAll(force);
    if (!alive || !panel.isConnected) return;
    if (onlyRepo) results = results.filter(r => r.repo.id === onlyRepo.id);
    paint();
  }

  function addSheet() {
    sheet({
      title: 'Add a source',
      body: `<div class="sheet-list">
        <button class="sheet-item" data-add="paste">${icon('code')}<span class="t">Paste JavaScript<small>Write or paste a source in the editor</small></span>${icon('chevron-right')}</button>
        <button class="sheet-item" data-add="template">${icon('sparkles')}<span class="t">Start from template<small>Commented example with every method</small></span>${icon('chevron-right')}</button>
        <button class="sheet-item" data-add="file">${icon('upload')}<span class="t">Import .json file<small>Export an extension, then open it here</small></span>${icon('chevron-right')}</button>
        <button class="sheet-item" data-add="url">${icon('link')}<span class="t">Install from URL<small>Fetch a JSON extension over HTTPS</small></span>${icon('chevron-right')}</button>
      </div>
      <div class="ext-note mt12">Extensions run sandboxed. Never paste code you do not trust: it can request any http(s) URL through the app proxy, even though it cannot read your library directly.</div>`,
      onMount(panel, close) {
        panel.addEventListener('click', e => {
          const b = e.target.closest('[data-add]');
          if (!b) return;
          close();
          const how = b.dataset.add;
          if (how === 'paste') editSheet(null, '');
          else if (how === 'template') editSheet(null, TEMPLATE);
          else if (how === 'file') installFromFile();
          else if (how === 'url') installFromUrl();
        });
      }
    });
  }

  function editSheet(existing, presetCode) {
    const x = existing || { id: '', name: '', icon: '🧩', version: '1.0.0', description: '', code: presetCode ?? TEMPLATE, author: '' };
    const isNew = !existing;
    const body = `<div class="hstack" style="align-items:flex-start">
      <div class="form-field" style="flex:2"><label>Name</label><input id="exName" maxlength="48" value="${esc(x.name || '')}" placeholder="My source"></div>
      <div class="form-field" style="flex:1"><label>Icon</label><input id="exIcon" maxlength="4" value="${esc(x.icon || '🧩')}" placeholder="🧩" style="text-align:center"></div>
    </div>
    <div class="form-field"><label>ID (a-z, digits, hyphen)</label><input id="exId" ${isNew ? '' : 'disabled'} value="${esc(x.id || '')}" placeholder="my-source" autocomplete="off" spellcheck="false" style="font-family:ui-monospace,monospace"></div>
    <div class="form-field"><label>Description</label><input id="exDesc" maxlength="160" value="${esc(x.description || '')}" placeholder="What does it provide?"></div>
    <div class="hstack" style="align-items:flex-start">
      <div class="form-field" style="flex:1"><label>Version</label><input id="exVer" value="${esc(x.version || '1.0.0')}" placeholder="1.0.0"></div>
      <div class="form-field" style="flex:1"><label>Author</label><input id="exAuthor" value="${esc(x.author || '')}" placeholder="optional"></div>
    </div>
    <div class="form-field"><label>JavaScript</label>
      <textarea id="exCode" class="ext-code" spellcheck="false">${esc(x.code || '')}</textarea>
    </div>
    <div class="hstack">
      <button class="btn" id="exTestBtn" style="flex:1">${icon('zap')} Test code</button>
      <button class="btn primary" id="exSaveBtn" style="flex:1.4">${isNew ? 'Install' : 'Save'}</button>
    </div>
    <div class="ext-note mt12">The editor keeps your code on-device. Saving clears the source cache so the next search uses the new version.</div>`;
    const sh = sheet({ title: isNew ? 'New extension' : 'Edit extension', body, onMount(panel, close) {
      const codeEl = $('#exCode', panel);
      panel.querySelector('#exTestBtn').addEventListener('click', async () => {
        const btn = panel.querySelector('#exTestBtn');
        const name = ($('#exName', panel).value || '').trim() || 'Untitled';
        const code = codeEl.value;
        const res = $('#exTestRes', panel);
        btn.disabled = true;
        const old = btn.innerHTML;
        btn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span> Testing';
        try {
          const out = await runExtension({ id: 'test', name, code }, 'search', ['a', 1]);
          toast('Code runs · returned ' + (Array.isArray(out) ? out.length + ' item(s)' : typeof out), 'check');
        } catch (err) {
          toast('Test failed: ' + String(err.message || err).slice(0, 120), 'warning');
        } finally {
          btn.disabled = false;
          btn.innerHTML = old;
        }
      });
      panel.querySelector('#exSaveBtn').addEventListener('click', () => {
        const name = ($('#exName', panel).value || '').trim();
        const idRaw = ($('#exId', panel).value || '').trim();
        const id = idRaw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
        const code = codeEl.value.trim();
        const iconVal = ($('#exIcon', panel).value || '🧩').trim() || '🧩';
        const desc = ($('#exDesc', panel).value || '').trim();
        const version = ($('#exVer', panel).value || '1.0.0').trim();
        const author = ($('#exAuthor', panel).value || '').trim();
        if (!name) { toast('Give the extension a name'); return; }
        if (!id || !/^[a-z0-9][a-z0-9-]{1,38}$/.test(id)) { toast('ID must be 2–39 chars: a-z, 0-9, hyphen'); return; }
        if (BUILTINS.some(b => b.id === id)) { toast('That ID belongs to a built-in source'); return; }
        if (installed().some(v => v.id === id && v.id !== x.id)) { toast('Another extension uses that ID'); return; }
        if (code.length < 20) { toast('Add some JavaScript first'); return; }
        if (!/\bsearch\s*\(|\bhome\s*\(|\bstreams\s*\(/.test(code) && !/function\s+\w+\s*\(/.test(code)) {
          toast('No source functions found — see the template'); return;
        }
        const list = installed();
        const next = {
          id, name, icon: iconVal, description: desc, version, author,
          code,
          enabled: existing ? existing.enabled !== false : true,
          installedAt: existing?.installedAt || Date.now(),
          updatedAt: Date.now()
        };
        const i = list.findIndex(v => v.id === id);
        if (i >= 0) list[i] = next; else list.push(next);
        saveExtensions(list);
        close();
        toast(existing ? 'Extension saved' : 'Extension installed', 'check');
        render();
      });
    } });
    return sh;
  }

  function installFromFile() {
    if (window.Android?.importFile) {
      window.__importTarget = (name, text) => {
        try {
          const obj = JSON.parse(text);
          installParsed(obj, name);
        } catch (e) { toast('That file is not valid JSON'); }
        window.__importTarget = null;
      };
      window.Android.importFile();
      toast('Choose an extension .json file');
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json,.js';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        let obj;
        try { obj = JSON.parse(text); } catch (e) { obj = { name: f.name.replace(/\.[^.]+$/, ''), code: text }; }
        installParsed(obj, f.name);
      } catch (e) { toast('Could not read that file'); }
    };
    input.click();
  }

  function installParsed(obj, fileName) {
    if (!obj || typeof obj !== 'object') { toast('Empty file'); return; }
    if (Array.isArray(obj.extensions)) { obj.extensions.forEach(x => installParsed(x, fileName)); return; }
    const code = obj.code || obj.js || obj.source;
    if (!code) { toast('No extension code found in that file'); return; }
    const id = String(obj.id || (obj.name || fileName || 'source')).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 39) || 'source';
    if (BUILTINS.some(b => b.id === id)) { toast('ID clashes with a built-in source'); return; }
    const list = installed();
    const next = {
      id, name: obj.name || id, icon: obj.icon || '🧩', description: obj.description || 'Imported source.',
      version: obj.version || '1.0.0', author: obj.author || '',
      code, enabled: true, installedAt: Date.now(), updatedAt: Date.now()
    };
    const i = list.findIndex(v => v.id === id);
    if (i >= 0) list[i] = next; else list.push(next);
    saveExtensions(list);
    toast('Installed ' + next.name, 'check');
    render();
    setTimeout(() => testOne(id, document.createElement('button')), 300);
  }

  function installFromUrl() {
    const body = `<div class="form-field"><label>Extension JSON URL</label>
      <input id="extUrl" type="url" placeholder="https://example.com/source.json" autocomplete="off" spellcheck="false"></div>
      <button class="btn primary block mt8" data-fetch>Fetch &amp; inspect</button>
      <div class="ext-note mt12">The URL must return JSON with at least <code>{ "name": ..., "code": ... }</code>. Fetching happens through the local proxy, so hosts that require a referer are still installable.</div>`;
    sheet({ title: 'Install from URL', body, onMount(panel, close) {
      panel.querySelector('[data-fetch]').addEventListener('click', async () => {
        const url = ($('#extUrl', panel).value || '').trim();
        if (!/^https?:\/\//i.test(url)) { toast('Enter an http(s) URL'); return; }
        try {
          const text = await proxyText(url);
          let obj;
          try { obj = JSON.parse(text); } catch (e) { toast('That URL did not return JSON'); return; }
          close();
          installParsed(obj, 'remote.json');
        } catch (err) { toast('Fetch failed: ' + String(err.message || err).slice(0, 100)); }
      });
    } });
  }

  // Aniyomi management
  function manageAniyomi() {
    const sh = sheet({
      title: 'Aniyomi Extensions',
      body: `
        <div class="form-field">
          <label>Extensions directory</label>
          <input id="extDir" type="text" value="aniyomi-extensions" autocomplete="off" spellcheck="false">
        </div>
        <div class="form-field">
          <button class="btn primary block" data-aniyomi-load>${icon('reload')} Load Extensions</button>
          <button class="btn sm block mt8" data-aniyomi-reload>${icon('zap')} Reload</button>
        </div>
        <div id="aniyomi-list" class="list-view" style="max-height:300px;overflow:auto;"></div>
        <div class="ext-note mt8" style="line-height:1.5">
          These are Aniyomi-format extension APKs. Yozora can install and read their metadata,
          but their Java sources need an Aniyomi/Anikku-compatible host to run. Use "Add a source"
          for JavaScript sources instead.
        </div>
      `,
      onMount(panel, close) {
        $('#extDir', panel).focus();
        $('#aniyomi-list', panel).innerHTML = 'Loading…';
        if (window.Android?.aniyomiLoadExtensions) {
          window.Android.aniyomiLoadExtensions();
          setTimeout(refreshAniyomiList, 500);
        } else {
          $('#aniyomi-list', panel).innerHTML = 'Android AniyomiManager not available';
        }
        // Button listeners
        $('[data-aniyomi-load]', panel).addEventListener('click', async () => {
          const dir = ($('#extDir', panel).value || 'aniyomi-extensions').trim() || 'aniyomi-extensions';
          window.Android.aniyomiLoadExtensions();
          await new Promise(r => setTimeout(r, 300));
          refreshAniyomiList();
        });
        $('[data-aniyomi-reload]', panel).addEventListener('click', async () => {
          window.Android.aniyomiLoadExtensions();
          await new Promise(r => setTimeout(r, 300));
          refreshAniyomiList();
        });
      }
    });
    return () => { alive = false; };
  }

  async function refreshAniyomiList() {
    const installed = await loadAniyomiInstalledIds();
    const html = installed.map(id => {
      const details = getAniyomiExtensionDetails(id);
      return `<div class="ext-row">
        <span class="ext-ico" style="width:32px;height:32px;font-size:14px">${icon('🧩')}</span>
        <div style="flex:1;min-width:0">
          <div class="ext-name">${esc(details.name || id)}</div>
          <div class="ext-meta">${details.nsfw ? '<span class="warn">NSFW</span>' : ''} ${details.class || ''}</div>
        </div>
        <button class="btn sm danger" data-aniyomi-del="${esc(id)}">${icon('trash')}</button>
      </div>`;
    }).join('') || '<div class="ext-note">No Aniyomi extensions installed</div>';
    $('#aniyomi-list').innerHTML = html;
    // Delete listener
    $('[data-aniyomi-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (confirm('Remove this extension?')) {
          const id = btn.getAttribute('data-aniyomi-del');
          // Could add removal logic here
          toast('Removal not yet supported via JS');
        }
      });
    });
  }

  render();
  return () => {
    alive = false;
    if (onClick) view.removeEventListener('click', onClick);
  };
}
