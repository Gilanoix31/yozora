/* Yozora — Airing schedule */
import { $, esc, icon, imgHtml, emptyState, toast, fmtTime, fmtAgo, seriesHref, hueOf } from '../core.js';
import { state, titleOf } from '../store.js';
import { scheduleForWeek } from '../api.js';

const DAY_MS = 86400000;
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function startOfWeek(offset = 0) {
  const now = new Date();
  const day = now.getDay() === 0 ? 7 : now.getDay();
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(now.getDate() - (day - 1) + offset * 7);
  return d;
}

function dayKey(ts) {
  const d = new Date(ts * 1000);
  return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
}

function timeLeft(ts) {
  const diff = ts * 1000 - Date.now();
  if (diff <= 0) return 'aired';
  const m = Math.floor(diff / 60000);
  if (m < 60) return 'in ' + m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return 'in ' + h + 'h ' + (m % 60) + 'm';
  return 'in ' + Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}

export async function mount(view) {
  let alive = true;
  let offset = 0;
  let entries = [];
  let selected = new Date();
  let loading = false;
  let trackedOnly = false;

  view.innerHTML = shell();
  const listHost = $('#schedList', view);

  function shell() {
    const week = startOfWeek(offset);
    const today = new Date();
    const days = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(week.getTime() + i * DAY_MS);
      const isToday = d.toDateString() === today.toDateString();
      return `<button class="day ${isToday ? 'today' : ''} ${d.toDateString() === selected.toDateString() ? 'active' : ''}" data-day="${i}">
        <small>${DOW[i]}</small><b>${d.getDate()}</b></button>`;
    }).join('');
    return `<div class="page">
      <header class="topbar">
        <div class="greet"><small>This week</small><b>Schedule</b></div>
        <button class="chip" id="trackedChip">${icon('heart')} Mine</button>
        <button class="iconbtn" id="refresh" aria-label="Refresh">${icon('refresh')}</button>
      </header>
      <div class="week" id="week">${days}</div>
      <div class="hstack" style="padding:0 20px 10px;justify-content:space-between">
        <button class="chip" id="prevWeek">${icon('chevron-left')} Prev</button>
        <span class="dim" style="font-size:11px" id="weekLabel">${week.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(week.getTime() + 6 * DAY_MS).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        <button class="chip" id="nextWeek">Next ${icon('chevron-right')}</button>
      </div>
      <div class="section" id="schedList"><div class="load-more"><div class="spinner"></div></div></section>
      <div style="height:22px"></div>
    </div>`;
  }

  function subset() {
    const key = dayKey(selected.getTime() / 1000);
    return entries.filter(a => dayKey(a.airingAt) === key).sort((a, b) => a.airingAt - b.airingAt);
  }

  function renderList() {
    if (!alive) return;
    let list = subset();
    if (trackedOnly) list = list.filter(a => state.library['anilist:' + a.media.anilistId]);
    if (!list.length) {
      listHost.innerHTML = emptyState({
        iconName: 'calendar',
        title: loading ? 'Loading schedule…' : (trackedOnly ? 'Nothing tracked airs today' : 'Nothing airs this day'),
        text: trackedOnly ? 'Add shows to your library and they will be flagged here.' : 'Try another day, or switch weeks with the arrows above.'
      });
      return;
    }
    listHost.innerHTML = `<div class="schedule-list">${list.map(a => {
      const m = a.media;
      const d = new Date(a.airingAt * 1000);
      const tracked = !!state.library['anilist:' + m.anilistId];
      const aired = a.airingAt * 1000 <= Date.now();
      return `<a class="sched" href="${seriesHref(m)}">
        <div class="st"><b>${esc(d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</b><small>${aired ? 'aired' : timeLeft(a.airingAt)}</small></div>
        <div class="si">${imgHtml(m.cover, titleOf(m), '', { hue: hueOf(m) })}</div>
        <div class="sb">
          <b>${esc(titleOf(m))}</b>
          <small>Episode ${a.episode}${m.episodes ? ' of ' + m.episodes : ''}${tracked ? ' · in your library' : ''}</small>
        </div>
        ${tracked ? `<span class="badge accent">${icon('heart')}</span>` : (aired ? '' : `<span class="countdown">${esc(timeLeft(a.airingAt))}</span>`)}
      </a>`;
    }).join('')}</div>`;
  }

  async function load() {
    if (loading) return;
    loading = true;
    renderList();
    try {
      const rows = await scheduleForWeek(offset);
      if (!alive) return;
      entries = rows;
      if (offset === 0) {
        // default to today if it has entries, otherwise the first day with data
        const todayEntries = rows.filter(a => dayKey(a.airingAt) === dayKey(Date.now() / 1000));
        if (!todayEntries.length && rows.length) {
          const first = new Date(rows[0].airingAt * 1000);
          first.setHours(0, 0, 0, 0);
          selected = first;
        } else selected = new Date();
      }
      renderList();
    } catch (err) {
      if (!alive) return;
      listHost.innerHTML = emptyState({
        iconName: 'wifi', title: 'Schedule unavailable',
        text: 'AniList airing data could not be loaded. ' + (err.message || ''),
        action: `<button class="btn primary" data-retry>Retry</button>`
      });
    } finally { loading = false; }
  }

  function refreshDays() {
    const week = startOfWeek(offset);
    const today = new Date();
    $('#week', view).innerHTML = Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(week.getTime() + i * DAY_MS);
      const isToday = d.toDateString() === today.toDateString();
      return `<button class="day ${isToday ? 'today' : ''} ${d.toDateString() === selected.toDateString() ? 'active' : ''}" data-day="${i}">
        <small>${DOW[i]}</small><b>${d.getDate()}</b></button>`;
    }).join('');
    const lbl = $('#weekLabel', view);
    if (lbl) lbl.textContent = `${week.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(week.getTime() + 6 * DAY_MS).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  }

  view.addEventListener('click', async e => {
    const day = e.target.closest('[data-day]');
    if (day) {
      const d = new Date(startOfWeek(offset).getTime() + Number(day.dataset.day) * DAY_MS);
      selected = d;
      refreshDays();
      renderList();
      return;
    }
    if (e.target.closest('#prevWeek')) { offset--; selected = startOfWeek(offset); refreshDays(); load(); return; }
    if (e.target.closest('#nextWeek')) { offset++; selected = startOfWeek(offset); refreshDays(); load(); return; }
    if (e.target.closest('#refresh')) { load(); return; }
    if (e.target.closest('#trackedChip')) {
      trackedOnly = !trackedOnly;
      $('#trackedChip', view).classList.toggle('active', trackedOnly);
      renderList();
      return;
    }
    if (e.target.closest('[data-retry]')) { load(); return; }
  });

  load();
  const tick = setInterval(() => { if (alive && !document.hidden) renderList(); }, 60000);

  return () => { alive = false; clearInterval(tick); };
}
