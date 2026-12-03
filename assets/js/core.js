/* Yozora — DOM + UI primitives */
import { titleOf, state } from './store.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);
export const attr = esc;

export function icon(name, cls = '') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}
export function svgIcon(name, cls = 'icon') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

/* Single source of truth for palette choices. Settings, onboarding and the
   theme applier all use this list, so a colour cannot exist in one place only. */
export const ACCENTS = [
  { id: 'sakura', label: 'Sakura', a: '#ff4d7d', b: '#b14dff', on: '#ffffff' },
  { id: 'mint', label: 'Mint', a: '#2fe3a8', b: '#22b8e6', on: '#04231c' },
  { id: 'amber', label: 'Amber', a: '#ffb648', b: '#ff6a3d', on: '#241200' },
  { id: 'ice', label: 'Ice', a: '#5b9dff', b: '#9d6bff', on: '#ffffff' },
  { id: 'crimson', label: 'Crimson', a: '#ff5d6c', b: '#ff2d8f', on: '#ffffff' },
  { id: 'lime', label: 'Lime', a: '#b8ff5c', b: '#34d399', on: '#142100' }
];

export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export const pad = n => String(Math.floor(n)).padStart(2, '0');

export function fmtTime(sec) {
  sec = Number(sec) || 0;
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
export function fmtDur(sec) {
  sec = Number(sec) || 0;
  if (!sec) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m ? m + 'm' : ''}`.trim();
  return `${m}m`;
}
export function fmtSize(bytes) {
  bytes = Number(bytes) || 0;
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(bytes > 10 * 1073741824 ? 0 : 1) + ' GB';
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(bytes > 100 * 1048576 ? 0 : 1) + ' MB';
  if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
  return bytes + ' B';
}
export function fmtSpeed(bps) {
  if (!bps || !isFinite(bps)) return '';
  return fmtSize(bps) + '/s';
}
export function fmtAgo(ts) {
  const d = Date.now() - Number(ts || 0);
  const m = Math.floor(d / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(Number(ts)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
export function fmtDate(ts, opts = {}) {
  const d = new Date(Number(ts));
  return d.toLocaleDateString(undefined, opts.month === false
    ? { weekday: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric' });
}
export function countdown(ts) {
  const diff = Math.max(0, Number(ts) * 1000 - Date.now());
  const m = Math.floor(diff / 60000);
  if (m < 60) return `in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `in ${h}h ${m % 60}m`;
  return `in ${Math.floor(h / 24)}d ${h % 24}h`;
}
export function hashHue(str) {
  let h = 0;
  for (let i = 0; i < String(str).length; i++) h = (h * 31 + String(str).charCodeAt(i)) % 360;
  return h;
}
export function hueOf(series) {
  return typeof series?.color === 'string' && series.color.startsWith('#')
    ? 300
    : hashHue(series?.key || series?.title || 'yozora');
}
export function safeUrl(u) {
  if (!u) return '';
  const s = String(u).trim();
  if (/^(https?:)?\/\//i.test(s) || s.startsWith('/') || s.startsWith('data:image/')) return s;
  return '';
}

export function seriesHref(series) {
  if (!series) return '#/browse';
  return '#/a/' + encodeURIComponent(series.key);
}
export function watchHref(series, epKey) {
  return '#/w/' + encodeURIComponent(series.key) + '/' + encodeURIComponent(epKey);
}

/* ---------------------------------------------------------------- image */
export function imgHtml(src, alt, cls = '', opts = {}) {
  const url = safeUrl(src);
  const hue = opts.hue ?? hashHue(alt || '');
  if (!url) {
    return `<div class="tile-fallback" style="--h:${hue}"><b>${esc(alt || '')}</b></div>`;
  }
  return `<img src="${attr(url)}" alt="${attr(alt || '')}" class="${cls}" loading="${opts.eager ? 'eager' : 'lazy'}" decoding="async" ${opts.eager ? 'fetchpriority="high"' : ''} onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.style.display='flex')"/>`
    + `<div class="tile-fallback" style="--h:${hue};display:none;position:absolute;inset:0"><b>${esc(alt || '')}</b></div>`;
}

/* ---------------------------------------------------------------- toast */
let toastTimer = 0;
export function toast(msg, iconName = 'check') {
  const host = $('#toasts');
  if (!host) return;
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `${icon(iconName)}<span>${esc(msg)}</span>`;
  host.appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 260);
  }, 2300);
  while (host.children.length > 3) host.firstElementChild.remove();
}

export function haptic(ms = 8) {
  try {
    if (window.Android?.vibrate) window.Android.vibrate(ms);
    else if (navigator.vibrate) navigator.vibrate(ms);
  } catch (e) {}
}

export function copyText(text) {
  if (window.Android?.copy) { window.Android.copy(text); return true; }
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text)
      .then(() => { toast('Copied'); return true; })
      .catch(() => false);
  }
  return false;
}

export function shareText(title, text) {
  if (window.Android?.share) { window.Android.share(title, text); return; }
  if (navigator.share) navigator.share({ title, text }).catch(() => {});
  else copyText(text);
}

export function openExternal(url) {
  if (!url) return;
  if (window.Android?.openExternalLink) window.Android.openExternalLink(url);
  else window.open(url, '_blank');
}

/* ---------------------------------------------------------------- sheets */
const sheetStack = [];

export function sheet({ title = '', body = '', actions = null, onMount = null, full = false } = {}) {
  const host = $('#sheets');
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  const panel = document.createElement('div');
  panel.className = 'sheet';
  panel.innerHTML = `
    <div class="sheet-grab"></div>
    ${title ? `<div class="sheet-head"><div class="h2">${esc(title)}</div><button class="iconbtn" data-close aria-label="Close">${icon('x')}</button></div>` : `<button class="iconbtn" data-close style="position:absolute;right:14px;top:14px;z-index:2" aria-label="Close">${icon('x')}</button>`}
    <div class="sheet-body">${body}</div>
    ${actions || ''}
  `;
  host.appendChild(backdrop);
  host.appendChild(panel);
  requestAnimationFrame(() => { backdrop.classList.add('on'); panel.classList.add('on'); });

  const close = () => {
    if (!panel.isConnected) return;
    backdrop.classList.remove('on');
    panel.classList.remove('on');
    setTimeout(() => { backdrop.remove(); panel.remove(); }, 320);
    const i = sheetStack.indexOf(entry);
    if (i >= 0) sheetStack.splice(i, 1);
    document.documentElement.style.overflow = sheetStack.length ? 'hidden' : '';
  };
  const entry = { panel, close };
  sheetStack.push(entry);
  document.documentElement.style.overflow = 'hidden';

  backdrop.addEventListener('click', close);
  panel.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
  panel.addEventListener('click', e => {
    const el = e.target.closest('[data-sheet-close]');
    if (el) close();
  });
  if (onMount) onMount(panel, close);
  return { panel, close };
}

export function closeSheet() {
  const top = sheetStack[sheetStack.length - 1];
  if (top) top.close();
  return !!top;
}
export function anySheet() { return sheetStack.length > 0; }

/* ---------------------------------------------------------------- modal */
export function modal({ title = '', body = '', actions = [{ label: 'OK', value: true, cls: 'primary' }], dismissable = true } = {}) {
  return new Promise(resolve => {
    const host = $('#modals');
    const wrap = document.createElement('div');
    wrap.className = 'modal';
    wrap.innerHTML = `<div class="modal-panel" role="dialog" aria-modal="true">
      ${title ? `<div class="h2">${esc(title)}</div>` : ''}
      <div class="modal-body">${body}</div>
      <div class="modal-actions">${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>
    </div>`;
    host.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('on'));
    const done = v => {
      wrap.classList.remove('on');
      setTimeout(() => wrap.remove(), 250);
      resolve(v);
    };
    wrap.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => {
      const a = actions[Number(b.dataset.i)];
      if (a.onClick) { const r = a.onClick(wrap); if (r === false) return; }
      done(a.value);
    }));
    if (dismissable) wrap.addEventListener('click', e => { if (e.target === wrap) done(null); });
  });
}

export function confirmDialog(title, message, confirmLabel = 'Confirm', danger = false) {
  return modal({
    title,
    body: `<p class="sub" style="margin:4px 0 0;line-height:1.6">${esc(message)}</p>`,
    actions: [
      { label: 'Cancel', value: false },
      { label: confirmLabel, value: true, cls: danger ? 'danger' : 'primary' }
    ]
  });
}

/* ---------------------------------------------------------------- cards */
export function scoreChip(score) {
  if (!score) return '';
  return `<span class="poster-score">${icon('star')}${Math.round(score)}</span>`;
}

export function posterCard(series, opts = {}) {
  const s = series.series || series;
  const title = opts.title || titleOf(s);
  const pct = opts.progressPct;
  const epLabel = opts.epLabel || '';
  const href = opts.href || seriesHref(s);
  const badge = opts.badge ? `<span class="poster-badge badge ${opts.badgeClass || 'accent'}">${esc(opts.badge)}</span>` : '';
  const sub = opts.sub !== undefined ? opts.sub : (s.year || (s.format === 'TV' ? 'TV' : ''));
  return `<a class="poster" href="${attr(href)}" data-key="${attr(s.key || '')}">
    <div class="poster-img">
      ${imgHtml(opts.cover ?? s.cover, title, '', { hue: hueOf(s) })}
      <div class="shade"></div>
      ${scoreChip(opts.score ?? s.score)}
      ${badge}
      ${pct !== undefined || epLabel ? `<div class="poster-ep">${epLabel ? `<span>${esc(epLabel)}</span>` : ''}${pct !== undefined ? `<span class="pbar"><i style="width:${clamp(pct, 0, 100)}%"></i></span>` : ''}</div>` : ''}
    </div>
    <div class="poster-title">${esc(title)}</div>
    ${sub ? `<div class="poster-sub">${esc(sub)}</div>` : ''}
  </a>`;
}

export function posterSkeletonRow(n = 6) {
  return Array.from({ length: n }).map(() => `<div class="sk-poster"><div class="skeleton"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line short"></div></div>`).join('');
}
export function skeletonGrid(n = 12) {
  return Array.from({ length: n }).map(() => `<div class="sk-poster" style="width:auto"><div class="skeleton"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line short"></div></div>`).join('');
}

export function emptyState({ iconName = 'sparkles', title = 'Nothing here yet', text = '', action = '' } = {}) {
  return `<div class="empty"><div class="eico">${icon(iconName)}</div><b>${esc(title)}</b><p>${esc(text)}</p>${action}</div>`;
}

export function sectionHead(title, sub, moreHref, moreLabel = 'See all') {
  return `<div class="row-head"><div><div class="row-title">${esc(title)}${sub ? `<span class="dot"></span>` : ''}</div>${sub ? `<div class="row-sub">${esc(sub)}</div>` : ''}</div>${moreHref ? `<a class="row-more" href="${attr(moreHref)}">${esc(moreLabel)}${icon('chevron-right')}</a>` : ''}</div>`;
}

export function statusPill(status) {
  const map = {
    CURRENT: ['Watching', 'accent'], PLANNING: ['Planning', ''], COMPLETED: ['Completed', 'good'],
    PAUSED: ['On hold', 'warn'], DROPPED: ['Dropped', 'warn'], REPEATING: ['Rewatching', 'accent']
  };
  const [label, cls] = map[status] || ['—', ''];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

export function debounce(fn, ms = 300) {
  let t = 0;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
export function throttle(fn, ms = 100) {
  let last = 0, timer = 0;
  return (...args) => {
    const now = Date.now();
    if (now - last >= ms) { last = now; fn(...args); }
    else { clearTimeout(timer); timer = setTimeout(() => { last = Date.now(); fn(...args); }, ms - (now - last)); }
  };
}

export function setNavActive(route) {
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.route === route));
}

export function scrollTop() {
  window.scrollTo({ top: 0, behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
}

export function setupImageFallbacks(root = document) {
  root.querySelectorAll('img').forEach(img => {
    img.addEventListener('error', () => {
      const fb = img.nextElementSibling;
      img.style.display = 'none';
      if (fb && fb.classList.contains('tile-fallback')) fb.style.display = 'flex';
    }, { once: true });
  });
}

let logoSeq = 0;
export function heroLogo(cls = '') {
  const id = 'mm' + (++logoSeq);
  return `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true">
    <defs><mask id="${id}"><rect width="48" height="48" fill="#fff"/><circle cx="37" cy="17" r="19" fill="#000"/></mask></defs>
    <circle cx="24" cy="24" r="17" fill="url(#logo-grad)" mask="url(#${id})"/>
    <path d="M19 17.5v13L30.5 24Z" fill="#fff" opacity=".95"/>
  </svg>`;
}

/* event delegation for simple action buttons */
export function onTap(root, selector, fn) {
  root.addEventListener('click', e => {
    const t = e.target.closest(selector);
    if (t && root.contains(t)) { e.preventDefault(); fn(t, e); }
  });
}

export function applyTheme() {
  const s = state.settings;
  const root = document.documentElement;
  root.dataset.theme = s.theme || 'midnight';
  root.dataset.accent = s.accent || 'sakura';
  const accent = ACCENTS.find(a => a.id === root.dataset.accent) || ACCENTS[0];
  /* Inline variables make every palette work even if a CSS selector is
     missing or a WebView caches an older stylesheet. */
  root.style.setProperty('--accent', accent.a);
  root.style.setProperty('--accent-2', accent.b);
  root.style.setProperty('--on-accent', accent.on || '#ffffff');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', s.theme === 'daylight' ? '#f4f2f9' : (s.theme === 'amoled' ? '#000000' : '#07070c'));
}
