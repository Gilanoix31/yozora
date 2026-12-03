/* Yozora — Settings */
import {
  $, $$, esc, icon, toast, sheet, confirmDialog, applyTheme, fmtSize, haptic, openExternal, ACCENTS
} from '../core.js';
import {
  state, setSetting, resetAll, importState, save, DEFAULT_SETTINGS
} from '../store.js';
import { viewer } from '../api.js';
import { clearApiCache } from '../api.js';
import { clearSourceCache, allSources, enabledSources, sourceEnabled, toggleSource, testSource } from '../sources.js';

const THEMES = [
  { id: 'midnight', label: 'Midnight', swatch: 'linear-gradient(135deg,#141422,#07070c)' },
  { id: 'amoled', label: 'AMOLED', swatch: 'linear-gradient(135deg,#0a0a0a,#000)' },
  { id: 'daylight', label: 'Daylight', swatch: 'linear-gradient(135deg,#ffffff,#d9d4e6)' }
];

const LANGS = [
  { id: 'english', label: 'English' },
  { id: 'romaji', label: 'Romaji' },
  { id: 'native', label: 'Native' }
];

const QUALITIES = [
  { id: 'auto', label: 'Auto' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' }
];

function info() {
  try { return JSON.parse(window.Android?.info?.() || '{}'); } catch (e) { return {}; }
}
function netInfo() {
  try { return JSON.parse(window.Android?.network?.() || '{}'); } catch (e) { return {}; }
}
function dlInfo() {
  try { return JSON.parse(window.Android?.downloads?.() || '{}'); } catch (e) { return {}; }
}

function humanKbps(k) {
  const n = Number(k) || 0;
  if (!n) return '—';
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + ' Mbps' : n + ' Kbps';
}

export async function mount(view) {
  let alive = true;
  let aniUser = state.settings.anilistUser || null;
  let connecting = false;

  view.innerHTML = `<div class="page" id="setPage"></div>`;
  const page = $('#setPage', view);

  function toggleRow(key, title, sub, iconName, opts = {}) {
    const on = !!state.settings[key];
    return `<button class="setting" data-toggle="${esc(key)}" ${opts.disabled ? 'disabled style="opacity:.55"' : ''}>
      <span class="si">${icon(iconName)}</span>
      <span class="sb"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <span class="switch ${on ? 'on' : ''}" aria-hidden="true"></span>
    </button>`;
  }

  function linkRow(id, title, sub, iconName, value = '', extra = '') {
    return `<button class="setting ${extra}" ${id ? `id="${id}"` : ''}>
      <span class="si">${icon(iconName)}</span>
      <span class="sb"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <span class="sv">${esc(value)}</span><span class="go">${icon('chevron-right')}</span>
    </button>`;
  }

  function render() {
    const s = state.settings;
    const dev = info();
    const net = netInfo();
    const dl = dlInfo();
    const st = dl.storage || {};
    const sources = allSources();
    const enabledCount = enabledSources().length;
    const display = (s.displayName || '').trim() || 'Night owl';

    page.innerHTML = `<header class="topbar">
      <div class="greet"><small>Yozora ${esc(dev.version || '1.3.0')}</small><b>Settings</b></div>
      <a class="iconbtn" href="#/extensions" aria-label="Extensions">${icon('code')}</a>
      <button class="iconbtn" id="setSearch" aria-label="Search settings">${icon('search')}</button>
    </header>

    <div class="section mt8">
      <div class="settings-hero">
        <div class="avatar">${esc(display.trim().charAt(0).toUpperCase())}</div>
        <div style="flex:1;min-width:0">
          <b>${esc(display)}</b>
          <small>${aniUser ? 'AniList · ' + esc(aniUser.name) : (s.anilistToken ? 'AniList token saved' : 'Local profile · no account needed')}</small>
        </div>
        <button class="btn sm" id="renameBtn">${icon('edit')} Edit</button>
      </div>
    </div>

    <div class="section mt24">
      <div class="settings-group">
        <div class="gh">Appearance</div>
        <div class="settings-card">
          <div class="theme-picks">${THEMES.map(t => `<button class="theme-pick ${s.theme === t.id ? 'active' : ''}" data-theme="${t.id}">
            <span class="theme-swatch" style="background:${t.swatch}"></span>${t.label}
          </button>`).join('')}</div>
          <div class="accents" style="border-top:1px solid var(--line)">${ACCENTS.map(a => `<button class="accent-dot ${s.accent === a.id ? 'active' : ''}" data-accent="${a.id}" style="--a:${a.a};--b:${a.b}" aria-label="${a.label}"></button>`).join('')}</div>
        </div>
      </div>

      <div class="settings-group">
        <div class="gh">Titles</div>
        <div class="settings-card">
          ${linkRow('langRow', 'Title language', 'How names are shown across the app', 'tv', LANGS.find(l => l.id === s.titleLanguage)?.label || 'English')}
          ${toggleRow('nsfw', 'Adult content', 'Allow 18+ titles from AniList', 'eye')}
          ${toggleRow('reduceMotion', 'Reduce motion', 'Fewer animations and transitions', 'bolt-circle')}
        </div>
      </div>

      <div class="settings-group">
        <div class="gh">Playback</div>
        <div class="settings-card">
          ${linkRow('qualityRow', 'Default quality', 'Starting level for adaptive streams', 'film', QUALITIES.find(q => q.id === s.defaultQuality)?.label || 'Auto')}
          ${toggleRow('autoNext', 'Autoplay next episode', 'Keep the binge going automatically', 'skip-forward')}
          ${toggleRow('skipIntro', 'Skip intro button', 'Uses AniSkip markers when available', 'rotate')}
          ${toggleRow('skipOutro', 'Skip outro button', 'Jump past endings you have seen', 'rotate')}
          ${toggleRow('gestures', 'Player gestures', 'Double-tap to seek, swipe to adjust', 'zap')}
          ${toggleRow('autoPip', 'Picture-in-picture', 'Keep playing when you leave the app', 'pip')}
          <div class="range-row">
            <div class="rl">Subtitle size <span id="subSizeLabel">${s.subtitleSize || 100}%</span></div>
            <input class="slider" id="subSize" type="range" min="70" max="180" step="5" value="${s.subtitleSize || 100}">
          </div>
          <div class="range-row" style="border-top:1px solid var(--line)">
            <div class="rl">Subtitle background <span id="subBgLabel">${s.subtitleBg || 55}%</span></div>
            <input class="slider" id="subBg" type="range" min="0" max="100" step="5" value="${s.subtitleBg || 55}">
          </div>
        </div>
      </div>

      <div class="settings-group">
        <div class="gh">Turbo · downloads &amp; network</div>
        <div class="settings-card">
          ${toggleRow('turbo', 'Turbo mode', 'Parallel connections, prefetch and buffer tuning', 'zap')}
          <div class="range-row">
            <div class="rl">Parallel connections <span id="connsLabel">${s.conns || 4}</span></div>
            <input class="slider" id="connsRange" type="range" min="1" max="8" step="1" value="${s.conns || 4}">
            <div class="hstack mt8" style="justify-content:space-between">
              <button class="btn sm" data-conns="-1">−</button>
              <span class="sub" style="font-size:10.5px">1 = safest · 8 = fastest on throttled hosts</span>
              <button class="btn sm" data-conns="1">+</button>
            </div>
          </div>
          <div class="range-row" style="border-top:1px solid var(--line)">
            <div class="rl">Prefetch window <span id="prefetchLabel">${s.prefetchMB || 24} MB</span></div>
            <input class="slider" id="prefetchRange" type="range" min="0" max="64" step="4" value="${s.prefetchMB || 24}">
          </div>
          ${toggleRow('dataSaver', 'Data saver', 'Smaller HLS buffers on mobile data', 'database')}
          <div class="setting" style="display:block">
            <div class="rowline"><span class="si" style="display:inline-grid;vertical-align:middle">${icon('wifi')}</span>
              <span class="sb" style="margin-left:8px"><b>Current network</b>
              <small>${net.online === false ? 'Offline' : [net.wifi ? 'Wi‑Fi' : '', net.cellular ? 'Mobile data' : '', net.metered ? 'metered' : 'unmetered'].filter(Boolean).join(' · ') || 'Unknown'}${net.down ? ' · link ~' + humanKbps(net.down) : ''}</small></span>
            </div>
          </div>
        </div>
        <p class="ext-note" style="padding:9px 5px 0">Turbo is honest engineering, not magic: parallel byte-range downloads and larger client buffers remove <em>client-side</em> bottlenecks. No app can add bandwidth your Wi‑Fi or carrier refuses to give — that would need a VPN/proxy you control.</p>
      </div>

      <div class="settings-group">
        <div class="gh">Sources</div>
        <div class="settings-card">
          ${linkRow('extRow', 'Sources &amp; extensions', `${enabledCount} of ${sources.length} active · tap to manage`, 'code', '')}
          ${linkRow('testRow', 'Test all sources', 'Quick reachability check', 'zap', '')}
        </div>
      </div>

      <div class="settings-group">
        <div class="gh">AniList</div>
        <div class="settings-card">
          ${linkRow('aniRow', 'Account', aniUser ? 'Connected as ' + aniUser.name : (s.anilistToken ? 'Token saved — tap to verify' : 'Sync progress, scores and lists'), 'user', aniUser ? 'Connected' : 'Not connected')}
          ${linkRow('aniOpen', 'AniList token guide', 'Create a token in AniList settings', 'external', '')}
        </div>
      </div>

      <div class="settings-group">
        <div class="gh">Data</div>
        <div class="settings-card">
          <div class="setting" style="display:block">
            <div class="rowline"><b style="font-size:13px;font-weight:550">Offline downloads</b>
              <span class="sub" style="font-size:11px">${st.used ? fmtSize(st.used) + ' used' : 'No files'}</span></div>
            <div class="sub" style="font-size:10.5px;margin-top:3px">${st.total ? fmtSize(st.free) + ' free of ' + fmtSize(st.total) : 'Storage info unavailable in this preview'}</div>
          </div>
          ${linkRow('exportRow', 'Export backup', 'Library, history and settings as JSON', 'upload', '')}
          ${linkRow('importRow', 'Import backup', 'Merge a Yozora JSON backup', 'download', '')}
          ${linkRow('cacheRow', 'Clear caches', 'AniList responses, source metadata, web cache', 'refresh', '')}
          ${linkRow('resetRow', 'Reset everything', 'Wipe library, history and settings', 'trash', '', 'danger')}
        </div>
      </div>

      <div class="settings-group">
        <div class="gh">About</div>
        <div class="settings-card">
          ${linkRow('aboutLegal', 'Content &amp; legal', 'Public-domain catalogues, no bundled piracy', 'shield', '')}
          ${linkRow('aboutSource', 'Yozora is open-source', 'Built as a local WebView app', 'code', '')}
          <div class="setting" style="display:block">
            <div class="rowline"><b style="font-size:13px;font-weight:550">Version</b><span class="sub" style="font-size:11px">${esc(dev.version || '1.3.0')} · SDK ${esc(dev.sdk || '—')}</span></div>
            <div class="sub" style="font-size:10.5px;margin-top:3px">${esc(dev.brand || '')} ${esc(dev.model || '')} · ${esc(dev.package || 'app.yozora')}</div>
          </div>
          <button class="setting danger" id="quitBtn"><span class="si">${icon('logout')}</span><span class="sb"><b>Quit Yozora</b><small>Closes the app</small></span></button>
        </div>
      </div>
      <div style="height:26px"></div>
    </div>`;

    bind();
  }

  function bind() {
    /* theme + accent */
    $$('[data-theme]', page).forEach(b => b.addEventListener('click', () => {
      setSetting('theme', b.dataset.theme);
      applyTheme();
      render();
      haptic(5);
    }));
    $$('[data-accent]', page).forEach(b => b.addEventListener('click', () => {
      setSetting('accent', b.dataset.accent);
      applyTheme();
      render();
      haptic(5);
    }));

    /* toggles */
    $$('[data-toggle]', page).forEach(row => row.addEventListener('click', () => {
      const key = row.dataset.toggle;
      const next = !state.settings[key];
      setSetting(key, next);
      row.querySelector('.switch')?.classList.toggle('on', next);
      if (key === 'turbo' && next) toast('Turbo on · parallel transfers enabled', 'zap');
      if (key === 'dataSaver' && next) toast('Data saver on', 'database');
      haptic(5);
    }));

    /* sliders */
    const conns = $('#connsRange', page);
    conns?.addEventListener('input', () => {
      const v = Math.max(1, Math.min(8, Number(conns.value) || 4));
      setSetting('conns', v);
      const l = $('#connsLabel', page); if (l) l.textContent = v;
    });
    $$('[data-conns]', page).forEach(b => b.addEventListener('click', () => {
      const cur = Number(state.settings.conns || 4) + Number(b.dataset.conns);
      const v = Math.max(1, Math.min(8, cur));
      setSetting('conns', v);
      const l = $('#connsLabel', page); if (l) l.textContent = v;
      const r = $('#connsRange', page); if (r) r.value = v;
      haptic(4);
    }));
    const prefetch = $('#prefetchRange', page);
    prefetch?.addEventListener('input', () => {
      const v = Number(prefetch.value) || 0;
      setSetting('prefetchMB', v);
      const l = $('#prefetchLabel', page); if (l) l.textContent = v + ' MB';
    });
    const subSize = $('#subSize', page);
    subSize?.addEventListener('input', () => {
      const v = Number(subSize.value) || 100;
      setSetting('subtitleSize', v);
      const l = $('#subSizeLabel', page); if (l) l.textContent = v + '%';
    });
    const subBg = $('#subBg', page);
    subBg?.addEventListener('input', () => {
      const v = Number(subBg.value) || 0;
      setSetting('subtitleBg', v);
      const l = $('#subBgLabel', page); if (l) l.textContent = v + '%';
    });

    /* link rows */
    $('#langRow', page)?.addEventListener('click', langSheet);
    $('#qualityRow', page)?.addEventListener('click', qualitySheet);
    $('#extRow', page)?.addEventListener('click', () => { location.hash = '#/extensions'; });
    $('#testRow', page)?.addEventListener('click', testAll);
    $('#aniRow', page)?.addEventListener('click', aniSheet);
    $('#aniOpen', page)?.addEventListener('click', () => openExternal('https://anilist.co/settings/developer'));
    $('#renameBtn', page)?.addEventListener('click', renameSheet);
    $('#setSearch', page)?.addEventListener('click', searchSheet);
    $('#exportRow', page)?.addEventListener('click', exportBackup);
    $('#importRow', page)?.addEventListener('click', importBackup);
    $('#cacheRow', page)?.addEventListener('click', clearCaches);
    $('#resetRow', page)?.addEventListener('click', resetEverything);
    $('#aboutLegal', page)?.addEventListener('click', legalSheet);
    $('#aboutSource', page)?.addEventListener('click', buildSheet);
    $('#quitBtn', page)?.addEventListener('click', async () => {
      if (await confirmDialog('Quit Yozora?', 'Playback stops and downloads pause until you reopen the app.', 'Quit', true)) {
        if (window.Android?.exitApp) window.Android.exitApp();
        else toast('Close the tab to quit');
      }
    });
  }

  function renameSheet() {
    sheet({ title: 'Your name', body: `<div class="form-field"><label>Display name</label>
      <input id="nameInput" maxlength="24" value="${esc(state.settings.displayName || '')}" placeholder="Night owl"></div>
      <button class="btn primary block mt12" data-save-name>Save</button>`, onMount(panel, close) {
      const input = $('#nameInput', panel);
      input.focus();
      panel.querySelector('[data-save-name]').addEventListener('click', () => {
        setSetting('displayName', input.value.trim().slice(0, 24));
        close(); render(); toast('Name updated');
      });
    } });
  }

  function langSheet() {
    const body = `<div class="sheet-list">${LANGS.map(l => `<button class="sheet-item ${state.settings.titleLanguage === l.id ? 'active' : ''}" data-lang="${l.id}">
      ${icon('tv')}<span class="t">${l.label}</span>${state.settings.titleLanguage === l.id ? `<span class="check">${icon('check')}</span>` : ''}
    </button>`).join('')}</div><div class="ext-note mt12">Romaji uses the original Japanese name in Latin letters; Native uses Japanese script when AniList provides it.</div>`;
    sheet({ title: 'Title language', body, onMount(panel, close) {
      panel.addEventListener('click', e => {
        const b = e.target.closest('[data-lang]');
        if (!b) return;
        setSetting('titleLanguage', b.dataset.lang);
        close(); render(); toast('Language updated');
      });
    } });
  }

  function qualitySheet() {
    const body = `<div class="sheet-list">${QUALITIES.map(q => `<button class="sheet-item ${state.settings.defaultQuality === q.id ? 'active' : ''}" data-q="${q.id}">
      ${icon('film')}<span class="t">${q.label}</span>${state.settings.defaultQuality === q.id ? `<span class="check">${icon('check')}</span>` : ''}
    </button>`).join('')}</div><div class="ext-note mt12">Adaptive HLS still switches with your bandwidth. This sets the starting level and the cap for manual picking.</div>`;
    sheet({ title: 'Default quality', body, onMount(panel, close) {
      panel.addEventListener('click', e => {
        const b = e.target.closest('[data-q]');
        if (!b) return;
        setSetting('defaultQuality', b.dataset.q);
        close(); render();
      });
    } });
  }

  function aniSheet() {
    const user = aniUser;
    const body = `<div class="settings-card">
      <div class="setting" style="display:block">
        <b style="font-size:13px">${user ? 'Connected as ' + esc(user.name) : 'Paste a personal access token'}</b>
        <p class="sub" style="font-size:11px;margin:6px 0 10px;line-height:1.55">AniList tokens are stored only in this app's local storage. Yozora sends the token to AniList through the local proxy; nothing else sees it.</p>
        ${user ? `<div class="hstack"><div class="avatar" style="width:44px;height:44px">${user.avatar?.large ? `<img src="${esc(user.avatar.large)}" alt="">` : esc(user.name.charAt(0).toUpperCase())}</div><div><b style="font-size:13px">${esc(user.name)}</b><small class="dim" style="display:block;font-size:10.5px">ID ${esc(user.id)}</small></div></div>
          <button class="btn danger block mt12" data-disconnect>Disconnect</button>` : `<div class="form-field"><label>Token</label>
          <input id="tokenInput" type="password" autocomplete="off" spellcheck="false" placeholder="eyJ0eXAiOiJKV1Qi…"></div>
          <div class="hstack"><button class="btn" data-open-token style="flex:1">Get a token</button><button class="btn primary" data-connect style="flex:1.4">Connect</button></div>`}
      </div>
    </div>
    <div class="ext-note mt12">Without a token, AniList is still used for public metadata (search, trending, airing schedule). A token only adds list sync and progress updates.</div>`;
    sheet({ title: 'AniList account', body, onMount(panel, close) {
      panel.querySelector('[data-open-token]')?.addEventListener('click', () => openExternal('https://anilist.co/settings/developer'));
      panel.querySelector('[data-disconnect]')?.addEventListener('click', () => {
        setSetting('anilistToken', '');
        setSetting('anilistUser', null);
        aniUser = null;
        close(); render(); toast('Disconnected from AniList');
      });
      panel.querySelector('[data-connect]')?.addEventListener('click', async () => {
        if (connecting) return;
        const token = ($('#tokenInput', panel)?.value || '').trim();
        if (token.length < 20) { toast('That token looks too short'); return; }
        connecting = true;
        const btn = panel.querySelector('[data-connect]');
        btn.textContent = 'Connecting…';
        setSetting('anilistToken', token);
        try {
          const u = await viewer();
          if (!u) throw new Error('No viewer returned');
          setSetting('anilistUser', u);
          aniUser = u;
          toast('Connected as ' + u.name, 'check');
          close(); render();
        } catch (err) {
          setSetting('anilistToken', '');
          toast('Token rejected — check it and try again');
          btn.textContent = 'Connect';
        } finally { connecting = false; }
      });
    } });
  }

  let testing = false;
  async function testAll() {
    if (testing) return;
    testing = true;
    const srcs = enabledSources();
    const body = `<div id="testList" class="list-view">${srcs.map(s => `<div class="lv-item" data-test="${esc(s.id)}">
      <div class="ext-ico" style="width:38px;height:38px;font-size:17px">${esc(s.icon || '🧩')}</div>
      <div class="lv-body"><div class="lv-title" style="font-size:12.5px">${esc(s.name)}</div><div class="lv-sub" data-res>Waiting…</div></div>
      <div class="spinner" style="width:16px;height:16px"></div>
    </div>`).join('')}</div>`;
    const sh = sheet({ title: 'Testing sources', body });
    for (const s of srcs) {
      if (!alive) break;
      const row = sh.panel.querySelector(`[data-test="${s.id}"]`);
      if (!row) continue;
      const r = await testSource(s.id);
      const res = row.querySelector('[data-res]');
      const sp = row.querySelector('.spinner');
      if (sp) sp.remove();
      if (res) res.textContent = r.ok ? `OK · ${r.ms} ms · ${r.count} results` : `Failed · ${r.error || 'no response'}`;
      row.style.borderColor = r.ok ? 'color-mix(in srgb, var(--good) 35%, var(--line))' : 'color-mix(in srgb, var(--bad) 35%, var(--line))';
    }
    testing = false;
  }

  function exportBackup() {
    const text = JSON.stringify(state, null, 2);
    if (window.Android?.exportFile) {
      window.Android.exportFile('yozora-backup.json', text);
      toast('Choose where to save');
      return;
    }
    try {
      const blob = new Blob([text], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'yozora-backup.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast('Backup downloaded');
    } catch (e) { toast('Export failed'); }
  }

  function importBackup() {
    if (window.Android?.importFile) { window.Android.importFile(); return; }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const obj = JSON.parse(await f.text());
        importState(obj);
        toast('Backup imported — reloading', 'check');
        setTimeout(() => location.reload(), 700);
      } catch (e) { toast('That file is not a valid backup'); }
    };
    input.click();
  }

  async function clearCaches() {
    if (!(await confirmDialog('Clear caches?', 'AniList responses, source metadata and the WebView cache will be cleared. Your library, history and downloads stay.', 'Clear'))) return;
    try { clearApiCache(); clearSourceCache(); } catch (e) {}
    try { window.Android?.clearWebCache?.(); } catch (e) {}
    try {
      if (window.caches?.keys) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch (e) {}
    toast('Caches cleared', 'refresh');
  }

  async function resetEverything() {
    if (!(await confirmDialog('Reset everything?', 'This permanently deletes your library, watch history, extensions and settings on this device. Offline downloads are kept unless you delete them separately.', 'Reset everything', true))) return;
    resetAll();
    try { window.Android?.clearWebCache?.(); } catch (e) {}
    toast('Reset complete', 'trash');
    setTimeout(() => location.reload(), 600);
  }

  function legalSheet() {
    sheet({
      title: 'Content & legal',
      body: `<div class="ext-note" style="font-size:12px;line-height:1.65">
        <p style="margin-top:0"><b style="color:var(--text)">Yozora bundles no pirate sources.</b> The built-in catalogues are public-domain or openly licensed:</p>
        <ul style="padding-left:18px;margin:8px 0">
          <li>Internet Archive — early Japanese animation, Betty Boop, Popeye and Felix the Cat</li>
          <li>Blender Foundation — Big Buck Bunny, Sintel, Elephants Dream (CC BY)</li>
          <li>Apple / Mux / Unified Streaming — public HLS test streams</li>
          <li>NASA Image Library and Wikimedia Commons — openly licensed video</li>
          <li>Official anime channels on YouTube — full episodes published by Muse Asia, Ani-One, Crunchyroll, HIDIVE, RetroCrush, Netflix Anime and others; playback stays in YouTube's embedded player</li>
          <li>A <b>Torrents</b> action on each title searches archive.org items that carry an open licence, then streams sequentially or downloads through libtorrent</li>
        </ul>
        <p>AniList supplies metadata and airing data, not video. Community extensions are user-supplied JavaScript that run sandboxed and only fetch what they request. <b style="color:var(--text)">You</b> are responsible for making sure any source you add is legal where you live.</p>
        <p>Yozora never re-hosts media. Direct playback points at the original catalogue URL; torrent playback reads pieces from libtorrent as they arrive; downloads stay on this device.</p>
      </div>`
    });
  }

  function buildSheet() {
    sheet({
      title: 'Under the hood',
      body: `<div class="ext-note" style="font-size:12px;line-height:1.7">
        <p style="margin-top:0">Yozora is a native Android WebView shell with a bundled vanilla-JS single-page app. A loopback HTTP server serves the UI, proxies requests (so CORS and referer rules don't break sources), rewrites HLS playlists, and streams downloads with HTTP Range support.</p>
        <p><b style="color:var(--text)">Playback:</b> HTML5 video + hls.js with custom controls, quality and subtitle menus, gestures, PiP and resume.</p>
        <p><b style="color:var(--text)">Downloads:</b> a Java segmented downloader (1–8 parallel range connections), persisted queue, notifications and a foreground service.</p>
        <p><b style="color:var(--text)">Extensions:</b> user JavaScript runs in a sandboxed iframe with an opaque origin; every network call goes through the local proxy RPC and returns plain JSON.</p>
        <p style="margin-bottom:0">Version ${esc(info().version || '1.3.0')} · package <code>${esc(info().package || 'app.yozora')}</code></p>
      </div>`
    });
  }

  function searchSheet() {
    const settingsIndex = [
      { t: 'Theme', s: 'midnight amoled daylight dark light appearance', go: () => {} },
      { t: 'Accent colour', s: 'sakura mint amber ice crimson lime', go: () => {} },
      { t: 'Title language', s: 'english romaji native names', go: langSheet },
      { t: 'Default quality', s: 'auto 1080 720 480 stream', go: qualitySheet },
      { t: 'Turbo connections', s: 'parallel download speed network', go: () => { $('#connsRange', page)?.focus(); } },
      { t: 'Data saver', s: 'mobile data buffer metered', go: () => {} },
      { t: 'AniList account', s: 'token sync list login', go: aniSheet },
      { t: 'Sources & extensions', s: 'extension javascript plugin', go: () => { location.hash = '#/extensions'; } },
      { t: 'Export backup', s: 'json save data', go: exportBackup },
      { t: 'Import backup', s: 'json restore data', go: importBackup },
      { t: 'Clear caches', s: 'cache storage reset', go: clearCaches },
      { t: 'Reset everything', s: 'wipe delete library history', go: resetEverything }
    ];
    const body = `<div class="search" style="margin-bottom:10px">${icon('search')}<input id="setQ" placeholder="Find a setting…" autocomplete="off"></div>
      <div class="sheet-list" id="setResults">${settingsIndex.map((x, i) => `<button class="sheet-item" data-idx="${i}">${icon('settings')}<span class="t">${x.t}<small>${x.s}</small></span>${icon('chevron-right')}</button>`).join('')}</div>`;
    const sh = sheet({ title: 'Search settings', body, onMount(panel, close) {
      const input = $('#setQ', panel);
      const list = $('#setResults', panel);
      input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        list.innerHTML = settingsIndex
          .map((x, i) => ({ x, i }))
          .filter(({ x }) => !q || (x.t + ' ' + x.s).toLowerCase().includes(q))
          .map(({ x, i }) => `<button class="sheet-item" data-idx="${i}">${icon('settings')}<span class="t">${x.t}<small>${x.s}</small></span>${icon('chevron-right')}</button>`)
          .join('') || '<div class="ext-note">No match. Try “turbo”, “quality” or “backup”.</div>';
      });
      list.addEventListener('click', e => {
        const b = e.target.closest('[data-idx]');
        if (!b) return;
        close();
        settingsIndex[Number(b.dataset.idx)].go();
      });
    } });
    return sh;
  }

  render();
  return () => { alive = false; };
}
