// Finds the cover of the videos that have no `poster`, uploads it to Bunny Storage and saves
// its CDN URL: START-684 -> https://jav4free-images.b-cdn.net/javs/start684.jpg
//   npm run jav:posters                        -> every video without poster
//   npm run jav:posters -- --dry-run           -> only show which cover it would use
//   npm run jav:posters -- --dry-run DVAJ-765  -> only these codes
//
// bunny-sync.js runs it for each new video, and pm2 for all of them every 2 hours. It never
// changes a poster that is already set, nor replaces a file that is already in the storage: a
// cover uploaded by hand with that name (in capitals or with the hyphen too) is the one used.
// Needs BUNNY_STORAGE_ZONE and BUNNY_STORAGE_PASSWORD in .env (--dry-run works without them).
const { createHash } = require('crypto');
const config = require('../config');
const db = require('../services/db');
const { bunnyJson } = require('./bunny');
const { getMetadata } = require('./r18');
const { createLog } = require('./sync-log');

const FOLDER = 'javs';
const TIMEOUT = 60000;
const CDN_ATTEMPTS = 7;
const CDN_RETRY_INTERVAL = 5000;

const compact = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const fileName = code => `${compact(code)}.jpg`;

/**
 * Covers in the storage, as fileName(code) -> real name. Files uploaded by hand may be in
 * capitals or have the hyphen (START-684.JPG); the CDN needs the name exactly as it is.
 */
async function listCovers(storage) {
  const covers = new Map();
  for (const { ObjectName: name } of await bunnyJson(storage.url, storage.password)) {
    const [, base] = name.match(/^(.+)\.jpe?g$/i) || [];
    if (!base) continue;
    const key = fileName(base);
    if (!covers.has(key) || name === key) covers.set(key, name);
  }
  return covers;
}

/** { url, password } of the storage folder, or null if it is not configured. */
function storageFolder(folder = FOLDER) {
  const { BUNNY_STORAGE_ZONE: zone, BUNNY_STORAGE_PASSWORD: password, BUNNY_STORAGE_HOST: host } = process.env;
  if (!zone || !password) return null;
  return { url: `https://${host || 'storage.bunnycdn.com'}/${zone}/${folder}/`, password };
}

/** The first cover that exists, as { url, image }, or null. */
async function downloadCover(urls) {
  for (const url of urls) {
    // DMM redirects to a "now printing" picture when it has no cover.
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) });
    if (res.status >= 500 || res.status === 403 || res.status === 429) throw new Error(`GET ${url} -> ${res.status}`);
    const image = Buffer.from(await res.arrayBuffer());
    if (res.ok && image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { url, image };
  }
  return null;
}

async function upload(storage, file, image) {
  const res = await fetch(storage.url + file, {
    method: 'PUT',
    signal: AbortSignal.timeout(TIMEOUT),
    headers: {
      AccessKey: storage.password,
      'content-type': 'application/octet-stream',
      Checksum: createHash('sha256').update(image).digest('hex').toUpperCase()
    },
    body: image
  });
  if (!res.ok) throw new Error(`PUT ${storage.url + file} -> ${res.status} ${await res.text()}`);
}

/**
 * Waits until the CDN serves the file: a new one can take some seconds to appear. If it never
 * does, the storage zone is probably not the one behind the CDN.
 */
async function checkOnCdn(url) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(TIMEOUT) });
    if (res.ok) return;
    if (attempt === CDN_ATTEMPTS) throw new Error(`${url} -> ${res.status}: is BUNNY_STORAGE_ZONE the zone of that CDN?`);
    await new Promise(resolve => setTimeout(resolve, CDN_RETRY_INTERVAL));
  }
}

/** Adds the missing posters, or only those of the videos in `codes`. */
async function fillPosters({ codes, dryRun = false } = {}) {
  const log = createLog('posters', { write: !dryRun });
  const only = codes && new Set(codes);
  let rows;
  let updated = 0;
  try {
    const storage = storageFolder();
    if (!storage && !dryRun) throw new Error('Set BUNNY_STORAGE_ZONE and BUNNY_STORAGE_PASSWORD in .env');
    rows = (await db.query(`SELECT id, code, hide FROM jav.jav WHERE poster IS NULL OR poster = '' ORDER BY id`))
      .filter(row => !only || only.has(row.code));
    const stored = storage && rows.length ? await listCovers(storage) : new Map();

    for (const row of rows) {
      const newFile = fileName(row.code);
      const file = stored.get(newFile) || newFile;
      let source = 'the file already in the storage';
      if (!stored.has(newFile)) {
        const data = await getMetadata(row.code);
        if (!data) {
          await log.warn(row.code, 'not found in r18.dev: add the poster by hand');
          continue;
        }
        if (data.blockedBy && row.hide) {
          await log.warn(row.code, `poster left for manual review: blocked word "${data.blockedBy}"`);
          continue;
        }
        const cover = await downloadCover(data.covers);
        if (!cover) {
          await log.warn(row.code, 'no cover found yet: it will be retried');
          continue;
        }
        source = cover.url;
        if (!dryRun) await upload(storage, file, cover.image);
      }
      const poster = config.javPosterBaseUrl + encodeURIComponent(file);
      if (!dryRun) {
        await checkOnCdn(poster);
        await db.query(`UPDATE jav.jav SET poster = ? WHERE id = ? AND (poster IS NULL OR poster = '')`, [poster, row.id]);
      }
      updated++;
      await log.info(row.code, `${dryRun ? 'would set' : 'set'} the poster ${file} from ${source}`);
    }
    await log.finish(codes);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} posters: ${rows.length} missing, ${updated} ${dryRun ? 'to add' : 'added'}`);
}

module.exports = { fillPosters, downloadCover, storageFolder, upload, checkOnCdn };

if (require.main === module) {
  const args = process.argv.slice(2);
  const codes = args.filter(arg => !arg.startsWith('--')).map(arg => arg.toUpperCase());
  fillPosters({ codes: codes.length ? codes : undefined, dryRun: args.includes('--dry-run') })
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
