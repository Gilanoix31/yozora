/* Yozora — app bootstrap: theme, router, onboarding, native bridge glue. */
import {
  $, $$, icon, toast, closeSheet, anySheet, applyTheme, heroLogo,
  openExternal, haptic, scrollTop, ACCENTS
} from './core.js';
import { state, setSetting, save, importState } from './store.js';
import { startRouter, refresh, isTopLevel } from './router.js';
import { isPlayerOpen, exitPlayer } from './player.js';

/* The in-page splash must never outlive the first render. It used to be left
   in the DOM forever, which looked exactly like a hung native boot. */
function dismissBoot() {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.classList.add('gone');
  boot.style.opacity = '0';
  boot.style.visibility = 'hidden';
  boot.style.pointerEvents = 'none';
  setTimeout(() => { try { boot.remove(); } catch (e) {} }, 600);
  try { window.Android?.mark?.('js-boot-dismissed'); } catch (e) {}
}

try { applyTheme(); } catch (e) { console.error('[yozora] theme', e); }
try { startRouter(); } catch (e) { console.error('[yozora] router', e); }

/* Dismiss on the very next frame, then again on a timer as a fallback. */
try { dismissBoot(); } catch (e) {}
try { requestAnimationFrame(() => { try { dismissBoot(); } catch (e) {} }); } catch (e) {}
setTimeout(() => { try { dismissBoot(); } catch (e) {} }, 400);

// Tell the native shell we are alive immediately. Never block boot signalling
// on network work or on the router's first render.
try { window.Android?.pageReady?.(); } catch (e) {}

/* ---------------------------------------------------------------- nav */
$$('.nav-item').forEach(a => {
  a.addEventListener('click', e => {
    const href = a.getAttribute('href');
    if (href && location.hash === href) {
      e.preventDefault();
      scrollTop();
      refresh();
      haptic(4);
    }
  });
});

/* Open external links in the system browser instead of inside the app. */
document.addEventListener('click', e => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  if (/^https?:\/\//i.test(href)) {
    e.preventDefault();
    openExternal(href);
  }
});

/* ---------------------------------------------------------------- native */
window.__nativeEvent = function (type, payload) {
  if (type !== 'import') return;
  let file = null;
  try { file = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch (e) {}
  if (!file || typeof file.text !== 'string') { toast('Could not read that file'); return; }

  if (typeof window.__importTarget === 'function') {
    const fn = window.__importTarget;
    window.__importTarget = null;
    try { fn(file.name || 'import.json', file.text); } catch (e) { toast('Import failed'); }
    return;
  }

  try {
    const obj = JSON.parse(file.text);
    if (!obj || typeof obj !== 'object') throw new Error('bad shape');
    importState(obj);
    toast('Backup imported — reloading', 'check');
    setTimeout(() => location.reload(), 700);
  } catch (e) {
    toast('That file is not a Yozora backup');
  }
};

window.__back = function () {
  if (isPlayerOpen()) { exitPlayer(); return true; }
  if (anySheet()) { closeSheet(); return true; }
  const modal = document.querySelector('.modal.on');
  if (modal) {
    const cancel = modal.querySelector('[data-i="0"]');
    if (cancel) cancel.click(); else modal.remove();
    return true;
  }
  if (!isTopLevel()) {
    if (history.length > 1) history.back();
    else location.replace('#/home');
    return true;
  }
  return false;
};

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && anySheet()) { closeSheet(); }
});

/* ---------------------------------------------------------------- boot */
window.addEventListener('yozora:route', () => {
  try { dismissBoot(); } catch (e) {}
  try { window.Android?.pageReady?.(); } catch (e) {}
}, { once: true });
setTimeout(() => {
  try { dismissBoot(); } catch (e) {}
  try { window.Android?.pageReady?.(); } catch (e) {}
}, 1400);

window.addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });

/* Live downloads badge */
function refreshDownloadBadge() {
  const badge = document.getElementById('navBadge');
  if (!badge) return;
  if (!window.Android?.downloads) { badge.hidden = true; return; }
  try {
    const data = JSON.parse(window.Android.downloads());
    const n = (data.items || []).filter(i => i.status === 0 || i.status === 1).length;
    badge.hidden = !n;
  } catch (e) { badge.hidden = true; }
}
refreshDownloadBadge();
setInterval(refreshDownloadBadge, 20000);
window.addEventListener('yozora:downloads', refreshDownloadBadge);

window.addEventListener('unhandledrejection', e => {
  console.warn('[yozora] unhandled rejection', e.reason);
});

/* ---------------------------------------------------------------- onboarding */
const THEMES = [
  { id: 'midnight', label: 'Midnight', swatch: 'linear-gradient(135deg,#141422,#07070c)' },
  { id: 'amoled', label: 'AMOLED', swatch: 'linear-gradient(135deg,#0a0a0a,#000)' },
  { id: 'daylight', label: 'Daylight', swatch: 'linear-gradient(135deg,#fff,#d9d4e6)' }
];
if (!state.settings.onboarded) showOnboarding();

function showOnboarding() {
  const prevOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';
  const el = document.createElement('div');
  el.className = 'onboard';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  document.body.appendChild(el);

  let step = 0;
  let name = state.settings.displayName || '';

  function dots() {
    return `<div class="ob-dots">${[0, 1, 2].map(i => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>`;
  }

  function render() {
    if (step === 0) {
      el.innerHTML = `<div class="ob-logo">${heroLogo()}</div>
        <div class="ob-step">
          <div class="eyebrow">Welcome to Yozora</div>
          <h1 class="h1">Your night sky for anime.</h1>
          <p>One place to discover, track and watch. AniList metadata, public-domain catalogues, parallel downloads, and a player built for one-handed binging.</p>
          <label class="eyebrow" style="display:block;margin-bottom:7px;color:var(--dim)">What should we call you?</label>
          <input class="ob-name" id="obName" maxlength="24" placeholder="Night owl" value="${name.replace(/"/g, '&quot;')}" autocomplete="off">
        </div>
        ${dots()}
        <div class="ob-nav">
          <button class="btn ghost" data-skip>Skip</button>
          <button class="btn primary" data-next>Continue ${icon('chevron-right')}</button>
        </div>`;
    } else if (step === 1) {
      el.innerHTML = `<div class="ob-logo">${heroLogo()}</div>
        <div class="ob-step">
          <div class="eyebrow">Look &amp; feel</div>
          <h1 class="h1">Make it yours.</h1>
          <p>Pick a base theme and an accent. You can change both at any time in Settings.</p>
          <div class="theme-picks" style="padding:0 0 12px">
            ${THEMES.map(t => `<button class="theme-pick ${state.settings.theme === t.id ? 'active' : ''}" data-ob-theme="${t.id}">
              <span class="theme-swatch" style="background:${t.swatch}"></span>${t.label}</button>`).join('')}
          </div>
          <div class="accents" style="padding:4px 0 0">
            ${ACCENTS.map(a => `<button class="accent-dot ${state.settings.accent === a.id ? 'active' : ''}" data-ob-accent="${a.id}" style="--a:${a.a};--b:${a.b}" aria-label="${a.label}"></button>`).join('')}
          </div>
        </div>
        ${dots()}
        <div class="ob-nav">
          <button class="btn ghost" data-prev>Back</button>
          <button class="btn primary" data-next>Continue ${icon('chevron-right')}</button>
        </div>`;
    } else {
      el.innerHTML = `<div class="ob-logo">${heroLogo()}</div>
        <div class="ob-step">
          <div class="eyebrow">Ready</div>
          <h1 class="h1">Fast, offline, yours.</h1>
          <p>A few defaults. Most people leave these on; everything is adjustable later.</p>
          <div class="settings-card" style="background:rgba(255,255,255,.045)">
            <button class="setting" data-ob-toggle="turbo"><span class="si">${icon('zap')}</span>
              <span class="sb"><b>Turbo mode</b><small>Parallel transfers, prefetch and buffer tuning</small></span>
              <span class="switch ${state.settings.turbo ? 'on' : ''}"></span></button>
            <button class="setting" data-ob-toggle="autoNext"><span class="si">${icon('skip-forward')}</span>
              <span class="sb"><b>Autoplay next episode</b><small>Keep the binge going</small></span>
              <span class="switch ${state.settings.autoNext ? 'on' : ''}"></span></button>
            <button class="setting" data-ob-toggle="skipIntro"><span class="si">${icon('rotate')}</span>
              <span class="sb"><b>Skip intro button</b><small>AniSkip markers when available</small></span>
              <span class="switch ${state.settings.skipIntro ? 'on' : ''}"></span></button>
          </div>
          <p class="ext-note" style="margin-top:14px">Yozora ships only public-domain catalogues and test streams. AniList adds metadata — not video. Add only sources you have the right to use.</p>
        </div>
        ${dots()}
        <div class="ob-nav">
          <button class="btn ghost" data-prev>Back</button>
          <button class="btn primary" data-finish>${icon('play')} Start watching</button>
        </div>`;
    }
    bind();
  }

  function persistName() {
    const input = $('#obName', el);
    if (input) name = input.value;
  }

  function bind() {
    $('#obName', el)?.addEventListener('input', e => { name = e.target.value; });
    el.querySelectorAll('[data-ob-theme]').forEach(b => b.addEventListener('click', () => {
      persistName();
      setSetting('theme', b.dataset.obTheme);
      applyTheme();
      render();
      haptic(4);
    }));
    el.querySelectorAll('[data-ob-accent]').forEach(b => b.addEventListener('click', () => {
      persistName();
      setSetting('accent', b.dataset.obAccent);
      applyTheme();
      render();
      haptic(4);
    }));
    el.querySelectorAll('[data-ob-toggle]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.obToggle;
      const next = !state.settings[key];
      setSetting(key, next);
      b.querySelector('.switch')?.classList.toggle('on', next);
      haptic(4);
    }));
    el.querySelector('[data-next]')?.addEventListener('click', () => {
      if (step === 0) persistName();
      step = Math.min(2, step + 1);
      render();
    });
    el.querySelector('[data-prev]')?.addEventListener('click', () => {
      step = Math.max(0, step - 1);
      render();
    });
    el.querySelector('[data-skip]')?.addEventListener('click', finish);
    el.querySelector('[data-finish]')?.addEventListener('click', finish);
  }

  function finish() {
    persistName();
    setSetting('displayName', String(name || '').trim().slice(0, 24));
    setSetting('onboarded', true);
    save(true);
    document.documentElement.style.overflow = prevOverflow || '';
    el.style.transition = 'opacity .3s ease';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 320);
    toast('Welcome to Yozora' + (name.trim() ? ', ' + name.trim() : ''), 'sparkles');
    refresh();
  }

  render();
  setTimeout(() => $('#obName', el)?.focus(), 400);
}
