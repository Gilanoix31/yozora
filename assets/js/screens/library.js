/* Yozora — Library */
import {
  $, esc, icon, imgHtml, posterCard, emptyState, toast, sheet, haptic,
  fmtTime, fmtAgo, watchHref, seriesHref, hueOf, confirmDialog
} from '../core.js';
import { state, libraryList, libEntry, updateLibrary, removeFromLibrary, titleOf, STATUSES, lastWatched, setSetting, save } from '../store.js';

const TABS = [
  { id: 'ALL', label: 'All' },
  { id: 'CURRENT', label: 'Watching' },
  { id: 'PLANNING', label: 'Planning' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'PAUSED', label: 'On hold' },
  { id: 'DROPPED', label: 'Dropped' },
  { id: 'REPEATING', label: 'Rewatching' }
];

export function mount(view) {
  let filt = 'ALL';
  let term = '';

  function counts() {
    const c = {};
    Object.values(state.library).forEach(e => { c[e.status] = (c[e.status] || 0) + 1; });
    c.ALL = Object.keys(state.library).length;
    return c;
  }

  function pctOf(entry) {
    const total = entry.totalEpisodes || entry.series?.episodes || 0;
    if (!total) return undefined;
    return Math.min(100, ((entry.progress || 0) / total) * 100);
  }

  function visible() {
    let list = libraryList(filt);
    if (term) {
      const t = term.toLowerCase();
      list = list.filter(e => titleOf(e.series).toLowerCase().includes(t) || String(e.series?.year || '').includes(t));
    }
    return list;
  }

  function gridCards(list) {
    return `<div class="grid">${list.map(e => {
      const pct = pctOf(e);
      const total = e.totalEpisodes || e.series?.episodes || 0;
      const epLabel = total ? `${e.progress || 0}/${total}` : (e.progress ? `${e.progress}` : '');
      return posterCard(e.series, {
        progressPct: pct,
        epLabel,
        badge: e.status === 'COMPLETED' ? 'Done' : e.status === 'PLANNING' ? 'Plan' : e.status === 'DROPPED' ? 'Dropped' : e.status === 'PAUSED' ? 'Hold' : '',
        badgeClass: e.status === 'COMPLETED' ? 'good' : e.status === 'DROPPED' ? 'warn' : 'accent',
        sub: `${total ? total + ' eps · ' : ''}${fmtAgo(e.updatedAt)}`
      });
    }).join('')}</div>`;
  }

  function listRows(list) {
    return `<div class="list-view">${list.map(e => {
      const s = e.series;
      const total = e.totalEpisodes || s?.episodes || 0;
      const pct = pctOf(e) || 0;
      const last = lastWatched(s.key);
      return `<div class="lv-item" data-open="${esc(s.key)}" style="cursor:pointer">
        <div class="lv-img">${imgHtml(s.cover, titleOf(s), '', { hue: hueOf(s) })}</div>
        <div class="lv-body">
          <div class="lv-title">${esc(titleOf(s))}</div>
          <div class="lv-sub">${esc(STATUSES[e.status]?.label || e.status)} · ${e.progress || 0}${total ? '/' + total : ''} eps${last ? ' · ' + fmtTime(last.pos) : ''}</div>
          <div class="ep-progress mt8" style="margin-top:7px"><i style="width:${pct}%"></i></div>
        </div>
        <div class="lv-actions">
          <button class="iconbtn" data-play="${esc(s.key)}" style="width:36px;height:36px" aria-label="Play">${icon('play')}</button>
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  function render() {
    const c = counts();
    const list = visible();
    const hours = Math.round((state.stats.seconds || 0) / 360) / 10;

    view.innerHTML = `<div class="page">
      <header class="topbar">
        <div class="greet"><small>Your collection</small><b>Library</b></div>
        <button class="iconbtn" id="libSort" aria-label="Sort">${icon('filter')}</button>
        <button class="iconbtn" id="libView" aria-label="Toggle view">${icon(state.settings.libraryView === 'list' ? 'grid' : 'list')}</button>
      </header>

      <div class="lib-head">
        <div class="lib-stats">
          <div class="lib-stat"><b>${c.ALL || 0}</b><small>Titles</small></div>
          <div class="lib-stat"><b>${c.CURRENT || 0}</b><small>Watching</small></div>
          <div class="lib-stat"><b>${hours || 0}</b><small>Hours</small></div>
        </div>
      </div>

      <div class="status-tabs" id="statusTabs">
        ${TABS.map(t => `<button class="chip ${filt === t.id ? 'active' : ''}" data-status="${t.id}">${t.label}<span class="n">${c[t.id] || 0}</span></button>`).join('')}
      </div>

      <div class="lib-tools">
        <div class="search">
          ${icon('search')}
          <input id="libSearch" value="${esc(term)}" placeholder="Filter library…" enterkeyhint="search">
          ${term ? `<button class="clear on" id="libClear">${icon('x')}</button>` : ''}
        </div>
      </div>

      <div class="section" id="libBody"></div>
      <div style="height:22px"></div>
    </div>`;

    const body = $('#libBody', view);
    if (!list.length) {
      body.innerHTML = emptyState({
        iconName: 'library',
        title: term ? 'No matches' : (filt === 'ALL' ? 'Your library is empty' : 'Nothing here yet'),
        text: term ? 'No title in this tab matches that filter.'
          : 'Add anime from a details page and it will show up here, with progress, scores and a continue-watching shortcut.',
        action: `<a class="btn primary" href="#/browse">${icon('compass')} Find something</a>`
      });
    } else {
      body.innerHTML = state.settings.libraryView === 'list' ? listRows(list) : gridCards(list);
    }

    /* events */
    $('#statusTabs', view).addEventListener('click', e => {
      const b = e.target.closest('[data-status]');
      if (!b) return;
      filt = b.dataset.status;
      render();
    });
    const input = $('#libSearch', view);
    let t = 0;
    input?.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => { term = input.value.trim(); render(); const el = $('#libSearch', view); el?.focus(); el?.setSelectionRange(term.length, term.length); }, 220);
    });
    $('#libClear', view)?.addEventListener('click', () => { term = ''; render(); });
    $('#libView', view)?.addEventListener('click', () => {
      setSetting('libraryView', state.settings.libraryView === 'list' ? 'grid' : 'list');
      render();
    });
    $('#libSort', view)?.addEventListener('click', sortSheet);

    body.addEventListener('click', e => {
      const del = e.target.closest('[data-remove]');
      if (del) { removeEntry(del.dataset.remove); return; }
      const play = e.target.closest('[data-play]');
      if (play) {
        const entry = libEntry(play.dataset.play);
        const last = lastWatched(play.dataset.play);
        if (last && last.series) location.hash = watchHref(last.series, last.epKey).slice(1);
        else if (entry) location.hash = '#/a/' + encodeURIComponent(entry.key);
        return;
      }
      const item = e.target.closest('[data-open]');
      if (item) location.hash = '#/a/' + encodeURIComponent(item.dataset.open);
    });
  }

  async function removeEntry(key) {
    const entry = libEntry(key);
    if (!entry) return;
    if (await confirmDialog('Remove from library?', `“${titleOf(entry.series)}” will be removed. Your watch history is kept.`, 'Remove', true)) {
      removeFromLibrary(key);
      toast('Removed', 'trash');
      render();
    }
  }

  function sortSheet() {
    const opts = [
      { id: 'recent', label: 'Recently updated', icon: 'clock' },
      { id: 'title', label: 'Title A–Z', icon: 'list' },
      { id: 'score', label: 'My score', icon: 'star' },
      { id: 'progress', label: 'Progress', icon: 'tv' }
    ];
    const cur = state.settings.librarySort;
    sheet({
      title: 'Sort library',
      body: `<div class="sheet-list">${opts.map(o => `<button class="sheet-item ${cur === o.id ? 'active' : ''}" data-sort="${o.id}">
        ${icon(o.icon)}<span class="t">${o.label}</span>${cur === o.id ? `<span class="check">${icon('check')}</span>` : ''}
      </button>`).join('')}</div>`,
      onMount(panel, close) {
        panel.addEventListener('click', e => {
          const b = e.target.closest('[data-sort]');
          if (!b) return;
          setSetting('librarySort', b.dataset.sort);
          close();
          render();
        });
      }
    });
  }

  render();
  return () => {};
}
