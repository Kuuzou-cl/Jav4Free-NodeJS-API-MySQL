// Makes the portrait of the idols that have no `poster` from the cover of one of their videos,
// uploads it to Bunny Storage and saves its CDN URL:
// Mikami Yua -> https://jav4free-images.b-cdn.net/idols/mikami-yua-1a2b3c4d.jpg
//   npm run idol:posters                            -> every idol without poster
//   npm run idol:posters -- --dry-run               -> only show which cover it would use
//   npm run idol:posters -- --dry-run "Mikami Yua"  -> only these idols
//   npm run idol:posters -- --replace "Mikami Yua"  -> make it again although she has one
//   npm run idol:posters -- --from=SSNI-703 "Mikami Yua"  -> make it from that cover
//   ... --face=2                                    -> with --from, the second face from the left
//   ... --out=<folder>                              -> also save the portraits there
//
// The portrait shows the head and shoulders, with the 3:4 shape of the idol cards, cut from the
// 2184px cover. It uses videos where she is the only idol (with others there is no telling who
// is who), Solowork first, and covers with one clear face. pm2 runs it every 2 hours. Without
// --replace or --from it never changes a poster already set, so a portrait chosen by hand stays. A file uploaded by hand to the storage as
// mikami-yua.jpg is used as it is; the ones made here end in a hash of the image, because the
// CDN and the browsers keep serving the old image of a name for days.
// Needs the same BUNNY_STORAGE_* settings as jav-posters.js (--dry-run works without them).
const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const db = require('../services/db');
const { bunnyJson } = require('./bunny');
const { detectFaces } = require('./faces');
const { UNKNOWN_IDOL } = require('./jav-metadata');
const { getMetadata } = require('./r18');
const { storageFolder, downloadCover, upload, checkOnCdn } = require('./jav-posters');
const { createLog } = require('./sync-log');

const WIDTH = 450;
const HEIGHT = 600;
// The front is the right side of a full cover (back, spine and front).
const FRONT = 0.475;
// In face heights: the portrait, and what it leaves above the face.
const PORTRAIT_HEIGHT = 1.85;
const ABOVE_FACE = 0.5;
const MIN_CROP = 300; // pixels of the cover that the portrait is high: with fewer it is blurry
const DETECT_HEIGHT = 540; // faces are looked for in a copy of this size
const MAX_TILT = 25; // degrees
const DOMINANT = 1.5; // times higher than any other face
const MIN_SCORE = 0.8; // below it, a body has been taken for a face
// Covers checked by a person that do not give a suitable portrait.
const SKIP_COVERS = new Set(['EBWH-397']);

const IDOLS = `
  SELECT i.id, i.name, i.poster FROM jav.idol i
  WHERE i.name <> ?
  ORDER BY i.id`;

const COVERS = `
  SELECT j.code, j.poster FROM jav.jav j
  JOIN jav.jav_idol ji ON ji.jav_id = j.id
  WHERE ji.idol_id = ? AND j.poster <> ''
    AND (SELECT COUNT(*) FROM jav.jav_idol other WHERE other.jav_id = j.id) = 1
  ORDER BY EXISTS (SELECT 1 FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id
    WHERE jc.jav_id = j.id
      AND (c.name = 'Solowork' OR c.id IN (SELECT category_id FROM jav.category_alias WHERE name = 'Solowork'))) DESC, j.release_date DESC, j.id DESC`;

const baseName = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The front of a cover and the faces in it, the largest first, in pixels of the front. */
async function facesIn(cover) {
  const { width, height } = await sharp(cover).metadata();
  const frontWidth = width > height ? Math.round(width * FRONT) : width;
  const front = await sharp(cover).extract({ left: width - frontWidth, top: 0, width: frontWidth, height }).png().toBuffer();
  const scale = Math.max(height / DETECT_HEIGHT, 1);
  const small = await sharp(front).resize({ height: Math.round(height / scale) }).png().toBuffer();

  const faces = (await detectFaces(small))
    .sort((a, b) => b.height - a.height)
    .map(({ score, tilt, x, y, width: w, height: h }) => ({ score, tilt, x: x * scale, y: y * scale, width: w * scale, height: h * scale }));
  return { front, frontWidth, height, faces };
}

const dominates = (face, other) => !other || face.height >= other.height * DOMINANT;

/** The head and shoulders around a face, or null if it does not fit or would have under `minCrop` pixels. */
async function cropAround(face, { front, frontWidth, height }, minCrop) {
  // A face that fills the cover leaves less room around it, never a different shape.
  const cropHeight = Math.round(Math.min(face.height * PORTRAIT_HEIGHT, height, frontWidth * HEIGHT / WIDTH));
  const cropWidth = Math.round(cropHeight * WIDTH / HEIGHT);
  if (cropHeight < minCrop || cropHeight < face.height * 1.3) return null;
  const within = (value, max) => Math.round(Math.min(Math.max(value, 0), max));
  return sharp(front)
    .extract({
      left: within(face.x + face.width / 2 - cropWidth / 2, frontWidth - cropWidth),
      top: within(face.y - face.height * ABOVE_FACE, height - cropHeight),
      width: cropWidth,
      height: cropHeight
    })
    .resize(WIDTH, HEIGHT, { kernel: 'lanczos3' })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** The portrait in a cover, as { image, size, score } (`size`: height of the face; `score`: how sure), or null. */
async function portraitFrom(cover) {
  const found = await facesIn(cover);
  const [face, second] = found.faces;
  if (!face || face.score < MIN_SCORE || Math.abs(face.tilt) > MAX_TILT || !dominates(face, second)) return null;
  const image = await cropAround(face, found, MIN_CROP);
  return image && { image, size: face.height, score: face.score };
}

/**
 * The portrait in a cover chosen by a person: it also takes tilted, doubtful or small faces. If
 * there are several alike it does not guess: `number` says which one, from the left.
 */
async function chosenPortrait(cover, number) {
  const found = await facesIn(cover);
  const { faces, frontWidth } = found;
  if (!faces.length) throw new Error('no face found in the front of that cover: try another one');
  const fromLeft = [...faces].sort((a, b) => a.x - b.x);
  const list = fromLeft
    .map((face, i) => `${i + 1}: at ${Math.round((face.x + face.width / 2) / frontWidth * 100)}% from the left, ${Math.round(face.height)}px high`)
    .join('; ');
  let [face] = faces;
  if (number !== undefined) {
    face = fromLeft[number - 1];
    if (!face) throw new Error(`there is no face ${number} in that cover (${list})`);
  } else if (!dominates(face, faces[1])) {
    throw new Error(`there are ${faces.length} faces in that cover, choose one with --face=N (${list})`);
  }
  const image = await cropAround(face, found, 0);
  if (!image) throw new Error('that face fills the cover and leaves no room for a portrait: try another one');
  return { image, blurry: face.height * PORTRAIT_HEIGHT < MIN_CROP };
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The cover of a video in the best size there is: the 2184px one, or its poster. */
async function coverOf({ code, poster }) {
  const data = await getMetadata(code);
  const large = data && await downloadCover(data.largeCovers);
  return large ? large.image : download(poster);
}

/** The first cover with a usable face, as { code, image }, or null. */
async function findPortrait(covers) {
  for (const { code, poster } of covers) {
    if (SKIP_COVERS.has(code)) continue;
    const cover = await coverOf({ code, poster });
    const portrait = cover && await portraitFrom(cover);
    if (portrait) return { code, ...portrait };
  }
  return null;
}

const hashedName = (name, image) => `${baseName(name)}-${createHash('sha256').update(image).digest('hex').slice(0, 8)}.jpg`;

/**
 * Makes the portrait of one idol from the cover that a person chose, whether she has one or not.
 * Its mistakes are only thrown: sync_log is for the scheduled runs.
 */
async function setIdolPoster({ name, code, face, dryRun = false, out }) {
  const storage = storageFolder('idols');
  if (!storage && !dryRun) throw new Error('Set BUNNY_STORAGE_ZONE and BUNNY_STORAGE_PASSWORD in .env');
  const [idol] = await db.query('SELECT id, name, poster FROM jav.idol WHERE name = ?', [name]);
  if (!idol || idol.name === UNKNOWN_IDOL) throw new Error(`there is no idol "${name}" in jav.idol`);
  const [video] = await db.query(
    `SELECT j.code, j.poster, EXISTS (SELECT 1 FROM jav.jav_idol ji WHERE ji.jav_id = j.id AND ji.idol_id = ?) AS hers
     FROM jav.jav j WHERE j.code = ?`,
    [idol.id, code]
  );
  if (!video) throw new Error(`there is no video ${code} in jav.jav`);
  if (!video.hers) console.warn(`warning: ${video.code} is not linked to ${idol.name}, check that it is her`);

  const cover = await coverOf(video);
  if (!cover) throw new Error(`the cover of ${video.code} was not found`);
  const { image, blurry } = await chosenPortrait(cover, face);
  if (blurry) console.warn('warning: the face is small in that cover, the portrait will be blurry');

  const file = hashedName(idol.name, image);
  if (out) fs.writeFileSync(path.join(out, file), image);
  const poster = config.idolPosterBaseUrl + file;
  if (!dryRun) {
    await upload(storage, file, image);
    await checkOnCdn(poster);
    await db.query('UPDATE jav.idol SET poster = ? WHERE id = ?', [poster, idol.id]);
  }
  const key = idol.name.slice(0, 50);
  const log = createLog('idol-posters', { write: !dryRun });
  await log.info(key, `${dryRun ? 'would set' : 'set'} the poster ${file} from ${video.code}, chosen by hand`);
  await log.finish([key]);
  console.log(`before: ${idol.poster || 'none'}\nnow:    ${dryRun ? '(not uploaded) ' : ''}${poster}`);
  return poster;
}

/** Adds the missing portraits; with `replace`, makes again those of the idols in `names`. */
async function fillIdolPosters({ names, dryRun = false, replace = false, out } = {}) {
  if (replace && !names) throw new Error('--replace needs the names of the idols');
  const log = createLog('idol-posters', { write: !dryRun });
  let idols;
  let updated = 0;
  try {
    const storage = storageFolder('idols');
    if (!storage && !dryRun) throw new Error('Set BUNNY_STORAGE_ZONE and BUNNY_STORAGE_PASSWORD in .env');
    const only = names && new Set(names.map(name => name.toLowerCase()));
    idols = (await db.query(IDOLS, [UNKNOWN_IDOL]))
      .filter(({ name, poster }) => (replace || !poster) && (!only || only.has(name.toLowerCase())));
    const stored = new Set(storage && idols.length
      ? (await bunnyJson(storage.url, storage.password)).map(file => file.ObjectName)
      : []);

    for (const { id, name, poster: oldPoster } of idols) {
      const key = name.slice(0, 50); // sync_log.code
      let file = `${baseName(name)}.jpg`;
      let source = 'the file already in the storage';
      if (replace || !stored.has(file)) {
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
        file = hashedName(name, portrait.image);
        if (out) fs.writeFileSync(path.join(out, file), portrait.image);
        if (!dryRun) await upload(storage, file, portrait.image);
      }
      const poster = config.idolPosterBaseUrl + file;
      if (!dryRun) {
        await checkOnCdn(poster);
        // Unless someone has changed it meanwhile.
        await db.query('UPDATE jav.idol SET poster = ? WHERE id = ? AND poster <=> ?', [poster, id, oldPoster]);
      }
      updated++;
      await log.info(key, `${dryRun ? 'would set' : 'set'} the poster ${file} from ${source}`);
    }
    await log.finish(names);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} idol posters: ${idols.length} ${replace ? 'to replace' : 'missing'}, ${updated} ${dryRun ? 'to add' : 'added'}`);
}

module.exports = { fillIdolPosters, setIdolPoster, portraitFrom };

if (require.main === module) {
  const args = process.argv.slice(2);
  const names = args.filter(arg => !arg.startsWith('--'));
  const option = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const out = option('out');
  const dryRun = args.includes('--dry-run');
  const code = option('from')?.trim().toUpperCase();
  const face = option('face');

  async function run() {
    const manual = args.some(arg => /^--(from|face)\b/.test(arg));
    if (!manual) return fillIdolPosters({ names: names.length ? names : undefined, dryRun, replace: args.includes('--replace'), out });
    if (!code || !names.length) throw new Error('Usage: npm run idol:posters -- --from=CODE "Surname Given" [--face=N] [--dry-run]');
    if (face !== undefined && !/^[1-9]\d*$/.test(face)) throw new Error('--face is a number: 1 is the first face from the left');
    // The words are one name: ssh and npm can lose its quotes.
    return setIdolPoster({ name: names.join(' '), code, face: face && Number(face), dryRun, out });
  }

  run()
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
