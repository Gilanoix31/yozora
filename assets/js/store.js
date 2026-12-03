/* Yozora — persistent state */
const KEY = 'yozora.state.v1';

export const DEFAULT_SETTINGS = {
  theme: 'midnight',
  accent: 'sakura',
  nsfw: false,
  titleLanguage: 'english',
  displayName: '',
  autoNext: true,
  skipIntro: true,
  skipOutro: true,
  defaultQuality: 'auto',
  playbackRate: 1,
  gestures: true,
  subtitleSize: 100,
  subtitleBg: 55,
  autoPip: true,
  turbo: true,
  conns: 4,
  prefetchMB: 24,
  dataSaver: false,
  libraryView: 'grid',
  librarySort: 'recent',
  notifyAiring: false,
  anilistToken: '',
  anilistUser: null,
  onboarded: false,
  reduceMotion: false
};

/* Third-party Aniyomi-format extension repositories, supplied by the user.
   Their indexes describe compiled APKs; Yozora catalogues and downloads them,
   but cannot execute them inside its sandboxed WebView. */
export const DEFAULT_REPOS = [
  {
    id: 'yuzono',
    name: 'Yuzono Anime Repo',
    url: 'https://raw.githubusercontent.com/yuzono/anime-repo/repo/index.min.json',
    apkBase: 'apk/'
  },
  {
    id: 'secozzi',
    name: 'Secozzi Extensions',
    url: 'https://raw.githubusercontent.com/Secozzi/aniyomi-extensions/refs/heads/repo/index.min.json'
  },
  {
    id: 'cursedyomi',
    name: 'CursedYomi',
    url: 'https://raw.githubusercontent.com/Claudemirovsky/cursedyomi-extensions/repo/index.min.json',
    apkBase: 'apk/'
  }
];

export const STATUSES = {
  CURRENT: { label: 'Watching', short: 'Watching', color: 'var(--accent)' },
  PLANNING: { label: 'Planning', short: 'Planning', color: '#8b5cf6' },
  COMPLETED: { label: 'Completed', short: 'Done', color: '#3ddc97' },
  PAUSED: { label: 'On hold', short: 'On hold', color: '#ffb648' },
  DROPPED: { label: 'Dropped', short: 'Dropped', color: '#ff5d6c' },
  REPEATING: { label: 'Rewatching', short: 'Rewatch', color: '#22d3ee' }
};

function fresh() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    library: {},
    history: {},
    extensions: [],
    repos: DEFAULT_REPOS.map(r => ({ ...r })),
    disabledSources: [],
    stats: { seconds: 0, episodes: 0 },
    recentSearches: [],
    version: 1
  };
}

function migrate(data) {
  const base = fresh();
  if (!data || typeof data !== 'object') return base;
  const out = {
    ...base,
    ...data,
    settings: { ...base.settings, ...(data.settings || {}) },
    library: data.library && typeof data.library === 'object' ? data.library : {},
    history: data.history && typeof data.history === 'object' ? data.history : {},
    extensions: Array.isArray(data.extensions) ? data.extensions : [],
    repos: Array.isArray(data.repos) ? data.repos : base.repos,
    disabledSources: Array.isArray(data.disabledSources) ? data.disabledSources : [],
    stats: { ...base.stats, ...(data.stats || {}) },
    recentSearches: Array.isArray(data.recentSearches) ? data.recentSearches : []
  };
  return out;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return migrate(JSON.parse(raw));
  } catch (e) {
    return fresh();
  }
}

export const state = load();
let saveTimer = 0;

export function save(now = false) {
  clearTimeout(saveTimer);
  const run = () => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* quota */ }
  };
  if (now) run(); else saveTimer = setTimeout(run, 220);
}

export function resetAll() {
  const f = fresh();
  Object.keys(state).forEach(k => delete state[k]);
  Object.assign(state, f);
  save(true);
}

export function importState(obj) {
  const next = migrate(obj);
  Object.keys(state).forEach(k => delete state[k]);
  Object.assign(state, next);
  save(true);
  emit('settings', { key: '*', value: null });
  emit('library', { key: '*', action: 'import' });
}

/* ---------------------------------------------------------------- settings */
export function setSetting(key, value) {
  state.settings[key] = value;
  save();
  emit('settings', { key, value });
}
export function setting(key) { return state.settings[key]; }

/* ---------------------------------------------------------------- library */
export function libEntry(key) { return state.library[key] || null; }

export function addToLibrary(series, status = 'CURRENT') {
  const key = series.key;
  const existing = state.library[key];
  const now = Date.now();
  state.library[key] = {
    key,
    series: slim(series),
    status,
    score: existing?.score ?? 0,
    progress: existing?.progress ?? 0,
    notes: existing?.notes ?? '',
    addedAt: existing?.addedAt ?? now,
    updatedAt: now,
    totalEpisodes: series.episodes || existing?.totalEpisodes || 0,
    watched: existing?.watched || {}
  };
  save(true);
  emit('library', { key, action: 'add' });
  return state.library[key];
}

export function updateLibrary(key, patch) {
  const e = state.library[key];
  if (!e) return null;
  Object.assign(e, patch, { updatedAt: Date.now() });
  save(true);
  emit('library', { key, action: 'update' });
  return e;
}

export function removeFromLibrary(key) {
  delete state.library[key];
  save(true);
  emit('library', { key, action: 'remove' });
}

export function setProgress(series, epKey, epName, pos, dur, extra = {}) {
  const key = series.key;
  const hk = key + '||' + epKey;
  const old = state.history[hk];
  if (dur > 0 && pos / dur > 0.965) {
    pos = 0;
  }
  state.history[hk] = {
    key,
    epKey,
    epName: epName || '',
    series: slim(series),
    pos: Math.max(0, Math.round(pos)),
    dur: Math.round(dur || 0),
    updatedAt: Date.now(),
    ...extra
  };
  if (old && old.dur > 0) {
    const delta = Math.max(0, Math.min(dur || 0, pos) - Math.min(old.pos, old.dur));
    if (delta > 0) state.stats.seconds += delta;
  } else if (pos > 0) {
    state.stats.seconds += Math.min(pos, dur || pos);
  }
  const entry = state.library[key];
  if (entry) {
    entry.updatedAt = Date.now();
    entry.progress = Math.max(entry.progress || 0, Number(extra.episodeNumber || 0));
    entry.lastEp = epKey;
    entry.watched = entry.watched || {};
    if (dur > 0 && pos / dur > 0.9) entry.watched[epKey] = 1;
    if (entry.status === 'PLANNING') entry.status = 'CURRENT';
  }
  save();
  return state.history[hk];
}

export function historyFor(seriesKey) {
  return Object.values(state.history)
    .filter(h => h.key === seriesKey)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function lastWatched(seriesKey) {
  const list = historyFor(seriesKey);
  return list[0] || null;
}

export function continueWatching(limit = 14) {
  const bySeries = new Map();
  Object.values(state.history).forEach(h => {
    if (!h.series) return;
    if (h.dur > 0 && h.pos / h.dur > 0.97) return;
    const prev = bySeries.get(h.key);
    if (!prev || prev.updatedAt < h.updatedAt) bySeries.set(h.key, h);
  });
  return [...bySeries.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

export function libraryList(status = 'ALL') {
  let list = Object.values(state.library);
  if (status !== 'ALL') list = list.filter(e => e.status === status);
  const sort = state.settings.librarySort;
  if (sort === 'title') list.sort((a, b) => titleOf(a.series).localeCompare(titleOf(b.series)));
  else if (sort === 'score') list.sort((a, b) => (b.score || 0) - (a.score || 0));
  else if (sort === 'progress') list.sort((a, b) => (b.progress || 0) - (a.progress || 0));
  else list.sort((a, b) => b.updatedAt - a.updatedAt);
  return list;
}

export function titleOf(series) {
  if (!series) return 'Unknown';
  const lang = state.settings.titleLanguage;
  if (lang === 'romaji') return series.title || series.alt || 'Unknown';
  if (lang === 'native') return series.native || series.title || series.alt || 'Unknown';
  return series.english || series.title || series.alt || 'Unknown';
}

export function slim(s) {
  return {
    key: s.key, sourceId: s.sourceId, sid: s.sid,
    title: s.title, english: s.english, native: s.native,
    alt: s.alt, cover: s.cover, banner: s.banner,
    year: s.year, score: s.score, format: s.format,
    episodes: s.episodes, description: s.description,
    genres: s.genres, color: s.color, isAdult: s.isAdult,
    status: s.status, duration: s.duration, anilistId: s.anilistId,
    malId: s.malId || 0, sourceName: s.sourceName, extra: s.extra || null
  };
}

/* ---------------------------------------------------------------- search */
export function rememberSearch(q) {
  q = String(q || '').trim();
  if (!q || q.length < 2) return;
  state.recentSearches = [q, ...state.recentSearches.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  save();
}

/* ---------------------------------------------------------------- events */
const bus = new EventTarget();
export function emit(type, detail) { bus.dispatchEvent(new CustomEvent(type, { detail })); }
export function on(type, fn) { bus.addEventListener(type, fn); return () => bus.removeEventListener(type, fn); }
