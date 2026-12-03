/* Yozora — built-in sources + extension sources */
import { proxyJson, proxyText, stripHtml, mapMedia, mediaDetails, collectionMedia } from './api.js';
import { state, save, emit } from './store.js';
import { runExtension } from './ext.js';
import { YT_ANIME } from './yt_anime.js';
import { ANIME_COLLECTIONS } from './anime_collections.js';

const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v;
  const v = Promise.resolve().then(fn);
  cache.set(key, { v, exp: Date.now() + ttl });
  v.catch(() => cache.delete(key));
  return v;
}
export function clearSourceCache() { cache.clear(); }

/* ---------------------------------------------------------------- helpers */
function txt(v) {
  if (Array.isArray(v)) v = v[0];
  if (v == null) return '';
  return stripHtml(String(v));
}
function subjects(v) {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : String(v).split(/[;,]/);
  return arr.map(s => String(s).trim()).filter(Boolean).slice(0, 6);
}
function yearOf(md) {
  const y = Number(md.year);
  if (y) return y;
  const d = String(md.date || md.publicdate || '');
  const m = d.match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : null;
}
function cleanName(name) {
  return String(name).split('/').pop()
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/_(512kb|512Kb|ia)$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim();
}
function iaDownload(id, name) {
  const parts = String(name).split('/').map(encodeURIComponent).join('/');
  return `https://archive.org/download/${encodeURIComponent(id)}/${parts}`;
}
function isVideoFile(f) {
  const n = (f.name || '').toLowerCase();
  if (!/\.(mp4|m4v|webm)$/.test(n)) return false;
  if (/\.ia\.mp4$/.test(n)) return false;
  if (/_thumb\./.test(n)) return false;
  return true;
}
function videoFiles(files) {
  const all = (files || []).filter(f => /\.(mp4|m4v|webm)$/i.test(f.name || '') && !/_thumb\./i.test(f.name || ''));
  const main = all.filter(f => !/\.ia\.mp4$/i.test(f.name));
  return (main.length ? main : all).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
}
function biggestVideo(files) {
  return videoFiles(files).sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0))[0] || null;
}
function smallestVideo(files) {
  return videoFiles(files).filter(f => (Number(f.size) || 0) > 2 * 1024 * 1024)
    .sort((a, b) => (Number(a.size) || 0) - (Number(b.size) || 0))[0] || biggestVideo(files);
}
async function iaMeta(id) {
  return cached('ia:meta:' + id, 10 * 60 * 1000, () => proxyJson('https://archive.org/metadata/' + encodeURIComponent(id)));
}
async function iaSearch(query, page = 1, rows = 18, sort = 'downloads desc') {
  const url = new URL('https://archive.org/advancedsearch.php');
  ['identifier', 'title', 'year', 'date', 'description', 'subject', 'downloads', 'runtime', 'mediatype', 'creator']
    .forEach(f => url.searchParams.append('fl[]', f));
  url.searchParams.set('q', query);
  url.searchParams.set('rows', String(rows));
  url.searchParams.set('page', String(page));
  url.searchParams.set('output', 'json');
  if (sort) url.searchParams.set('sort[]', sort);
  const data = await proxyJson(url.href);
  return data?.response?.docs || [];
}
function solrEscape(q) {
  return String(q || '').replace(/[:"'()\[\]{}^~\\/!]/g, ' ').replace(/\s+/g, ' ').trim();
}
function iaSeries(doc) {
  const md = {
    id: doc.identifier,
    title: doc.title || cleanName(doc.identifier),
    description: txt(doc.description).slice(0, 900),
    year: yearOf(doc),
    cover: 'https://archive.org/services/img/' + encodeURIComponent(doc.identifier),
    genres: subjects(doc.subject).slice(0, 4),
    format: 'Film',
    score: 0,
    episodes: 0,
    extra: { creator: txt(doc.creator), downloads: doc.downloads || 0 }
  };
  return md;
}

/* ---------------------------------------------------------------- built-ins */
const archive = {
  id: 'archive',
  name: 'Internet Archive',
  icon: '🏛️',
  lang: 'EN',
  description: 'Public-domain animation from archive.org — Betty Boop, Popeye, Superman, Felix and more. Streams are direct, range-friendly MP4s.',
  color: '#7dd3fc',
  async home() {
    const defs = [
      { title: 'Classic Cartoons', sub: 'Public-domain animation', q: 'collection:classic_cartoons AND mediatype:movies', sort: 'downloads desc' },
      { title: 'Betty Boop', q: 'collection:classic_cartoons AND title:(betty boop)' },
      { title: 'Popeye the Sailor', q: 'collection:classic_cartoons AND title:(popeye)' },
      { title: 'Superman · 1941', q: 'collection:classic_cartoons AND title:(superman)' },
      { title: 'Felix the Cat', q: 'collection:classic_cartoons AND title:(felix)' },
      { title: 'Casper & Woody', q: 'collection:classic_cartoons AND (title:(casper) OR title:(woody))' }
    ];
    const rows = await Promise.all(defs.map(async d => {
      try {
        const docs = await iaSearch(d.q, 1, 14, d.sort);
        return { title: d.title, sub: d.sub || '', items: docs.map(iaSeries) };
      } catch (e) { return { title: d.title, items: [] }; }
    }));
    return { rows: rows.filter(r => r.items.length) };
  },
  async search(q, page = 1) {
    const term = solrEscape(q);
    if (!term) return (await iaSearch('collection:classic_cartoons AND mediatype:movies', 1, 24)).map(iaSeries);
    const docs = await iaSearch(`collection:classic_cartoons AND ${term}`, page, 24);
    return docs.map(iaSeries);
  },
  async details(id) {
    const meta = await iaMeta(id);
    const md = meta.metadata || {};
    const films = videoFiles(meta.files);
    return {
      id,
      title: md.title || cleanName(id),
      description: txt(md.description) || 'A public-domain film from the Internet Archive.',
      year: yearOf(md),
      cover: 'https://archive.org/services/img/' + encodeURIComponent(id),
      genres: subjects(md.subject).slice(0, 5),
      format: films.length > 1 ? 'Series' : 'Film',
      episodes: films.length,
      extra: { creator: txt(md.creator), licence: md.licenseurl || '' }
    };
  },
  async episodes(series) {
    const meta = await iaMeta(series.sid);
    const films = videoFiles(meta.files);
    return films.map((f, i) => ({
      id: f.name,
      key: f.name,
      number: i + 1,
      title: cleanName(f.name),
      thumb: 'https://archive.org/services/img/' + encodeURIComponent(series.sid),
      duration: Math.round(Number(f.length) || 0),
      url: iaDownload(series.sid, f.name),
      extra: { size: Number(f.size) || 0, format: f.format || '', source: 'archive' }
    }));
  },
  async streams(series, ep) {
    const url = ep.url || iaDownload(series.sid, ep.key);
    return [{
      url,
      type: /\.webm$/i.test(url) ? 'webm' : 'mp4',
      quality: 'Source',
      referer: 'https://archive.org/',
      label: 'Internet Archive'
    }];
  }
};

/* Reuse the archive.org engine for focused public-domain collections. */
function iaCollectionSource(cfg) {
  return {
    ...archive,
    id: cfg.id,
    name: cfg.name,
    icon: cfg.icon,
    lang: 'EN',
    description: cfg.description,
    color: cfg.color,
    async home() {
      const docs = await iaSearch(cfg.query, 1, 16, 'downloads desc');
      return { rows: [{ title: cfg.name, sub: cfg.sub || 'Public-domain animation', items: docs.map(iaSeries) }] };
    },
    async search(q, page = 1) {
      const term = solrEscape(q);
      const query = term ? `${cfg.query} AND ${term}` : cfg.query;
      return (await iaSearch(query, page, 24)).map(iaSeries);
    }
  };
}

const betty = iaCollectionSource({
  id: 'bettyboop', name: 'Betty Boop', icon: '💃', color: '#f9a8d4',
  sub: 'Fleischer cartoons · 1930s',
  description: 'Betty Boop shorts from the Internet Archive. Public-domain cartoons, direct range-friendly MP4s.',
  query: 'collection:classic_cartoons AND mediatype:movies AND title:(betty boop)'
});

const popeye = iaCollectionSource({
  id: 'popeye', name: 'Popeye', icon: '⚓', color: '#7dd3fc',
  sub: 'The sailor man · public domain',
  description: 'Classic Popeye the Sailor cartoons from the Internet Archive, playable directly in Yozora.',
  query: 'collection:classic_cartoons AND mediatype:movies AND title:(popeye)'
});

const felix = iaCollectionSource({
  id: 'felix', name: 'Felix the Cat', icon: '🐈', color: '#fcd34d',
  sub: 'Silent-era cat · public domain',
  description: 'Felix the Cat shorts from the Internet Archive. Direct MP4s, no account or tracker needed.',
  query: 'collection:classic_cartoons AND mediatype:movies AND title:(felix)'
});

const CLASSICS = [
  {
    id: '1917-the-dull-sword-namakura-gatana', title: 'Namakura Gatana', english: 'The Dull Sword', year: 1917,
    genres: ['Animation', 'Comedy', 'Historical'],
    desc: 'A short-tempered samurai buys a supposedly dull sword and tries it on the wrong people. One of the oldest surviving Japanese animated films, directed by Jun\'ichi Kōuchi.'
  },
  {
    id: 'malkav-animes-kobutori', title: 'Kobutori', english: 'The Stolen Lump', year: 1929,
    genres: ['Animation', 'Fantasy', 'Folklore'],
    desc: 'An old man with a huge lump on his cheek stumbles into a midnight festival of demons — and dances his way into their favour. A landmark of early Japanese animation.'
  },
  {
    id: 'oira-no-yakyu_1930', title: 'Oira no Yakyū', english: 'Our Baseball Match', year: 1930,
    genres: ['Animation', 'Comedy', 'Sports'],
    desc: 'A cheerfully chaotic baseball game between a team of tanuki and a team of monkeys, from the dawn of Japanese cartoon animation.'
  },
  {
    id: 'ugokie-kori-no-tatehiki-1933', title: 'Ugokie Kori no Tatehiki', english: 'The Fox and the Raccoon Dog', year: 1933,
    genres: ['Animation', 'Folklore', 'Comedy'],
    desc: 'A fox and a raccoon dog transform a temple to out-scare each other. A beautifully strange pre-war short by Ikuo Ōishi.'
  },
  {
    id: 'kumo-to-churippu-1943', title: 'Kumo to Chūrippu', english: 'The Spider and the Tulip', year: 1943,
    genres: ['Animation', 'Fantasy', 'Music'],
    desc: 'A ladybug is courted by a spider and rescued by a tulip in this lyrical, music-driven short by Kenzō Masaoka — a high point of wartime Japanese animation.'
  },
  {
    id: 'momotaro-no-umiwashi-1943', title: 'Momotarō no Umiwashi', english: "Momotaro's Sea Eagles", year: 1943,
    genres: ['Animation', 'Adventure', 'Historical'],
    desc: 'Mitsuyo Seo\'s propaganda fantasy sends Momotarō and his animal sailors on a mission across the Pacific. Historically significant as an early feature-length anime production.'
  },
  {
    id: 'momotaro-umi-no-shinpei-1945', title: 'Momotarō: Umi no Shinpei', english: 'Momotaro: Sacred Sailors', year: 1945,
    genres: ['Animation', 'Adventure', 'Historical'],
    desc: 'Japan\'s first feature-length animated film. A troupe of animal paratroopers trains for a mission — a strange, influential milestone directed by Mitsuyo Seo.'
  }
];

const classics = {
  id: 'animeclassics',
  name: 'Anime Classics',
  icon: '⛩️',
  lang: 'JA',
  description: 'Early Japanese animation in the public domain, 1917–1945. Historically important shorts and features, restored from Internet Archive scans.',
  color: '#f0abfc',
  async home() {
    return {
      rows: [
        { title: 'Anime · The First Decades', sub: '1917 – 1945 · public domain', items: CLASSICS },
        { title: 'Feature-Length Milestones', sub: '1943 – 1945', items: CLASSICS.filter(c => c.year >= 1943) }
      ]
    };
  },
  async search(q, page = 1) {
    const s = String(q || '').toLowerCase();
    return CLASSICS.filter(c => !s || c.title.toLowerCase().includes(s) || c.english.toLowerCase().includes(s) || String(c.year).includes(s));
  },
  async details(id) {
    const c = CLASSICS.find(x => x.id === id) || CLASSICS[0];
    const meta = await iaMeta(c.id);
    const md = meta.metadata || {};
    return {
      id: c.id,
      title: c.title,
      english: c.english,
      description: c.desc + (txt(md.description) ? '\n\n' + txt(md.description).slice(0, 320) : ''),
      year: c.year,
      cover: 'https://archive.org/services/img/' + encodeURIComponent(c.id),
      genres: c.genres,
      format: 'Movie',
      episodes: 1,
      extra: { licence: 'Public domain', archive: 'https://archive.org/details/' + c.id }
    };
  },
  async episodes(series) {
    const meta = await iaMeta(series.sid);
    const f = biggestVideo(meta.files);
    if (!f) throw new Error('No playable video file for this title');
    return [{
      id: f.name,
      key: f.name,
      number: 1,
      title: (CLASSICS.find(x => x.id === series.sid)?.english) || cleanName(f.name),
      thumb: 'https://archive.org/services/img/' + encodeURIComponent(series.sid),
      duration: Math.round(Number(f.length) || 0),
      url: iaDownload(series.sid, f.name),
      extra: { size: Number(f.size) || 0, format: f.format || '' }
    }];
  },
  async streams(series, ep) {
    return [{ url: ep.url, type: 'mp4', quality: 'Source', referer: 'https://archive.org/', label: 'Internet Archive' }];
  }
};

const OPEN = [
  {
    id: 'big-buck-bunny', title: 'Big Buck Bunny', year: 2008, ia: 'BigBuckBunny_124',
    genres: ['Animation', 'Comedy', 'Open Movie'],
    desc: 'A giant rabbit with a heart bigger than himself takes revenge on three bullying rodents. Blender Foundation\'s open movie, released under Creative Commons.'
  },
  {
    id: 'sintel', title: 'Sintel', year: 2010, ia: 'Sintel',
    genres: ['Animation', 'Fantasy', 'Open Movie'],
    desc: 'A lone girl and her dragon companion cross a harsh world in search of what she lost. A BAFTA-winning open movie from the Blender Foundation.'
  },
  {
    id: 'elephants-dream', title: 'Elephants Dream', year: 2006, ia: 'ElephantsDream',
    genres: ['Animation', 'Sci-Fi', 'Open Movie'],
    desc: 'Two men wander a vast mechanical world of cables and impossible machines. The first Blender open movie, made entirely with free software.'
  },
  {
    id: 'tears-of-steel', title: 'Tears of Steel', year: 2012, hls: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    hls2: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
    genres: ['Sci-Fi', 'Open Movie', 'Live Action'],
    desc: 'In a ruined future Amsterdam, a group of scientists tries to rewrite the moment that ended the world. Blender\'s open VFX movie, streamed here in adaptive HLS.'
  }
];

const opencinema = {
  id: 'opencinema',
  name: 'Open Cinema',
  icon: '🎬',
  lang: 'EN',
  description: 'Creative-Commons feature films and Blender open movies. High bitrate, adaptive HLS, no account needed.',
  color: '#fbbf24',
  async home() {
    const items = OPEN.map(o => ({ ...o, cover: o.ia ? 'https://archive.org/services/img/' + encodeURIComponent(o.ia) : '', format: 'Movie', episodes: 1 }));
    return { rows: [{ title: 'Open Cinema', sub: 'CC-BY · Blender Foundation', items }] };
  },
  async search(q) {
    const s = String(q || '').toLowerCase();
    return OPEN.filter(o => !s || o.title.toLowerCase().includes(s))
      .map(o => ({ ...o, cover: o.ia ? 'https://archive.org/services/img/' + encodeURIComponent(o.ia) : '', format: 'Movie', episodes: 1 }));
  },
  async details(id) {
    const o = OPEN.find(x => x.id === id) || OPEN[0];
    return {
      id: o.id, title: o.title, year: o.year, description: o.desc, genres: o.genres,
      cover: o.ia ? 'https://archive.org/services/img/' + encodeURIComponent(o.ia) : '',
      format: 'Movie', episodes: 1, extra: { licence: 'Creative Commons' }
    };
  },
  async episodes(series) {
    const o = OPEN.find(x => x.id === series.sid);
    if (!o) return [];
    if (o.hls) {
      return [{
        id: 'hls', key: 'hls', number: 1, title: o.title,
        thumb: '', duration: 0, url: o.hls,
        extra: { hls: true, alt: o.hls2 || '' }
      }];
    }
    const meta = await iaMeta(o.ia);
    const f = smallestVideo(meta.files);
    return [{
      id: f.name, key: f.name, number: 1, title: o.title,
      thumb: 'https://archive.org/services/img/' + encodeURIComponent(o.ia),
      duration: Math.round(Number(f.length) || 0),
      url: iaDownload(o.ia, f.name),
      extra: { size: Number(f.size) || 0, hls: false }
    }];
  },
  async streams(series, ep) {
    if (ep.extra?.hls || /\.m3u8/i.test(ep.url || '')) {
      const o = OPEN.find(x => x.id === series.sid) || {};
      const out = [{ url: ep.url, type: 'hls', quality: 'Auto', referer: '', label: 'Mux CDN' }];
      if (o.hls2 && o.hls2 !== ep.url) out.push({ url: o.hls2, type: 'hls', quality: 'Auto', referer: '', label: 'Unified CDN' });
      return out;
    }
    return [{ url: ep.url, type: 'mp4', quality: 'Source', referer: 'https://archive.org/', label: 'Internet Archive' }];
  }
};

const DEMOS = [
  {
    id: 'bipbop', title: 'BipBop', year: 2010, hls: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8',
    desc: 'Apple\'s HLS reference stream: 7 quality levels, alternate audio and eight subtitle tracks. The perfect test for adaptive streaming and captions.',
    genres: ['Test Pattern', 'HLS']
  },
  {
    id: 'tos-mux', title: 'Tears of Steel · Mux', year: 2012, hls: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    desc: 'Multi-rendition HLS used across the industry for player testing, hosted by Mux.', genres: ['Test Stream', 'HLS']
  },
  {
    id: 'pts-shift', title: 'PTS Shift', year: 2020, hls: 'https://test-streams.mux.dev/pts_shift/master.m3u8',
    desc: 'A stress-test stream with presentation timestamp shifts — good for checking A/V sync behaviour.', genres: ['Test Stream', 'HLS']
  },
  {
    id: 'dai-discontinuity', title: 'DAI Discontinuity', year: 2021, hls: 'https://test-streams.mux.dev/dai-discontinuity-deltatre/manifest.m3u8',
    desc: 'An HLS manifest with ad-break discontinuities, for testing how a player recovers across timeline jumps.', genres: ['Test Stream', 'HLS']
  }
];

const demolab = {
  id: 'demolab',
  name: 'Demo Lab',
  icon: '🧪',
  lang: 'EN',
  description: 'Reference HLS streams for testing quality switching, captions, audio tracks and buffering. Nothing here is a real series.',
  color: '#34d399',
  async home() {
    return {
      rows: [
        { title: 'Stream Test Bench', sub: 'HLS · subtitles · multi-audio', items: DEMOS },
        { title: 'Progressive MP4', sub: 'Range requests & turbo buffering', items: [{
          id: 'namakura', title: 'Namakura Gatana (MP4)', year: 1917,
          desc: 'A progressive MP4 used to demonstrate multi-connection buffering and instant seeking.',
          genres: ['Animation', 'Test'], format: 'Movie', episodes: 1
        }] }
      ]
    };
  },
  async search(q) {
    const s = String(q || '').toLowerCase();
    return DEMOS.filter(d => !s || d.title.toLowerCase().includes(s));
  },
  async details(id) {
    if (id === 'namakura') {
      return { id, title: 'Namakura Gatana (MP4)', year: 1917, description: 'Progressive MP4 demo.', genres: ['Animation', 'Test'], format: 'Movie', episodes: 1 };
    }
    const d = DEMOS.find(x => x.id === id) || DEMOS[0];
    return { id: d.id, title: d.title, year: d.year, description: d.desc, genres: d.genres, format: 'Test', episodes: 1, extra: { hls: true } };
  },
  async episodes(series) {
    if (series.sid === 'namakura') {
      const meta = await iaMeta('1917-the-dull-sword-namakura-gatana');
      const f = biggestVideo(meta.files);
      return [{ id: f.name, key: f.name, number: 1, title: 'Namakura Gatana', thumb: 'https://archive.org/services/img/1917-the-dull-sword-namakura-gatana', duration: Math.round(Number(f.length) || 0), url: iaDownload('1917-the-dull-sword-namakura-gatana', f.name), extra: { hls: false } }];
    }
    const d = DEMOS.find(x => x.id === series.sid) || DEMOS[0];
    return [{ id: 'hls', key: 'hls', number: 1, title: d.title, thumb: '', duration: 0, url: d.hls, extra: { hls: true } }];
  },
  async streams(series, ep) {
    if (ep.extra?.hls) {
      return [{ url: ep.url, type: 'hls', quality: 'Auto', referer: '', label: 'Test CDN' }];
    }
    return [{ url: ep.url, type: 'mp4', quality: 'Source', referer: 'https://archive.org/', label: 'Internet Archive' }];
  }
};

/* ------------------------------------------------------------ new sources */
const TORRENT_ITEMS = [
  { id: "popeye_patriotic_popeye", title: "Patriotic Popeye" },
  { id: "popeye_private_eye_popeye", title: "Private Eye Popeye" },
  { id: "popeye_shuteye_popeye", title: "Shuteye Popeye" },
  { id: "popeye_i_dont_scare", title: "Popeye: I Don't Scare" },
  { id: "BettyBoopCartoons", title: "Betty Boop Cartoons" },
  { id: "the_big_bad_wolf", title: "The Big Bad Wolf" },
  { id: "FLIP_FROG-FIDDLESTICKS", title: "Flip The Frog - Fiddlesticks" },
  { id: "woody_woodpecker_pantry_panic", title: "Woody Woodpecker in Pantry Panic" },
  { id: "bb_snow_white", title: "Betty Boop: Snow White" },
  { id: "popeye_taxi-turvey", title: "Popeye: Taxi-Turvy" },
  { id: "bb_minnie_the_moocher", title: "Betty Boop: Minnie The Moocher" },
  { id: "popeye_fright_to_the_finish", title: "Popeye: Fright To The Finish" },
  { id: "popeye_big_bad_sinbad", title: "Popeye The Sailor: Big Bad Sinbad" },
  { id: "superman_the_mechanical_monsters", title: "Superman: The Mechanical Monsters" },
  { id: "mighty_mouse_wolf_wolf", title: "Mighty Mouse: Wolf! Wolf!" },
  { id: "superman_electric_earthquake", title: "Superman: Electric Earthquake" },
  { id: "the_cobweb_hotel", title: "The Cobweb Hotel" },
  { id: "noveltoon_casper_tfg_theres_good_boos_tonight", title: "Noveltoon: Caspar The Friendly Ghost in There's Good Boos Tonight" },
  { id: "mother_goose_little_miss_muffet", title: "Mother Goose: Little Miss Muffet" },
  { id: "superman_eleventh_hour", title: "Superman: Eleventh Hour" },
  { id: "bb_and_grampy", title: "Betty Boop And Grampy" },
  { id: "felix_the_cat_the_goos_that_laid_the_golden_egg", title: "Felix the Cat: The Goose That Laid the Golden Egg" },
  { id: "RudolphTheRed-nosedReindeer1948", title: "Rudolph The Red-Nosed Reindeer (1948)" },
  { id: "SantasSuprise", title: "Santa's Surprise" },
  { id: "gabby_alls_well", title: "Gabby: All's Well" },
  { id: "JackFrost_", title: "Jack Frost" },
  { id: "the_new_three_stooges_dinopoodi", title: "The Three Stooges: Dinopoodi" },
  { id: "hectors_hectic_life", title: "Hector's Hectic Life" },
  { id: "bb_bamboo_isle", title: "Betty Boop: Bamboo Isle" },
  { id: "the_new_three_stooges_the_noisy_silent_movie", title: "The New Three Stooges: The Noisy Silent Movie" },
  { id: "bb_ill_be_glad_when_youre_dead", title: "Betty Boop: I'll Be Glad When You're Dead, You Rascal You" },
  { id: "bb_rise_to_fame", title: "Betty Boop's Rise To Fame" },
  { id: "bb_be_human", title: "Betty Boop: Be Human" },
  { id: "bb_and_the_little_king", title: "Betty Boop And The Little King" },
  { id: "noveltoon_naughty_but_nice", title: "Noveltoon: Naughty But Mice" },
  { id: "noveltoon_the_stupidstitious_cat", title: "Noveltoon: The Stupidstitious Cat" },
  { id: "bb_big_boss", title: "Betty Boop's Big Boss" },
  { id: "the_talking_magpies", title: "The Talking Magpies" },
  { id: "Betty_Boop_for_President_1932", title: "Betty Boop for President" },
  { id: "bb_betty_in_blunderland", title: "Betty Boop: Betty in Blunderland" },
  { id: "bb_chess_nuts", title: "Betty Boop: Chess Nuts" },
  { id: "bb_happy_you", title: "Betty Boop: Happy You And Merry Me" },
  { id: "little_audry_goofy_goofy_gander", title: "Little Audry: Goofy Goofy Gander" },
  { id: "bb_stop_that_noise", title: "Betty Boop: Stop That Noise" },
  { id: "bb_musical_mountaineers", title: "Betty Boop: Musical Mountaineers" },
  { id: "TheLionTamer_645", title: "The Lion Tamer" },
  { id: "bb_house_cleaning_blues", title: "Betty Boop: House Cleaning Blues" },
  { id: "bb_poor_cinderella", title: "Betty Boop: Poor Cinderella (1934)" },
  { id: "Betty_Boop_Training_Pigeons_1936", title: "Betty Boop: Training Pigeons" },
  { id: "Betty_Boop_a_Language_All_My_Own_1935", title: "Betty Boop: A Language All My Own" },
  { id: "Betty_Boop_Judge_For_a_Day_1935", title: "Betty Boop: Judge For a Day" },
  { id: "Betty_Boop_and_Little_Jimmy_1936", title: "Betty Boop and Little Jimmy" },
  { id: "Betty_Boops_Crazy_Inventions_1933", title: "Betty Boop's Crazy Inventions" },
  { id: "little_lulu_bargain_counter_attack", title: "Little Lulu: Bargain Counter Attack" },
  { id: "bb_not_now", title: "Betty Boop: Not Now" },
  { id: "bb_swat_the_fly", title: "Betty Boop: Swat The Fly" },
  { id: "bb_parade_of_the_wooden_soldiers", title: "Betty Boop: Parade of the Wooden Soldiers" },
  { id: "YheAirRace", title: "The Air Race" },
  { id: "bb_morning_noon_and_night", title: "Betty Boop: Morning, Noon And Night" },
  { id: "Betty_Boop_A_Song_a_Day_1936", title: "Betty Boop: A Song A Day" },
  { id: "bb_she_wronged_him_right", title: "Betty Boop: She Wronged Him Right" },
  { id: "the_new_three_stooges_aloha_ha_ha", title: "The New Three Stooges: Aloha Ha Ha" },
  { id: "bb_the_impractical_joker", title: "Betty Boop: The Impractical Joker" },
  { id: "BettyBoop-IHeared1932", title: "betty boop - I heared (1932)." },
  { id: "Betty_Boop_Baby_Be_Good_1935", title: "Betty Boop: Baby Be Good" },
  { id: "Betty_Boop_The_Scared_Crows_1939", title: "Betty Boop: The Scared Crows" },
  { id: "Betty_Boop_with_Henry_1935", title: "Betty Boop with Henry, the Funniest Living American" },
  { id: "Betty_Boop_Mother_Goose_Land_1933", title: "Betty Boop: Mother Goose Land" },
  { id: "Betty_Boops_Ker_Choo_1932", title: "Betty Boop's Ker-Choo" },
  { id: "Betty_Boop_The_Candid_Candidate_1937_944", title: "Betty Boop: The Candid Candidate" },
  { id: "Betty_Boops_Ker-Cho_1932", title: "Betty Boop's Ker-Choo" },
  { id: "Betty_Boop_Is_My_Palm_Read_1932", title: "Betty Boop: Is My Palm Read" },
  { id: "Cinderella", title: "CInderella" },
  { id: "Betty_Boop_More_Pep_1936", title: "Betty Boop: More Pep" },
  { id: "Betty_Boop_Is_My_Palm_Read_1932_832", title: "Betty Boop: Is My Palm Read" },
  { id: "Betty_Boop_The_Candid_Candidate_1937", title: "Betty Boop: The Candid Candidate" },
];

const TORRENT_OPEN = [
  { id: 'BigBuckBunny_124', title: 'Big Buck Bunny', torrent: 'blender_foundation_-_big_buck_bunny_720p.torrent', year: 2008 },
  { id: 'Sintel', title: 'Sintel', torrent: 'Sintel_archive.torrent', year: 2010 },
  { id: 'ElephantsDream', title: 'Elephants Dream', torrent: 'ElephantsDream_archive.torrent', year: 2006 }
];

function torrentItem(x) {
  return {
    id: x.id,
    title: x.title,
    year: x.year || null,
    cover: 'https://archive.org/services/img/' + encodeURIComponent(x.id),
    description: 'Openly licensed video from the Internet Archive. Stream pieces in order or download the whole torrent.',
    genres: ['Public domain', 'Torrent'],
    format: 'Torrent',
    episodes: 1,
    extra: { archive: 'https://archive.org/details/' + x.id, preferredTorrent: x.torrent || '' }
  };
}

function torrentFiles(meta) {
  const files = meta?.files || [];
  const torrents = files.filter(f => /\.torrent$/i.test(f.name || ''));
  const videos = videoFiles(files);
  return { torrents, videos };
}

function pickTorrent(meta, preferred) {
  const { torrents } = torrentFiles(meta);
  if (!torrents.length) return null;
  const good = torrents.find(f => f.name === preferred)
    || torrents.find(f => !/_archive\.torrent$/i.test(f.name))
    || torrents[0];
  return good;
}

const torrents = {
  id: 'torrents',
  name: 'Torrents',
  icon: '🧲',
  lang: 'EN',
  description: 'Public-domain Internet Archive torrents. Choose sequential streaming or a full peer-to-peer download — nothing private or pirate.',
  color: '#a78bfa',
  async home() {
    return {
      rows: [
        { title: 'Open movies · torrent', sub: 'Blender Foundation · CC BY', items: TORRENT_OPEN.map(torrentItem) },
        { title: 'Cartoons · torrent', sub: 'Public domain · stream or download', items: TORRENT_ITEMS.slice(0, 16).map(torrentItem) }
      ]
    };
  },
  async search(q, page = 1) {
    const s = String(q || '').trim().toLowerCase();
    const all = [...TORRENT_OPEN.map(torrentItem), ...TORRENT_ITEMS.map(torrentItem)];
    if (!s) return all.slice((page - 1) * 24, page * 24);
    return all.filter(x => x.title.toLowerCase().includes(s) || x.id.toLowerCase().includes(s))
      .slice((page - 1) * 24, page * 24);
  },
  async details(id) {
    const known = [...TORRENT_OPEN.map(torrentItem), ...TORRENT_ITEMS.map(torrentItem)].find(x => x.id === id);
    const meta = await iaMeta(id);
    const md = meta.metadata || {};
    const { videos } = torrentFiles(meta);
    return {
      id,
      title: md.title || known?.title || cleanName(id),
      description: txt(md.description) || known?.description || 'A public-domain video torrent from the Internet Archive.',
      year: yearOf(md) || known?.year || null,
      cover: 'https://archive.org/services/img/' + encodeURIComponent(id),
      genres: subjects(md.subject).slice(0, 4).length ? subjects(md.subject).slice(0, 4) : ['Public domain', 'Torrent'],
      format: 'Torrent',
      episodes: Math.max(1, videos.length),
      extra: {
        creator: txt(md.creator),
        archive: 'https://archive.org/details/' + encodeURIComponent(id),
        licence: md.licenseurl || 'Public domain',
        preferredTorrent: known?.extra?.preferredTorrent || ''
      }
    };
  },
  async episodes(series) {
    const meta = await iaMeta(series.sid);
    const { torrents: ts, videos } = torrentFiles(meta);
    const pick = pickTorrent(meta, series.extra?.preferredTorrent);
    if (!pick) return [];
    const torrentUrl = iaDownload(series.sid, pick.name);
    if (!videos.length) {
      return [{
        id: pick.name, key: pick.name, number: 1, title: cleanName(pick.name),
        thumb: 'https://archive.org/services/img/' + encodeURIComponent(series.sid),
        duration: 0, url: torrentUrl,
        extra: { torrent: true, torrentUrl, size: Number(pick.size) || 0 }
      }];
    }
    return videos.map((f, i) => ({
      id: f.name,
      key: f.name,
      number: i + 1,
      title: cleanName(f.name),
      thumb: 'https://archive.org/services/img/' + encodeURIComponent(series.sid),
      duration: Math.round(Number(f.length) || 0),
      url: torrentUrl,
      extra: {
        torrent: true,
        torrentUrl,
        size: Number(f.size) || 0,
        videoName: f.name,
        torrentCount: ts.length
      }
    }));
  },
  async streams(series, ep) {
    const torrentUrl = ep.extra?.torrentUrl || ep.url;
    if (!torrentUrl) return [];
    return [{
      url: torrentUrl,
      type: 'torrent',
      torrent: true,
      torrentUrl,
      title: `${series.title} - ${ep.title || ''}`.trim(),
      seriesId: series.key,
      epLabel: ep.title || '',
      videoName: ep.extra?.videoName || '',
      quality: 'Sequential',
      referer: 'https://archive.org/',
      label: 'Torrent · stream'
    }];
  }
};

function nasaItem(it) {
  const d = it?.data?.[0] || {};
  const thumb = (it?.links || []).find(l => l.render === 'image')?.href || '';
  return {
    id: d.nasa_id,
    title: d.title || d.nasa_id,
    description: txt(d.description).slice(0, 600),
    year: Number(String(d.date_created || '').slice(0, 4)) || null,
    cover: thumb,
    genres: (d.keywords || []).slice(0, 4),
    format: 'Video',
    episodes: 1,
    extra: { nasaId: d.nasa_id }
  };
}

const nasa = {
  id: 'nasa',
  name: 'NASA Video',
  icon: '🚀',
  lang: 'EN',
  description: 'Apollo, shuttle, Earth and space footage from the NASA Image Library. Direct MP4s with Range support.',
  color: '#60a5fa',
  async search(q, page = 1) {
    const term = String(q || 'space').trim() || 'space';
    const url = 'https://images-api.nasa.gov/search?q=' + encodeURIComponent(term)
      + '&media_type=video&page_size=24&page=' + Math.max(1, page);
    const data = await proxyJson(url);
    return (data?.collection?.items || []).map(nasaItem).filter(x => x.id);
  },
  async home() {
    const rows = await Promise.all(['apollo 11', 'earth from space', 'space shuttle', 'Hubble'].map(async q => {
      try { return { title: q.replace(/^./, c => c.toUpperCase()), items: (await nasa.search(q)).slice(0, 12) }; }
      catch (e) { return { title: q, items: [] }; }
    }));
    return { rows: rows.filter(r => r.items.length) };
  },
  async details(id) {
    const url = 'https://images-api.nasa.gov/search?nasa_id=' + encodeURIComponent(id) + '&media_type=video';
    const data = await proxyJson(url);
    const found = (data?.collection?.items || []).map(nasaItem).find(x => x.id === id);
    if (!found) throw new Error('NASA video not found');
    return found;
  },
  async episodes(series) {
    const id = series.extra?.nasaId || series.sid;
    const list = await proxyJson('https://images-assets.nasa.gov/video/' + encodeURIComponent(id) + '/collection.json');
    const vids = (Array.isArray(list) ? list : [])
      .filter(u => /\.mp4$/i.test(u))
      .sort((a, b) => /~orig\.mp4$/i.test(b) ? 1 : /~orig\.mp4$/i.test(a) ? -1 : 0);
    if (!vids.length) return [];
    return vids.map((u, i) => ({
      id: u, key: u, number: i + 1,
      title: /~orig\.mp4$/i.test(u) ? 'Original' : cleanName(String(u).split('/').pop()),
      thumb: '', duration: 0,
      url: u.replace(/^http:/, 'https:'),
      extra: { size: 0, source: 'nasa' }
    }));
  },
  async streams(series, ep) {
    return [{ url: ep.url, type: 'mp4', quality: /~orig/i.test(ep.url) ? 'Original' : 'Source', referer: '', label: 'NASA' }];
  }
};

function wikiItem(p) {
  const ii = p.imageinfo?.[0] || {};
  const meta = ii.extmetadata || {};
  return {
    id: String(p.title || '').replace(/^File:/, ''),
    title: meta.ObjectName?.value || String(p.title || '').replace(/^File:/, ''),
    description: stripHtml(meta.ImageDescription?.value || '').slice(0, 600),
    year: Number(String(meta.DateTime?.value || '').slice(0, 4)) || null,
    cover: ii.thumburl || '',
    banner: ii.thumburl || '',
    genres: String(meta.Categories?.value || '').split('|').map(x => x.trim()).filter(Boolean).slice(0, 4),
    format: 'Video',
    episodes: 1,
    extra: { wikiTitle: p.title, url: ii.url, descriptionUrl: ii.descriptionurl, mime: ii.mime }
  };
}

async function wikiSearch(q, limit = 18) {
  const term = String(q || 'animation').trim() || 'animation';
  const url = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch='
    + encodeURIComponent('filetype:video ' + term)
    + '&gsrnamespace=6&gsrlimit=' + limit
    + '&prop=imageinfo&iiprop=url%7Csize%7Cmime%7Cextmetadata&iiurlwidth=400&format=json&origin=*';
  const data = await proxyJson(url);
  return Object.values(data?.query?.pages || {}).map(wikiItem)
    .filter(x => /video\//i.test(x.extra.mime || '') || /\.(webm|ogv|mp4)$/i.test(x.id));
}

const commons = {
  id: 'commons',
  name: 'Wikimedia Commons',
  icon: '🌍',
  lang: 'ALL',
  description: 'Freely licensed video from Wikimedia Commons — animation, science, nature and historical footage. Direct Range-friendly files.',
  color: '#34d399',
  async home() {
    const rows = await Promise.all(['animation', 'space', 'nature', 'history'].map(async q => {
      try { return { title: q.replace(/^./, c => c.toUpperCase()), items: await wikiSearch(q, 14) }; }
      catch (e) { return { title: q, items: [] }; }
    }));
    return { rows: rows.filter(r => r.items.length) };
  },
  async search(q, page = 1) {
    const all = await wikiSearch(q, 24);
    return all.slice((page - 1) * 24, page * 24);
  },
  async details(id) {
    const found = (await wikiSearch(id, 24)).find(x => x.id === id);
    if (!found) throw new Error('Commons video not found');
    return found;
  },
  async episodes(series) {
    const url = series.extra?.url;
    if (!url) return [];
    return [{ id: url, key: url, number: 1, title: series.title, thumb: series.cover || '', duration: 0, url, extra: { source: 'commons' } }];
  },
  async streams(series, ep) {
    const url = ep.url || series.extra?.url;
    if (!url) return [];
    return [{ url, type: /\.mp4$/i.test(url) ? 'mp4' : 'webm', quality: 'Source', referer: '', label: 'Wikimedia Commons' }];
  }
};

/* ---------------------------------------------------------------- YouTube
   Official anime channels publish full episodes as playlists. We read the
   playlist RSS for a fast preview, then the playlist page for the full episode
   list. Playback uses YouTube's embedded player — no extraction, no scraping
   of media URLs, and the rights holder keeps the ads and the region locks. */
const YT_DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const YT_EMBED = id => `https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`;

function ytLocal(el, name) {
  const list = el.getElementsByTagName('*');
  for (let i = 0; i < list.length; i++) if (list[i].localName === name) return list[i];
  return null;
}
function ytRssEntries(xml) {
  const doc = new DOMParser().parseFromString(String(xml || ''), 'text/xml');
  return [...doc.getElementsByTagName('entry')].map(e => ({
    videoId: ytLocal(e, 'videoId')?.textContent || '',
    title: ytLocal(e, 'title')?.textContent || '',
    published: ytLocal(e, 'published')?.textContent || '',
    thumb: ytLocal(e, 'thumbnail')?.getAttribute('url') || ''
  })).filter(x => x.videoId);
}
function ytNumber(title, fallback) {
  const s = String(title || '');
  let m = s.match(/(?:^|\s)(?:EP?|Episode|E)\s*0*(\d{1,4})(?:\b|$)/i)
    || s.match(/S\d{1,2}\s*E0*(\d{1,3})/i)
    || s.match(/(?:第|#)\s*0*(\d{1,4})\s*(?:話|话|集)?/);
  return m ? Number(m[1]) : fallback;
}
function ytCover(thumb, videoId) {
  return thumb || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '');
}
async function ytRss(cfg) {
  return cached('yt:rss:' + cfg.playlist, 10 * 60 * 1000, async () => {
    const xml = await proxyText(`https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(cfg.playlist)}`, { ua: YT_DESKTOP_UA });
    const list = ytRssEntries(xml);
    if (!list.length) throw new Error('YouTube returned no videos for this playlist');
    return list;
  });
}
async function ytPage(cfg) {
  return cached('yt:page:' + cfg.playlist, 30 * 60 * 1000, async () => {
    const url = `https://www.youtube.com/playlist?list=${encodeURIComponent(cfg.playlist)}&hl=en&gl=US`;
    const html = await proxyText(url, { ua: YT_DESKTOP_UA });
    const m = String(html).match(/var ytInitialData = ([\s\S]*?);<\/script>/);
    if (!m) throw new Error('YouTube playlist page changed');
    const data = JSON.parse(m[1]);
    const out = [];
    const seen = new Set();
    const push = lv => {
      if (!lv || lv.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO' || !lv.contentId || seen.has(lv.contentId)) return;
      const md = lv.metadata?.lockupMetadataViewModel || {};
      const title = md.title?.content || (md.title?.runs || []).map(r => r.text).join('');
      if (!title) return;
      seen.add(lv.contentId);
      out.push({ videoId: lv.contentId, title });
    };
    // The playlist rows live under itemSectionRenderer.contents. Prefer that
    // subtree so recommendations at the bottom never leak into the episode list.
    let list = null;
    try {
      list = data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content
        .sectionListRenderer.contents[0].itemSectionRenderer.contents;
    } catch (e) { list = null; }
    if (Array.isArray(list)) {
      list.forEach(row => {
        if (row?.lockupViewModel) push(row.lockupViewModel);
        else if (row?.playlistVideoRenderer) {
          const v = row.playlistVideoRenderer;
          if (v.videoId && !seen.has(v.videoId)) {
            seen.add(v.videoId);
            out.push({ videoId: v.videoId, title: (v.title?.runs || []).map(r => r.text).join('') });
          }
        }
      });
    }
    if (!out.length) {
      const walk = o => {
        if (!o || typeof o !== 'object') return;
        if (o.lockupViewModel) push(o.lockupViewModel);
        if (o.playlistVideoRenderer) {
          const v = o.playlistVideoRenderer;
          if (v.videoId && !seen.has(v.videoId)) {
            seen.add(v.videoId);
            out.push({ videoId: v.videoId, title: (v.title?.runs || []).map(r => r.text).join('') });
          }
        }
        for (const k in o) walk(o[k]);
      };
      walk(data);
    }
    if (!out.length) throw new Error('No episodes found in this playlist');
    return out;
  });
}
function ytSeries(cfg, first, extra = {}) {
  return {
    id: cfg.playlist,
    title: cfg.name,
    english: cfg.name,
    description: `Official ${cfg.sub === 'Dub' ? 'English dub' : 'subtitled'} episodes from ${cfg.channel} on YouTube. Playback uses YouTube's embedded player, so region locks and ads follow the rights holder.`,
    year: first?.published ? Number(String(first.published).slice(0, 4)) || null : null,
    cover: ytCover(first?.thumb, first?.videoId),
    banner: ytCover(first?.thumb, first?.videoId),
    genres: ['Anime'],
    format: 'TV',
    episodes: extra.count || 0,
    extra: { youtube: true, playlist: cfg.playlist, channel: cfg.channel, label: cfg.sub, url: `https://www.youtube.com/playlist?list=${cfg.playlist}` }
  };
}

function ytIsExtra(title) {
  return /\b(PV|PV\d|Teaser|Trailer|Preview|Promo|CM|OP\d?|ED\d?|Opening|Ending|Music Video|MV|Recap|Interview|Announcement|Commentary|Behind the Scenes|Character Video)\b/i.test(String(title || ''));
}
function ytOrder(list) {
  const numbered = list.map((v, i) => ({ ...v, n: ytNumber(v.title, 0) }));
  const nums = numbered.filter(v => v.n > 0);
  const unique = new Set(nums.map(v => v.n)).size === nums.length;
  if (nums.length >= Math.min(3, numbered.length) && unique) {
    return numbered.sort((a, b) => (a.n || 99999) - (b.n || 99999));
  }
  return numbered;
}
function youtubeSource(cfg) {
  return {
    id: cfg.id,
    name: cfg.name,
    icon: '▶️',
    lang: 'JA',
    color: '#ef4444',
    description: `Official ${cfg.sub === 'Dub' ? 'dub' : 'sub'} · ${cfg.channel} · plays through YouTube.`,
    type: 'youtube',
    bulk: true,
    group: cfg.channel,
    youtube: true,
    playlist: cfg.playlist,
    channelName: cfg.channel,
    async home() {
      const list = await ytRss(cfg);
      return { rows: [{ title: cfg.name, sub: cfg.channel + ' · official YouTube', items: [ytSeries(cfg, list[0], { count: list.length })] }] };
    },
    async search(q) {
      const term = String(q || '').trim().toLowerCase();
      if (!term) { const list = await ytRss(cfg); return [ytSeries(cfg, list[0], { count: list.length })]; }
      const hit = cfg.name.toLowerCase().includes(term)
        || term.split(/\s+/).filter(Boolean).every(t => cfg.name.toLowerCase().includes(t));
      if (!hit) return [];
      const list = await ytRss(cfg);
      return [ytSeries(cfg, list[0], { count: list.length })];
    },
    async details(id) {
      const list = await ytRss(cfg);
      return ytSeries(cfg, list[0], { count: list.length });
    },
    async episodes(series) {
      let list;
      try { list = await ytPage(cfg); }
      catch (e) { list = await ytRss(cfg); }
      const real = list.filter(v => !ytIsExtra(v.title));
      if (real.length) list = real;
      list = ytOrder(list);
      return list.map((v, i) => ({
        id: v.videoId,
        key: v.videoId,
        number: v.n || ytNumber(v.title, i + 1),
        title: v.title,
        thumb: ytCover('', v.videoId),
        duration: 0,
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
        extra: { youtube: v.videoId, source: 'youtube' }
      }));
    },
    async streams(series, ep) {
      const id = ep?.extra?.youtube || ep?.id || '';
      if (!id) return [];
      return [{ url: YT_EMBED(id), type: 'youtube', quality: 'Auto', label: 'YouTube · official' }];
    }
  };
}

const ytSources = YT_ANIME.map(youtubeSource);

/* ---------------------------------------------------------------- AniList catalogues
   Curated discovery shelves. They surface artwork, synopsis and the official
   streaming links AniList records, then hand off to a playable source (or the
   rights holder) through "Find sources". */
function animeCollectionSource(cfg) {
  const withMeta = list => (list || []).map(m => ({ ...m, metadataOnly: true }));
  return {
    id: cfg.id,
    name: cfg.name,
    icon: cfg.icon || '🌸',
    lang: 'JA',
    color: '#a855f7',
    description: cfg.description,
    type: 'anilist',
    bulk: true,
    group: 'AniList catalogues',
    metadataOnly: true,
    async home() {
      const { list } = await collectionMedia(cfg.filters, 1, 24);
      return { rows: [{ title: cfg.name, sub: cfg.description, items: withMeta(list) }] };
    },
    async search(q) {
      const { list } = await collectionMedia({ ...cfg.filters, search: q }, 1, 24);
      return withMeta(list);
    },
    async details(id) {
      const m = await mediaDetails(id);
      return { ...mapMedia(m), detail: m, metadataOnly: true };
    },
    async episodes() { return []; },
    async streams() { return []; }
  };
}

const collectionSources = ANIME_COLLECTIONS.map(animeCollectionSource);

export const BUILTINS = [archive, classics, opencinema, demolab, betty, popeye, felix, nasa, commons, ...ytSources, ...collectionSources];

/* The torrent engine is no longer a Browse source. It is an action on a title:
   search openly licensed Internet Archive torrents for that specific show, then
   stream or download. Kept out of BUILTINS so it never appears in the pickers. */
const INTERNAL_SOURCES = [torrents];
const TORRENT_CATALOGUE = [...TORRENT_OPEN.map(torrentItem), ...TORRENT_ITEMS.map(torrentItem)];

function torrentScore(text, tokens) {
  const t = String(text || '').toLowerCase();
  let score = 0;
  for (const tok of tokens) if (t.includes(tok)) score++;
  return score;
}

/** Search torrents for one selected title. Bundled open catalogue first, then
    archive.org items that carry an open licence. Pirate trackers are not used. */
export async function searchTorrents(query, limit = 14) {
  const q = String(query || '').trim();
  const tokens = q.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 2);
  const norm = q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const out = [];
  const seen = new Set();
  for (const item of TORRENT_CATALOGUE) {
    const phrase = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    const hit = !tokens.length || phrase.includes(norm)
      || (tokens.length === 1 ? phrase.includes(tokens[0]) : torrentScore(item.title, tokens) >= 2);
    if (hit) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        out.push({ ...item, source: 'Open catalogue', bundled: true });
      }
    }
  }
  if (q) {
    try {
      const iaq = `title:(${solrEscape(q)}) AND mediatype:(movies) AND (licenseurl:* OR collection:(opensource_movies))`;
      const url = 'https://archive.org/advancedsearch.php?q=' + encodeURIComponent(iaq)
        + '&fl[]=identifier&fl[]=title&fl[]=year&fl[]=description&fl[]=subject'
        + '&rows=' + Math.max(8, limit) + '&page=1&output=json';
      const data = await proxyJson(url);
      const docs = data?.response?.docs || [];
      for (const d of docs) {
        if (!d.identifier || seen.has(d.identifier)) continue;
        seen.add(d.identifier);
        out.push({
          id: d.identifier,
          title: Array.isArray(d.title) ? d.title[0] : (d.title || d.identifier),
          year: Array.isArray(d.year) ? Number(d.year[0]) : (Number(d.year) || null),
          cover: 'https://archive.org/services/img/' + encodeURIComponent(d.identifier),
          description: txt(Array.isArray(d.description) ? d.description[0] : d.description).slice(0, 300),
          genres: ['Internet Archive'],
          format: 'Torrent',
          episodes: 1,
          source: 'Internet Archive',
          extra: { archive: 'https://archive.org/details/' + encodeURIComponent(d.identifier) }
        });
      }
    } catch (e) { /* archive search offline — bundled results still work */ }
  }
  return out.slice(0, limit);
}

/** A light poster row for Home — no network calls, just the bundled playlist map. */
export function youtubeHighlights(n = 14) {
  const byChannel = new Map();
  for (const src of ytSources) {
    if (!byChannel.has(src.group)) byChannel.set(src.group, []);
    byChannel.get(src.group).push(src);
  }
  const groups = [...byChannel.values()];
  const picked = [];
  for (let round = 0; picked.length < n && round < 40; round++) {
    for (const list of groups) {
      if (list[round]) picked.push(list[round]);
      if (picked.length >= n) break;
    }
  }
  return picked.map(src => toSeries(src, {
    id: src.playlist,
    title: src.name,
    description: src.description,
    format: 'TV',
    genres: ['Anime'],
    extra: { youtube: true, channel: src.channelName, playlist: src.playlist }
  }));
}

/* ---------------------------------------------------------------- extension wrapper */
function extensionSource(ext) {
  const call = (method, args) => runExtension(ext, method, args);
  return {
    id: ext.id,
    name: ext.name,
    icon: ext.icon || '🧩',
    lang: ext.lang || 'EN',
    description: ext.description || 'Community JavaScript source.',
    type: 'extension',
    ext,
    async home() {
      const r = await call('home', [{}]);
      if (!r) return { rows: [] };
      if (Array.isArray(r)) return { rows: [{ title: ext.name, items: listOf(r) }] };
      return { rows: (r.rows || []).map(row => ({ ...row, items: listOf(row.items) })) };
    },
    async search(q, page) { return listOf(await call('search', [q, page])); },
    async details(id) { return (await call('details', [id])) || {}; },
    async episodes(series) {
      return listOf(await call('episodes', [{ id: series.sid, title: series.title, key: series.key }]));
    },
    async streams(series, ep) {
      return listOf(await call('streams', [
        { id: series.sid, title: series.title, key: series.key },
        { id: ep.key, title: ep.title, number: ep.number, url: ep.url }
      ]));
    }
  };
}
function listOf(v) { return Array.isArray(v) ? v : (v?.items && Array.isArray(v.items) ? v.items : []); }

/* ---------------------------------------------------------------- registry */
export function allSources() {
  return [...BUILTINS, ...(state.extensions || []).filter(e => e.enabled !== false).map(extensionSource)];
}
export function getSource(id) {
  return allSources().find(s => s.id === id) || INTERNAL_SOURCES.find(s => s.id === id) || null;
}
export function sourceEnabled(id) {
  return !(state.disabledSources || []).includes(id);
}
export function enabledSources() {
  return allSources().filter(s => sourceEnabled(s.id));
}
export function toggleSource(id, on) {
  const set = new Set(state.disabledSources || []);
  if (on) set.delete(id); else set.add(id);
  state.disabledSources = [...set];
  save(true);
  emit('sources', { id, on });
  clearSourceCache();
}
export function sourceCount() { return allSources().length; }

/* ---------------------------------------------------------------- mapping */
export function toSeries(src, raw) {
  const id = raw.id ?? raw.key ?? raw.identifier;
  const cover = raw.cover || raw.image || raw.thumbnail || '';
  return {
    key: `${src.id}:${id}`,
    sourceId: src.id,
    sid: String(id),
    sourceName: src.name,
    title: raw.title || cleanName(id),
    english: raw.english || raw.title || '',
    native: raw.native || '',
    alt: raw.alt || '',
    cover,
    banner: raw.banner || cover,
    description: raw.description || '',
    year: raw.year || null,
    score: raw.score || 0,
    format: raw.format || 'Film',
    status: raw.status || '',
    episodes: raw.episodes || 0,
    duration: raw.duration || 0,
    genres: Array.isArray(raw.genres) ? raw.genres : (raw.genres ? [raw.genres] : []),
    isAdult: !!raw.isAdult,
    color: raw.color || '',
    detail: raw.detail || null,
    metadataOnly: !!(raw.metadataOnly || raw.metadata),
    anilistId: raw.anilistId || 0,
    popularity: raw.popularity || 0,
    favourites: raw.favourites || 0,
    season: raw.season || '',
    siteUrl: raw.siteUrl || '',
    trailer: raw.trailer || null,
    extra: raw.extra || null
  };
}

export async function sourceHomeRows() {
  const srcs = enabledSources().filter(s => s.home && (!s.bulk || s.featured));
  const out = [];
  for (const src of srcs) {
    try {
      const r = await cached('home:' + src.id, 5 * 60 * 1000, () => src.home());
      (r.rows || []).forEach(row => {
        if (row.items?.length) out.push({ ...row, sourceId: src.id, sourceName: src.name });
      });
    } catch (e) { /* source offline */ }
  }
  return out;
}

export async function searchAllSources(q, limit = 8) {
  const term = String(q || '').toLowerCase().trim();
  const tokens = term.split(/\s+/).filter(t => t.length > 1);
  const srcs = enabledSources().filter(s => {
    if (!s.bulk) return true;
    if (!term) return false;
    const n = s.name.toLowerCase();
    return n.includes(term) || tokens.some(t => n.includes(t));
  }).slice(0, 26);
  const results = await Promise.allSettled(srcs.map(async src => {
    const raw = await cached('search:' + src.id + ':' + q, 3 * 60 * 1000, () => src.search(q, 1));
    return { source: src, items: (raw || []).slice(0, limit).map(r => toSeries(src, r)) };
  }));
  return results.filter(r => r.status === 'fulfilled' && r.value.items.length).map(r => r.value);
}

export async function getSeries(key) {
  const i = String(key).indexOf(':');
  const srcId = String(key).slice(0, i);
  const sid = String(key).slice(i + 1);
  if (srcId === 'anilist') {
    const m = await cached('detail:anilist:' + sid, 5 * 60 * 1000, () => mediaDetails(sid));
    const s = mapMedia(m);
    s.detail = m;
    s.episodes = m.episodes || 0;
    s.duration = m.duration || 0;
    s.genres = m.genres || [];
    s.cover = s.cover || '';
    return s;
  }
  const src = getSource(srcId);
  if (!src) throw new Error('Unknown source: ' + srcId);
  const series = await cached('series:' + key, 4 * 60 * 1000, async () => {
    const raw = await src.details(sid);
    return toSeries(src, { ...raw, id: raw.id ?? sid });
  });
  return series;
}

export function normaliseEpisode(e, index) {
  const key = String(e.id ?? e.key ?? e.url ?? index + 1);
  return {
    id: key,
    key,
    number: Number(e.number) || index + 1,
    title: e.title || `Episode ${index + 1}`,
    thumb: e.thumb || e.thumbnail || '',
    duration: Number(e.duration) || 0,
    url: e.url || '',
    extra: e.extra || null
  };
}

export async function getEpisodes(series) {
  if (!series) return [];
  if (series.sourceId === 'anilist') return [];
  const src = getSource(series.sourceId);
  if (!src) throw new Error('Source unavailable');
  const list = await cached('eps:' + series.key, 3 * 60 * 1000, () => src.episodes(series));
  return (list || []).map(normaliseEpisode);
}

export async function getStreams(series, ep) {
  const src = getSource(series.sourceId);
  if (!src) throw new Error('Source unavailable');
  if (ep?.url && (!src.streams || series.sourceId === 'animeclassics')) {
    return [{ url: ep.url, type: /\.m3u8/i.test(ep.url) ? 'hls' : 'mp4', quality: 'Source' }];
  }
  const list = await src.streams(series, ep);
  return (list || []).filter(s => /^https?:\/\//i.test(s.url || '')).map(s => ({
    ...s,
    url: s.url,
    type: s.type || (/\.m3u8/i.test(s.url) ? 'hls' : 'mp4'),
    quality: s.quality || 'Auto',
    label: s.label || '',
    referer: s.referer || '',
    headers: s.headers || '',
    subtitles: Array.isArray(s.subtitles) ? s.subtitles : []
  }));
}

export async function testSource(id) {
  const src = getSource(id);
  if (!src) return { ok: false, error: 'Missing source' };
  const t0 = performance.now();
  try {
    const raw = await src.search('a', 1);
    return { ok: true, ms: Math.round(performance.now() - t0), count: (raw || []).length };
  } catch (e) {
    return { ok: false, ms: Math.round(performance.now() - t0), error: String(e.message || e) };
  }
}
