// Creates the missing `jav` rows for the videos in the Bunny Stream library, and fills in
// `video` in the rows that have none, or that have the video of another library: to move to a new
// library, upload the videos to it and change the two BUNNY_STREAM_ settings. Each row keeps the
// old video until the new one is ready.
//   npm run bunny:sync                -> insert and fill in rows
//   npm run bunny:sync -- --dry-run   -> only list them
//
// On the VPS pm2 runs it every 10 minutes ("Jav4Free Bunny sync" in ecosystem.config.js).
// Needs BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY in .env; the library's read-only
// key is enough.
//
// The code is the video title. New rows are hidden (hide = 1) with `code` and `video`;
// jav-metadata.js, jav-posters.js and jav-previews.js then fill in what they can. Set hide = 0 to publish. In existing rows only
// `video` is changed.
const db = require('../services/db');
const { STREAM_API, CODE, codeFromName, bunnyJson, resolveCredentials } = require('./bunny');
const { fillMetadata } = require('./jav-metadata');
const { fillPosters, storageFolder } = require('./jav-posters');
const { fillPreviews } = require('./jav-previews');
const { createLog } = require('./sync-log');

const dryRun = process.argv.includes('--dry-run');
const log = createLog('bunny', { write: !dryRun });

const STATUS_FINISHED = 4;
const PAGE_SIZE = 100;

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

/** Whether `url` is a video of another Bunny library. */
function inOtherLibrary(url, libraryId) {
  const [, library] = url.match(/mediadelivery\.net\/(?:play|embed)\/(\d+)\//) || [];
  return Boolean(library) && library !== String(libraryId);
}

async function run() {
  const creds = await resolveCredentials();
  const videos = await listVideos(creds);

  const rows = await db.query('SELECT code, video FROM jav.jav');
  const known = new Map(rows.map(row => [row.code.toUpperCase(), row.video]));

  // Oldest first, so ids follow the upload order ("Latest J4F Added" sorts by id).
  const finished = videos
    .filter(video => video.status === STATUS_FINISHED)
    .sort((a, b) => a.dateUploaded.localeCompare(b.dateUploaded));

  const created = [];
  let filled = 0;
  for (const video of finished) {
    const code = codeFromName(video.title);
    if (!CODE.test(code) || code.length > 50) {
      await log.warn('', `skipped, the title is not a code: "${video.title}" (${video.guid})`);
      continue;
    }
    const url = `https://player.mediadelivery.net/play/${creds.libraryId}/${video.guid}`;
    if (known.has(code)) {
      const current = known.get(code) || '';
      if (!current || inOtherLibrary(current, creds.libraryId)) {
        known.set(code, url);
        if (!dryRun) {
          // Only if nobody has changed it since the SELECT.
          await db.query("UPDATE jav.jav SET video = ? WHERE code = ? AND COALESCE(video, '') = ?", [url, code, current]);
        }
        filled++;
        const change = current ? `video moved to library ${creds.libraryId}, it was ${current}` : 'filled in the video';
        await log.info(code, dryRun ? `would do: ${change}` : change);
      }
      continue;
    }
    known.set(code, url);
    if (!dryRun) {
      try {
        await db.query('INSERT INTO jav.jav (code, video, hide) VALUES (?, ?, 1)', [code, url]);
      } catch (err) {
        // Somebody else created it since the SELECT.
        if (err.code === 'ER_DUP_ENTRY') continue;
        throw err;
      }
    }
    created.push(code);
    await log.info(code, dryRun ? 'would create the row' : 'created the row');
  }
  await log.finish();
  console.log(
    `${new Date().toISOString()} ${videos.length} videos, ${finished.length} ready, ` +
    `${created.length} ${dryRun ? 'to create' : 'created'}, ${filled} ${dryRun ? 'to fill in' : 'filled in'}`
  );
  if (created.length && !dryRun) {
    await fillMetadata({ codes: created });
    if (storageFolder()) {
      await fillPosters({ codes: created });
      await fillPreviews({ codes: created });
    }
  }
}

run()
  .catch(async err => {
    await log.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.close());
