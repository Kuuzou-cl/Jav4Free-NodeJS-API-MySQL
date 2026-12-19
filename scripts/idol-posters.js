// Makes the portrait of the idols that have no `poster` from the cover of one of their videos,
// uploads it to Bunny Storage and saves its CDN URL:
// Mikami Yua -> https://jav4free-images.b-cdn.net/idols/mikami-yua.jpg
//   npm run idol:posters                            -> every idol without poster
//   npm run idol:posters -- --dry-run               -> only show which cover it would use
//   npm run idol:posters -- --dry-run "Mikami Yua"  -> only these idols
//   ... --out=<folder>                              -> also save the portraits there
//
// The portrait is only the face and neck, 200x400 like the other idol images. It uses videos
// where she is the only idol (with others there is no telling who is who), Solowork first, and
// covers with one clear face. pm2 runs it every 6 hours. It never changes a poster already set,
// and a file already in the storage with that name is used as it is.
// Needs the same BUNNY_STORAGE_* settings as jav-posters.js (--dry-run works without them).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const db = require('../services/db');
const { bunnyJson } = require('./bunny');
const { detectFaces } = require('./faces');
const { UNKNOWN_IDOL } = require('./jav-metadata');
const { storageFolder, upload, checkOnCdn } = require('./jav-posters');
const { createLog } = require('./sync-log');

const WIDTH = 200;
const HEIGHT = 400;
// The front is the right side of a full cover (back, spine and front).
const FRONT = 0.475;
// In face heights: the portrait, and what it leaves above the face.
const PORTRAIT_HEIGHT = 1.9;
const ABOVE_FACE = 0.45;
const MIN_FACE = 55; // pixels: a smaller one would be too blurry
const MAX_TILT = 25; // degrees
const DOMINANT = 1.5; // times higher than any other face
const MIN_SCORE = 0.8; // below it, a body has been taken for a face
// Covers checked by a person that do not give a suitable portrait.
const SKIP_COVERS = new Set(['EBWH-397']);

const MISSING = `
  SELECT i.id, i.name FROM jav.idol i
  WHERE (i.poster IS NULL OR i.poster = '') AND i.name <> ?
  ORDER BY i.id`;

const COVERS = `
  SELECT j.code, j.poster FROM jav.jav j
  JOIN jav.jav_idol ji ON ji.jav_id = j.id
  WHERE ji.idol_id = ? AND j.poster <> ''
    AND (SELECT COUNT(*) FROM jav.jav_idol other WHERE other.jav_id = j.id) = 1
  ORDER BY EXISTS (SELECT 1 FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id
    WHERE jc.jav_id = j.id AND c.name = 'Solowork') DESC, j.release_date DESC, j.id DESC`;

const fileName = name => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.jpg`;

/** The portrait in a cover, as { image, size, score } (`size`: height of the face; `score`: how sure), or null. */
async function portraitFrom(cover) {
  const { width, height } = await sharp(cover).metadata();
  const frontWidth = width > height ? Math.round(width * FRONT) : width;
  const front = await sharp(cover).extract({ left: width - frontWidth, top: 0, width: frontWidth, height }).png().toBuffer();

  const [face, second] = (await detectFaces(front)).sort((a, b) => b.height - a.height);
  if (!face || face.score < MIN_SCORE || face.height < MIN_FACE || Math.abs(face.tilt) > MAX_TILT) return null;
  if (second && face.height < second.height * DOMINANT) return null;

  const cropHeight = Math.min(Math.round(face.height * PORTRAIT_HEIGHT), height);
  const cropWidth = Math.round(cropHeight * WIDTH / HEIGHT);
  if (cropWidth > frontWidth) return null;
  const within = (value, max) => Math.round(Math.min(Math.max(value, 0), max));
  const image = await sharp(front)
    .extract({
      left: within(face.x + face.width / 2 - cropWidth / 2, frontWidth - cropWidth),
      top: within(face.y - face.height * ABOVE_FACE, height - cropHeight),
      width: cropWidth,
      height: cropHeight
    })
    .resize(WIDTH, HEIGHT, { kernel: 'lanczos3' })
    .jpeg({ quality: 90 })
    .toBuffer();
  return { image, size: face.height, score: face.score };
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The first cover with a usable face, as { code, image }, or null. */
async function findPortrait(covers) {
  for (const { code, poster } of covers) {
    if (SKIP_COVERS.has(code)) continue;
    const cover = await download(poster);
    const portrait = cover && await portraitFrom(cover);
    if (portrait) return { code, ...portrait };
  }
  return null;
}

async function fillIdolPosters({ names, dryRun = false, out } = {}) {
  const log = createLog('idol-posters', { write: !dryRun });
  let idols;
  let updated = 0;
  try {
    const storage = storageFolder('idols');
    if (!storage && !dryRun) throw new Error('Set BUNNY_STORAGE_ZONE and BUNNY_STORAGE_PASSWORD in .env');
    const only = names && new Set(names.map(name => name.toLowerCase()));
    idols = (await db.query(MISSING, [UNKNOWN_IDOL])).filter(({ name }) => !only || only.has(name.toLowerCase()));
    const stored = new Set(storage && idols.length
      ? (await bunnyJson(storage.url, storage.password)).map(file => file.ObjectName)
      : []);

    for (const { id, name } of idols) {
      const key = name.slice(0, 50); // sync_log.code
      const file = fileName(name);
      let source = 'the file already in the storage';
      if (!stored.has(file)) {
        const covers = await db.query(COVERS, [id]);
        if (!covers.length) {
          await log.warn(key, 'has no cover where she is the only idol: add the poster by hand');
          continue;
        }
        const portrait = await findPortrait(covers);
        if (!portrait) {
          await log.warn(key, 'no cover has one clear face: add the poster by hand');
          continue;
        }
        source = portrait.code;
        if (out) fs.writeFileSync(path.join(out, file), portrait.image);
        if (!dryRun) await upload(storage, file, portrait.image);
      }
      const poster = config.idolPosterBaseUrl + file;
      if (!dryRun) {
        await checkOnCdn(poster);
        await db.query(`UPDATE jav.idol SET poster = ? WHERE id = ? AND (poster IS NULL OR poster = '')`, [poster, id]);
      }
      updated++;
      await log.info(key, `${dryRun ? 'would set' : 'set'} the poster ${file} from ${source}`);
    }
    await log.finish(names);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} idol posters: ${idols.length} missing, ${updated} ${dryRun ? 'to add' : 'added'}`);
}

module.exports = { fillIdolPosters, portraitFrom };

if (require.main === module) {
  const args = process.argv.slice(2);
  const names = args.filter(arg => !arg.startsWith('--'));
  const out = args.find(arg => arg.startsWith('--out='))?.slice('--out='.length);
  fillIdolPosters({ names: names.length ? names : undefined, dryRun: args.includes('--dry-run'), out })
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
