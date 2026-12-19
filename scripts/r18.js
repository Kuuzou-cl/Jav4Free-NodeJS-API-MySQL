// Video metadata from r18.dev (structured data under the CC0 licence), translated to the
// names used in this database.
const { loadBlocker } = require('./blocked-words');
const { toHiragana, toRomaji } = require('./kana');

const DETAIL = 'https://r18.dev/videos/vod/movies/detail/-';
const REQUEST_INTERVAL = 3000;
const MAX_ATTEMPTS = 4;

// r18.dev category (Japanese name: the English ones are censored or repeated) -> jav.category.
// A category missing in jav.category is created with the first video that uses it.
// Anything not listed is ignored, such as formats, sales and labels about school or minors.
const CATEGORIES = {
  単体作品: ['Solowork'], ドキュメンタリー: ['Documentary'], モデル: ['Model'], ドラマ: ['Drama'],
  デビュー作品: ['Debut Production'], 素人: ['Amateur'], 'ファン感謝・訪問': ['Fan Appreciation'],
  巨乳: ['Big Tits'], 巨乳フェチ: ['Big Tits'], 超乳: ['Big Tits'], '貧乳・微乳': ['Small Tits'],
  スレンダー: ['Slender'], 小柄: ['Petite'], 巨尻: ['Huge Butt'], 尻フェチ: ['Huge Butt'],
  美少女: ['Beautiful Girl'], ギャル: ['Gal'], 日焼け: ['Tanned'], パイパン: ['Shaved'], ツンデレ: ['Tsundere'],
  痴女: ['Slut'], '淫乱・ハード系': ['Promiscuity'], 鬼畜: ['Hardcore'], M男: ['Submissive Men'],
  '人妻・主婦': ['Married Woman'], '若妻・幼妻': ['Married Woman'], 熟女: ['Mature Woman'], 未亡人: ['Widow'],
  お姉さん: ['Older Sister'], お母さん: ['Mother'], 義母: ['Mother'], OL: ['Office Lady'], 女教師: ['Female Teacher'],
  女子大生: ['Female College Student'], '看護婦・ナース': ['Nurse'], スチュワーデス: ['Stewardess'],
  '寝取り・寝取られ・NTR': ['Cuckold', 'Netorare'], 不倫: ['Cheating'], ナンパ: ['Nampa'],
  中出し: ['Creampie'], フェラ: ['Blowjob'], イラマチオ: ['Deep Throating'], パイズリ: ['Titty Fuck'], 顔射: ['Facial'],
  ぶっかけ: ['Bukkake'], 潮吹き: ['Squirting'], 騎乗位: ['Cowgirl'], '3P・4P': ['3P, 4P'],
  アナル: ['Anal'], アナルセックス: ['Anal'], 'デカチン・巨根': ['Huge Cock'], 黒人男優: ['Black Actor'],
  主観: ['POV'], 汗だく: ['Sweat'], 'ローション・オイル': ['Lotion'], SM: ['SM'], 拘束: ['Restraint'], '縛り・緊縛': ['Restraint'],
  監禁: ['Confinement'], レズビアン: ['Lesbian'], ニューハーフ: ['Transsexual'],
  コスプレ: ['Cosplay'], 制服: ['Uniform'], ランジェリー: ['Lingerie'], 'パンスト・タイツ': ['Pantyhose'],
  お風呂: ['Bath'], 温泉: ['Hot Spring'], '野外・露出': ['Outdoors'],
  'アイドル・芸能人': ['Idol and Celebrity'], 'キス・接吻': ['Kissing'], 'アクメ・オーガズム': ['Orgasm'],
  ハメ撮り: ['Gonzo'], オナニー: ['Masturbation'], 脚フェチ: ['Foot Fetish'], ごっくん: ['Cum Swallowing'],
  'マッサージ・リフレ': ['Massage'], エステ: ['Massage'], 水着: ['Swimsuits'], 'ベスト・総集編': ['Compilation'],
  乱交: ['Orgy'], 手コキ: ['Handjob'], おもちゃ: ['Sex Toys'], バイブ: ['Sex Toys'], ローター: ['Sex Toys'], 電マ: ['Sex Toys']
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJson(path) {
  for (let attempt = 1; ; attempt++) {
    await sleep(REQUEST_INTERVAL);
    const res = await fetch(`${DETAIL}/${path}/json`, {
      signal: AbortSignal.timeout(30000),
      headers: { accept: 'application/json' }
    });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status !== 429 || attempt === MAX_ATTEMPTS) throw new Error(`r18.dev -> ${res.status}`);
    const wait = Math.min(Number(res.headers.get('retry-after')) || 60, 300);
    console.warn(`r18.dev asks to slow down, waiting ${wait}s`);
    await sleep(wait * 1000);
  }
}

/**
 * The video with exactly this code, or null. r18.dev's own search by code is loose
 * ("MIDA-900" returns mida00090), so ids are built here and search results are checked.
 */
async function findVideo(code) {
  const [, series, number, suffix] = code.toLowerCase().match(/^(.+)-(\d+)([a-z]?)$/) || [];
  if (!series) return null;
  const id = series.replace(/-/g, '') + number.padStart(5, '0') + suffix;
  // Some studios (SOD: START, DLDSS...) put a "1" in front.
  for (const contentId of [id, `1${id}`]) {
    const video = await getJson(`combined=${contentId}`);
    if (video) return video;
  }
  const found = await getJson(`dvd_id=${encodeURIComponent(code)}`);
  const exact = new RegExp(`^(h_\\d+|\\d+)?${series.replace(/-/g, '')}0*${Number(number)}${suffix}$`);
  if (!found || !exact.test(found.content_id)) return null;
  return getJson(`combined=${found.content_id}`);
}

const compact = name => name.toLowerCase().replace(/[^a-z]/g, '');
const capitalize = word => word.charAt(0).toUpperCase() + word.slice(1);
// "Yūri" and "yuuri", "Ōtsuki" and "ootsuki" -> same text.
const looseVowels = text => compact(text.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
  .replace(/ou|oo/g, 'o').replace(/uu/g, 'u');

// "Himari Kinoshita (Himari Hanazawa)": the name, and her other names in brackets.
const BRACKETS = /[(（]([^()（）]*)[)）]/g;
const withoutAliases = text => (text || '').replace(BRACKETS, '').trim();
const aliasesIn = text => [...(text || '').matchAll(BRACKETS)].flatMap(([, names]) => names.split(/[、,，/／]/));

/** The actress as mainName() gives her, with `aliases`: the keys of her other names. */
function idolFrom(actress) {
  const aliases = [
    ...aliasesIn(actress.name_kana).map(name => toRomaji(toHiragana(name.replace(/\s+/g, '')))),
    ...aliasesIn(actress.name_romaji).map(compact)
  ];
  return {
    ...mainName({
      name_kana: withoutAliases(actress.name_kana),
      name_kanji: withoutAliases(actress.name_kanji),
      name_romaji: withoutAliases(actress.name_romaji)
    }),
    aliases: [...new Set(aliases.filter(Boolean))]
  };
}

/**
 * An actress as { key, name }: `key` is the romaji without spaces, used to find her in
 * jav.idol; `name` is "Surname Given", or null when the source does not say where the
 * surname ends.
 */
function mainName(actress) {
  const kana = toHiragana((actress.name_kana || '').replace(/\s+/g, ''));
  const key = kana && toRomaji(kana);
  if (!key) return { key: compact(actress.name_romaji || ''), name: null };

  const kanji = (actress.name_kanji || '').replace(/\s+/g, '');
  if (kanji && toRomaji(kanji) !== null && !/\s/.test((actress.name_romaji || '').trim())) {
    return { key, name: capitalize(key) };
  }
  // "Yua Mikami": the surname is the last word.
  const words = (actress.name_romaji || '').trim().split(/\s+/);
  if (words.length === 2) {
    for (let i = 1; i < key.length; i++) {
      if (looseVowels(key.slice(0, i)) === looseVowels(words[1]) && looseVowels(key.slice(i)) === looseVowels(words[0])) {
        return { key, name: `${capitalize(key.slice(0, i))} ${capitalize(key.slice(i))}` };
      }
    }
  }
  // 藍瀬ミナ: the given name is the part already written in kana.
  const [given] = kanji.match(/[ぁ-ゖァ-ヴー]+$/) || [];
  if (given && given.length < kanji.length && kana.endsWith(toHiragana(given))) {
    const surname = kana.slice(0, -given.length);
    if (surname) return { key, name: `${capitalize(toRomaji(surname))} ${capitalize(toRomaji(given))}` };
  }
  return { key, name: null };
}

/** 1start00684 -> 1start684 */
function dvdId(contentId) {
  const [, series, number, suffix] = contentId.match(/^(.*[a-z])(\d+)([a-z]?)$/) || [];
  return series && `${series}${String(Number(number)).padStart(3, '0')}${suffix}`;
}

/**
 * URLs where the cover may be, best first: the DVD's (1start00684 -> 1start684), then the
 * digital edition's.
 */
function coverUrls({ content_id: contentId, jacket_full_url: digital }) {
  const dvd = dvdId(contentId);
  return [
    dvd && `https://pics.dmm.co.jp/mono/movie/adult/${dvd}/${dvd}pl.jpg`,
    digital
  ].filter(Boolean);
}

/** The same covers 2184px wide (those are 800px). Not every video has them. */
function largeCoverUrls({ content_id: contentId }) {
  const dvd = dvdId(contentId);
  return [
    dvd && `https://awsimgsrc.dmm.com/dig/mono/movie/${dvd}/${dvd}pl.jpg`,
    `https://awsimgsrc.dmm.com/dig/digital/video/${contentId}/${contentId}pl.jpg`
  ].filter(Boolean);
}

/**
 * { title, titleJa, releaseDate, idols, categories, covers, largeCovers, blockedBy } for a code, or
 * null if unknown. `title` is the English title, often missing for some days after the release.
 * `blockedBy` is the word of jav.blocked_word that leaves the video for a person, or null.
 */
async function getMetadata(code) {
  const blockedWord = await loadBlocker();
  const video = await findVideo(code);
  if (!video) return null;
  const labels = (video.categories || []).map(category => category.name_ja);
  const title = (video.title_en || '').trim();
  const titleJa = (video.title_ja || '').trim();
  return {
    contentId: video.content_id,
    title: title && title.length <= 500 ? title : null,
    titleJa: titleJa && titleJa.length <= 500 ? titleJa : null,
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(video.release_date || '') ? video.release_date : null,
    idols: (video.actresses || []).map(idolFrom),
    categories: [...new Set(labels.flatMap(label => CATEGORIES[label] || []))],
    covers: coverUrls(video),
    largeCovers: largeCoverUrls(video),
    blockedBy: blockedWord({ code, titleEn: title, titleJa, categories: labels })
  };
}

module.exports = { getMetadata };
