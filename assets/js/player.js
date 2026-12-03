/* Yozora — the player.
   Custom HTML5 + hls.js engine with quality/subtitle/speed menus, gestures,
   resume, skip-intro, autoplay-next, PiP and an honest network panel. */
import { $, icon, esc, fmtTime, fmtSize, clamp, toast, haptic } from './core.js';
import { state, setProgress, lastWatched, setting } from './store.js';
import { getStreams, getEpisodes } from './sources.js';
import { proxied } from './api.js';

let host = null;
let current = null;

export function isPlayerOpen() { return !!host; }

export function closePlayer() {
  if (!host) return;
  try { current?.destroy(); } catch (e) {}
  host.remove();
  host = null;
  current = null;
  document.body.classList.remove('in-player');
  try { window.Android?.setKeepAwake?.(false); window.Android?.setFullscreen?.(false); window.Android?.orientation?.('auto'); } catch (e) {}
}

/** Close the player and, when it was opened by the watch route, land on
    the title details page instead of leaving the user on a dead URL. */
export function exitPlayer() {
  const onWatchRoute = location.hash.startsWith('#/w/');
  const key = current?.series?.key;
  const local = current?.series?.sourceId === 'local';
  closePlayer();
  if (!onWatchRoute) return;
  if (key && !local) location.replace('#/a/' + encodeURIComponent(key));
  else location.replace('#/home');
}

function isHlsUrl(u, type) {
  return type === 'hls' || /\.m3u8(\?|$)/i.test(u || '');
}

function youtubeIdOf(e) {
  if (!e) return '';
  if (e.extra?.youtube) return String(e.extra.youtube);
  const m = String(e.url || '').match(/(?:youtu\.be\/|v=|embed\/)([\w-]{11})/);
  return m ? m[1] : '';
}

/* YouTube's official embedded player. We never extract media URLs: the
   rights holder keeps playback, ads and region locks. */
function openYouTubePlayer(series, eps, startIdx, opts = {}) {
  let idx = clamp(startIdx, 0, eps.length - 1);
  host = document.createElement('div');
  host.className = 'player yt-player';
  host.innerHTML = `
    <iframe id="ytFrame" title="YouTube player" src="about:blank"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
    <div class="yt-top">
      <button class="p-icon" data-yt-close aria-label="Close">${icon('arrow-left')}</button>
      <div class="yt-title"><b id="ytTitle">${esc(series.title)}</b><small id="ytSub"></small></div>
      <button class="p-icon" data-yt-open aria-label="Open in YouTube">${icon('external')}</button>
    </div>
    <div class="yt-bottom">
      <button class="btn sm" data-yt-prev>${icon('skip-back')} Previous</button>
      <span class="yt-note">Official YouTube player</span>
      <button class="btn sm" data-yt-next>Next ${icon('skip-forward')}</button>
    </div>`;
  $('#playerHost').appendChild(host);
  document.body.classList.add('in-player');

  const frame = $('#ytFrame', host);
  const titleEl = $('#ytTitle', host);
  const subEl = $('#ytSub', host);

  function show(i) {
    idx = clamp(i, 0, eps.length - 1);
    const e = eps[idx];
    const vid = youtubeIdOf(e);
    titleEl.textContent = series.title;
    subEl.textContent = (e.number ? `EP ${e.number}` : `Episode ${idx + 1}`) + (e.title ? ' · ' + e.title : '');
    frame.src = vid
      ? `https://www.youtube.com/embed/${encodeURIComponent(vid)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`
      : 'about:blank';
    host.querySelector('[data-yt-prev]').disabled = idx <= 0;
    host.querySelector('[data-yt-next]').disabled = idx >= eps.length - 1;
    if (series.key) {
      try { history.replaceState(null, '', '#/w/' + encodeURIComponent(series.key) + '/' + encodeURIComponent(e.key)); } catch (err) {}
    }
    try { window.Android?.setKeepAwake?.(true); window.Android?.setPlaying?.(true); } catch (err) {}
  }

  host.addEventListener('click', ev => {
    if (ev.target.closest('[data-yt-close]')) { try { window.Android?.setPlaying?.(false); } catch (e) {} exitPlayer(); return; }
    if (ev.target.closest('[data-yt-prev]')) { show(idx - 1); return; }
    if (ev.target.closest('[data-yt-next]')) { show(idx + 1); return; }
    if (ev.target.closest('[data-yt-open]')) {
      const e = eps[idx];
      const vid = youtubeIdOf(e);
      if (vid) window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`, '_blank');
    }
  });

  current = {
    series, eps,
    destroy() {
      try { frame.src = 'about:blank'; } catch (e) {}
      try { window.Android?.setPlaying?.(false); } catch (e) {}
    },
    async switchEpisode(i) { show(i); }
  };
  show(idx);
  return { close: closePlayer };
}

function playableUrl(stream) {
  const needsProxy = isHlsUrl(stream.url, stream.type) || stream.referer || stream.headers;
  if (!needsProxy) return stream.url;
  return proxied(stream.url, { referer: stream.referer, headers: stream.headers });
}

function mediaExt(stream) {
  if (stream.type === 'hls' || /\.m3u8/i.test(stream.url)) return 'm3u8';
  if (/\.webm/i.test(stream.url)) return 'webm';
  return 'mp4';
}

/**
 * Open the full-screen player.
 * @param {{series:object, episodes:object[], index?:number, startAt?:number,
 *          localUrl?:string, localTitle?:string, autoplay?:boolean}} opts
 */
export async function openPlayer(opts) {
  if (host) closePlayer();
  const { series, episodes = [], index = 0, autoplay = true, localUrl = null } = opts || {};
  if (!series) return;

  const eps = localUrl
    ? [{ id: 'local', key: 'local', number: 1, title: opts.localTitle || series.title, duration: 0, url: localUrl }]
    : (episodes.length ? episodes : await getEpisodes(series).catch(() => []));
  if (!eps.length) { toast('No playable episodes found'); return; }

  let idx = clamp(index, 0, eps.length - 1);
  if (youtubeIdOf(eps[idx])) return openYouTubePlayer(series, eps, idx, opts);

  host = document.createElement('div');
  host.className = 'player';
  host.innerHTML = `
    <video id="pVideo" playsinline webkit-playsinline preload="metadata"></video>
    <div class="p-gesture" id="pGesture"></div>
    <div class="p-shade-top"></div><div class="p-shade-bottom"></div>

    <div class="p-controls" id="pControls">
      <div class="p-top">
        <button class="p-icon" data-a="close" aria-label="Close">${icon('arrow-left')}</button>
        <div class="p-title"><b id="pTitle">${esc(series.title)}</b><small id="pSub"></small></div>
        <button class="p-icon" data-a="stats" aria-label="Stats">${icon('zap')}</button>
        <button class="p-icon" data-a="pip" aria-label="Picture in picture">${icon('pip')}</button>
        <button class="p-icon" data-a="menu" aria-label="More">${icon('more')}</button>
      </div>
      <div class="p-center"><div class="p-big" id="pBig">${icon('play')}</div></div>
      <div class="p-bottom">
        <div class="p-timeline" id="pTimeline">
          <div class="p-track">
            <div class="bg"><div class="buf" id="pBuf"></div><div class="fill" id="pFill"></div></div>
            <div class="knob" id="pKnob"></div>
            <div class="markers" id="pMarkers"></div>
          </div>
        </div>
        <div class="p-times"><span id="pCur">0:00</span><span id="pDur">0:00</span></div>
        <div class="p-actions">
          <div class="pa-left">
            <button class="p-icon" data-a="prevEp" aria-label="Previous episode">${icon('skip-back')}</button>
            <button class="p-icon" data-a="rewind" aria-label="Back 10 seconds">${icon('rotate')}</button>
            <button class="p-icon" data-a="play" id="pPlayBtn" aria-label="Play">${icon('pause')}</button>
            <button class="p-icon" data-a="forward" aria-label="Forward 10 seconds">${icon('rotate')}</button>
            <button class="p-icon" data-a="nextEp" aria-label="Next episode">${icon('skip-forward')}</button>
          </div>
          <div class="pa-right">
            <button class="p-icon" data-a="rate" aria-label="Playback speed"><span class="p-rate">1×</span></button>
            <button class="p-icon" data-a="subs" aria-label="Subtitles">${icon('subtitles')}</button>
            <button class="p-icon" data-a="quality" aria-label="Quality">${icon('settings')}</button>
            <button class="p-icon" data-a="mute" aria-label="Mute">${icon('volume')}</button>
            <button class="p-icon" data-a="full" aria-label="Fullscreen">${icon('fullscreen')}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="p-buffering" id="pBuffering"><div class="pb"><div class="ring"></div><small id="pBufText">LOADING</small></div></div>
    <div class="p-error" id="pError">
      ${icon('warning')}
      <b>Playback failed</b>
      <p id="pErrMsg">The source did not respond.</p>
      <div class="hstack wrap" style="justify-content:center">
        <button class="btn sm primary" data-a="retry">Try again</button>
        <button class="btn sm" data-a="nextSource">Next source</button>
        <button class="btn sm ghost" data-a="download">Download</button>
      </div>
    </div>
    <button class="p-skip" id="pSkip">${icon('skip-forward')}<span>Skip intro</span></button>
    <div class="p-stats" id="pStats"></div>
    <div class="p-flash left" id="pFlashL">${icon('chevron-left')}<small>10s</small></div>
    <div class="p-flash right" id="pFlashR">${icon('chevron-right')}<small>10s</small></div>
    <div class="p-slider-pop" id="pSliderPop"></div>
    <div class="p-toast" id="pToast"></div>
  `;
  $('#playerHost').appendChild(host);
  document.body.classList.add('in-player');

  const video = $('#pVideo', host);
  const ac = new AbortController();
  const on = (el, ev, fn, opts) => el.addEventListener(ev, fn, { signal: ac.signal, ...(opts || {}) });

  let hls = null;
  let streams = [];
  let streamIdx = 0;
  let controlsTimer = 0;
  let hideAt = 0;
  let saveTimer = 0;
  let intro = null;
  let outro = null;
  let lastTap = 0;
  let lastTapX = 0;
  let destroyed = false;
  let errCount = 0;
  let resumeAt = opts.startAt ?? 0;
  let lastUiTick = 0;
  let volumeDrag = null;

  const titleEl = $('#pTitle', host);
  const subEl = $('#pSub', host);
  const playBtn = $('#pPlayBtn', host);
  const bigBtn = $('#pBig', host);
  const fill = $('#pFill', host);
  const buf = $('#pBuf', host);
  const knob = $('#pKnob', host);
  const curEl = $('#pCur', host);
  const durEl = $('#pDur', host);
  const controls = $('#pControls', host);
  const buffering = $('#pBuffering', host);
  const errorBox = $('#pError', host);
  const skipBtn = $('#pSkip', host);
  const statsEl = $('#pStats', host);
  const flashL = $('#pFlashL', host);
  const flashR = $('#pFlashR', host);
  const sliderPop = $('#pSliderPop', host);

  const ep = () => eps[idx];
  const hasNext = () => idx < eps.length - 1;
  const hasPrev = () => idx > 0;

  function epLabel(e) {
    if (!e) return '';
    if (e.title && e.number) return `EP ${e.number} · ${e.title}`;
    return e.title || `Episode ${e.number || idx + 1}`;
  }

  function refreshHeader() {
    const e = ep();
    titleEl.textContent = series.title;
    subEl.textContent = epLabel(e) + (streams[streamIdx]?.label ? ` · ${streams[streamIdx].label}` : '');
    $('#pPlayBtn', host).innerHTML = video.paused ? icon('play') : icon('pause');
  }

  /* ------------------------------------------------------------ controls */
  function showControls(keep = false) {
    controls.classList.remove('hidden');
    bigBtn.classList.remove('on');
    clearTimeout(controlsTimer);
    hideAt = Date.now() + 3600;
    if (!video.paused && !keep) controlsTimer = setTimeout(hideControls, 3600);
  }
  function hideControls() {
    if (video.paused || anyMenuOpen() || timelineDragging) return;
    controls.classList.add('hidden');
    bigBtn.classList.add('on');
    setTimeout(() => { if (!video.paused) bigBtn.classList.remove('on'); }, 900);
  }
  function toggleControls() {
    if (controls.classList.contains('hidden')) showControls(); else hideControls();
  }
  function anyMenuOpen() { return !!host.querySelector('.p-menu'); }

  function closeMenus() {
    host.querySelectorAll('.p-menu').forEach(m => m.remove());
    $('#pStats', host).classList.remove('on');
  }

  function pToast(msg, iconName = 'check') {
    const t = $('#pToast', host);
    t.innerHTML = `${icon(iconName)}<span>${esc(msg)}</span>`;
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(() => t.classList.remove('on'), 1200);
  }

  function flash(el, text) {
    el.querySelector('small').textContent = text;
    el.classList.add('on');
    clearTimeout(el._tm);
    el._tm = setTimeout(() => el.classList.remove('on'), 520);
  }

  function togglePlay() {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }

  function seekTo(t) {
    if (!isFinite(video.duration)) return;
    video.currentTime = clamp(t, 0, video.duration - 0.25);
    updateProgress(true);
  }

  function relativeSeek(d) {
    seekTo((video.currentTime || 0) + d);
    if (d < 0) flash(flashL, `${Math.abs(Math.round(d))}s`); else flash(flashR, `+${Math.round(d)}s`);
    haptic(6);
  }

  function updateProgress(force = false) {
    const now = Date.now();
    if (!force && now - lastUiTick < 200) return;
    lastUiTick = now;
    const dur = isFinite(video.duration) ? video.duration : (ep()?.duration || 0);
    const pct = dur ? clamp((video.currentTime / dur) * 100, 0, 100) : 0;
    fill.style.width = pct + '%';
    knob.style.left = pct + '%';
    curEl.textContent = fmtTime(video.currentTime || 0);
    durEl.textContent = fmtTime(dur || 0);
    try {
      if (video.buffered.length) {
        const end = video.buffered.end(video.buffered.length - 1);
        buf.style.width = (dur ? clamp((end / dur) * 100, 0, 100) : 0) + '%';
      }
    } catch (e) {}
    const t = video.currentTime;
    const inIntro = intro && t >= intro.start - 1.5 && t < intro.end - 0.4;
    const inOutro = outro && t >= outro.start - 1.5 && t < outro.end - 0.4;
    if (inIntro || inOutro) {
      const mark = inIntro ? intro : outro;
      skipBtn.classList.add('on');
      skipBtn.dataset.end = String(mark.end);
      skipBtn.querySelector('span').textContent = inIntro ? 'Skip intro' : 'Skip outro';
    } else {
      skipBtn.classList.remove('on');
    }
    if (statsEl.classList.contains('on')) renderStats();
  }

  /* ------------------------------------------------------------ timeline */
  let timelineDragging = false;
  const timeline = $('#pTimeline', host);
  function timelinePct(e) {
    const r = timeline.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1);
  }
  on(timeline, 'pointerdown', e => {
    timelineDragging = true;
    timeline.classList.add('dragging');
    timeline.setPointerCapture(e.pointerId);
    const p = timelinePct(e);
    fill.style.width = p * 100 + '%';
    knob.style.left = p * 100 + '%';
    if (isFinite(video.duration)) curEl.textContent = fmtTime(p * video.duration);
  });
  on(timeline, 'pointermove', e => {
    if (!timelineDragging) return;
    const p = timelinePct(e);
    fill.style.width = p * 100 + '%';
    knob.style.left = p * 100 + '%';
    if (isFinite(video.duration)) curEl.textContent = fmtTime(p * video.duration);
  });
  on(timeline, 'pointerup', e => {
    if (!timelineDragging) return;
    timelineDragging = false;
    timeline.classList.remove('dragging');
    if (isFinite(video.duration)) seekTo(timelinePct(e) * video.duration);
    showControls();
  });
  on(timeline, 'pointercancel', () => { timelineDragging = false; timeline.classList.remove('dragging'); });

  /* ------------------------------------------------------------ gestures */
  const gesture = $('#pGesture', host);
  let gStart = null;
  let gMoved = false;

  on(gesture, 'pointerdown', e => {
    gStart = { x: e.clientX, y: e.clientY, t: Date.now(), vol: video.volume };
    gMoved = false;
    gesture.setPointerCapture(e.pointerId);
  });
  on(gesture, 'pointermove', e => {
    if (!gStart) return;
    const dx = e.clientX - gStart.x;
    const dy = e.clientY - gStart.y;
    if (!gMoved && Math.hypot(dx, dy) > 12) gMoved = true;
    if (!gMoved) return;
    if (Math.abs(dy) > Math.abs(dx) && !volumeDrag) volumeDrag = { side: gStart.x < innerWidth / 2 ? 'left' : 'right' };
    if (volumeDrag && Math.abs(dy) > 6) {
      const ratio = clamp(1 - dy / (innerHeight * 0.55), 0, 1);
      if (volumeDrag.side === 'right') {
        video.volume = ratio;
        video.muted = ratio === 0;
        sliderPop.innerHTML = `${icon(video.muted ? 'mute' : 'volume')}<span>${Math.round(ratio * 100)}%</span>`;
      } else {
        video.style.filter = `brightness(${(0.35 + ratio * 0.65).toFixed(2)})`;
        sliderPop.innerHTML = `<span>${icon('sun')}</span><span>${Math.round(ratio * 100)}%</span>`;
      }
      sliderPop.classList.add('on');
    }
  });
  on(gesture, 'pointerup', e => {
    if (!gStart) return;
    const dx = e.clientX - gStart.x;
    const dy = e.clientY - gStart.y;
    const dt = Date.now() - gStart.t;
    const wasDrag = gMoved;
    gStart = null;
    if (volumeDrag) {
      volumeDrag = null;
      setTimeout(() => sliderPop.classList.remove('on'), 500);
      return;
    }
    if (wasDrag) return;
    const x = e.clientX;
    if (dt < 260 && x < innerWidth * 0.35) {
      const now = Date.now();
      if (now - lastTap < 320 && Math.abs(x - lastTapX) < 60) { relativeSeek(-10); lastTap = 0; return; }
      lastTap = now; lastTapX = x;
      setTimeout(() => { if (lastTap === now) { relativeSeek(-10); lastTap = 0; } }, 330);
    } else if (dt < 260 && x > innerWidth * 0.65) {
      const now = Date.now();
      if (now - lastTap < 320 && Math.abs(x - lastTapX) < 60) { relativeSeek(10); lastTap = 0; return; }
      lastTap = now; lastTapX = x;
      setTimeout(() => { if (lastTap === now) { relativeSeek(10); lastTap = 0; } }, 330);
    } else {
      toggleControls();
    }
    // keep controls visible briefly after interaction
    hideAt = Date.now() + 3600;
  });

  /* ------------------------------------------------------------ menus */
  function menu(title, rowsHtml) {
    closeMenus();
    const m = document.createElement('div');
    m.className = 'p-menu';
    m.innerHTML = `<div class="pm-title">${esc(title)}</div>${rowsHtml}`;
    host.appendChild(m);
    setTimeout(() => {
      const off = ev => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
      document.addEventListener('pointerdown', off, true);
    }, 10);
    showControls(true);
    return m;
  }

  function rateMenu() {
    const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    menu('Playback speed', rates.map(r =>
      `<button data-rate="${r}" class="${video.playbackRate === r ? 'on' : ''}">${icon(r === 1 ? 'check' : 'clock')} ${r === 1 ? 'Normal' : r + '×'}${video.playbackRate === r ? '<span class="chk">' + icon('check') + '</span>' : ''}</button>`
    ).join('')).addEventListener('click', e => {
      const b = e.target.closest('[data-rate]');
      if (!b) return;
      video.playbackRate = Number(b.dataset.rate);
      localStorage.setItem('yozora.rate', b.dataset.rate);
      $('#pRate', host).innerHTML = `<span class="p-rate">${Number(b.dataset.rate)}×</span>`;
      pToast(Number(b.dataset.rate) === 1 ? 'Normal speed' : b.dataset.rate + '× speed');
      closeMenus();
    });
  }

  function qualityMenu() {
    const levels = hls && hls.levels?.length ? hls.levels : [];
    if (!levels.length) {
      menu('Quality', `<button class="on">${icon('check')} Source quality<span class="chk">${icon('check')}</span></button>`);
      return;
    }
    const cur = hls.autoLevelEnabled ? -1 : hls.currentLevel;
    const rows = [`<button data-level="-1" class="${cur === -1 ? 'on' : ''}">${icon('sparkles')} Auto${cur === -1 ? '<span class="chk">' + icon('check') + '</span>' : ''}<span class="k">${levels.length} levels</span></button>`]
      .concat(levels.map((l, i) => `<button data-level="${i}" class="${cur === i ? 'on' : ''}">${icon('tv')} ${l.height ? l.height + 'p' : Math.round((l.bitrate || 0) / 1000) + 'k'}${l.frameRate ? ' · ' + Math.round(l.frameRate) + 'fps' : ''}${cur === i ? '<span class="chk">' + icon('check') + '</span>' : ''}<span class="k">${(l.bitrate ? Math.round(l.bitrate / 1000) + 'k' : '')}</span></button>`))
      .join('');
    menu('Quality', rows).addEventListener('click', e => {
      const b = e.target.closest('[data-level]');
      if (!b) return;
      const lv = Number(b.dataset.level);
      if (lv === -1) { hls.currentLevel = -1; pToast('Auto quality'); }
      else { hls.currentLevel = lv; pToast((hls.levels[lv].height || '') + 'p locked'); }
      closeMenus();
    });
  }

  function subsMenu() {
    let tracks = [];
    if (hls && hls.subtitleTracks?.length) {
      tracks = hls.subtitleTracks.map((t, i) => ({ label: t.name || t.lang || 'Track ' + (i + 1), lang: t.lang, idx: i + 1 }));
    } else if (video.textTracks?.length) {
      tracks = [...video.textTracks].map((t, i) => ({ label: t.label || t.language || 'Track ' + (i + 1), lang: t.language, idx: i }));
    }
    if (!tracks.length) {
      menu('Subtitles', `<button disabled style="opacity:.5">No subtitle tracks</button>`);
      return;
    }
    const currentTrack = hls ? hls.subtitleTrack : [...video.textTracks].findIndex(t => t.mode === 'showing');
    const rows = [`<button data-sub="-1" class="${currentTrack <= 0 ? 'on' : ''}">${icon('mute')} Off${currentTrack <= 0 ? '<span class="chk">' + icon('check') + '</span>' : ''}</button>`]
      .concat(tracks.map(t => `<button data-sub="${t.idx}" class="${currentTrack === t.idx ? 'on' : ''}">${icon('subtitles')} ${esc(t.label)}${t.lang ? `<span class="k">${esc(t.lang)}</span>` : ''}${currentTrack === t.idx ? '<span class="chk">' + icon('check') + '</span>' : ''}</button>`))
      .join('');
    menu('Subtitles', rows).addEventListener('click', e => {
      const b = e.target.closest('[data-sub]');
      if (!b) return;
      const i = Number(b.dataset.sub);
      if (hls) {
        hls.subtitleDisplay = i !== -1;
        hls.subtitleTrack = i === -1 ? -1 : i - 1;
      } else {
        [...video.textTracks].forEach((t, ti) => { t.mode = ti === i ? 'showing' : 'disabled'; });
      }
      pToast(i === -1 ? 'Subtitles off' : 'Subtitles on');
      closeMenus();
    });
  }

  function moreMenu() {
    const e = ep();
    const rows = [
      { a: 'download', i: 'download', t: 'Download episode', s: 'Save for offline' },
      { a: 'source', i: 'link', t: 'Switch source', s: streams[streamIdx]?.label || 'Auto' },
      { a: 'stats', i: 'zap', t: 'Network stats', s: 'Buffer, bitrate, speed' },
      { a: 'pip', i: 'pip', t: 'Picture in picture', s: 'Keep watching while browsing' },
      { a: 'reload', i: 'refresh', t: 'Reload stream', s: '' },
      { a: 'share', i: 'share', t: 'Share title', s: series.title },
    ];
    menu(e ? `${series.title} · ${epLabel(e)}` : series.title, rows.map(r =>
      `<button data-more="${r.a}">${icon(r.i)} ${esc(r.t)}${r.s ? `<span class="k">${esc(r.s)}</span>` : ''}</button>`
    ).join('')).addEventListener('click', ev => {
      const b = ev.target.closest('[data-more]');
      if (!b) return;
      const a = b.dataset.more;
      closeMenus();
      if (a === 'download') downloadCurrent();
      else if (a === 'source') sourceMenu();
      else if (a === 'stats') toggleStats();
      else if (a === 'pip') pip();
      else if (a === 'reload') loadEpisode(idx, { startAt: video.currentTime, keepStream: true });
      else if (a === 'share') {
        const text = `${series.title}${e ? ' — ' + epLabel(e) : ''}`;
        if (window.Android?.share) window.Android.share(series.title, text);
        else if (navigator.share) navigator.share({ title: series.title, text }).catch(() => {});
      }
    });
  }

  function sourceMenu() {
    if (!streams.length) return;
    menu('Sources', streams.map((s, i) =>
      `<button data-stream="${i}" class="${i === streamIdx ? 'on' : ''}">${icon('link')} ${esc(s.label || 'Source ' + (i + 1))}<span class="k">${esc((s.quality || s.type || '').toUpperCase())}</span>${i === streamIdx ? '<span class="chk">' + icon('check') + '</span>' : ''}</button>`
    ).join('')).addEventListener('click', e => {
      const b = e.target.closest('[data-stream]');
      if (!b) return;
      closeMenus();
      const at = video.currentTime;
      streamIdx = Number(b.dataset.stream);
      attachStream(streams[streamIdx], at, true);
    });
  }

  function toggleStats() {
    statsEl.classList.toggle('on');
    if (statsEl.classList.contains('on')) renderStats();
  }

  function renderStats() {
    const lvl = hls && hls.levels?.length ? hls.levels[hls.currentLevel === -1 ? hls.loadLevel : hls.currentLevel] : null;
    const bw = hls && hls.bandwidthEstimate ? hls.bandwidthEstimate : 0;
    const buffered = (() => { try { return video.buffered.length ? video.buffered.end(video.buffered.length - 1) - video.currentTime : 0; } catch (e) { return 0; } })();
    const dropped = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality().droppedVideoFrames : 0;
    const lines = [
      `<b>${streams[streamIdx]?.label || 'Stream'}</b>`,
      `speed &nbsp;${video.playbackRate}×`,
      `buffer &nbsp;${buffered.toFixed(1)}s`,
      `est. bw &nbsp;${bw ? fmtSize(bw) + '/s' : '—'}`,
      lvl ? `level &nbsp;${lvl.height || '?'}p · ${lvl.bitrate ? Math.round(lvl.bitrate / 1000) + 'k' : ''}` : `level &nbsp;source`,
      `dropped &nbsp;${dropped}`,
      hls ? `hls &nbsp;v${(window.Hls?.version || '1.x')}` : `engine &nbsp;native`
    ];
    statsEl.innerHTML = lines.join('<br>');
  }

  /* ------------------------------------------------------------ streams */
  function destroyEngine() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
  }

  async function attachStream(stream, startAt = 0, announce = false) {
    destroyEngine();
    errorBox.classList.remove('on');
    errCount = 0;
    buffering.classList.add('on');
    $('#pBufText', host).textContent = stream.type === 'hls' || isHlsUrl(stream.url, stream.type)
      ? 'CONNECTING HLS' : (stream.torrent ? 'CONNECTING TORRENT' : 'BUFFERING');
    refreshHeader();

    let active = stream;
    if (stream.torrent && window.Android?.torrentAdd && window.Android?.torrentUrl) {
      try {
        if (!stream._torrentId) {
          const id = window.Android.torrentAdd(JSON.stringify({
            url: stream.torrentUrl || stream.url,
            title: stream.title || '',
            series: stream.series || '',
            seriesId: stream.seriesId || '',
            epLabel: stream.epLabel || '',
            fileIndex: stream.fileIndex || -1,
            stream: true
          }));
          if (!id) throw new Error('Torrent could not start');
          stream._torrentId = id;
        }
        const local = window.Android.torrentUrl(stream._torrentId, stream.fileIndex || -1);
        if (!local) throw new Error('Torrent stream URL unavailable');
        active = { ...stream, url: local, type: 'mp4', referer: '' };
      } catch (err) {
        pToast('Torrent error: ' + (err.message || err));
        return;
      }
    }

    const src = playableUrl(active);
    const isHls = isHlsUrl(active.url, active.type);
    const Hls = window.Hls;

    // subtitles supplied by the source
    video.querySelectorAll('track').forEach(t => t.remove());
    (stream.subtitles || []).forEach(sub => {
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.label = sub.label || sub.lang || 'Subtitles';
      tr.srclang = sub.lang || 'en';
      tr.src = proxied(sub.url, { referer: stream.referer });
      if (sub.default) tr.default = true;
      video.appendChild(tr);
    });

    if (isHls && Hls && Hls.isSupported()) {
      hls = new Hls({
        maxBufferLength: state.settings.dataSaver ? 12 : 40,
        maxMaxBufferLength: state.settings.dataSaver ? 30 : 90,
        maxBufferSize: state.settings.dataSaver ? 24 * 1000 * 1000 : 80 * 1000 * 1000,
        backBufferLength: 30,
        lowLatencyMode: false,
        enableWorker: true,
        startLevel: state.settings.defaultQuality === 'auto' ? -1 : 0,
        capLevelToPlayerSize: true,
        xhrSetup: xhr => { xhr.timeout = 30000; }
      });
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data || !data.fatal) return;
        errCount++;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && errCount < 3) { try { hls.recoverMediaError(); pToast('Recovering stream…', 'refresh'); } catch (e) {} return; }
        tryNext('Stream error: ' + (data.details || data.type));
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        buffering.classList.remove('on');
        try { hls.subtitleDisplay = true; } catch (e) {}
        if (startAt > 0) { try { video.currentTime = startAt; } catch (e) {} }
        play();
      });
    } else if (isHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
      if (startAt > 0) video.currentTime = startAt;
      play();
    } else {
      video.src = src;
      if (startAt > 0) video.currentTime = startAt;
      play();
    }
    if (announce) pToast(stream.label || 'Source switched', 'link');
  }

  function play() {
    const p = video.play();
    if (p && p.catch) p.catch(err => {
      // Autoplay guard: show a big play button instead of failing.
      if (err && err.name === 'NotAllowedError') { bigBtn.classList.add('on'); showControls(true); }
    });
  }

  function tryNext(reason) {
    if (destroyed) return;
    if (streamIdx < streams.length - 1) {
      streamIdx++;
      errCount = 0;
      pToast('Trying another source…', 'refresh');
      attachStream(streams[streamIdx], video.currentTime || resumeAt, true);
      return;
    }
    showError(reason || 'No working source');
  }

  function showError(msg) {
    buffering.classList.remove('on');
    errorBox.classList.add('on');
    $('#pErrMsg', host).textContent = msg || 'The source did not respond.';
  }

  /* ------------------------------------------------------------ episode load */
  async function loadEpisode(i, o = {}) {
    if (destroyed) return;
    if (i < 0 || i >= eps.length) return;
    saveProgress(true);
    idx = i;
    const e = ep();
    resumeAt = o.startAt || 0;
    intro = null; outro = null;
    skipBtn.classList.remove('on');
    refreshHeader();
    streams = []; streamIdx = 0;
    destroyEngine();
    buffering.classList.add('on');
    $('#pBufText', host).textContent = 'FINDING SOURCE';
    errorBox.classList.remove('on');

    if (series.key && series.sourceId !== 'local') {
      try { history.replaceState(null, '', '#/w/' + encodeURIComponent(series.key) + '/' + encodeURIComponent(e.key)); } catch (err) {}
    }

    let list = [];
    if (series.sourceId === 'local' && e.url) {
      list = [{ url: e.url, type: 'mp4', quality: 'Source', label: 'On device' }];
    } else {
      try { list = await getStreams(series, e); } catch (err) { list = []; }
    }
    if (!list.length) { showError('No playable source was found for this episode.'); return; }
    streams = list;
    streamIdx = clamp(o.keepStream ? (o.streamIdx ?? streamIdx) : 0, 0, list.length - 1);
    attachStream(streams[streamIdx], resumeAt || 0);
    updateNav();
    loadSkipMarkers(e);
  }

  function updateNav() {
    host.querySelector('[data-a="prevEp"]').style.opacity = hasPrev() ? '' : '.3';
    host.querySelector('[data-a="nextEp"]').style.opacity = hasNext() ? '' : '.3';
    $('#pSkip', host).style.display = '';
  }

  /* ------------------------------------------------------------ skip intro */
  async function loadSkipMarkers(e) {
    const malId = series.malId;
    if (!malId || !e.number || (setting('skipIntro') === false && setting('skipOutro') === false)) return;
    const dur = Math.round(video.duration || e.duration || 0);
    const url = `https://api.aniskip.com/v2/skip-times/${malId}/${e.number}?types=op&types=ed&episodeLength=${dur}`;
    try {
      const res = await fetch(proxied(url), { signal: ac.signal });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.found || !Array.isArray(data.results)) return;
      for (const r of data.results) {
        if (r.skipType === 'op' && setting('skipIntro') !== false) intro = { start: r.interval.startTime, end: r.interval.endTime };
        if (r.skipType === 'ed' && setting('skipOutro') !== false) outro = { start: r.interval.startTime, end: r.interval.endTime };
      }
      if (outro) {
        $('#pMarkers', host).innerHTML = `<i class="mk" style="left:${(outro.start / (dur || 1)) * 100}%"></i>`;
      }
    } catch (err) {}
  }

  /* ------------------------------------------------------------ progress */
  function saveProgress(force = false) {
    if (!series.key || destroyed) return;
    const e = ep();
    if (!e) return;
    const pos = video.currentTime || 0;
    const dur = isFinite(video.duration) ? video.duration : (e.duration || 0);
    if (pos < 3) return;
    setProgress(series, e.key, e.title, pos, dur, { episodeNumber: e.number });
  }

  function downloadCurrent() {
    const s = streams[streamIdx];
    const e = ep();
    if (!s) { toast('No source available to download'); return; }
    if (!window.Android?.download) { toast('Downloads need the Android app'); return; }
    if (isHlsUrl(s.url, s.type)) {
      toast('HLS can’t be saved by the built-in downloader yet — pick an MP4 source');
      return;
    }
    const ext = mediaExt(s);
    const name = `${series.title} - ${e.number ? 'EP' + e.number : e.title || 'video'}.${ext === 'm3u8' ? 'mp4' : ext}`;
    const id = window.Android.download(JSON.stringify({
      url: s.url,
      title: name,
      series: series.title,
      seriesId: series.key,
      epLabel: e.title,
      referer: s.referer || '',
      headers: s.headers || '',
      conns: state.settings.conns || 4
    }));
    if (id) { toast('Download queued'); window.dispatchEvent(new CustomEvent('yozora:downloads')); }
    else toast('Could not start download');
  }

  function pip() {
    if (document.pictureInPictureEnabled && document.pictureInPictureElement !== video) {
      video.requestPictureInPicture().catch(() => window.Android?.enterPip?.());
      return;
    }
    if (window.Android?.enterPip) window.Android.enterPip();
    else toast('Picture-in-picture is not available here');
  }

  function toggleFullscreen() {
    const isFull = !!document.fullscreenElement || host.classList.contains('pseudo-full');
    if (isFull) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      host.classList.remove('pseudo-full');
      try { window.Android?.setFullscreen?.(false); window.Android?.orientation?.('auto'); } catch (e) {}
      toast('Tap fullscreen again to rotate');
    } else {
      host.classList.add('pseudo-full');
      try { window.Android?.setFullscreen?.(true); window.Android?.orientation?.(innerWidth > innerHeight ? 'landscape' : (screen.orientation?.type?.startsWith('landscape') ? 'landscape' : 'auto')); } catch (e) {}
      if (host.requestFullscreen) host.requestFullscreen().catch(() => {});
    }
    setTimeout(() => showControls(), 250);
  }

  /* ------------------------------------------------------------ events */
  on($('#pBig', host), 'click', togglePlay);
  on(skipBtn, 'click', () => { seekTo(Number(skipBtn.dataset.end || 0)); skipBtn.classList.remove('on'); });
  on(errorBox, 'click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'retry') { errCount = 0; attachStream(streams[streamIdx] || { url: '', type: 'mp4' }, video.currentTime || 0); }
    if (a === 'nextSource') tryNext();
    if (a === 'download') downloadCurrent();
  });

  on(host, 'click', e => {
    const btn = e.target.closest('[data-a]');
    if (!btn) return;
    const a = btn.dataset.a;
    switch (a) {
      case 'close':
        exitPlayer();
        break;
      case 'play': togglePlay(); showControls(); break;
      case 'rewind': relativeSeek(-10); showControls(); break;
      case 'forward': relativeSeek(10); showControls(); break;
      case 'prevEp':
        if (hasPrev()) { if (video.currentTime > 8) toast('Resuming previous episode from start'); loadEpisode(idx - 1); }
        else pToast('First episode', 'info');
        break;
      case 'nextEp':
        if (hasNext()) loadEpisode(idx + 1);
        else pToast('Last episode', 'info');
        break;
      case 'rate': rateMenu(); break;
      case 'subs': subsMenu(); break;
      case 'quality': qualityMenu(); break;
      case 'mute':
        video.muted = !video.muted;
        btn.innerHTML = icon(video.muted ? 'mute' : 'volume');
        btn.classList.toggle('on', video.muted);
        pToast(video.muted ? 'Muted' : 'Sound on', video.muted ? 'mute' : 'volume');
        break;
      case 'full': toggleFullscreen(); break;
      case 'menu': moreMenu(); break;
      case 'stats': toggleStats(); break;
      case 'pip': pip(); break;
    }
    showControls();
  });

  on(video, 'play', () => {
    playBtn.innerHTML = icon('pause');
    bigBtn.classList.remove('on');
    buffering.classList.remove('on');
    try { window.Android?.setKeepAwake?.(true); window.Android?.setPlaying?.(true); } catch (e) {}
    scheduleHide();
  });
  on(video, 'pause', () => {
    playBtn.innerHTML = icon('play');
    bigBtn.classList.add('on');
    controls.classList.remove('hidden');
    clearTimeout(controlsTimer);
    saveProgress(true);
    try { window.Android?.setPlaying?.(false); } catch (e) {}
  });
  on(video, 'waiting', () => { buffering.classList.add('on'); });
  on(video, 'playing', () => { buffering.classList.remove('on'); errorBox.classList.remove('on'); errCount = 0; });
  on(video, 'canplay', () => { buffering.classList.remove('on'); });
  on(video, 'timeupdate', () => { updateProgress(); saveProgress(); });
  on(video, 'progress', () => updateProgress(true));
  on(video, 'durationchange', () => updateProgress(true));
  on(video, 'volumechange', () => {
    $('#pControls [data-a="mute"]').innerHTML = icon(video.muted || video.volume === 0 ? 'mute' : 'volume');
  });
  on(video, 'ended', () => {
    saveProgress(true);
    const e = ep();
    if (series.key) { try { setProgress(series, e.key, e.title, video.duration || 0, video.duration || 0, { episodeNumber: e.number }); } catch (err) {} }
    if (state.settings.autoNext && hasNext()) {
      pToast('Next episode', 'skip-forward');
      setTimeout(() => { if (!destroyed) loadEpisode(idx + 1); }, 900);
    } else {
      showControls(true);
      bigBtn.classList.add('on');
    }
  });
  on(video, 'error', () => {
    const err = video.error;
    const msg = err ? (err.code === 4 ? 'This format is not supported by the device.' : 'The media stream failed to load.') : 'Playback error.';
    if (streams.length > 1 && streamIdx < streams.length - 1) tryNext(msg); else showError(msg);
  });

  document.addEventListener('keydown', onKey, { signal: ac.signal });
  function onKey(e) {
    if (!host) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); showControls(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); relativeSeek(10); showControls(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); relativeSeek(-10); showControls(); }
    else if (e.key === 'ArrowUp') { video.volume = clamp(video.volume + 0.1, 0, 1); video.muted = false; pToast(Math.round(video.volume * 100) + '%', 'volume'); }
    else if (e.key === 'ArrowDown') { video.volume = clamp(video.volume - 0.1, 0, 1); pToast(Math.round(video.volume * 100) + '%', 'volume'); }
    else if (e.key === 'm') { video.muted = !video.muted; }
    else if (e.key === 'f') { toggleFullscreen(); }
    else if (e.key === 'Escape') { if (anyMenuOpen()) closeMenus(); else if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else exitPlayer(); }
  }

  on(document, 'fullscreenchange', () => {
    if (!document.fullscreenElement) host.classList.remove('pseudo-full');
  });

  function scheduleHide() {
    clearTimeout(controlsTimer);
    if (video.paused || anyMenuOpen()) return;
    controlsTimer = setTimeout(hideControls, 3600);
  }

  {
    const r = Number(localStorage.getItem('yozora.rate') || 0);
    if (r >= 0.5 && r <= 2) video.playbackRate = r;
    $('#pRate', host).innerHTML = `<span class="p-rate">${video.playbackRate}×</span>`;
  }
  try { if (window.Android?.setFullscreen) window.Android.setFullscreen(false); } catch (e) {}

  // Watchdog: if nothing plays in 22s, show a helpful error.
  const watchdog = setTimeout(() => {
    if (destroyed) return;
    if (video.currentTime === 0 && video.readyState < 2 && !errorBox.classList.contains('on')) {
      if (streams.length > 1) tryNext('Source timed out'); else showError('The source is taking too long. Try another source.');
    }
  }, 22000);

  const saveTick = setInterval(() => { if (!video.paused) saveProgress(true); }, 5000);

  current = {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(watchdog);
      clearTimeout(controlsTimer);
      clearInterval(saveTick);
      saveProgress(true);
      try { ac.abort(); } catch (e) {}
      destroyEngine();
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
    },
    series, eps,
    async switchEpisode(i) { await loadEpisode(i); }
  };

  refreshHeader();
  showControls();
  await loadEpisode(idx, { startAt: resumeAt || (isFinite(opts.startAt) ? opts.startAt : 0) });

  // If no explicit resume, pick up where the user left off.
  if (!opts.startAt && series.key && !localUrl) {
    const last = lastWatched(series.key);
    const e = ep();
    if (last && last.epKey === e?.key && last.dur > 0 && last.pos > 5 && last.pos / last.dur < 0.96) {
      const go = () => { if (!destroyed) { video.currentTime = last.pos; pToast('Resumed at ' + fmtTime(last.pos), 'history'); } };
      if (video.readyState >= 1) go(); else on(video, 'loadedmetadata', go, { once: true });
    }
  }

  function updateVolumeIcon() {
    const btn = $('#pControls [data-a="mute"]');
    if (btn) btn.innerHTML = icon(video.muted || video.volume === 0 ? 'mute' : 'volume');
  }
  updateVolumeIcon();
  updateNav();

  return { close: closePlayer };
}

/* Convenience for local files. */
export function playLocal({ title, url, seriesKey = 'local', epTitle = '' }) {
  const series = {
    key: seriesKey, sourceId: 'local', sid: 'local',
    title, english: title, cover: '', year: null
  };
  return openPlayer({
    series,
    episodes: [{ id: 'local', key: 'local', number: 1, title: epTitle || title, url, duration: 0 }],
    localUrl: url
  });
}
