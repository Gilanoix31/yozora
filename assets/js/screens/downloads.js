/* Yozora — Downloads */
import { $, esc, icon, fmtSize, fmtSpeed, emptyState, toast, confirmDialog, sheet } from '../core.js';
import { state } from '../store.js';
import { playLocal } from '../player.js';

const ST = {
  0: { label: 'Queued', cls: 'warn' },
  1: { label: 'Downloading', cls: 'accent' },
  2: { label: 'Paused', cls: '' },
  3: { label: 'Ready', cls: 'good' },
  4: { label: 'Failed', cls: 'warn' }
};

function read() {
  try {
    if (!window.Android?.downloads) return null;
    return JSON.parse(window.Android.downloads());
  } catch (e) { return null; }
}

export function mount(view) {
  let alive = true;
  let sig = '';
  let data = read();

  if (!window.Android?.downloads) {
    view.innerHTML = `<div class="page">
      ${headerHtml()}
      <div class="section">${emptyState({
        iconName: 'download',
        title: 'Downloads live in the app',
        text: 'The offline engine (multi-connection range downloads + a foreground service) is native. Open Yozora on Android to queue episodes; this preview runs in a browser tab without the download bridge.',
        action: `<a class="btn primary" href="#/browse">Browse titles</a>`
      })}</div>
    </div>`;
    return () => {};
  }

  view.innerHTML = `<div class="page">
    ${headerHtml()}
    <div class="section" id="dlStorage"></div>
    <div class="section" style="padding-top:16px" id="dlBody"></div>
    <div class="section mt16"><p class="ext-note">Downloads run in a foreground service, so they keep going when you leave the app. Turbo splits each file into ${state.settings.conns || 4} parallel range requests — that helps when a host limits a single connection, but it can't exceed your network's real bandwidth.</p></div>
    <div style="height:24px"></div>
  </div>`;

  function headerHtml() {
    return `<header class="topbar">
      <div class="greet"><small>Saved on this device</small><b>Downloads</b></div>
      <button class="iconbtn" id="dlRefresh" aria-label="Refresh">${icon('refresh')}</button>
      <button class="iconbtn" id="dlClearDone" aria-label="Clear finished">${icon('trash')}</button>
    </header>`;
  }

  const storageHost = $('#dlStorage', view);
  const body = $('#dlBody', view);

  function renderStorage() {
    if (!data) { storageHost.innerHTML = ''; return; }
    const st = data.storage || {};
    const used = Number(st.used || 0);
    const total = Number(st.total || 0);
    const free = Number(st.free || 0);
    const pct = total ? Math.min(100, (used / total) * 100) : 0;
    const agg = data.agg || {};
    storageHost.innerHTML = `<div class="dl-storage">
      <div class="rowline">
        <div><div class="eyebrow">Offline storage</div><div class="h2" style="margin-top:5px">${fmtSize(used)} <span class="dim" style="font-size:12px;font-weight:400">used by Yozora</span></div></div>
        <div class="badge ${agg.active ? 'accent' : 'good'}">${agg.active ? agg.active + ' active' : 'Idle'}</div>
      </div>
      <div class="storage-bar"><i style="width:${pct}%"></i><em style="flex:1"></em></div>
      <div class="dl-meta"><span>${fmtSize(free)} free of ${fmtSize(total)}</span><span>${(data.items || []).length} files</span></div>
    </div>`;
  }

  function rowHtml(it) {
    const st = ST[it.status] || ST[0];
    const total = Number(it.total || 0);
    const done = Number(it.done || 0);
    const pct = total > 0 ? Math.min(100, (done / total) * 100) : (it.status === 3 ? 100 : 0);
    const acts = [];
    if (it.status === 1) {
      acts.push(`<button class="iconbtn" data-act="pause" data-id="${esc(it.id)}" aria-label="Pause">${icon('pause')}</button>`);
      acts.push(`<button class="iconbtn" data-act="cancel" data-id="${esc(it.id)}" aria-label="Cancel">${icon('x')}</button>`);
    } else if (it.status === 2 || it.status === 0) {
      acts.push(`<button class="iconbtn" data-act="resume" data-id="${esc(it.id)}" aria-label="Resume">${icon('play')}</button>`);
      acts.push(`<button class="iconbtn" data-act="cancel" data-id="${esc(it.id)}" aria-label="Cancel">${icon('x')}</button>`);
    } else if (it.status === 3) {
      const isApk = /\.apk$/i.test(it.rel || '') || it.series === 'Extensions';
      if (isApk && window.Android?.installApk) {
        acts.push(`<button class="iconbtn" data-act="install" data-id="${esc(it.id)}" aria-label="Install extension APK">${icon('code')}</button>`);
      } else {
        acts.push(`<button class="iconbtn" data-act="play" data-id="${esc(it.id)}" aria-label="Play">${icon('play')}</button>`);
      }
      acts.push(`<button class="iconbtn" data-act="delete" data-id="${esc(it.id)}" aria-label="Delete">${icon('trash')}</button>`);
    } else {
      acts.push(`<button class="iconbtn" data-act="resume" data-id="${esc(it.id)}" aria-label="Retry">${icon('refresh')}</button>`);
      acts.push(`<button class="iconbtn" data-act="delete" data-id="${esc(it.id)}" aria-label="Delete">${icon('trash')}</button>`);
    }
    return `<div class="dl-item" data-row="${esc(it.id)}" style="margin-bottom:10px">
      <div class="dl-top">
        <div class="dl-thumb"><div class="ph">${icon('film')}</div></div>
        <div class="dl-body">
          <b>${esc(it.title || 'Video')}</b>
          <small>${esc([it.series, it.epLabel].filter(Boolean).join(' · ') || 'Download')}${total ? ' · ' + fmtSize(total) : ''}</small>
        </div>
        <div class="dl-actions">${acts.join('')}</div>
      </div>
      <div class="dl-bar"><i style="width:${pct}%"></i></div>
      <div class="dl-meta">
        <span data-st>${esc(it.status === 4 ? (it.error || 'Failed') : st.label)}${it.status === 1 && total ? ' · ' + Math.round((done / total) * 100) + '%' : ''}</span>
        <span class="sp" data-speed>${it.status === 1 ? fmtSpeed(it.speed) : (it.status === 3 ? fmtSize(done) : '')}</span>
      </div>
    </div>`;
  }

  function renderList() {
    if (!data) {
      body.innerHTML = emptyState({ iconName: 'download', title: 'No downloads yet', text: 'Open a title, pick an episode and tap the download button. Only direct MP4 sources can be saved.', action: `<a class="btn primary" href="#/browse">Find something</a>` });
      return;
    }
    const items = [...(data.items || [])].sort((a, b) => {
      const rank = s => s === 1 ? 0 : s === 0 ? 1 : s === 2 ? 2 : s === 4 ? 3 : 4;
      const r = rank(a.status) - rank(b.status);
      return r !== 0 ? r : (b.created || 0) - (a.created || 0);
    });
    if (!items.length) {
      body.innerHTML = emptyState({
        iconName: 'download',
        title: 'No downloads yet',
        text: 'Open a title, choose an episode and tap the download icon. Yozora keeps them on-device for offline playback.',
        action: `<a class="btn primary" href="#/browse">${icon('compass')} Find something</a>`
      });
      updateBadge(0);
      return;
    }
    body.innerHTML = `<div class="section-head"><div class="h2">Files <span class="count">${items.length}</span></div><span class="dim" style="font-size:11px">${items.filter(x => x.status === 3).length} ready</span></div>` +
      items.map(rowHtml).join('');
    updateBadge(items.filter(x => x.status === 1 || x.status === 0).length);
  }

  function updateValues() {
    if (!data) return;
    const items = data.items || [];
    const active = items.filter(x => x.status === 1 || x.status === 0).length;
    updateBadge(active);
    // update progress in place without a re-render
    for (const it of items) {
      const row = body.querySelector(`[data-row="${cssEsc(it.id)}"]`);
      if (!row) continue;
      const total = Number(it.total || 0);
      const done = Number(it.done || 0);
      const pct = total > 0 ? Math.min(100, (done / total) * 100) : (it.status === 3 ? 100 : 0);
      const bar = row.querySelector('.dl-bar i');
      if (bar) bar.style.width = pct + '%';
      const st = row.querySelector('[data-st]');
      if (st) st.textContent = (it.status === 4 ? (it.error || 'Failed') : (ST[it.status]?.label || '')) + (it.status === 1 && total ? ' · ' + Math.round((done / total) * 100) + '%' : '');
      const speed = row.querySelector('[data-speed]');
      if (speed) speed.textContent = it.status === 1 ? fmtSpeed(it.speed) : (it.status === 3 ? fmtSize(done) : '');
      const topMeta = row.querySelector('.dl-body small');
      if (topMeta && total) topMeta.textContent = [it.series, it.epLabel].filter(Boolean).join(' · ') + ' · ' + fmtSize(total);
    }
  }

  function updateBadge(n) {
    const b = document.getElementById('navBadge');
    if (b) b.hidden = !n;
  }

  function refresh(force = false) {
    if (!alive) return;
    const next = read();
    if (!next) return;
    data = next;
    const items = data.items || [];
    const nextSig = items.map(i => i.id + ':' + i.status).join('|');
    if (force || nextSig !== sig) {
      sig = nextSig;
      renderStorage();
      renderList();
    } else {
      renderStorage();
      updateValues();
    }
  }

  function act(id, action) {
    const item = (data?.items || []).find(i => i.id === id);
    if (!item) return;
    const A = window.Android;
    if (action === 'pause') { A.pauseDownload(id); toast('Paused'); }
    else if (action === 'resume') { A.resumeDownload(id); toast('Resuming', 'download'); }
    else if (action === 'cancel') {
      confirmDialog('Cancel download?', `“${item.title}” will stop and its partial file will be removed.`, 'Cancel it', true).then(ok => { if (ok) { A.cancelDownload(id); toast('Download cancelled'); } });
    } else if (action === 'delete') {
      confirmDialog('Delete file?', `“${item.title}” will be removed from this device.`, 'Delete', true).then(ok => { if (ok) { A.removeDownload(id, true); toast('Deleted', 'trash'); } });
    } else if (action === 'install') {
      if (item.status !== 3 || !item.rel) { toast('This file is not ready yet'); return; }
      if (!A.installApk) { toast('Install is only available in the Android app'); return; }
      A.installApk(item.rel);
      toast('Opening the package installer');
      return;
    } else if (action === 'play') {
      if (item.status !== 3 || !item.rel) { toast('This file is not ready yet'); return; }
      const url = A.playUrl(item.rel);
      if (!url) { toast('File missing'); return; }
      playLocal({ title: item.title, url, seriesKey: item.seriesId || 'downloads', epTitle: item.epLabel || '' });
    }
    setTimeout(() => refresh(true), 180);
  }

  view.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b) { act(b.dataset.id, b.dataset.act); return; }
    if (e.target.closest('#dlRefresh')) { refresh(true); toast('Refreshed'); return; }
    if (e.target.closest('#dlClearDone')) {
      const done = (data?.items || []).filter(i => i.status === 3);
      if (!done.length) { toast('No finished downloads'); return; }
      confirmDialog('Clear finished downloads?', `This deletes ${done.length} completed file${done.length === 1 ? '' : 's'} from the device.`, 'Delete', true)
        .then(ok => { if (ok) { done.forEach(i => window.Android.removeDownload(i.id, true)); toast('Cleared', 'trash'); setTimeout(() => refresh(true), 240); } });
    }
  });

  const onExternal = () => setTimeout(() => refresh(true), 220);
  window.addEventListener('yozora:downloads', onExternal);

  refresh(true);
  const timer = setInterval(() => { if (alive && !document.hidden) refresh(); }, 900);

  return () => { alive = false; clearInterval(timer); window.removeEventListener('yozora:downloads', onExternal); };
}

function cssEsc(id) {
  return String(id).replace(/["\\]/g, '\\$&');
}
