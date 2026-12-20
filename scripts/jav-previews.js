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
const { loadPreviewBlocker } = require('./blocked-words');
const { createLog } = require('./sync-log');

const FOLDER = 'preview';
const fileName = code => `${code}-preview.mp4`;

const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

/** The word of jav.blocked_word that leaves the video without preview, or null. */
function blockedBy({ code, title, categories }, blocker) {
  return blocker({ code, categories, [JAPANESE.test(title) ? 'titleJa' : 'titleEn']: title });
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

    const blocker = rows.length ? await loadPreviewBlocker() : null;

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
      const word = blockedBy({ ...row, categories }, blocker);
      if (word) {
        if (!dryRun) await db.query(`UPDATE jav.jav SET preview = '' WHERE id = ? AND preview IS NULL`, [row.id]);
        await log.info(row.code, `${dryRun ? 'would stay' : 'left'} without preview: blocked word "${word}"`);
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

module.exports = { fillPreviews, blockedBy };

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
