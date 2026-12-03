/* Yozora — title details */
import {
  $, $$, esc, icon, imgHtml, posterCard, emptyState, toast, sheet,
  confirmDialog, fmtDur, fmtTime, fmtAgo, hueOf, watchHref, seriesHref,
  openExternal, shareText, haptic, skeletonGrid, debounce
} from '../core.js';
import {
  state, libEntry, addToLibrary, removeFromLibrary, updateLibrary,
  lastWatched, titleOf, STATUSES, on
} from '../store.js';
import { getSeries, getEpisodes, getStreams, getSource, allSources, enabledSources, searchAllSources, searchTorrents, toSeries } from '../sources.js';
import { openPlayer } from '../player.js';
import { formatLabel, statusLabel, seasonLabel, saveEntry } from '../api.js';

const REL_LABEL = {
  ADAPTATION: 'Adaptation', PREQUEL: 'Prequel', SEQUEL: 'Sequel', PARENT: 'Parent',
  SIDE_STORY: 'Side story', CHARACTER: 'Character', SUMMARY: 'Summary', ALTERNATIVE: 'Alternative',
  SPIN_OFF: 'Spin-off', OTHER: 'Related', SOURCE: 'Source', COMPILATION: 'Compilation', CONTAINS: 'Contains'
};

export async function mount(view, params = {}) {
  let alive = true;
  const key = params.key;
  if (!key) { location.hash = '#/browse'; return; }

  view.innerHTML = `<div class="page">
    <header class="topbar">
      <button class="iconbtn" data-back aria-label="Back">${icon('arrow-left')}</button>
      <div style="flex:1"></div>
      <button class="iconbtn" data-share aria-label="Share">${icon('share')}</button>
    </header>
    <div class="detail-hero">
      <div class="detail-banner"><div class="blur"></div><div class="skeleton" style="width:100%;height:100%"></div></div>
      <div class="detail-main">
        <div class="detail-poster"><div class="skeleton" style="width:100%;height:100%"></div></div>
        <div class="detail-head"><div class="skeleton" style="height:24px;width:80%"></div><div class="skeleton mt8" style="height:12px;width:50%"></div></div>
      </div>
    </div>
    <div class="detail-body"><div class="skeleton" style="height:14px;margin-top:18px"></div><div class="skeleton mt8" style="height:14px;width:90%"></div><div class="skeleton mt8" style="height:14px;width:70%"></div></div>
  </div>`;

  const back = () => history.length > 1 ? history.back() : (location.hash = '#/home');
  view.querySelector('[data-back]').addEventListener('click', back);
  view.querySelector('[data-share]').addEventListener('click', () => {
    if (seriesRef) shareText(seriesRef.title, `${seriesRef.title}${seriesRef.year ? ' (' + seriesRef.year + ')' : ''} — found on Yozora`);
    else shareText('Yozora', 'Watching on Yozora');
  });

  let seriesRef = null;
  let detail = null;
  let episodes = [];
  let totalEpisodes = 0;
  let cleanups = [];

  try {
    const series = await getSeries(key);
    if (!alive) return;
    seriesRef = series;
    detail = series.detail || null;

    if (series.sourceId !== 'anilist' && !series.metadataOnly) {
      episodes = await getEpisodes(series).catch(() => []);
      if (!alive) return;
    }
    render(series);
  } catch (err) {
    if (!alive) return;
    view.innerHTML = `<div class="page">
      <header class="topbar"><button class="iconbtn" data-back>${icon('arrow-left')}</button><div style="flex:1"></div></header>
      ${emptyState({ iconName: 'warning', title: 'Could not load this title', text: String(err.message || err), action: `<button class="btn primary" data-retry>Try again</button>` })}
    </div>`;
    view.querySelector('[data-back]').addEventListener('click', back);
    view.querySelector('[data-retry]').addEventListener('click', () => mount(view, params));
    return;
  }

  /* ---------------------------------------------------------------- render */
  function render(series) {
    const s = series;
    const title = titleOf(s);
    const alt = [s.native, s.english, s.title].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i && v !== title).slice(0, 2).join(' · ');
    const bg = s.banner || s.cover;
    const isAniList = s.sourceId === 'anilist' || s.metadataOnly;
    const entry = libEntry(s.key);
    const last = lastWatched(s.key);
    const nextEp = pickNextEpisode(s, entry, last);
    const total = s.episodes || episodes.length || 0;
    totalEpisodes = total;
    const meta = [
      s.score ? `<span class="m">${icon('star')} ${Math.round(s.score)}${isAniList ? '%' : ''}</span>` : '',
      s.format ? `<span class="m">${esc(formatLabel(s.format) || s.format)}</span>` : '',
      s.year ? `<span class="m">${s.year}</span>` : '',
      s.status ? `<span class="m">${esc(statusLabel(s.status) || s.status)}</span>` : '',
      total ? `<span class="m">${icon('tv')} ${total} ${total === 1 ? 'episode' : 'episodes'}</span>` : '',
      s.duration ? `<span class="m">${fmtDur(s.duration * 60)}</span>` : ''
    ].filter(Boolean).join('');

    const info = [
      ['Format', formatLabel(s.format) || s.format || '—'],
      ['Episodes', total || '—'],
      ['Duration', s.duration ? fmtDur(s.duration * 60) + ' / ep' : '—'],
      ['Status', statusLabel(s.status) || s.status || '—'],
      [isAniList ? 'Season' : 'Year', isAniList ? ([seasonLabel(s.season), s.year].filter(Boolean).join(' ') || '—') : (s.year || '—')],
      [isAniList ? 'Studio' : 'Source', isAniList ? ((s.detail?.studios?.nodes || []).map(x => x.name).join(', ') || '—') : (s.sourceName || '—')],
      ['Popularity', s.popularity ? s.popularity.toLocaleString() : (s.detail?.favourites ? s.detail.favourites.toLocaleString() + ' ♥' : '—')],
      [isAniList ? 'AniList' : 'Licence', isAniList ? (s.anilistId ? '#' + s.anilistId : '—') : (s.extra?.licence || 'Public domain')]
    ];

    view.innerHTML = `<div class="page">
      <div class="detail-hero">
        <div class="detail-banner">
          ${bg ? `<div class="blur" style="background-image:url('${esc(bg)}')"></div><img src="${esc(bg)}" alt="" onerror="this.style.opacity='0'">` : `<div class="blur" style="background:linear-gradient(140deg,#241336,#0a0a12)"></div>`}
          <div class="detail-top">
            <button class="iconbtn" data-back aria-label="Back">${icon('arrow-left')}</button>
            <div class="hstack" style="gap:7px">
              <button class="iconbtn" data-share aria-label="Share">${icon('share')}</button>
              <button class="iconbtn" data-more aria-label="More">${icon('more')}</button>
            </div>
          </div>
        </div>
        <div class="detail-main">
          <div class="detail-poster">${imgHtml(s.cover, title, '', { hue: hueOf(s) })}</div>
          <div class="detail-head">
            <h1 class="h1">${esc(title)}</h1>
            ${alt ? `<div class="alt">${esc(alt)}</div>` : ''}
            <div class="detail-meta">${meta}</div>
          </div>
        </div>
      </div>

      <div class="detail-body">
        <div class="detail-actions">
          <button class="btn primary" data-watch>${icon('play')} ${isAniList ? 'Find sources' : (last ? 'Resume' : 'Play')}</button>
          <button class="btn icon-only ${entry ? 'soft' : ''}" data-lib aria-label="Library">${icon(entry ? 'check' : 'plus')}</button>
          <button class="btn icon-only torrent-btn" data-torrents aria-label="Torrents">${icon('magnet')}</button>
          <button class="btn icon-only" data-download aria-label="Download">${icon('download')}</button>
        </div>
        ${entry ? `<div class="hstack mt8" style="flex-wrap:wrap">
          <span class="badge accent">${esc(STATUSES[entry.status]?.label || entry.status)}</span>
          ${entry.progress ? `<span class="badge">${entry.progress}${total ? ' / ' + total : ''} watched</span>` : ''}
          ${entry.score ? `<span class="badge star">${icon('star')} ${entry.score}</span>` : ''}
          <span class="dim" style="font-size:11px">Updated ${fmtAgo(entry.updatedAt)}</span>
        </div>` : ''}

        ${(s.genres || []).length ? `<div class="genres">${s.genres.map(g => `<span class="genre">${esc(g)}</span>`).join('')}</div>` : ''}
        ${s.description ? `<p class="desc clamp" id="desc">${esc(s.description)}</p><button class="desc-more" id="descMore">Read more</button>` : ''}

        <div class="info-grid">
          ${info.map(([k, v]) => `<div class="info-cell"><small>${esc(k)}</small><b>${esc(String(v))}</b></div>`).join('')}
        </div>

        ${isAniList ? `<div class="notice mt16" style="padding:12px 14px;border-radius:13px;background:color-mix(in srgb,var(--accent) 7%,var(--surface));border:1px solid var(--line);font-size:11.5px;line-height:1.55;color:var(--muted)">
          <b style="color:var(--text)">${icon('info')} Metadata title.</b> AniList gives us artwork, airing data and tracking — not video. Tap <b>Find sources</b> to search your installed sources for a stream.
        </div>` : ''}

        <div class="tabs" id="tabs">
          ${!isAniList ? `<button class="tab active" data-tab="episodes">Episodes <span class="n">${episodes.length}</span></button>` : `<button class="tab" data-tab="episodes">Sources</button>`}
          <button class="tab ${isAniList ? 'active' : ''}" data-tab="overview">Overview</button>
          ${isAniList ? `<button class="tab" data-tab="characters">Characters</button>
          <button class="tab" data-tab="relations">Related</button>
          <button class="tab" data-tab="similar">Similar</button>` : `<button class="tab" data-tab="details">Details</button>`}
        </div>

        <div class="tab-panel" data-panel="episodes">${isAniList ? anilistSourcePanel(s) : episodePanel(s)}</div>
        <div class="tab-panel ${isAniList ? '' : 'hidden'}" data-panel="overview">${overviewPanel(s)}</div>
        ${isAniList ? `
          <div class="tab-panel hidden" data-panel="characters">${charactersPanel(detail)}</div>
          <div class="tab-panel hidden" data-panel="relations">${relationsPanel(detail)}</div>
          <div class="tab-panel hidden" data-panel="similar">${similarPanel(detail)}</div>
        ` : `<div class="tab-panel hidden" data-panel="details">${sourceDetailsPanel(s)}</div>`}
      </div>
    </div>`;

    /* ---------------------------------------------------------- events */
    view.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', back));
    view.querySelector('[data-share]')?.addEventListener('click', () => shareText(s.title, `${title}${s.year ? ' (' + s.year + ')' : ''} — on Yozora`));
    view.querySelector('[data-more]')?.addEventListener('click', moreSheet);
    view.querySelector('[data-watch]')?.addEventListener('click', () => {
      if (isAniList) findSources(s);
      else playSeries(s, nextEp);
    });
    view.querySelector('[data-lib]')?.addEventListener('click', libSheet);
    view.querySelector('[data-torrents]')?.addEventListener('click', () => torrentAction(s));
    view.querySelector('[data-download]')?.addEventListener('click', () => downloadSheet(s));

    const desc = view.querySelector('#desc');
    const descMore = view.querySelector('#descMore');
    descMore?.addEventListener('click', () => {
      const clamped = desc.classList.toggle('clamp');
      descMore.textContent = clamped ? 'Read more' : 'Show less';
    });

    view.querySelectorAll('[data-tab]').forEach(t => t.addEventListener('click', () => {
      view.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === t));
      view.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== t.dataset.tab));
    }));

    // episode interactions
    view.querySelectorAll('[data-ep]').forEach(row => {
      row.addEventListener('click', e => {
        if (e.target.closest('[data-ep-dl]')) {
          const i = Number(row.dataset.ep);
          if (s.sourceId === 'torrents') torrentSheet(s, i);
          else downloadEpisode(s, i);
          return;
        }
        const i = Number(row.dataset.ep);
        location.hash = watchHref(s, episodes[i].key).slice(1);
      });
    });
    view.querySelectorAll('[data-play-ep]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const i = Number(btn.dataset.playEp);
        location.hash = watchHref(s, episodes[i].key).slice(1);
      });
    });
    view.querySelectorAll('[data-findsrc]').forEach(btn => btn.addEventListener('click', () => findSources(s)));
    view.querySelectorAll('[data-torrents-panel]').forEach(btn => btn.addEventListener('click', () => torrentAction(s)));
    view.querySelectorAll('[data-source-try]').forEach(btn => btn.addEventListener('click', () => {
      const id = btn.dataset.sourceTry;
      location.hash = '#/browse?src=' + encodeURIComponent(id);
    }));
    view.querySelectorAll('[data-rel]').forEach(el => el.addEventListener('click', () => { location.hash = el.dataset.rel.slice(1); }));

    // refresh when library changes elsewhere
    cleanups.push(on('library', () => { if (alive) { /* lightweight badge refresh */ } }));
  }

  /* ---------------------------------------------------------------- panels */
  function episodePanel(s) {
    if (!episodes.length) {
      return emptyState({
        iconName: 'film', title: 'No episodes listed',
        text: 'This source did not return any playable episodes. The item may be a placeholder or temporarily unavailable.',
        action: `<button class="btn primary" data-findsrc>Try another source</button>`
      });
    }
    const entry = libEntry(s.key);
    return `<div class="ep-list">
      ${episodes.map((e, i) => {
        const h = state.history[s.key + '||' + e.key];
        const pct = h && h.dur ? Math.min(100, (h.pos / h.dur) * 100) : 0;
        const watched = h && h.dur ? h.pos / h.dur > 0.9 : false;
        return `<div class="ep" data-ep="${i}">
          <div class="ep-thumb">
            ${e.thumb ? `<img src="${esc(e.thumb)}" alt="" loading="lazy" onerror="this.style.display='none'">` : `<div class="ph">${icon('film')}</div>`}
            ${e.duration ? `<span class="dur">${fmtTime(e.duration)}</span>` : ''}
          </div>
          <div class="ep-body">
            <div class="ep-title">${esc(e.title)}</div>
            <div class="ep-sub">
              <span>${e.number ? 'EP ' + e.number : 'Episode ' + (i + 1)}</span>
              ${e.extra?.size ? `<span>· ${Math.round(e.extra.size / 1048576)} MB</span>` : ''}
              ${watched ? `<span class="badge good" style="height:18px">Watched</span>` : (h ? `<span>· ${fmtTime(h.pos)}</span>` : '')}
            </div>
            ${pct ? `<div class="ep-progress"><i style="width:${pct}%"></i></div>` : ''}
          </div>
          <button class="ep-play" data-play-ep="${i}" aria-label="Play">${icon('play')}</button>
          ${s.youtube || e.extra?.youtube ? '' : `<button class="p-icon" data-ep-dl="${i}" aria-label="Download" style="width:32px;height:32px;border-radius:9px;background:var(--surface-2);color:var(--text)">${icon('download')}</button>`}
        </div>`;
      }).join('')}
    </div>`;
  }

  function anilistSourcePanel(s) {
    const streams = s.detail?.streamingEpisodes || [];
    const groups = new Map();
    streams.forEach(e => {
      if (!groups.has(e.site)) groups.set(e.site, []);
      groups.get(e.site).push(e);
    });
    return `<div>
      <div class="hstack" style="justify-content:space-between;margin-bottom:10px;gap:8px;flex-wrap:wrap">
        <div class="sub">Search your sources for this title</div>
        <div class="hstack" style="gap:8px">
          <button class="btn sm soft torrent-btn" data-torrents-panel>${icon('magnet')} Torrents</button>
          <button class="btn sm soft" data-findsrc>${icon('search')} Find sources</button>
        </div>
      </div>
      ${groups.size ? `<div class="section-head mt12"><div class="h3">Official streams</div></div>
        ${[...groups.entries()].map(([site, eps]) => `<a class="source-row" href="${esc(eps[0].url)}" target="_blank" rel="noopener" data-ext>
          <span class="source-ico">${icon('external')}</span>
          <span class="sr-body"><span class="sr-title">${esc(site)}</span><span class="sr-sub">${eps.length} episode${eps.length === 1 ? '' : 's'} listed on AniList</span></span>
          <span class="sr-go">${icon('chevron-right')}</span>
        </a>`).join('')}` : ''}
      <div class="section-head mt24"><div class="h3">Bundled sources</div><span class="dim" style="font-size:11px">tap to browse</span></div>
      ${enabledSources().filter(x => x.id !== 'anilist' && !x.bulk).map(src => `<button class="source-row" data-source-try="${esc(src.id)}">
        <span class="source-ico">${esc(src.icon || '🧩')}</span>
        <span class="sr-body"><span class="sr-title">${esc(src.name)}</span><span class="sr-sub">${esc((src.description || '').slice(0, 90))}</span></span>
        <span class="sr-go">${icon('chevron-right')}</span>
      </button>`).join('')}
      <button class="source-row" data-findsrc>
        <span class="source-ico">▶️</span>
        <span class="sr-body"><span class="sr-title">Official anime on YouTube</span><span class="sr-sub">Search ${enabledSources().filter(x => x.youtube).length} official channel playlists</span></span>
        <span class="sr-go">${icon('chevron-right')}</span>
      </button>
      <div class="ext-note mt16">Yozora doesn't bundle pirate scrapers. Built-in sources are public-domain, Creative-Commons or official YouTube catalogues; you can add your own sandboxed extension.</div>
    </div>`;
  }

  function overviewPanel(s) {
    const tags = s.detail?.tags || [];
    const staff = s.detail?.staff?.edges || [];
    const trailer = s.trailer;
    return `<div>
      ${s.description ? `<p class="desc" style="margin-top:0">${esc(s.description)}</p>` : '<p class="sub">No synopsis available.</p>'}
      ${trailer ? `<button class="btn mt12" data-trailer>${icon('play')} Watch trailer</button>` : ''}
      ${tags.length ? `<div class="section-head mt24"><div class="h3">Tags</div></div>
        <div class="genres">${tags.filter(t => !t.isMediaSpoiler).slice(0, 16).map(t => `<span class="genre">${esc(t.name)}${t.rank ? ` <span class="dim">${t.rank}%</span>` : ''}</span>`).join('')}</div>` : ''}
      ${staff.length ? `<div class="section-head mt24"><div class="h3">Staff</div></div>
        <div class="list-view">${staff.map(e => `<div class="lv-item" style="padding:8px">
          <div class="lv-img" style="width:42px;height:42px;border-radius:50%">${imgHtml(e.node?.image?.large, e.node?.name?.full, '', { hue: 280 })}</div>
          <div class="lv-body"><div class="lv-title" style="font-size:12px">${esc(e.node?.name?.full || '')}</div><div class="lv-sub">${esc(e.role || '')}</div></div>
        </div>`).join('')}</div>` : ''}
      ${s.siteUrl ? `<button class="btn block ghost mt24" data-anilist>${icon('external')} Open on AniList</button>` : ''}
    </div>`;
  }

  function charactersPanel(d) {
    const edges = d?.characters?.edges || [];
    if (!edges.length) return emptyState({ iconName: 'user', title: 'No character data', text: 'AniList has no cast listed for this title.' });
    return `<div class="char-grid">${edges.map(e => {
      const c = e.node;
      const va = e.voiceActors?.[0];
      return `<div class="char">
        ${imgHtml(c?.image?.large, c?.name?.full, '', { hue: hueOf(c?.name?.full || '') })}
        <div class="c-body"><b>${esc(c?.name?.full || '')}</b><small>${esc(e.role || '')}${va ? ' · ' + esc(va.name?.full || '') : ''}</small></div>
      </div>`;
    }).join('')}</div>`;
  }

  function relationsPanel(d) {
    const edges = (d?.relations?.edges || []).filter(e => e.node?.type === 'ANIME' || e.node?.type === 'MANGA');
    if (!edges.length) return emptyState({ iconName: 'link', title: 'No related titles', text: 'AniList has no relations for this title.' });
    return `<div class="relation-row">${edges.map(e => {
      const n = e.node;
      const t = titleOf({ title: n.title?.romaji, english: n.title?.english });
      const isAnime = n.type === 'ANIME';
      const href = isAnime ? '#/a/anilist:' + n.id : '#/a/anilist:' + n.id;
      return `<div class="rel" ${isAnime ? `data-rel="${href}"` : ''} style="cursor:pointer">
        <div class="ri">${n.coverImage?.large ? `<img src="${esc(n.coverImage.large)}" alt="" loading="lazy">` : ''}</div>
        <b>${esc(t)}</b><small>${esc(REL_LABEL[e.relationType] || e.relationType || '')}</small>
      </div>`;
    }).join('')}</div>`;
  }

  function similarPanel(d) {
    const recs = (d?.recommendations?.nodes || [])
      .map(n => n.mediaRecommendation).filter(Boolean)
      .map(m => ({
        key: 'anilist:' + m.id, sourceId: 'anilist', sid: String(m.id),
        title: m.title?.romaji || m.title?.english || '',
        english: m.title?.english || '',
        cover: m.coverImage?.large || '',
        score: m.averageScore || 0, format: m.format || ''
      }));
    if (!recs.length) return emptyState({ iconName: 'sparkles', title: 'No recommendations', text: 'Nothing similar listed yet.' });
    return `<div class="grid">${recs.map(r => posterCard(r)).join('')}</div>`;
  }

  function sourceDetailsPanel(s) {
    const extra = Object.entries(s.extra || {}).filter(([, v]) => v);
    return `<div>
      <p class="desc" style="margin-top:0">${esc(s.description || 'No description supplied by this source.')}</p>
      ${extra.length ? `<div class="info-grid">${extra.map(([k, v]) => `<div class="info-cell"><small>${esc(k)}</small><b>${esc(String(v))}</b></div>`).join('')}</div>` : ''}
      ${s.extra?.archive ? `<button class="btn block ghost mt16" data-archive>${icon('external')} View original on Internet Archive</button>` : ''}
      ${s.extra?.youtube && s.extra?.playlist ? `<a class="btn block ghost mt16" href="https://www.youtube.com/playlist?list=${encodeURIComponent(s.extra.playlist)}" data-ext>${icon('external')} Open this playlist on YouTube</a>` : ''}
      <div class="ext-note mt16">Source: <code>${esc(s.sourceName || s.sourceId)}</code>. ${s.youtube ? 'Episodes play through YouTube’s official embedded player, so region locks and ads follow the rights holder.' : 'Yozora streams directly from the catalogue and never re-hosts media.'}</div>
    </div>`;
  }

  /* ---------------------------------------------------------------- actions */
  function pickNextEpisode(s, entry, last) {
    if (!episodes.length) return 0;
    if (last) {
      const i = episodes.findIndex(e => e.key === last.epKey);
      if (i >= 0 && (!last.dur || last.pos / last.dur < 0.92)) return i;
      if (i >= 0 && i < episodes.length - 1) return i + 1;
    }
    if (entry?.progress) {
      const i = episodes.findIndex(e => e.number === entry.progress + 1);
      if (i >= 0) return i;
    }
    return 0;
  }

  function playSeries(s, index) {
    const e = episodes[index];
    if (!e) { toast('No episode to play'); return; }
    haptic(8);
    location.hash = watchHref(s, e.key).slice(1);
  }

  function libSheet() {
    const s = seriesRef;
    if (!s) return;
    const total = totalEpisodes;
    const line = libEntry(s.key);
    const body = `<div class="sheet-list">
      ${Object.entries(STATUSES).map(([k, v]) => `<button class="sheet-item ${line?.status === k ? 'active' : ''}" data-status="${k}">
        ${icon(k === 'COMPLETED' ? 'check-circle' : k === 'CURRENT' ? 'play' : k === 'PAUSED' ? 'pause' : k === 'DROPPED' ? 'x' : k === 'REPEATING' ? 'refresh' : 'calendar')}
        <span class="t">${v.label}</span>${line?.status === k ? `<span class="check">${icon('check')}</span>` : ''}
      </button>`).join('')}
    </div>
    ${line ? `<div class="divider"></div>
      <div class="sheet-list">
        <button class="sheet-item" data-edit-progress>${icon('edit')}<span class="t">Edit progress<small>${line.progress || 0}${total ? ' of ' + total : ''} episodes</small></span></button>
        <button class="sheet-item" data-edit-score>${icon('star')}<span class="t">Score<small>${line.score || 'Not rated'}</small></span></button>
        <button class="sheet-item danger" data-remove>${icon('trash')}<span class="t">Remove from library</span></button>
      </div>` : ''}`;
    sheet({ title: line ? 'Library entry' : 'Add to library', body, onMount(panel, close) {
      panel.addEventListener('click', async e => {
        const st = e.target.closest('[data-status]');
        if (st) {
          const status = st.dataset.status;
          if (line) updateLibrary(s.key, { status, totalEpisodes: total });
          else addToLibrary(s, status);
          toast('Saved · ' + STATUSES[status].label, 'check');
          close();
          syncAniList(status);
          setTimeout(() => reload(), 80);
          return;
        }
        if (e.target.closest('[data-edit-progress]')) {
          close();
          editProgress(line, total);
          return;
        }
        if (e.target.closest('[data-edit-score]')) {
          close();
          editScore(line);
          return;
        }
        if (e.target.closest('[data-remove]')) {
          close();
          if (await confirmDialog('Remove from library?', `“${titleOf(s)}” and its local progress will stay in history, but the library entry is deleted.`, 'Remove', true)) {
            removeFromLibrary(s.key);
            toast('Removed from library', 'trash');
            setTimeout(() => reload(), 80);
          }
        }
      });
    } });
  }

  function editProgress(line, total) {
    const body = `<div class="form-field">
      <label>Episodes watched${total ? ' (of ' + total + ')' : ''}</label>
      <input id="progInput" type="number" min="0" max="${total || 9999}" value="${line?.progress || 0}" style="font-size:20px;text-align:center;letter-spacing:.05em">
    </div>
    <div class="hstack mt12">
      <button class="btn" data-step="-1" style="flex:1">−1</button>
      <button class="btn" data-step="1" style="flex:1">+1</button>
    </div>`;
    sheet({ title: 'Progress', body, onMount(panel, close) {
      const input = $('#progInput', panel);
      panel.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => {
        input.value = Math.max(0, Math.min(total || 9999, Number(input.value || 0) + Number(b.dataset.step)));
      }));
      const saveBtn = document.createElement('button');
      saveBtn.className = 'btn primary block mt16';
      saveBtn.textContent = 'Save';
      saveBtn.addEventListener('click', () => {
        const v = Math.max(0, Number(input.value || 0));
        updateLibrary(seriesRef.key, { progress: v });
        if (window.Android?.vibrate) haptic();
        close();
        toast('Progress saved', 'check');
        syncAniListLine();
        setTimeout(() => reload(), 80);
      });
      panel.querySelector('.sheet-body').appendChild(saveBtn);
    } });
  }

  function editScore(line) {
    const body = `<div class="form-field">
      <label>Your score (0–100)</label>
      <input id="scoreInput" type="number" min="0" max="100" step="1" value="${line?.score || 0}" style="font-size:20px;text-align:center">
    </div>
    <div class="hstack mt12 wrap">
      ${[60, 70, 75, 80, 85, 90, 95, 100].map(v => `<button class="chip" data-score="${v}">${v}</button>`).join('')}
    </div>
    <button class="btn primary block mt16" data-save-score>Save score</button>`;
    sheet({ title: 'Rate this title', body, onMount(panel, close) {
      const input = $('#scoreInput', panel);
      panel.querySelectorAll('[data-score]').forEach(b => b.addEventListener('click', () => { input.value = b.dataset.score; }));
      panel.querySelector('[data-save-score]').addEventListener('click', () => {
        updateLibrary(seriesRef.key, { score: Math.max(0, Math.min(100, Number(input.value || 0))) });
        close();
        toast('Score saved', 'star');
        syncAniListLine();
        setTimeout(() => reload(), 80);
      });
    } });
  }

  async function syncAniList(status) {
    const s = seriesRef;
    if (!s) return;
    const e = libEntry(s.key);
    const mediaId = s.anilistId || e?.series?.anilistId || 0;
    if (!state.settings.anilistToken || !mediaId) return;
    try {
      await saveEntry({ mediaId: Number(mediaId), status, progress: e?.progress || 0, score: e?.score || null });
      toast('Synced to AniList', 'check');
    } catch (err) { toast('AniList sync failed'); }
  }

  async function syncAniListLine() {
    const s = seriesRef;
    if (!s) return;
    const e = libEntry(s.key);
    const mediaId = s.anilistId || e?.series?.anilistId || 0;
    if (!state.settings.anilistToken || !mediaId) return;
    try { await saveEntry({ mediaId: Number(mediaId), progress: e?.progress || 0, score: e?.score || null }); } catch (err) {}
  }

  function reload() {
    if (!alive) return;
    if (window.__rerender) window.__rerender();
    else mount(view, params);
  }

  function moreSheet() {
    const s = seriesRef;
    sheet({ title: 'Title options', body: `<div class="sheet-list">
      <button class="sheet-item" data-act="share">${icon('share')}<span class="t">Share</span></button>
      <button class="sheet-item" data-act="copy">${icon('copy')}<span class="t">Copy title</span></button>
      ${s?.siteUrl ? `<button class="sheet-item" data-act="anilist">${icon('external')}<span class="t">Open on AniList</span></button>` : ''}
      <button class="sheet-item" data-act="readd">${icon('refresh')}<span class="t">Reload details</span></button>
      <button class="sheet-item danger" data-act="hide">${icon('flag')}<span class="t">Report a problem</span></button>
    </div>`, onMount(panel, close) {
      panel.addEventListener('click', e => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        close();
        if (b.dataset.act === 'share') shareText(s.title, s.title + ' — on Yozora');
        if (b.dataset.act === 'copy') navigator.clipboard?.writeText(s.title).then(() => toast('Copied'));
        if (b.dataset.act === 'anilist' && s.siteUrl) openExternal(s.siteUrl);
        if (b.dataset.act === 'readd') { reload(); toast('Refreshed'); }
        if (b.dataset.act === 'hide') toast('Thanks — report noted', 'flag');
      });
    } });
  }

  function downloadSheet(s) {
    if (s.sourceId === 'anilist' || s.metadataOnly) {
      toast('Pick a source first — metadata can’t be downloaded');
      findSources(s);
      return;
    }
    if (s.youtube || s.extra?.youtube) { toast('YouTube episodes play in the official player — they can’t be saved'); return; }
    if (!window.Android?.download) { toast('Downloads need the Android app'); return; }
    if (s.sourceId === 'torrents') { torrentSheet(s, Math.max(0, episodes.length - 1)); return; }
    sheet({ title: 'Download', body: `<div class="sheet-list">
      <button class="sheet-item" data-dl-all>${icon('download')}<span class="t">Download all episodes<small>${episodes.length} files · MP4 where available</small></span></button>
      <button class="sheet-item" data-dl-next>${icon('play')}<span class="t">Download latest episode</span></button>
    </div>
    <div class="ext-note mt12">Only direct MP4 sources can be saved by the built-in downloader. HLS titles stream and cache instead. Turbo uses ${state.settings.conns || 4} parallel connections per file.</div>`, onMount(panel, close) {
      panel.querySelector('[data-dl-all]')?.addEventListener('click', async () => {
        close();
        for (const e of episodes) await downloadEpisode(s, episodes.indexOf(e), true);
        toast('Downloads queued');
      });
      panel.querySelector('[data-dl-next]')?.addEventListener('click', () => { close(); downloadEpisode(s, episodes.length - 1); });
    } });
  }

  /* ---------------------------------------------------------------- torrents */
  function torrentAction(s) {
    const base = String(s?.title || s?.english || '').trim();
    const body = `<div class="search" style="margin-bottom:10px">${icon('search')}<input id="tq" value="${esc(base)}" placeholder="Search torrents for this title" autocomplete="off" spellcheck="false"></div>
      <div id="tResults"><div class="load-more"><div class="spinner"></div></div></div>
      <div class="ext-note mt12">Searches the bundled open catalogue and archive.org items that carry an open licence. Yozora does not scrape pirate trackers.</div>`;
    sheet({ title: 'Torrents · ' + (base || 'this title'), body, onMount(panel, close) {
      const input = $('#tq', panel);
      const host = $('#tResults', panel);
      let seq = 0;
      async function run(term) {
        const my = ++seq;
        host.innerHTML = `<div class="load-more"><div class="spinner"></div></div>`;
        const list = await searchTorrents(term, 14).catch(() => []);
        if (my !== seq) return;
        if (!list.length) {
          host.innerHTML = `<div class="ext-note">No openly licensed torrent found for “${esc(term || 'this title')}”. Try the exact series title, or search your playable sources instead.
            <div style="margin-top:10px"><button class="btn sm soft" data-ts-find>${icon('search')} Find sources</button></div></div>`;
          host.querySelector('[data-ts-find]')?.addEventListener('click', () => { close(); findSources(s); });
          return;
        }
        host.innerHTML = list.map((it, i) => `<div class="torrent-row">
          <div class="tr-main">
            <b>${esc(it.title)}</b>
            <span class="tr-src">${esc(it.source || 'Internet Archive')}${it.year ? ' · ' + esc(it.year) : ''}</span>
          </div>
          <div class="tr-actions">
            <button class="btn sm soft" data-ts="${i}">${icon('play')} Stream</button>
            <button class="btn sm soft" data-td="${i}">${icon('download')} Download</button>
          </div>
        </div>`).join('');
        host.querySelectorAll('[data-ts]').forEach(b => b.addEventListener('click', () => { close(); playTorrent(list[Number(b.dataset.ts)]); }));
        host.querySelectorAll('[data-td]').forEach(b => b.addEventListener('click', () => { close(); downloadTorrentItem(list[Number(b.dataset.td)]); }));
      }
      input.addEventListener('input', debounce(() => run(input.value), 520));
      run(base);
    } });
  }

  async function playTorrent(item) {
    if (!item?.id) return;
    toast('Preparing torrent…', 'magnet');
    try {
      const series = await getSeries('torrents:' + item.id);
      const eps = await getEpisodes(series);
      if (!eps.length) { toast('No torrent file found for this title'); return; }
      await openPlayer({ series, episodes: eps, index: 0, autoplay: true });
    } catch (err) {
      toast('Torrent failed: ' + (err.message || err));
    }
  }

  async function downloadTorrentItem(item) {
    if (!item?.id) return;
    if (!window.Android?.torrentAdd) { toast('Torrents need the Android app'); return; }
    try {
      const series = await getSeries('torrents:' + item.id);
      const eps = await getEpisodes(series);
      if (!eps.length) { toast('No torrent file found for this title'); return; }
      const ep = eps[0];
      const streams = await getStreams(series, ep);
      const pick = streams.find(x => x.torrent) || streams[0];
      if (!pick?.torrentUrl) { toast('No torrent file for this item'); return; }
      const name = `${series.title} - ${ep.title || 'video'}.mp4`
        .replace(/[\\/:*?"<>|]/g, ' ').slice(0, 90);
      const id = window.Android.torrentAdd(JSON.stringify({
        url: pick.torrentUrl,
        title: name,
        series: series.title,
        seriesId: series.key,
        epLabel: ep.title,
        fileIndex: pick.fileIndex || -1,
        stream: false
      }));
      if (id) toast('Torrent download queued', 'download');
      window.dispatchEvent(new CustomEvent('yozora:downloads'));
    } catch (err) {
      toast('Torrent failed: ' + (err.message || err));
    }
  }

  function torrentSheet(s, i = 0) {
    const e = episodes[i] || episodes[0];
    if (!e) { toast('No torrent files for this title'); return; }
    sheet({
      title: 'Torrent options',
      body: `<div class="sheet-list">
        <button class="sheet-item" data-torrent-stream>${icon('play')}<span class="t">Stream torrent<small>${esc(e.title || 'Video')} · sequential pieces, starts while downloading</small></span></button>
        <button class="sheet-item" data-torrent-download>${icon('download')}<span class="t">Download torrent<small>Full peer-to-peer file, kept for offline playback</small></span></button>
        ${episodes.length > 1 ? `<button class="sheet-item" data-torrent-all>${icon('download')}<span class="t">Download all files<small>${episodes.length} video files in this torrent catalogue</small></span></button>` : ''}
        ${s.extra?.archive ? `<button class="sheet-item" data-torrent-archive>${icon('external')}<span class="t">View on Internet Archive</span></button>` : ''}
      </div>
      <div class="ext-note mt12">Only openly licensed archive.org torrents are bundled. Streaming is sequential; downloading uses all files in the torrent. Neither mode changes your carrier speed.</div>`,
      onMount(panel, close) {
        panel.querySelector('[data-torrent-stream]')?.addEventListener('click', () => { close(); playSeries(s, i); });
        panel.querySelector('[data-torrent-download]')?.addEventListener('click', () => { close(); downloadTorrent(s, i); });
        panel.querySelector('[data-torrent-all]')?.addEventListener('click', async () => {
          close();
          for (let n = 0; n < episodes.length; n++) await downloadTorrent(s, n, true);
          toast('Torrent downloads queued');
        });
        panel.querySelector('[data-torrent-archive]')?.addEventListener('click', () => { close(); openExternal(s.extra.archive); });
      }
    });
  }

  async function downloadTorrent(s, i, quiet = false) {
    const e = episodes[i];
    if (!e) return;
    if (!window.Android?.torrentAdd) { if (!quiet) toast('Torrents need the Android app'); return; }
    try {
      const streams = await getStreams(s, e);
      const pick = streams.find(x => x.torrent) || streams[0];
      if (!pick?.torrentUrl) { if (!quiet) toast('No torrent file for this episode'); return; }
      const name = `${s.title} - ${e.title || 'EP' + e.number}.${/\.webm$/i.test(e.extra?.videoName || '') ? 'webm' : 'mp4'}`
        .replace(/[\\/:*?"<>|]/g, ' ').slice(0, 90);
      const id = window.Android.torrentAdd(JSON.stringify({
        url: pick.torrentUrl,
        title: name,
        series: s.title,
        seriesId: s.key,
        epLabel: e.title,
        fileIndex: pick.fileIndex || -1,
        stream: false
      }));
      if (!quiet && id) toast('Torrent download queued', 'download');
      window.dispatchEvent(new CustomEvent('yozora:downloads'));
    } catch (err) {
      if (!quiet) toast('Torrent failed: ' + (err.message || err));
    }
  }

  async function downloadEpisode(s, i, quiet = false) {
    const e = episodes[i];
    if (!e) return;
    if (s.youtube || e.extra?.youtube) { if (!quiet) toast('YouTube episodes can’t be downloaded'); return; }
    if (!window.Android?.download) { toast('Downloads need the Android app'); return; }
    try {
      const streams = await getStreams(s, e);
      const pick = streams.find(st => !st.type?.includes('hls') && !/\.m3u8/i.test(st.url))
        || streams.find(st => /\.mp4/i.test(st.url));
      if (!pick) { if (!quiet) toast('No downloadable MP4 source for this episode'); return; }
      const name = `${s.title} - ${e.title || 'EP' + e.number}.${/\.webm/i.test(pick.url) ? 'webm' : 'mp4'}`
        .replace(/[\\/:*?"<>|]/g, ' ').slice(0, 90);
      const id = window.Android.download(JSON.stringify({
        url: pick.url, title: name, series: s.title, seriesId: s.key,
        epLabel: e.title, referer: pick.referer || '', headers: pick.headers || '',
        conns: state.settings.conns || 4
      }));
      if (!quiet && id) toast('Download queued', 'download');
      window.dispatchEvent(new CustomEvent('yozora:downloads'));
    } catch (err) {
      if (!quiet) toast('Download failed: ' + (err.message || err));
    }
  }

  /* ---------------------------------------------------------------- find sources */
  async function findSources(s) {
    haptic(8);
    const terms = [...new Set([s.title, s.english, s.native, s.alt].filter(Boolean).map(t => String(t).trim()))];
    const body = `<div class="search" style="margin-bottom:12px">${icon('search')}<input id="fsQuery" value="${esc(s.title || '')}" placeholder="Search sources"></div>
      <div id="fsResults"><div class="load-more"><div class="spinner"></div></div></div>`;
    const sh = sheet({ title: 'Find this on…', body, onMount(panel) {
      const input = $('#fsQuery', panel);
      const host = $('#fsResults', panel);
      let seq = 0;
      async function search(term) {
        const my = ++seq;
        host.innerHTML = `<div class="load-more"><div class="spinner"></div></div>`;
        const groups = await searchAllSources(term, 8);
        if (my !== seq) return;
        const filtered = groups.filter(g => g.source.id !== 'anilist');
        if (!filtered.length) {
          host.innerHTML = emptyState({ iconName: 'search', title: 'Not found in your sources', text: 'Try a shorter title, or browse a source directly.', action: `<a class="btn primary" href="#/browse">Browse sources</a>` });
          return;
        }
        host.innerHTML = filtered.map(g => `<div style="margin-bottom:14px">
          <div class="row-sub" style="display:flex;align-items:center;gap:6px;margin-bottom:6px"><span>${esc(g.source.icon || '•')}</span>${esc(g.source.name)}</div>
          <div class="list-view">${g.items.map(it => `<a class="lv-item" href="${seriesHref(it)}" data-goto>
            <div class="lv-img">${imgHtml(it.cover, titleOf(it), '', { hue: hueOf(it) })}</div>
            <div class="lv-body"><div class="lv-title">${esc(titleOf(it))}</div><div class="lv-sub">${esc([it.year, it.format].filter(Boolean).join(' · ') || '')}</div></div>
            <span class="sr-go">${icon('chevron-right')}</span>
          </a>`).join('')}</div>
        </div>`).join('') + `<div class="ext-note">Results are ranked by each source's own search. If a title is missing, open the source in Discover and search there.</div>`;
        host.querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', () => sh.close()));
      }
      let t = 0;
      input.addEventListener('input', () => {
        clearTimeout(t);
        const v = input.value.trim() || s.title;
        t = setTimeout(() => search(v), 450);
      });
      search(terms[0] || s.title || '');
    } });
  }

  // wire delegated buttons that only exist after render
  view.addEventListener('click', e => {
    if (e.target.closest('[data-trailer]')) {
      const t = detail?.trailer;
      if (t) openExternal(t.site === 'youtube' ? `https://youtu.be/${t.id}` : (t.siteUrl || ''));
    }
    if (e.target.closest('[data-anilist]') && seriesRef?.siteUrl) openExternal(seriesRef.siteUrl);
    if (e.target.closest('[data-archive]') && seriesRef?.extra?.archive) openExternal(seriesRef.extra.archive);
    if (e.target.closest('[data-ext]')) {
      e.preventDefault();
      const a = e.target.closest('[data-ext]');
      openExternal(a.href);
    }
  });

  return () => {
    alive = false;
    cleanups.forEach(fn => { try { fn(); } catch (e) {} });
  };
}
