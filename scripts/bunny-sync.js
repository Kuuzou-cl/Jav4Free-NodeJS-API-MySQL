// Creates the missing `jav` rows for the videos in the Bunny Stream library.
//   npm run bunny:sync                -> insert the missing rows
//   npm run bunny:sync -- --dry-run   -> only list them
//
// On the VPS pm2 runs it every 10 minutes ("Jav4Free Bunny sync" in ecosystem.config.js).
// Needs BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY in .env; the library's read-only
// key is enough.
//
// The code is the video title. New rows are hidden (hide = 1) and only have `code` and
// `video`: fill in the rest and set hide = 0 to publish. Existing rows are never changed.
const db = require('../services/db');
const { STREAM_API, codeFromName, bunnyJson, resolveCredentials } = require('./bunny');

const STATUS_FINISHED = 4;
const PAGE_SIZE = 100;
// DVAJ-765, 390JAC-246, FC2-PPV-5023461
const CODE = /^[A-Z0-9]+(-[A-Z0-9]+)*-\d{2,}[A-Z]?$/;

async function listVideos({ libraryId, apiKey }) {
  const videos = [];
  for (let page = 1; ; page++) {
    const data = await bunnyJson(
      `${STREAM_API}/library/${libraryId}/videos?page=${page}&itemsPerPage=${PAGE_SIZE}&orderBy=date`,
      apiKey
    );
    videos.push(...data.items);
    if (data.items.length === 0 || page * PAGE_SIZE >= data.totalItems) {
      return videos;
    }
  }
}

async function run() {
  const dryRun = process.argv.includes('--dry-run');
  const creds = await resolveCredentials();
  const videos = await listVideos(creds);

  const rows = await db.query('SELECT code FROM jav.jav');
  const known = new Set(rows.map(row => row.code.toUpperCase()));

  // Oldest first, so ids follow the upload order ("Latest J4F Added" sorts by id).
  const finished = videos
    .filter(video => video.status === STATUS_FINISHED)
    .sort((a, b) => a.dateUploaded.localeCompare(b.dateUploaded));

  let created = 0;
  for (const video of finished) {
    const code = codeFromName(video.title);
    if (!CODE.test(code) || code.length > 50) {
      console.warn(`skipped, the title is not a code: "${video.title}" (${video.guid})`);
      continue;
    }
    if (known.has(code)) {
      continue;
    }
    known.add(code);
    if (!dryRun) {
      try {
        await db.query('INSERT INTO jav.jav (code, video, hide) VALUES (?, ?, 1)', [
          code,
          `https://player.mediadelivery.net/play/${creds.libraryId}/${video.guid}`
        ]);
      } catch (err) {
        // Somebody else created it since the SELECT.
        if (err.code === 'ER_DUP_ENTRY') continue;
        throw err;
      }
    }
    created++;
    console.log(`${dryRun ? 'would create' : 'created'} ${code}`);
  }
  console.log(
    `${new Date().toISOString()} ${videos.length} videos, ${finished.length} ready, ` +
    `${created} ${dryRun ? 'to create' : 'created'}`
  );
}

run()
  .catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
