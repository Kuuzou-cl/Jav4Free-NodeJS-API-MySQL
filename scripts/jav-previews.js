// Saves the URL of the preview clip of the videos that have none, once the clip is in Bunny
// Storage: DVAJ-762 -> https://jav4free-images.b-cdn.net/preview/DVAJ-762-preview.mp4
//   npm run jav:previews                        -> every video without preview
//   npm run jav:previews -- --dry-run           -> only show what it would do
//   npm run jav:previews -- --dry-run DVAJ-762  -> only these codes
//
// bunny-sync.js runs it for each new video, and pm2 for all of them every 2 hours. It does not
// make nor upload the clips. `preview` NULL is pending; '' is "no preview" and is never changed,
// like any URL already set. Needs the same BUNNY_STORAGE_ settings as jav-posters.js.
const config = require('../config');
const db = require('../services/db');
const { bunnyJson } = require('./bunny');
const { storageFolder, checkOnCdn } = require('./jav-posters');
const { createLog } = require('./sync-log');

const FOLDER = 'preview';
const fileName = code => `${code}-preview.mp4`;

// Videos that are not promoted with a clip: characters who are, or could be read as, minors or
// pupils; family; and violence or coercion. It is apart from jav.blocked_word on purpose.
const EXCLUDED_TITLE = [
  /\b(?:school\w*|classroom|homeroom|classmates?|class|students?|pupils?|teachers?|tutors?|upperclass\w*|freshm[ae]n|club|coach|teens?|teenage\w*|jk|under-?age\w*|minors?|lolis?|lolita|lita|shota\w*|child\w*|kids?|brats?|bratty|innocent|naive|uniform|cheerleaders?|virgin\w*|youth\w*|tiny|(?:little|small|young) (?:girl|boy|sister|brother|lady)s?)\b/i,
  /\b(?:step-?\w+|(?:grand)?(?:daughter|son|father|mother|dad|mom)s?|sisters?|brothers?|nieces?|nephews?|uncles?|aunts?|cousins?|incest\w*|family)\b/i,
  /\b(?:r(?:a|\*+)ped?|raping|rapist|assault\w*|molest\w*|grop\w*|forc(?:ed?|ing)|harass\w*|abus\w*|bull(?:y|ied|ying)|slaves?|drug\w*|aphrodisiacs?|drunk|passe[ds] out|unconscious|asleep|sleep|against her will|crying|blackmail\w*|threat\w*|torture\w*|revenge|punish\w*|confine\w*|defiled?|hypno\w*)\b/i,
  /女子.?[校高中●○〇]|学生|生徒|教え子|教師|先生|学園|学校|制服|少女|スク水|JK|JC|J系|ロリ|ショタ|幼|部活|青春|処女|童貞/,
  /義理|義[父母兄姉弟妹娘息]|近親|[父母兄姉弟妹娘姪甥]|息子|叔|伯/,
  /犯[しさすせ]|レ.?プ|強姦|輪姦|痴漢|無理やり|無理矢理|嫌が|制裁|脅|監禁|凌辱|陵辱|媚薬|睡眠|昏睡|泥酔|奴隷|いいなり|拘束/
];
const EXCLUDED_CATEGORIES = new Set([
  'Abuse', 'Adopted Daughter', 'Bloomers', 'Chikan', 'Confinement', 'Drugged', 'Drunk', 'Female Teacher', 'Forced',
  'Incest', 'Little Sister', 'Molester', 'Mother', 'School Girls', 'Uniform', 'Very Small Girl'
]);

// Adults, although they have "student" inside.
const ADULT_STUDENTS = /\b(?:college|university) students?\b|女子大生|大学生/gi;

/** Why the video gets no preview, or null. */
function excludedBy(title, categories = []) {
  const text = title.replace(ADULT_STUDENTS, ' ');
  for (const regExp of EXCLUDED_TITLE) {
    const match = text.match(regExp);
    if (match) return `"${match[0]}" in the title`;
  }
  const category = categories.find(name => EXCLUDED_CATEGORIES.has(name));
  return category ? `category ${category}` : null;
}

/** Saves the missing previews, or only those of the videos in `codes`. */
async function fillPreviews({ codes, dryRun = false } = {}) {
  const log = createLog('previews', { write: !dryRun });
  const only = codes && new Set(codes);
  let rows;
  let updated = 0;
  try {
    const storage = storageFolder(FOLDER);
    if (!storage) throw new Error('Set BUNNY_STORAGE_ZONE and BUNNY_STORAGE_PASSWORD in .env');
    rows = (await db.query(
      `SELECT j.id, j.code, j.title, JSON_ARRAYAGG(c.name) AS categories FROM jav.jav j
       LEFT JOIN jav.jav_category jc ON jc.jav_id = j.id LEFT JOIN jav.category c ON c.id = jc.category_id
       WHERE j.preview IS NULL GROUP BY j.id ORDER BY j.id`
    )).filter(row => !only || only.has(row.code));

    // Lower case -> real name: the CDN needs it exactly as it is.
    const clips = new Map(rows.length
      ? (await bunnyJson(storage.url, storage.password)).map(({ ObjectName: name }) => [name.toLowerCase(), name])
      : []);

    for (const row of rows) {
      if (!row.title) {
        await log.warn(row.code, 'preview waiting for the title');
        continue;
      }
      const categories = (typeof row.categories === 'string' ? JSON.parse(row.categories) : row.categories).filter(Boolean);
      const reason = excludedBy(row.title, categories);
      if (reason) {
        if (!dryRun) await db.query(`UPDATE jav.jav SET preview = '' WHERE id = ? AND preview IS NULL`, [row.id]);
        await log.info(row.code, `${dryRun ? 'would stay' : 'left'} without preview: ${reason}`);
        continue;
      }
      const file = clips.get(fileName(row.code).toLowerCase());
      if (!file) {
        await log.warn(row.code, `no clip yet: upload ${FOLDER}/${fileName(row.code)}`);
        continue;
      }
      const preview = config.javPreviewBaseUrl + encodeURIComponent(file);
      if (!dryRun) {
        await checkOnCdn(preview);
        await db.query('UPDATE jav.jav SET preview = ? WHERE id = ? AND preview IS NULL', [preview, row.id]);
      }
      updated++;
      await log.info(row.code, `${dryRun ? 'would set' : 'set'} the preview ${file}`);
    }
    await log.finish(codes);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} previews: ${rows.length} pending, ${updated} ${dryRun ? 'to add' : 'added'}`);
}

module.exports = { fillPreviews, excludedBy };

if (require.main === module) {
  const args = process.argv.slice(2);
  const codes = args.filter(arg => !arg.startsWith('--')).map(arg => arg.toUpperCase());
  fillPreviews({ codes: codes.length ? codes : undefined, dryRun: args.includes('--dry-run') })
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
