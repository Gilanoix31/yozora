/* Curated anime catalogue definitions.
   These are AniList discovery sources: artwork, synopsis, airing data and the
   official streaming links AniList records. They do not host video. Every
   filter below is one AniList supports on Page.media. */

const GENRES = [
  ['action', 'Action', ['Action']],
  ['adventure', 'Adventure', ['Adventure']],
  ['comedy', 'Comedy', ['Comedy']],
  ['drama', 'Drama', ['Drama']],
  ['fantasy', 'Fantasy', ['Fantasy']],
  ['horror', 'Horror', ['Horror']],
  ['mahou-shoujo', 'Magical Girl', ['Mahou Shoujo']],
  ['mecha', 'Mecha', ['Mecha']],
  ['music', 'Music', ['Music']],
  ['mystery', 'Mystery', ['Mystery']],
  ['psychological', 'Psychological', ['Psychological']],
  ['romance', 'Romance', ['Romance']],
  ['sci-fi', 'Sci-Fi', ['Sci-Fi']],
  ['slice-of-life', 'Slice of Life', ['Slice of Life']],
  ['sports', 'Sports', ['Sports']],
  ['supernatural', 'Supernatural', ['Supernatural']],
  ['thriller', 'Thriller', ['Thriller']]
];

const TAGS = [
  ['isekai', 'Isekai', ['Isekai']],
  ['time-travel', 'Time Travel', ['Time Loop']],
  ['historical', 'Historical', ['Historical']],
  ['school', 'School Life', ['School']],
  ['military', 'Military', ['Military']],
  ['super-power', 'Super Power', ['Super Power']],
  ['magic', 'Magic', ['Magic']],
  ['vampire', 'Vampire', ['Vampire']],
  ['demons', 'Demons', ['Demons']],
  ['post-apocalyptic', 'Post-Apocalyptic', ['Post-Apocalyptic']],
  ['cyberpunk', 'Cyberpunk', ['Cyberpunk']],
  ['space', 'Space', ['Space']],
  ['martial-arts', 'Martial Arts', ['Martial Arts']],
  ['survival', 'Survival', ['Survival']],
  ['reincarnation', 'Reincarnation', ['Reincarnation']],
  ['video-game', 'Video Game World', ['Video Games']],
  ['idol', 'Idol', ['Idol']],
  ['detective', 'Detective', ['Detective']],
  ['crime', 'Crime', ['Crime']],
  ['samurai', 'Samurai', ['Samurai']],
  ['ninja', 'Ninja', ['Ninja']],
  ['pirates', 'Pirates', ['Pirates']],
  ['harem', 'Harem', ['Male Harem']],
  ['parody', 'Parody', ['Parody']],
  ['tragedy', 'Tragedy', ['Tragedy']],
  ['coming-of-age', 'Coming of Age', ['Coming of Age']],
  ['female-lead', 'Female Lead', ['Female Protagonist']],
  ['anti-hero', 'Anti-Hero', ['Anti-Hero']],
  ['ensemble', 'Ensemble Cast', ['Ensemble Cast']],
  ['workplace', 'Workplace', ['Work']],
  ['iyashikei', 'Soothing / Iyashikei', ['Iyashikei']],
  ['space-opera', 'Space Opera', ['Space Opera']],
  ['dystopian', 'Dystopian', ['Dystopian']],
  ['super-robot', 'Super Robot', ['Super Robot']],
  ['real-robot', 'Real Robot', ['Real Robot']],
  ['gore', 'Gore', ['Gore']],
  ['body-horror', 'Body Horror', ['Body Horror']]
];

/* AniList lists licensors using the rights holder's name. Only the names
   AniList actually stores are included here, so every shelf returns titles. */
const LICENSORS = [
  ['crunchyroll', 'Crunchyroll', ['Crunchyroll']],
  ['netflix', 'Netflix', ['Netflix']],
  ['hidive', 'HIDIVE', ['HIDIVE']],
  ['amazon', 'Amazon Prime Video', ['Amazon Prime Video']],
  ['hulu', 'Hulu', ['Hulu']],
  ['disney', 'Disney+', ['Disney Plus']],
  ['bilibili', 'Bilibili', ['Bilibili']]
];

const YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2016, 2012, 2008, 2000];
const FORMATS = [
  ['tv', 'TV series', 'TV'],
  ['movie', 'Movies', 'MOVIE'],
  ['ova', 'OVAs', 'OVA'],
  ['ona', 'ONAs', 'ONA']
];

const list = [];
const push = cfg => list.push({ icon: '🌸', ...cfg });

GENRES.forEach(([slug, label, genres]) => push({
  id: 'col-genre-' + slug,
  name: label + ' anime',
  description: 'Highest-rated ' + label.toLowerCase() + ' anime, sorted by score.',
  filters: { genres, sort: 'SCORE_DESC' }
}));

TAGS.forEach(([slug, label, tags]) => push({
  id: 'col-tag-' + slug,
  name: label + ' anime',
  description: label + ' anime ranked by popularity.',
  filters: { tags }
}));

LICENSORS.forEach(([slug, label, licensedBy]) => push({
  id: 'col-licensor-' + slug,
  name: label + ' anime',
  icon: '📺',
  description: 'Anime AniList records as licensed by ' + label + '.',
  filters: { licensedBy }
}));

YEARS.forEach(year => push({
  id: 'col-year-' + year,
  name: 'Best anime of ' + year,
  icon: '🗓️',
  description: 'The most popular anime that aired in ' + year + '.',
  filters: { year }
}));

FORMATS.forEach(([slug, label, format]) => push({
  id: 'col-format-' + slug,
  name: label + ' anime',
  icon: '🎬',
  description: 'Popular anime released as ' + label.toLowerCase() + '.',
  filters: { format }
}));

push({ id: 'col-airing', name: 'Airing now', icon: '📡', description: 'Anime currently airing, ranked by popularity.', filters: { status: 'RELEASING' } });
push({ id: 'col-finished', name: 'Finished series', icon: '✅', description: 'Completed anime you can binge from start to finish.', filters: { status: 'FINISHED', sort: 'SCORE_DESC' } });
push({ id: 'col-top-rated', name: 'Top rated anime', icon: '⭐', description: 'The highest-scoring anime on AniList.', filters: { sort: 'SCORE_DESC' } });
push({ id: 'col-popular', name: 'Most popular anime', icon: '🔥', description: 'What everyone is watching, by AniList popularity.', filters: { sort: 'POPULARITY_DESC' } });
push({ id: 'col-trending', name: 'Trending anime', icon: '📈', description: 'What is trending on AniList right now.', filters: { sort: 'TRENDING_DESC' } });
push({ id: 'col-favourites', name: 'Most favourited anime', icon: '💜', description: 'The anime with the most favourites on AniList.', filters: { sort: 'FAVOURITES_DESC' } });
push({ id: 'col-japan', name: 'Japanese anime', icon: '🇯🇵', description: 'Anime produced in Japan.', filters: { country: 'JP' } });
push({ id: 'col-china', name: 'Chinese animation', icon: '🇨🇳', description: 'Donghua produced in China.', filters: { country: 'CN' } });
push({ id: 'col-korea', name: 'Korean animation', icon: '🇰🇷', description: 'Anime produced in South Korea.', filters: { country: 'KR' } });
push({ id: 'col-2026-season', name: 'This season', icon: '🍂', description: 'Anime from the current season.', filters: { year: 2026, season: 'FALL' } });

export const ANIME_COLLECTIONS = list;
