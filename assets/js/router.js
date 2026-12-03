/* Yozora — hash router.
   Routes:
     #/home                 dashboard
     #/browse               discover / search (query: q, src, sort, genre, year)
     #/library              collection
     #/schedule             airing calendar
     #/downloads            offline files
     #/settings             preferences
     #/extensions           source manager
     #/a/<key>              title details
     #/w/<key>/<ep>         player
*/
import { $, setNavActive, scrollTop, closeSheet, anySheet, emptyState, icon, toast } from './core.js';
import { mount as home } from './screens/home.js';
import { mount as browse } from './screens/browse.js';
import { mount as library } from './screens/library.js';
import { mount as schedule } from './screens/schedule.js';
import { mount as downloads } from './screens/downloads.js';
import { mount as settings } from './screens/settings.js';
import { mount as extensions } from './screens/extensions.js';
import { mount as details } from './screens/details.js';
import { mount as watch } from './screens/watch.js';
import { closePlayer } from './player.js';

const NAV_ROOT = new Set(['home', 'browse', 'library', 'downloads', 'settings']);

let currentRoute = null;
let destroy = null;
let seq = 0;
let started = false;
let lastScroll = 0;

/* ---------------------------------------------------------------- parsing */
export function parseRoute(hash = location.hash) {
  let raw = String(hash || '').replace(/^#/, '');
  if (!raw || raw === '/') raw = '/home';
  const qIndex = raw.indexOf('?');
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const query = new URLSearchParams(qIndex >= 0 ? raw.slice(qIndex + 1) : '');
  const seg = path.split('/').filter(Boolean).map(s => {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  });
  const name = (seg[0] || 'home').toLowerCase();
  const params = {};

  if (name === 'a') return { name: 'details', params: { key: seg.slice(1).join('/') }, query };
  if (name === 'w') return { name: 'watch', params: { key: seg[1] || '', ep: seg.slice(2).join('/') }, query };
  if (name === 'browse') {
    ['q', 'src', 'sort', 'genre', 'year'].forEach(k => { if (query.get(k)) params[k] = query.get(k); });
    return { name: 'browse', params, query };
  }
  const known = ['home', 'library', 'schedule', 'downloads', 'settings', 'extensions'];
  if (known.includes(name)) return { name, params, query };
  return { name: 'home', params, query };
}

function navKey(route) {
  if (!route) return 'home';
  if (route.name === 'home') return 'home';
  if (route.name === 'details' || route.name === 'watch' || route.name === 'schedule' || route.name === 'browse') return 'browse';
  if (route.name === 'extensions') return 'settings';
  return route.name;
}

function navHidden(route) {
  return route?.name === 'watch';
}

/* ---------------------------------------------------------------- mount */
const MODULES = {
  home, browse, library, schedule, downloads, settings, extensions, details, watch
};

const LABELS = {
  home: 'Home', browse: 'Discover', library: 'Library', schedule: 'Schedule',
  downloads: 'Downloads', settings: 'Settings', extensions: 'Extensions',
  details: 'Details', watch: 'Player'
};

async function render(route, opts = {}) {
  const my = ++seq;
  if (route?.name !== 'watch' && currentRoute?.name === 'watch') {
    // leaving the player route: tear the overlay down immediately
    try { closePlayer(); } catch (e) {}
  }
  if (destroy) {
    try { destroy(); } catch (e) {}
    destroy = null;
  }
  if (!opts.keepScroll) lastScroll = window.scrollY || 0;

  currentRoute = route;
  const view = $('#view');
  if (!view) return;

  if (anySheet()) { try { closeSheet(); } catch (e) {} }

  document.body.classList.toggle('watching', route.name === 'watch');
  const nav = $('#nav');
  if (nav) nav.classList.toggle('hidden', navHidden(route));
  document.body.classList.toggle('no-nav', navHidden(route));
  const viewEl = $('#view');
  if (viewEl) viewEl.classList.toggle('no-nav', navHidden(route));
  setNavActive(navKey(route));
  document.title = 'Yozora · ' + (LABELS[route.name] || 'Home');

  view.innerHTML = '';
  if (!opts.keepScroll) scrollTop();

  const mountFn = MODULES[route.name] || MODULES.home;
  try {
    const cleanup = await mountFn(view, route.name === 'home' ? {} : route.params);
    if (my !== seq) { try { cleanup?.(); } catch (e) {} return; }
    destroy = typeof cleanup === 'function' ? cleanup : null;
    if (opts.keepScroll) window.scrollTo(0, lastScroll);
    window.__route = route;
    window.dispatchEvent(new CustomEvent('yozora:route', { detail: route }));
  } catch (err) {
    if (my !== seq) return;
    console.error('Route failed', route, err);
    destroy = null;
    view.innerHTML = `<div class="page">
      <header class="topbar"><button class="iconbtn" id="routeBack" aria-label="Back">${icon('arrow-left')}</button></header>
      ${emptyState({
        iconName: 'warning',
        title: 'This screen failed to load',
        text: String(err?.message || err || 'Unknown error'),
        action: `<button class="btn primary" id="routeRetry">Try again</button>`
      })}
    </div>`;
    $('#routeBack')?.addEventListener('click', () => {
      if (history.length > 1) history.back(); else location.replace('#/home');
    });
    $('#routeRetry')?.addEventListener('click', () => navigate(true));
  }
}

export function navigate(replace = false) {
  const route = parseRoute();
  if (replace) {
    try { history.replaceState(null, '', location.href); } catch (e) {}
    render(route);
  } else {
    render(route);
  }
}

/** Re-mount the current route, keeping the scroll position. */
export function refresh() {
  if (!currentRoute) return navigate(true);
  render(parseRoute(), { keepScroll: true });
}

export function current() { return currentRoute; }

export function isTopLevel() {
  return !!currentRoute && NAV_ROOT.has(currentRoute.name);
}

export function startRouter() {
  if (started) return;
  started = true;
  window.addEventListener('hashchange', () => navigate(false));
  // Normalise a bare URL once so back/forward always have a route.
  if (!location.hash) {
    try { history.replaceState(null, '', '#/home'); } catch (e) { location.hash = '#/home'; }
  }
  window.__rerender = refresh;
  navigate(true);
}
