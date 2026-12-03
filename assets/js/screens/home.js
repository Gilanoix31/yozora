/* Yozora — Home */
import {
  $, esc, icon, imgHtml, posterCard, posterSkeletonRow, sectionHead,
  seriesHref, watchHref, fmtAgo, fmtTime, hueOf, toast, haptic
} from '../core.js';
import { state, continueWatching, titleOf, libEntry, addToLibrary, removeFromLibrary } from '../store.js';
import { trending, seasonal, topRated, scheduleForWeek } from '../api.js';
import { sourceHomeRows, toSeries, youtubeHighlights } from '../sources.js';

const greeting = () => {
  const h = new Date().getHours();
  if (h < 5) return 'Late night';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
};

function heroSlide(s) {
  const title = titleOf(s);
  return `<div class="hero-slide" data-key="${esc(s.key || '')}">
    <div class="hero-bg" style="background:var(--surface)"></div>
    <div class="hero-shade"></div>
    <div class="hero-body">
      <div class="hero-tag"><span class="dot"></span>Trending now</div>
      <h1 class="hero-title">${esc(title)}</h1>
      <div class="hero-meta">
        ${s.year ? `<span>${s.year}</span><span class="sep"></span>` : ''}
        <span>${esc(s.format || 'Anime')}</span>
        ${s.score ? `<span class="sep"></span><span>${icon('star')} ${s.score}%</span>` : ''}
        ${s.episodes ? `<span class="sep"></span><span>${s.episodes} eps</span>` : ''}
      </div>
      <div class="hero-actions">
        <a class="btn primary" href="${seriesHref(s)}">${icon('play')} Watch now</a>
        <button class="btn ghost" data-lib="${esc(s.key)}">${icon(libEntry(s.key) ? 'check' : 'plus')}<span>${libEntry(s.key) ? 'In list' : 'My list'}</span></button>
      </div>
    </div>
  </div>`;
}

function railRow({ title, sub, items, href, opts = {}, moreLabel }) {
  if (!items || !items.length) return '';
  return `<section class="row">
    <div class="row-head">
      <div><div class="row-title">${esc(title)}${sub ? '<span class="dot"></span>' : ''}</div>${sub ? `<div class="row-sub">${esc(sub)}</div>` : ''}</div>
      ${href ? `<a class="row-more" href="${href}">${esc(moreLabel || 'See all')}${icon('chevron-right')}</a>` : ''}
    </div>
    <div class="rail">${items.map(s => posterCard(s, s.extra?.externalUrl
      ? { ...opts, href: s.extra.externalUrl, badge: 'External' }
      : opts)).join('')}</div>
  </section>`;
}

function fallbackRow(title, sub, msg) {
  return `<section class="row" data-fallback="1">
    <div class="row-head"><div><div class="row-title">${esc(title)}<span class="dot"></span></div>${sub ? `<div class="row-sub">${esc(sub)}</div>` : ''}</div></div>
    <div class="ext-note" style="padding:12px 16px;line-height:1.6">${esc(msg)} <button class="btn sm" data-retry-anilist>${icon('refresh')} Retry</button></div>
  </section>`;
}

function continueCard(h) {
  const s = h.series;
  const dur = h.dur || 0;
  const pct = dur ? Math.min(100, (h.pos / dur) * 100) : 0;
  return `<a class="wide-card" href="${watchHref(s, h.epKey)}">
    <div class="wc-img">${imgHtml(s.cover, titleOf(s), '', { hue: hueOf(s) })}</div>
    <div class="wc-body">
      <div class="wc-title">${esc(titleOf(s))}</div>
      <div class="wc-sub">${esc(h.epName || ('Episode ' + (h.episodeNumber || '')))} · ${fmtTime(h.pos)}</div>
      <div class="wc-progress"><i style="width:${pct}%"></i></div>
    </div>
    <span class="wc-play">${icon('play')}</span>
  </a>`;
}

function continueRail() {
  const list = continueWatching(12);
  if (!list.length) return '';
  return `<section class="row" style="padding-top:22px">
    <div class="row-head">
      <div><div class="row-title">Continue watching<span class="dot"></span></div><div class="row-sub">Pick up where you paused</div></div>
      <a class="row-more" href="#/library">History${icon('chevron-right')}</a>
    </div>
    <div class="rail">${list.map(continueCard).join('')}</div>
  </section>`;
}

export async function mount(view) {
  let alive = true;
  const initial = continueWatching(12);

  view.innerHTML = `<div class="page">
    <header class="topbar" id="homeTop">
      <div class="greet"><small>${greeting()}</small><b>${esc(state.settings.displayName || 'Night owl')}</b></div>
      <div class="hstack" style="gap:8px">
        <button class="chip" id="turboChip" title="How Turbo works">${icon('zap')} Turbo</button>
        <a class="iconbtn" href="#/browse" aria-label="Search">${icon('search')}</a>
        <a class="avatar" href="#/settings" aria-label="Profile">${esc((state.settings.displayName || 'Y').trim().charAt(0).toUpperCase())}</a>
      </div>
    </header>

    <section class="hero" id="hero">
      <div class="hero-slide on">
        <div class="hero-bg" style="background:linear-gradient(150deg,#1b1030,#0a0a14 70%)"></div>
        <div class="hero-shade"></div>
        <div class="hero-body">
          <div class="hero-tag"><span class="dot"></span>Yozora</div>
          <h1 class="hero-title">Your night sky for anime.</h1>
          <div class="hero-meta"><span>Loading the good stuff…</span></div>
          <div class="hero-actions">
            <a class="btn primary" href="#/browse">${icon('compass')} Discover</a>
            <a class="btn ghost" href="#/library">${icon('library')} My library</a>
          </div>
        </div>
      </div>
    </section>

    <div id="continue">${continueRail()}</div>

    <div class="rails" id="rails">
      <section class="row">
        <div class="row-head"><div><div class="row-title">Trending now<span class="dot"></span></div><div class="row-sub">What everyone is watching</div></div></div>
        <div class="rail">${posterSkeletonRow(6)}</div>
      </section>
      <section class="row">
        <div class="row-head"><div><div class="row-title">This season<span class="dot"></span></div><div class="row-sub">Fresh episodes every week</div></div></div>
        <div class="rail">${posterSkeletonRow(6)}</div>
      </section>
    </div>
  </div>`;

  const top = $('#homeTop', view);
  const onScroll = () => top.classList.toggle('scrolled', window.scrollY > 6);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  $('#turboChip', view).addEventListener('click', async () => {
    const { sheet } = await import('../core.js');
    sheet({
      title: 'Turbo mode',
      body: `<p class="sub" style="line-height:1.65;margin-top:-4px">Turbo speeds up loading the honest way:</p>
      <div class="settings-card mt12">
        <div class="setting accent"><span class="si">${icon('download')}</span><span class="sb"><b>Parallel connections</b><small>Splits each download into ${state.settings.conns || 4} byte-range workers so a per-connection limit doesn't cap your whole download.</small></span></div>
        <div class="setting accent"><span class="si">${icon('zap')}</span><span class="sb"><b>Prefetch &amp; buffer tuning</b><small>Warms up the next episode and keeps a larger forward buffer than the default player.</small></span></div>
        <div class="setting accent"><span class="si">${icon('database')}</span><span class="sb"><b>Local caching</b><small>AniList responses, source metadata and playlists are cached in the app, so re-opening a screen is instant.</small></span></div>
      </div>
      <p class="ext-note mt12">What Turbo cannot do is exceed the bandwidth your carrier or Wi‑Fi network gives you. No app can 'bypass' an ISP throttle without a VPN or proxy you control — anything claiming otherwise is lying. Turbo just removes client-side bottlenecks.</p>`
    });
  });

  view.addEventListener('click', async e => {
    if (e.target.closest('[data-retry-anilist]')) {
      if (window.__rerender) window.__rerender();
      return;
    }
    const btn = e.target.closest('[data-lib]');
    if (!btn) return;
    const key = btn.dataset.lib;
    const slide = btn.closest('.hero-slide');
    const series = slide?._series;
    if (!series) return;
    if (libEntry(key)) { removeFromLibrary(key); btn.innerHTML = `${icon('plus')}<span>My list</span>`; toast('Removed from library', 'trash'); }
    else { addToLibrary(series, 'PLANNING'); btn.innerHTML = `${icon('check')}<span>In list</span>`; toast('Added to library', 'check'); }
    haptic(8);
  });

  /* ---------------------------------------------------------------- data */
  const jobs = [];

  jobs.push((async () => {
    try {
      const { list } = await trending(1, 16);
      if (!alive || !list.length) return;
      renderHero(list.slice(0, 5));
      const rails = $('#rails', view);
      const firstSkeleton = rails.querySelector('.row');
      if (firstSkeleton) firstSkeleton.outerHTML = railRow({ title: 'Trending now', sub: 'What everyone is watching', items: list, href: '#/browse?sort=TRENDING_DESC' });
    } catch (err) {
      if (!alive) return;
      const rails = $('#rails', view);
      const first = rails?.querySelector('.row');
      if (first) first.outerHTML = fallbackRow('Trending now', 'What everyone is watching', "Couldn't reach AniList. Built-in catalogues are still available below.");
    }
  })());

  jobs.push((async () => {
    try {
      const { list } = await seasonal(1, 16);
      if (!alive || !list.length) return;
      const rails = $('#rails', view);
      const rows = rails.querySelectorAll('.row');
      const target = rows[1];
      const html = railRow({ title: 'This season', sub: 'Fresh episodes every week', items: list, href: '#/browse' });
      if (target) target.outerHTML = html; else rails.insertAdjacentHTML('beforeend', html);
    } catch (e) {
      if (!alive) return;
      const rails = $('#rails', view);
      const target = rails?.querySelectorAll('.row')[1];
      if (target) target.outerHTML = fallbackRow('This season', 'Fresh episodes every week', "Couldn't reach AniList right now.");
    }
  })());

  jobs.push((async () => {
    try {
      const rows = await sourceHomeRows();
      if (!alive) return;
      const rails = $('#rails', view);
      rows.slice(0, 4).forEach(row => {
        rails.insertAdjacentHTML('beforeend', railRow({
          title: row.title,
          sub: row.sub || row.sourceName,
          items: row.items.map(r => toSeries({ id: row.sourceId, name: row.sourceName }, r)),
          href: '#/browse?src=' + encodeURIComponent(row.sourceId),
          moreLabel: 'Browse'
        }));
      });
    } catch (e) {}
  })());

  jobs.push((async () => {
    try {
      const list = youtubeHighlights(14);
      if (!alive || !list.length) return;
      $('#rails', view).insertAdjacentHTML('beforeend', railRow({
        title: 'Anime on YouTube',
        sub: 'Official full-series playlists — plays in the app',
        items: list,
        href: '#/browse',
        moreLabel: 'Browse all'
      }));
    } catch (e) {}
  })());

  jobs.push((async () => {
    try {
      const { list } = await topRated(1, 14);
      if (!alive || !list.length) return;
      $('#rails', view).insertAdjacentHTML('beforeend', railRow({
        title: 'All-time greats', sub: 'Highest rated on AniList',
        items: list, href: '#/browse?sort=SCORE_DESC', moreLabel: 'Top rated'
      }));
    } catch (e) {}
  })());

  jobs.push((async () => {
    try {
      const airing = await scheduleForWeek();
      if (!alive || !airing.length) return;
      const soon = airing.slice(0, 14);
      const cards = soon.map(a => {
        const s = a.media;
        const d = new Date(a.airingAt * 1000);
        return `<a class="poster" href="${seriesHref(s)}">
          <div class="poster-img">${imgHtml(s.cover, titleOf(s), '', { hue: hueOf(s) })}<div class="shade"></div>
            <span class="poster-badge badge accent">EP ${a.episode}</span></div>
          <div class="poster-title">${esc(titleOf(s))}</div>
          <div class="poster-sub">${esc(d.toLocaleDateString(undefined, { weekday: 'short' }))} · ${esc(d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</div>
        </a>`;
      }).join('');
      $('#rails', view).insertAdjacentHTML('beforeend', `<section class="row">
        <div class="row-head"><div><div class="row-title">Airing soon<span class="dot"></span></div><div class="row-sub">Next episodes this week</div></div><a class="row-more" href="#/schedule">Schedule${icon('chevron-right')}</a></div>
        <div class="rail">${cards}</div>
      </section>`);
    } catch (e) {}
  })());

  function renderHero(list) {
    const hero = $('#hero', view);
    if (!hero) return;
    hero.innerHTML = list.map(heroSlide).join('') +
      `<div class="hero-dots">${list.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>`;
    const slides = [...hero.querySelectorAll('.hero-slide')];
    slides.forEach((slide, i) => {
      slide._series = list[i];
      const s = list[i];
      const bg = slide.querySelector('.hero-bg');
      const url = s.banner || s.cover;
      if (url) {
        const img = document.createElement('img');
        img.className = 'hero-bg';
        img.src = url;
        img.alt = '';
        img.loading = i === 0 ? 'eager' : 'lazy';
        img.onerror = () => { img.remove(); };
        bg.replaceWith(img);
      }
    });
    let active = 0;
    const dots = [...hero.querySelectorAll('.hero-dots i')];
    const go = n => {
      slides[active]?.classList.remove('on');
      dots[active]?.classList.remove('on');
      active = (n + slides.length) % slides.length;
      slides[active]?.classList.add('on');
      dots[active]?.classList.add('on');
    };
    const timer = setInterval(() => { if (!alive) return clearInterval(timer); if (!document.hidden) go(active + 1); }, 8000);
    view._heroTimer = timer;
    slides.forEach((slide, i) => slide.addEventListener('click', e => {
      if (e.target.closest('a,button')) return;
      location.hash = seriesHref(list[i]).slice(1);
    }));
  }

  // Jobs fill in progressively. Do not block route/native-ready signalling on
  // network requests: a slow AniList response must never look like a hung app.
  Promise.allSettled(jobs);

  return () => {
    alive = false;
    window.removeEventListener('scroll', onScroll);
    if (view._heroTimer) clearInterval(view._heroTimer);
  };
}
