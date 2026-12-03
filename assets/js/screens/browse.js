/* Yozora — Discover / Browse */
import {
  $, $$, esc, icon, posterCard, skeletonGrid, emptyState, toast,
  debounce, sheet, confirmDialog, haptic, seriesHref
} from '../core.js';
import { state, rememberSearch } from '../store.js';
import { searchAnime, genreList } from '../api.js';
import { enabledSources, getSource, toSeries, searchAllSources, sourceEnabled, toggleSource, BUILTINS } from '../sources.js';

const SORTS = [
  { id: 'TRENDING_DESC', label: 'Trending', icon: 'flame' },
  { id: 'POPULARITY_DESC', label: 'Popular', icon: 'heart' },
  { id: 'SCORE_DESC', label: 'Top rated', icon: 'star' },
  { id: 'START_DATE_DESC', label: 'Newest', icon: 'calendar' }
];

const YEARS = (() => {
  const now = new Date().getFullYear();
  const out = [];
  for (let y = now; y >= 1960; y -= 1) out.push(y);
  return out;
})();

function gridOf(list, opts = {}) {
  return list.map(s => posterCard(s, s.extra?.externalUrl
    ? { ...opts, href: s.extra.externalUrl, badge: 'External' }
    : opts)).join('');
}

export async function mount(view, params = {}) {
  let alive = true;
  let source = params.src ? getSource(params.src) : null;
  let q = params.q || '';
  let sort = params.sort || (q ? 'SEARCH_MATCH' : 'TRENDING_DESC');
  let genres = params.genre ? [params.genre] : [];
  let year = params.year || '';
  let page = 1;
  let sourcePage = 1;
  let hasNext = true;
  let loading = false;
  let searchSeq = 0;

  view.innerHTML = `<div class="page">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">${logoMini()}</span>
        <span class="brand-name">DISCOVER</span>
      </div>
      <button class="iconbtn" id="sourceBtn" aria-label="Sources">${icon('grid')}</button>
      <button class="iconbtn" id="filterBtn" aria-label="Filters">${icon('filter')}</button>
    </header>

    <div class="search-wrap">
      <div class="search">
        ${icon('search')}
        <input id="q" type="search" placeholder="${source ? 'Search ' + esc(source.name) : 'Search anime, or a source…'}" value="${esc(q)}" autocomplete="off" enterkeyhint="search" spellcheck="false">
        <button class="clear ${q ? 'on' : ''}" id="clearQ" aria-label="Clear">${icon('x')}</button>
      </div>
    </div>

    <div id="sourceHeader"></div>

    <div class="filters" id="sortChips"></div>
    <div class="section" id="results"></div>
    <div id="moreWrap"></div>
  </div>`;

  const qInput = $('#q', view);
  const results = $('#results', view);
  const sourceHeader = $('#sourceHeader', view);

  function syncChips() {
    if (source) {
      $('#sortChips', view).innerHTML = `<button class="chip active" data-switch-source>${esc(source.icon || '🧩')} ${esc(source.name)}</button>` +
        `<button class="chip" data-switch-source>${icon('refresh')} Switch source</button>`;
      return;
    }
    $('#sortChips', view).innerHTML = SORTS.map(s =>
      `<button class="chip ${sort === s.id ? 'active' : ''}" data-sort="${s.id}">${icon(s.icon)} ${s.label}</button>`
    ).join('') + (genres.length ? `<button class="chip active" data-clear-genres>${icon('x')} ${esc(genres.join(', '))}</button>` : '') +
      (year ? `<button class="chip active" data-clear-year>${year} ${icon('x')}</button>` : '');
  }

  function renderSourceHeader() {
    if (!source) { sourceHeader.innerHTML = ''; return; }
    sourceHeader.innerHTML = `<div class="section" style="padding-top:4px">
      <div class="dl-storage" style="display:flex;gap:12px;align-items:center">
        <div class="ext-ico" style="width:46px;height:46px;font-size:22px">${esc(source.icon || '🧩')}</div>
        <div style="flex:1;min-width:0">
          <div class="h3">${esc(source.name)}</div>
          <div class="sub" style="font-size:11px;margin-top:2px">${esc(source.description || '')}</div>
        </div>
        <a class="btn sm" href="#/browse">${icon('x')} All</a>
      </div>
    </div>`;
  }

  function showSourcePicker() {
    const exts = (state.extensions || []).map(e => ({ id: e.id, name: e.name, icon: e.icon || '🧩', description: e.description, type: 'extension' }));
    const base = BUILTINS.filter(s => !s.bulk);
    const yt = BUILTINS.filter(s => s.youtube);
    const cols = BUILTINS.filter(s => s.metadataOnly && !s.youtube);
    const total = base.length + yt.length + cols.length + exts.length;
    const body = `<div class="search" style="margin-bottom:10px">${icon('search')}<input id="srcQ" placeholder="Search ${total} sources…" autocomplete="off" spellcheck="false"></div>
      <div class="sheet-list" id="srcList" style="max-height:58vh;overflow:auto"></div>
      <div class="ext-note mt12">${yt.length} official YouTube playlists play in the embedded player. ${cols.length} AniList catalogues give artwork and official streaming links, not video.</div>`;
    const sh = sheet({ title: 'Browse a source', body, onMount(panel, close) {
      const listEl = $('#srcList', panel);
      const input = $('#srcQ', panel);
      function row(s, on) {
        const isYt = !!s.youtube;
        const isCol = !isYt && !!s.metadataOnly;
        return `<button class="sheet-item ${on ? 'active' : ''}" data-src="${esc(s.id)}" data-name="${esc(String(s.name || '').toLowerCase())}">
          <span style="font-size:18px;width:20px;text-align:center">${esc(s.icon || '🧩')}</span>
          <span class="t">${esc(s.name)}<small>${esc(s.description || (s.type === 'extension' ? 'Community extension' : 'Bundled source'))}</small></span>
          ${isYt ? '<span class="badge good" style="height:18px">Playable</span>' : ''}
          ${isCol ? '<span class="badge" style="height:18px">Official links</span>' : ''}
          ${on ? `<span class="check">${icon('check')}</span>` : ''}
        </button>`;
      }
      function draw() {
        const q = input.value.trim().toLowerCase();
        const match = s => !q || String(s.name || '').toLowerCase().includes(q) || String(s.description || '').toLowerCase().includes(q);
        const shownYt = q ? yt.filter(match) : yt.slice(0, 12);
        const shownCols = q ? cols.filter(match) : cols.slice(0, 20);
        const shownBase = base.filter(match);
        const shownExt = exts.filter(match);
        const empty = !shownBase.length && !shownYt.length && !shownCols.length && !shownExt.length;
        listEl.innerHTML = `
          <button class="sheet-item ${!source ? 'active' : ''}" data-src="">
            ${icon('sparkles')}<span class="t">AniList metadata<small>Track, discover and get airing info</small></span>
            ${!source ? `<span class="check">${icon('check')}</span>` : ''}
          </button>
          ${shownBase.length ? `<div class="row-sub" style="padding:10px 4px 4px">Built-in catalogues</div>${shownBase.map(s => row(s, source?.id === s.id)).join('')}` : ''}
          ${shownYt.length ? `<div class="row-sub" style="padding:10px 4px 4px">Official YouTube anime · ${yt.length}</div>${shownYt.map(s => row(s, source?.id === s.id)).join('')}` : ''}
          ${!q && yt.length > shownYt.length ? `<div class="ext-note" style="margin:4px 4px 8px">Showing ${shownYt.length} of ${yt.length}. Type above to search every playlist.</div>` : ''}
          ${shownCols.length ? `<div class="row-sub" style="padding:10px 4px 4px">AniList catalogues · ${cols.length}</div>${shownCols.map(s => row(s, source?.id === s.id)).join('')}` : ''}
          ${!q && cols.length > shownCols.length ? `<div class="ext-note" style="margin:4px 4px 8px">Showing ${shownCols.length} of ${cols.length}. Type above to search every catalogue.</div>` : ''}
          ${shownExt.length ? `<div class="row-sub" style="padding:10px 4px 4px">Your extensions</div>${shownExt.map(s => row(s, false)).join('')}` : ''}
          ${empty ? '<div class="ext-note">No source matches that search.</div>' : ''}`;
      }
      draw();
      input.addEventListener('input', draw);
      panel.addEventListener('click', e => {
        const b = e.target.closest('[data-src]');
        if (!b) return;
        close();
        const id = b.dataset.src;
        location.hash = id ? '#/browse?src=' + encodeURIComponent(id) : '#/browse';
      });
    } });
    return sh;
  }

  function showFilters() {
    let selGenres = [...genres];
    let selYear = year;
    const body = `<div>
      <div class="gh" style="font-size:10px;letter-spacing:.12em;color:var(--dim);font-weight:650;text-transform:uppercase;padding:0 2px 8px">Sort</div>
      <div class="filters" style="padding:0 0 14px">${SORTS.map(s => `<button class="chip ${sort === s.id ? 'active' : ''}" data-fsort="${s.id}">${s.label}</button>`).join('')}</div>
      <div class="gh" style="font-size:10px;letter-spacing:.12em;color:var(--dim);font-weight:650;text-transform:uppercase;padding:0 2px 8px">Genres</div>
      <div class="filters" style="padding:0 0 14px">${genreList().map(g => `<button class="chip ${selGenres.includes(g) ? 'active' : ''}" data-fgenre="${esc(g)}">${esc(g)}</button>`).join('')}</div>
      <div class="gh" style="font-size:10px;letter-spacing:.12em;color:var(--dim);font-weight:650;text-transform:uppercase;padding:0 2px 8px">Year</div>
      <div class="hstack wrap" style="padding-bottom:16px">
        <button class="chip ${!selYear ? 'active' : ''}" data-fyear="">Any</button>
        ${YEARS.slice(0, 16).map(y => `<button class="chip ${String(selYear) === String(y) ? 'active' : ''}" data-fyear="${y}">${y}</button>`).join('')}
      </div>
      <div class="hstack">
        <button class="btn" data-freset style="flex:1">Reset</button>
        <button class="btn primary" data-fapply style="flex:1.6">Show results</button>
      </div>
    </div>`;
    sheet({ title: 'Filters', body, onMount(panel, close) {
      panel.addEventListener('click', e => {
        const g = e.target.closest('[data-fgenre]');
        const y = e.target.closest('[data-fyear]');
        const s = e.target.closest('[data-fsort]');
        if (g) { const v = g.dataset.fgenre; selGenres = selGenres.includes(v) ? selGenres.filter(x => x !== v) : [...selGenres, v]; g.classList.toggle('active'); }
        if (y) { selYear = y.dataset.fyear; $$('[data-fyear]', panel).forEach(b => b.classList.toggle('active', b === y)); }
        if (s) { sort = s.dataset.fsort; $$('[data-fsort]', panel).forEach(b => b.classList.toggle('active', b === s)); }
        if (e.target.closest('[data-freset]')) { selGenres = []; selYear = ''; sort = 'TRENDING_DESC'; $$('[data-fgenre],[data-fsort]', panel).forEach(b => b.classList.remove('active')); $$('[data-fyear]', panel).forEach(b => b.classList.toggle('active', b.dataset.fyear === '')); }
        if (e.target.closest('[data-fapply]')) {
          genres = selGenres; year = selYear;
          close(); syncChips(); runSearch(true);
        }
      });
    } });
  }

  async function runSearch(reset = true) {
    if (!alive) return;
    const my = ++searchSeq;
    if (reset) { page = 1; sourcePage = 1; hasNext = true; view.querySelector('#otherSources')?.remove(); }
    if (source) return runSource(reset, my);
    if (reset) {
      results.innerHTML = `<div class="grid">${skeletonGrid(12)}</div>`;
      $('#moreWrap', view).innerHTML = '';
    }
    loading = true;
    try {
      const apiSort = sort === 'SEARCH_MATCH' ? (q ? 'SEARCH_MATCH' : 'TRENDING_DESC') : sort;
      const r = await searchAnime({ q, page, perPage: 24, genres, year, sort: apiSort });
      if (!alive || my !== searchSeq) return;
      hasNext = !!r.pageInfo?.hasNextPage;
      const grid = reset ? `<div class="grid" id="grid">${gridOf(r.list)}</div>` : null;
      if (reset) results.innerHTML = grid || '';
      else $('#grid', view)?.insertAdjacentHTML('beforeend', gridOf(r.list));
      if (!r.list.length) {
        results.innerHTML = emptyState({
          iconName: 'search', title: 'No matches',
          text: 'Try a different title, or loosen a filter. AniList sometimes indexes a show under its romaji name.',
          action: `<button class="btn primary" data-clear-filters>Clear filters</button>`
        });
      }
      renderMore();
      rememberSearch(q);
    } catch (err) {
      if (!alive || my !== searchSeq) return;
      results.innerHTML = emptyState({
        iconName: 'wifi', title: 'Could not reach AniList',
        text: String(err.message || err) + ' — check your connection and try again.',
        action: `<button class="btn primary" data-retry>Retry</button>`
      });
    } finally { if (my === searchSeq) loading = false; }
  }

  async function runSource(reset, my) {
    if (!source) return;
    loading = true;
    if (reset) {
      results.innerHTML = `<div class="grid">${skeletonGrid(12)}</div>`;
      $('#moreWrap', view).innerHTML = '';
    }
    try {
      const list = q
        ? (await source.search(q, sourcePage) || []).map(r => toSeries(source, r))
        : (await source.home()).rows.flatMap(r => (r.items || []).map(it => toSeries(source, it)));
      if (!alive || my !== searchSeq) return;
      if (reset) results.innerHTML = `<div class="grid" id="grid">${gridOf(list)}</div>`;
      else $('#grid', view)?.insertAdjacentHTML('beforeend', gridOf(list));
      hasNext = false;
      if (!list.length) {
        results.innerHTML = emptyState({
          iconName: 'compass', title: 'Nothing in this source',
          text: q ? `No results for “${q}” in ${source.name}. Try another source or search AniList.` : 'This source returned no titles.',
          action: `<button class="btn primary" data-switch-source>Switch source</button>`
        });
      }
      renderMore();
      if (q) rememberSearch(q);
      // Multi-source enrichment: show matches from other sources below.
      if (q && q.length >= 2) loadOtherSources(q, my);
    } catch (err) {
      if (!alive || my !== searchSeq) return;
      results.innerHTML = emptyState({
        iconName: 'warning', title: source.name + ' did not respond',
        text: String(err.message || err),
        action: `<button class="btn primary" data-retry>Retry</button>`
      });
    } finally { if (my === searchSeq) loading = false; }
  }

  async function loadOtherSources(term, my) {
    view.querySelector('#otherSources')?.remove();
    const wrap = document.createElement('div');
    wrap.id = 'otherSources';
    wrap.className = 'section mt24';
    wrap.style.paddingTop = '20px';
    wrap.innerHTML = `<div class="section-head"><div class="h2">Also available in${icon('sparkles')}</div></div><div class="grid">${skeletonGrid(4)}</div>`;
    results.after(wrap);
    const groups = await searchAllSources(term, 6);
    if (!alive || my !== searchSeq) { wrap.remove(); return; }
    const others = groups.filter(g => !source || g.source.id !== source.id);
    if (!others.length) { wrap.remove(); return; }
    wrap.innerHTML = `<div class="section-head"><div class="h2">Also available in${icon('sparkles')}</div></div>` +
      others.map(g => `<div class="mb12" style="margin-bottom:16px">
        <div class="row-sub" style="margin:0 0 8px;display:flex;align-items:center;gap:6px">
          <span>${esc(g.source.icon || '•')}</span> ${esc(g.source.name)}
        </div>
        <div class="grid">${gridOf(g.items)}</div>
      </div>`).join('');
  }

  function renderMore() {
    const wrap = $('#moreWrap', view);
    if (source || !hasNext) { wrap.innerHTML = ''; return; }
    wrap.innerHTML = `<div class="load-more"><button class="btn" id="loadMoreBtn">Load more</button></div>`;
    $('#loadMoreBtn', view)?.addEventListener('click', async () => {
      if (loading) return;
      page++;
      const before = page;
      await runSearch(false);
      if (page <= before && !hasNext) wrap.innerHTML = '';
    });
  }

  /* ------------------------------------------------------------ events */
  const doSearch = debounce(() => { if (q.trim().length === 1) return; runSearch(true); }, 420);
  qInput.addEventListener('input', () => {
    q = qInput.value;
    $('#clearQ', view).classList.toggle('on', !!q);
    doSearch();
  });
  qInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); qInput.blur(); doSearch(); }
  });
  $('#clearQ', view).addEventListener('click', () => {
    q = ''; qInput.value = ''; $('#clearQ', view).classList.remove('on');
    runSearch(true); qInput.focus();
  });
  $('#filterBtn', view).addEventListener('click', () => source ? showSourcePicker() : showFilters());
  $('#sourceBtn', view).addEventListener('click', showSourcePicker);

  view.addEventListener('click', e => {
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      sort = sortBtn.dataset.sort;
      syncChips();
      runSearch(true);
      return;
    }
    if (e.target.closest('[data-clear-genres]')) { genres = []; syncChips(); runSearch(true); return; }
    if (e.target.closest('[data-clear-year]')) { year = ''; syncChips(); runSearch(true); return; }
    if (e.target.closest('[data-retry]')) { runSearch(true); return; }
    if (e.target.closest('[data-clear-filters]')) { genres = []; year = ''; sort = 'TRENDING_DESC'; syncChips(); runSearch(true); return; }
    if (e.target.closest('[data-switch-source]')) { showSourcePicker(); return; }
  });

  renderSourceHeader();
  syncChips();
  if (source && !sourceEnabled(source.id)) toast('This source is disabled in settings');
  runSearch(true);

  return () => { alive = false; };
}

function logoMini() {
  return `<svg viewBox="0 0 48 48" aria-hidden="true" style="width:100%;height:100%">
    <defs><mask id="browse-mask"><rect width="48" height="48" fill="#fff"/><circle cx="37" cy="17" r="19" fill="#000"/></mask></defs>
    <circle cx="24" cy="24" r="17" fill="url(#logo-grad)" mask="url(#browse-mask)"/>
    <path d="M19 17.5v13L30.5 24Z" fill="#fff" opacity=".95"/>
  </svg>`;
}
