// Points every idol poster to IDOL_POSTER_BASE_URL (Bunny CDN by default), keeping the
// file name: https://<old host>/idol/kaede-karen.jpg -> https://jav4free-images.b-cdn.net/idols/kaede-karen.jpg
//   npm run db:move-idol-posters               -> checks each new URL on the CDN, then updates
//   npm run db:move-idol-posters -- --dry-run  -> only reports what would change
// Rows whose image is not found on the CDN are left untouched (use --force to update them anyway).
const db = require('../services/db');
const config = require('../config');

const CONCURRENCY = 10;

async function existsOnCdn(url) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function run() {
  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  const baseUrl = config.idolPosterBaseUrl;

  const rows = await db.query(
    `SELECT id, name, poster FROM jav.idol
     WHERE poster IS NOT NULL AND poster <> '' AND poster NOT LIKE ?`,
    [`${baseUrl}%`]
  );
  if (rows.length === 0) {
    console.log(`All idol posters already use ${baseUrl}`);
    return;
  }

  const changes = rows.map(row => {
    const file = row.poster.split('?')[0].split('/').pop();
    return { ...row, newPoster: baseUrl + file };
  });

  const found = await mapLimit(changes, CONCURRENCY, change => existsOnCdn(change.newPoster));
  const missing = changes.filter((_, i) => !found[i]);
  const toUpdate = force ? changes : changes.filter((_, i) => found[i]);

  for (const change of missing) {
    console.warn(`not on CDN: #${change.id} ${change.name} -> ${change.newPoster}`);
  }
  console.log(`${changes.length} posters to move, ${changes.length - missing.length} found on CDN, ${missing.length} missing.`);

  if (dryRun) {
    console.log('Dry run: nothing updated.');
    return;
  }

  await db.transaction(async tx => {
    for (const change of toUpdate) {
      await tx.query(`UPDATE jav.idol SET poster = ? WHERE id = ?`, [change.newPoster, change.id]);
    }
  });
  console.log(`${toUpdate.length} idols updated.`);
}

run()
  .catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
