/* Yozora — HTTP + AniList API layer */
import { state } from './store.js';

const TIMEOUT = 12000;
const mem = new Map();

function timeoutSignal(ms = TIMEOUT) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return { signal: c.signal, clear: () => clearTimeout(t) };
}

export async function httpJson(path, opts = {}) {
  const { signal, clear } = timeoutSignal(opts.timeout || TIMEOUT);
  try {
    const headers = { Accept: 'application/json', ...(opts.headers || {}) };
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, { ...opts, headers, signal });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const msg = data?.message || data?.errors?.[0]?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  } finally { clear(); }
}

export function stripHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------------------------------------------------------------- anilist */
const MEDIA_FIELDS = `
  id idMal title { romaji english native } coverImage { extraLarge large color } bannerImage
  description(asHtml: false) genres averageScore popularity favourites status format episodes duration
  season seasonYear isAdult studios(isMain: true) { nodes { name } }
  nextAiringEpisode { episode airingAt timeUntilAiring } trailer { id site thumbnail } siteUrl
`;

export async function gql(query, variables = {}, opts = {}) {
  const token = state.settings.anilistToken;
  const key = JSON.stringify([query, variables, token ? token.slice(-8) : '']);
  const now = Date.now();
  if (opts.cache !== false) {
    const hit = mem.get(key);
    if (hit && hit.exp > now) return hit.data;
  }
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await httpJson('/api/anilist', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, variables })
      });
      if (res?.errors?.length) {
        const e = new Error(res.errors.map(x => x.message).join('; '));
        throw e;
      }
      // GraphQL wraps every result in `{ data: ... }`. Callers throughout the
      // app read `r.Page`, `r.Media`, `r.Viewer`, etc. directly, so unwrap here.
      const data = res && typeof res === 'object' && 'data' in res ? res.data : res;
      if (opts.cache !== false) mem.set(key, { data, exp: now + (opts.ttl || 4 * 60 * 1000) });
      return data;
    } catch (e) {
      lastErr = e;
      if (e.status === 429) throw new Error('AniList rate limit — try again in a minute');
      // Retry only transient server errors. A network failure would otherwise
      // double the wait and leave the home screen on skeletons for 24+ seconds.
      if (attempt === 0 && e.status >= 500) await new Promise(r => setTimeout(r, 500));
    }
  }
  throw lastErr;
}

export function mapMedia(m) {
  if (!m) return null;
  return {
    key: 'anilist:' + m.id,
    sourceId: 'anilist',
    sid: String(m.id),
    anilistId: m.id,
    malId: m.idMal || 0,
    sourceName: 'AniList',
    title: m.title?.romaji || m.title?.english || '',
    english: m.title?.english || '',
    native: m.title?.native || '',
    alt: m.title?.native || m.title?.english || '',
    cover: m.coverImage?.extraLarge || m.coverImage?.large || '',
    banner: m.bannerImage || '',
    color: m.coverImage?.color || '',
    year: m.seasonYear || null,
    score: m.averageScore || 0,
    format: m.format || '',
    status: m.status || '',
    episodes: m.episodes || 0,
    duration: m.duration || 0,
    genres: m.genres || [],
    description: stripHtml(m.description || ''),
    isAdult: !!m.isAdult,
    studios: (m.studios?.nodes || []).map(s => s.name).filter(Boolean),
    nextEp: m.nextAiringEpisode || null,
    trailer: m.trailer || null,
    siteUrl: m.siteUrl || '',
    popularity: m.popularity || 0,
    favourites: m.favourites || 0,
    season: m.season || ''
  };
}

export function currentSeason(d = new Date()) {
  const m = d.getMonth();
  const season = m < 3 ? 'WINTER' : m < 6 ? 'SPRING' : m < 9 ? 'SUMMER' : 'FALL';
  return { season, year: d.getFullYear() };
}

export async function trending(page = 1, perPage = 18) {
  const q = `query($page:Int,$perPage:Int,$adult:Boolean){
    Page(page:$page,perPage:$perPage){
      pageInfo{hasNextPage total}
      media(type:ANIME,sort:TRENDING_DESC,isAdult:$adult){${MEDIA_FIELDS}}
    }
  }`;
  const r = await gql(q, { page, perPage, adult: false });
  return { list: (r.Page.media || []).map(mapMedia), pageInfo: r.Page.pageInfo };
}

export async function seasonal(page = 1, perPage = 18, sort = 'POPULARITY_DESC') {
  const { season, year } = currentSeason();
  const q = `query($page:Int,$perPage:Int,$season:MediaSeason,$year:Int,$sort:[MediaSort]){
    Page(page:$page,perPage:$perPage){
      pageInfo{hasNextPage total}
      media(type:ANIME,season:$season,seasonYear:$year,sort:$sort,isAdult:false){${MEDIA_FIELDS}}
    }
  }`;
  const r = await gql(q, { page, perPage, season, year, sort: [sort] });
  return { list: (r.Page.media || []).map(mapMedia), pageInfo: r.Page.pageInfo };
}

export async function topRated(page = 1, perPage = 18) {
  const q = `query($page:Int,$perPage:Int){
    Page(page:$page,perPage:$perPage){
      pageInfo{hasNextPage}
      media(type:ANIME,sort:SCORE_DESC,isAdult:false){${MEDIA_FIELDS}}
    }
  }`;
  const r = await gql(q, { page, perPage });
  return { list: (r.Page.media || []).map(mapMedia), pageInfo: r.Page.pageInfo };
}

export async function searchAnime({ q = '', page = 1, perPage = 24, genres = [], year = '', season = '', format = '', sort = 'SEARCH_MATCH', status = null } = {}) {
  const nsfw = state.settings.nsfw;
  const optional = ['$search:String', '$genres:[String]', '$year:Int', '$season:MediaSeason', '$format:MediaFormat', '$status:MediaStatus'];
  const used = [];
  const vars = { page, perPage, sort: [sort] };
  const parts = ['type:ANIME', 'sort:$sort'];
  if (q) { used.push('$search:String'); vars.search = q; parts.push('search:$search'); }
  if (genres.length) { used.push('$genres:[String]'); vars.genres = genres; parts.push('genre_in:$genres'); }
  if (year) { used.push('$year:Int'); vars.year = Number(year); parts.push('seasonYear:$year'); }
  if (season) { used.push('$season:MediaSeason'); vars.season = season; parts.push('season:$season'); }
  if (format) { used.push('$format:MediaFormat'); vars.format = format; parts.push('format:$format'); }
  if (status) { used.push('$status:MediaStatus'); vars.status = status; parts.push('status:$status'); }
  if (!nsfw) parts.push('isAdult:false');
  const decl = ['$page:Int', '$perPage:Int', ...used, '$sort:[MediaSort]'].join(',');
  const r = await gql(`query(${decl}){
    Page(page:$page,perPage:$perPage){
      pageInfo{hasNextPage total}
      media(${parts.join(',')}){${MEDIA_FIELDS}}
    }
  }`, vars);
  return { list: (r.Page.media || []).map(mapMedia), pageInfo: r.Page.pageInfo };
}

/* Curated collection query used by the built-in anime catalogue sources.
   Accepts the filter shapes AniList actually supports on Page.media. */
export async function collectionMedia(filters = {}, page = 1, perPage = 24) {
  const vars = { page, perPage };
  const parts = ['type:ANIME'];
  if (filters.search) { vars.search = String(filters.search); parts.push('search:$search'); }
  if (filters.genres && filters.genres.length) { vars.genres = filters.genres; parts.push('genre_in:$genres'); }
  if (filters.tags && filters.tags.length) { vars.tags = filters.tags; parts.push('tag_in:$tags'); }
  if (filters.licensedBy && filters.licensedBy.length) { vars.licensedBy = filters.licensedBy; parts.push('licensedBy_in:$licensedBy'); }
  if (filters.year) { vars.year = Number(filters.year); parts.push('seasonYear:$year'); }
  if (filters.season) { vars.season = filters.season; parts.push('season:$season'); }
  if (filters.format) { vars.format = filters.format; parts.push('format:$format'); }
  if (filters.status) { vars.status = filters.status; parts.push('status:$status'); }
  if (filters.country) { vars.country = filters.country; parts.push('countryOfOrigin:$country'); }
  vars.sort = [filters.sort || 'POPULARITY_DESC'];
  parts.push('sort:$sort');
  if (!state.settings.nsfw) parts.push('isAdult:false');
  const TYPES = {
    page: 'Int', perPage: 'Int', search: 'String', genres: '[String]', tags: '[String]',
    licensedBy: '[String]', year: 'Int', season: 'MediaSeason', format: 'MediaFormat',
    status: 'MediaStatus', country: 'CountryCode', sort: '[MediaSort]'
  };
  const decl = Object.keys(vars).map(k => `$${k}:${TYPES[k]}`).join(',');
  const r = await gql(`query(${decl}){
    Page(page:$page,perPage:$perPage){
      pageInfo{hasNextPage total}
      media(${parts.join(',')}){${MEDIA_FIELDS}}
    }
  }`, vars);
  return { list: (r.Page.media || []).map(mapMedia), pageInfo: r.Page.pageInfo };
}

export async function mediaDetails(id) {
  const q = `query($id:Int){
    Media(id:$id,type:ANIME){
      ${MEDIA_FIELDS}
      tags { name rank isMediaSpoiler }
      characters(sort:[ROLE,RELEVANCE],perPage:12){
        edges { role node { id name{full} image{large} } voiceActors(language:JAPANESE){ name{full} image{large} } }
      }
      staff(perPage:8){ edges { role node { id name{full} image{large} } } }
      relations { edges { relationType node { id type title{romaji english} coverImage{large} format status } } }
      recommendations(perPage:12,sort:RATING_DESC){ nodes { mediaRecommendation { id title{romaji english} coverImage{large} averageScore format } } }
      streamingEpisodes { title thumbnail url site }
      externalLinks { site url color }
    }
  }`;
  const r = await gql(q, { id: Number(id) }, { ttl: 10 * 60 * 1000 });
  return r.Media;
}

export async function airingSchedule(start, end) {
  const q = `query($start:Int,$end:Int){
    Page(perPage:60){
      airingSchedules(airingAt_greater:$start,airingAt_lesser:$end,sort:TIME){
        id airingAt episode media { id isAdult title{romaji english native} coverImage{large} format episodes }
      }
    }
  }`;
  const r = await gql(q, { start, end }, { ttl: 6 * 60 * 1000 });
  return (r.Page.airingSchedules || []).map(a => ({
    id: a.id, airingAt: a.airingAt, episode: a.episode,
    media: mapMedia({ ...a.media, description: '', genres: [], studios: { nodes: [] } })
  }));
}

export async function scheduleForWeek(offsetWeeks = 0) {
  const now = new Date();
  const day = now.getDay() === 0 ? 7 : now.getDay();
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() - (day - 1) + offsetWeeks * 7);
  const start = Math.floor(monday.getTime() / 1000);
  const end = start + 7 * 86400;
  return airingSchedule(start, end);
}

export async function viewer() {
  if (!state.settings.anilistToken) return null;
  const r = await gql(`query{ Viewer { id name avatar{large medium} } }`, {}, { cache: false });
  return r.Viewer || null;
}

export async function anilistList(userId) {
  const q = `query($userId:Int){
    MediaListCollection(userId:$userId,type:ANIME){
      lists { name status entries { id status score progress updatedAt mediaId
        media { id episodes title{romaji english native} coverImage{large extraLarge} format seasonYear } } }
    }
  }`;
  const r = await gql(q, { userId }, { cache: false });
  return r.MediaListCollection?.lists || [];
}

export async function saveEntry({ mediaId, status, progress, score }) {
  const q = `mutation($mediaId:Int,$status:MediaListStatus,$progress:Int,$score:Float){
    SaveMediaListEntry(mediaId:$mediaId,status:$status,progress:$progress,score:$score){
      id status progress score updatedAt
    }
  }`;
  const vars = { mediaId: Number(mediaId), status: status || null, progress: progress ?? null, score: score || null };
  const r = await gql(q, vars, { cache: false });
  return r.SaveMediaListEntry;
}

export async function saveProgressRemote(mediaId, progress) {
  if (!state.settings.anilistToken || !mediaId) return null;
  try { return await saveEntry({ mediaId, progress }); } catch (e) { return null; }
}

export async function favorites(mediaId) {
  const q = `mutation($id:Int){ ToggleFavourite(animeId:$id){ anime { pageInfo { total } } } }`;
  return gql(q, { id: Number(mediaId) }, { cache: false });
}

/* ---------------------------------------------------------------- proxy */
export function proxied(url, opts = {}) {
  const u = safeJoin(url);
  if (!u) return '';
  let out = '/api/proxy?u=' + encodeURIComponent(u);
  if (opts.referer) out += '&ref=' + encodeURIComponent(opts.referer);
  if (opts.headers) out += '&h=' + encodeURIComponent(opts.headers);
  if (opts.ua) out += '&ua=' + encodeURIComponent(opts.ua);
  if (opts.lang) out += '&lang=' + encodeURIComponent(opts.lang);
  if (opts.nocache) out += '&nocache=1';
  return out;
}

function safeJoin(u) {
  if (!u) return '';
  const s = String(u).trim();
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

export async function proxyText(url, opts = {}) {
  const r = await fetch(proxied(url, opts), { headers: { Accept: '*/*' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

export async function proxyJson(url, opts = {}) {
  const t = await proxyText(url, opts);
  return JSON.parse(t);
}

export function clearApiCache() { mem.clear(); }

/* ---------------------------------------------------------------- misc */
export function seasonLabel(season) {
  return ({ WINTER: 'Winter', SPRING: 'Spring', SUMMER: 'Summer', FALL: 'Fall' })[season] || season || '';
}

export function formatLabel(f) {
  return ({ TV: 'TV Series', TV_SHORT: 'TV Short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music' })[f] || f || '';
}

export function statusLabel(s) {
  return ({ FINISHED: 'Finished', RELEASING: 'Airing', NOT_YET_RELEASED: 'Upcoming', CANCELLED: 'Cancelled', HIATUS: 'Hiatus' })[s] || s || '';
}

export function genreList() {
  return ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
}
