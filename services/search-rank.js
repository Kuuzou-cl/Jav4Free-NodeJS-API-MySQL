// Ranking of the search, without database access: buildIndex() prepares the catalogue and
// searchIndex() finds and orders the videos.
//
// Every word has to match something in the video: its code, an idol, a category or the title.
// "mikami creampie" are the Mikami Yua videos in Creampie. The name of a category counts as one
// word: "big tits creampie" are two. A search with several categories also returns, after the
// videos with all the words, those in some of the categories. If no video has all the words, those
// with most of them are returned instead.

const MAX_WORDS = 10;
const MAX_LENGTH = 150;

// Points of a word by what it matches; only its best match counts.
const POINTS = {
  code: 100, series: 60, number: 40, codeStart: 30, codePart: 20, // START-684, START, 684, STA / START-6, NTR-118 in 348NTR-118
  idol: 50, idolStart: 35,
  category: 40, categoryStart: 25,
  title: 15, titleStart: 8, titlePart: 3
};
// Added when the whole search is one of these.
const WHOLE = { code: 200, idol: 150, category: 100, title: 40 };

// Ignored next to other words: otherwise "nurse in love" would need a video with "in".
const STOP_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'video', 'videos', 'with']);

// Usual names of the categories, as words of the category.
const ALIASES = { ntr: 'netorare', milf: 'mature woman', milfs: 'mature woman', wife: 'married woman', wives: 'married woman', threesome: '3p', ol: 'office lady', bdsm: 'sm' };

/** Lower case, without accents, and any symbol as a space. */
const normalize = text => (text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const compact = text => normalize(text).replace(/ /g, '');
// "Yuuri" and "Yuri", "Ootsuki" and "Otsuki" -> same text.
const looseVowels = text => text.replace(/ou|oo|oh(?=[^aeiou ])/g, 'o').replace(/uu/g, 'u');
const singular = text => text.replace(/([a-z]{3})s\b/g, '$1');
const hasJapanese = text => /[\u3040-\u30ff\u4e00-\u9fff]/.test(text);

const hasWord = (text, word) => ` ${text} `.includes(` ${word} `);
const hasStart = (text, word) => ` ${text}`.includes(` ${word}`);

function buildIndex(videos, idols, categories) {
  const byVideo = rows => {
    const map = new Map();
    for (const { jav_id: javId, id, name } of rows) {
      if (!map.has(javId)) map.set(javId, []);
      map.get(javId).push({ id, name });
    }
    return map;
  };
  const prepared = new Map();
  const prepare = (name, clean) => {
    if (!prepared.has(name)) prepared.set(name, clean(normalize(name)));
    return prepared.get(name);
  };
  const idolsOf = byVideo(idols);
  const categoriesOf = byVideo(categories);

  return videos.map(video => {
    const code = compact(video.code);
    const [, series = code, number = ''] = code.match(/^\d*(\D+)(\d+)\D*$/) || [];
    return {
      id: video.id,
      date: video.release_date ? new Date(video.release_date).getTime() : 0,
      code,
      series,
      number,
      title: normalize(video.title),
      idols: (idolsOf.get(video.id) || []).map(idol => ({ ...idol, text: prepare(idol.name, looseVowels) })),
      categories: (categoriesOf.get(video.id) || []).map(category => ({ ...category, text: prepare(category.name, singular) }))
    };
  });
}

function codePoints(video, word) {
  const code = word.replace(/ /g, '');
  if (video.code === code) return POINTS.code;
  if (video.series === code) return POINTS.series;
  if (video.number === code) return POINTS.number;
  if (code.length < 3) return 0;
  if (video.code.startsWith(code) || video.series.startsWith(code)) return POINTS.codeStart;
  return /\d/.test(code) && video.code.includes(code) ? POINTS.codePart : 0;
}

const idolPoints = ({ text }, word) => {
  const name = looseVowels(word);
  if (hasWord(text, name)) return POINTS.idol;
  return name.length > 1 && hasStart(text, name) ? POINTS.idolStart : 0;
};

const categoryPoints = ({ text }, word) => {
  const name = singular(ALIASES[word] || word);
  if (hasWord(text, name)) return POINTS.category;
  return name.length > 2 && hasStart(text, name) ? POINTS.categoryStart : 0;
};

function titlePoints({ title }, word) {
  if (hasWord(title, word)) return POINTS.title;
  // Japanese has no spaces between words.
  if (hasJapanese(word)) return title.includes(word) ? POINTS.title : 0;
  if (word.length > 2 && hasStart(title, word)) return POINTS.titleStart;
  return word.length > 3 && title.includes(word) ? POINTS.titlePart : 0;
}

const wordPoints = (video, word) => Math.max(
  codePoints(video, word),
  titlePoints(video, word),
  ...video.idols.map(idol => idolPoints(idol, word)),
  ...video.categories.map(category => categoryPoints(category, word))
);

/** Whether the search is a name, with its words in any order. */
const isWhole = (text, words) => text.split(' ').sort().join(' ') === words.join(' ').split(' ').sort().join(' ');

function wholePoints(video, words) {
  const text = words.join(' ');
  if (video.code === text.replace(/ /g, '')) return WHOLE.code;
  if (video.idols.some(idol => isWhole(idol.text, words.map(looseVowels)))) return WHOLE.idol;
  if (video.categories.some(category => isWhole(category.text, words.map(word => singular(ALIASES[word] || word))))) return WHOLE.category;
  return words.length > 1 && hasWord(video.title, text) ? WHOLE.title : 0;
}

/** The videos with at least `min` of the words, the best first. */
function rank(index, words, min) {
  const found = [];
  for (const video of index) {
    const points = words.map(word => wordPoints(video, word));
    const matched = points.filter(Boolean).length;
    if (matched >= min) {
      found.push({ video, matched, points: points.reduce((sum, value) => sum + value, 0) + wholePoints(video, words) });
    }
  }
  return found
    .sort((a, b) => b.matched - a.matched || b.points - a.points || b.video.date - a.video.date || b.video.id - a.video.id);
}

/**
 * The categories by the names that a search can give them: the whole name, each part of
 * "3P, 4P", and the last word if no other category ends in it ("teacher").
 */
function categoryNames(index) {
  const categories = new Map(index.flatMap(video => video.categories.map(category => [category.id, category])));
  const names = new Map();
  const lastWords = new Map();
  for (const { id, name, text } of categories.values()) {
    for (const part of [text, ...name.split(',').map(value => singular(normalize(value)))]) names.set(part, id);
    const last = text.split(' ').pop();
    lastWords.set(last, lastWords.has(last) ? null : id);
  }
  for (const [word, id] of lastWords) {
    if (id !== null && !names.has(word)) names.set(word, id);
  }
  return names;
}

/** The words with those of a category name joined, and which of them are categories (word -> id). */
function joinCategories(index, words) {
  const names = categoryNames(index);
  const longest = Math.max(1, ...[...names.keys()].map(name => name.split(' ').length));
  const joined = [];
  const asked = new Map();
  for (let i = 0; i < words.length;) {
    let count = Math.min(longest, words.length - i);
    let id;
    for (; count > 0; count--) {
      const text = words.slice(i, i + count).join(' ');
      id = names.get(singular(ALIASES[text] || text));
      if (id !== undefined) break;
    }
    count = Math.max(count, 1);
    const word = words.slice(i, i + count).join(' ');
    if (id !== undefined) asked.set(word, id);
    joined.push(word);
    i += count;
  }
  return { words: [...new Set(joined)], asked };
}

/** Letters to add, remove, replace or swap to turn `a` into `b`. */
function distance(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

/** A word found nowhere is probably a misspelt idol: the closest name, or the same word. */
function correct(index, word) {
  if (!/^[a-z]{4,}$/.test(word) || index.some(video => wordPoints(video, word))) return word;
  const allowed = word.length > 7 ? 2 : 1;
  const names = new Set(index.flatMap(video => video.idols.flatMap(({ name }) => normalize(name).split(' '))));
  let best = { name: word, changes: allowed + 1 };
  for (const name of names) {
    if (name.length < 4 || Math.abs(name.length - word.length) > allowed) continue;
    const changes = distance(word, name);
    if (changes < best.changes) best = { name, changes };
  }
  return best.name;
}

/** The distinct idols or categories (`field`) of the index that the search names, best first. */
function named(index, field, words, pointsOf) {
  const found = new Map();
  for (const video of index) {
    for (const item of video[field]) {
      if (found.has(item.id)) continue;
      const points = words.map(word => pointsOf(item, word));
      found.set(item.id, {
        id: item.id,
        name: item.name,
        matched: points.filter(Boolean).length,
        points: points.reduce((sum, value) => sum + value, 0),
        words: item.text.split(' ').length
      });
    }
  }
  const items = [...found.values()].filter(item => item.matched);
  // "mikami yua": her, and not every Yua.
  const most = Math.max(0, ...items.map(item => item.matched));
  return items
    .filter(item => item.matched === most)
    .sort((a, b) => b.points - a.points || a.words - b.words || a.name.localeCompare(b.name))
    .map(({ id, name }) => ({ id, name }));
}

/**
 * { videos, complete, idols, categories, partial, corrected } for a search. `complete`: how many
 * of the videos, the first ones, have all the words. `partial`: none has. `corrected`: the search
 * that was made, if a misspelt name was replaced.
 */
function searchIndex(index, keyword) {
  const split = String(keyword ?? '').slice(0, MAX_LENGTH).split(/\s+/).map(normalize).filter(Boolean).slice(0, MAX_WORDS);
  let { words, asked } = joinCategories(index, split);
  const meaningful = words.filter(word => !STOP_WORDS.has(word));
  if (meaningful.length) words = meaningful;
  if (!words.length) return { videos: [], complete: 0, idols: [], categories: [], partial: false, corrected: null };

  const typed = words;
  words = words.map(word => asked.has(word) ? word : correct(index, word));
  const corrected = words.some((word, i) => word !== typed[i]) ? words.join(' ') : null;

  let found = rank(index, words, words.length);
  const complete = found.length;
  const several = new Set(asked.values()).size > 1;
  if (several || !complete) {
    // "SSNI-999" does not exist: the other SSNI videos.
    const parts = words.flatMap(word => asked.has(word) ? word : word.split(' ')).filter(word => !STOP_WORDS.has(word));
    if (parts.length > 1) {
      const included = new Set(found.map(({ video }) => video));
      const inCategory = video => video.categories.some(category => [...asked.keys()].some(word => categoryPoints(category, word)));
      found = found.concat(rank(index, parts, 1).filter(({ video }) => !included.has(video) && (!several || inCategory(video))));
    }
  }
  return {
    videos: found.map(({ video }) => video),
    complete,
    idols: named(index, 'idols', words, idolPoints),
    categories: named(index, 'categories', words, categoryPoints),
    partial: !complete && found.length > 0,
    corrected
  };
}

/**
 * { videos, idols, categories, total } for a search still being typed: the videos whose code starts
 * with it, already from two letters, and then those with every word. `total`: how many the whole
 * search finds.
 */
function suggestIndex(index, keyword) {
  const { videos, complete, idols, categories } = searchIndex(index, keyword);
  const code = compact(String(keyword ?? '').slice(0, MAX_LENGTH));
  const byCode = code.length < 2 ? [] : index
    .filter(video => video.code.startsWith(code) || video.series.startsWith(code))
    .sort((a, b) => b.date - a.date || b.id - a.id);
  return { videos: [...new Set([...byCode, ...videos.slice(0, complete)])], idols, categories, total: complete };
}

module.exports = { buildIndex, searchIndex, suggestIndex };
