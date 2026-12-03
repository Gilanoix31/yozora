/* Yozora — watch route: resolves a title + episode, then hands off
   to the full-screen player. The route stays in the URL so Android back
   and deep links behave predictably. */
import { $, esc, icon, imgHtml, emptyState, hueOf, toast } from '../core.js';
import { titleOf } from '../store.js';
import { getSeries, getEpisodes } from '../sources.js';
import { openPlayer, closePlayer } from '../player.js';

export async function mount(view, params = {}) {
  let alive = true;
  const key = params.key;
  const epKey = params.ep;

  view.innerHTML = `<div class="page">
    <header class="topbar">
      <button class="iconbtn" data-back aria-label="Back">${icon('arrow-left')}</button>
      <div class="greet" style="flex:1"><small>Preparing stream</small><b>Player</b></div>
    </header>
    <div class="section" style="padding-top:40px;text-align:center">
      <div class="load-more"><div class="spinner"></div></div>
      <p class="sub" style="margin-top:6px">Finding the best source…</p>
    </div>
  </div>`;

  const back = () => {
    closePlayer();
    if (history.length > 1) history.back();
    else location.replace('#/home');
  };
  view.querySelector('[data-back]')?.addEventListener('click', back);

  if (!key) { location.replace('#/browse'); return () => {}; }

  try {
    const series = await getSeries(key);
    if (!alive) return () => {};
    const episodes = await getEpisodes(series).catch(() => []);
    if (!alive) return () => {};

    if (!episodes.length) {
      view.innerHTML = `<div class="page">
        <header class="topbar"><button class="iconbtn" data-back>${icon('arrow-left')}</button><div style="flex:1"></div></header>
        ${emptyState({
          iconName: 'film',
          title: 'No playable episodes',
          text: `“${titleOf(series)}” did not return any episodes from ${series.sourceName || series.sourceId}.`,
          action: `<a class="btn primary" href="#/a/${encodeURIComponent(series.key)}">Back to details</a>`
        })}
      </div>`;
      view.querySelector('[data-back]')?.addEventListener('click', back);
      return () => { alive = false; };
    }

    let index = episodes.findIndex(e => String(e.key) === String(epKey));
    if (index < 0 && /^\d+$/.test(String(epKey))) {
      const num = Number(epKey);
      index = episodes.findIndex(e => Number(e.number) === num);
      if (index < 0 && num >= 1 && num <= episodes.length) index = num - 1;
    }
    if (index < 0) {
      const n = Number(epKey);
      if (Number.isFinite(n) && n >= 1) index = Math.min(episodes.length - 1, Math.floor(n) - 1);
    }
    if (index < 0) index = 0;

    // Paint a poster behind the player so the transition never flashes white.
    view.innerHTML = `<div class="page">
      <div class="detail-hero">
        <div class="detail-banner">
          ${series.banner ? `<div class="blur" style="background-image:url('${esc(series.banner)}')"></div><img src="${esc(series.banner)}" alt="">` : ''}
        </div>
      </div>
      <div class="section" style="text-align:center;padding-top:24px">
        <div style="width:120px;margin:0 auto;border-radius:14px;overflow:hidden">${imgHtml(series.cover, titleOf(series), '', { hue: hueOf(series) })}</div>
        <div class="load-more"><div class="spinner"></div></div>
        <p class="sub">Opening ${esc(titleOf(series))}…</p>
      </div>
    </div>`;

    document.body.classList.add('watching');

    await openPlayer({
      series,
      episodes,
      index,
      autoplay: true
    });

    return () => {
      alive = false;
      document.body.classList.remove('watching');
      closePlayer();
    };
  } catch (err) {
    if (!alive) return () => {};
    document.body.classList.remove('watching');
    view.innerHTML = `<div class="page">
      <header class="topbar"><button class="iconbtn" data-back>${icon('arrow-left')}</button><div style="flex:1"></div></header>
      ${emptyState({
        iconName: 'warning',
        title: 'Could not open this title',
        text: String(err.message || err),
        action: `<button class="btn primary" data-retry>Try again</button>`
      })}
    </div>`;
    view.querySelector('[data-back]')?.addEventListener('click', back);
    view.querySelector('[data-retry]')?.addEventListener('click', () => { location.reload(); });
    return () => { alive = false; };
  }
}
