// Uploads every finished video in a folder to a Bunny Stream library using resumable (TUS) uploads.
// After each one it makes its preview clip (jav_preview.py) in the "Previews" folder next to that
// folder, and moves the video to the "Finished" one, also next to it. Nothing is deleted.
//   npm run bunny:upload -- "D:\J4F\Pending"
//   npm run bunny:upload -- "D:\J4F\Pending" --dry-run   -> only lists what it would do
//
// Videos still being downloaded are left out, with the reason (see downloads.js). When the
// uploads end it looks again, and uploads the ones that finished in the meantime.
//
// A video is moved only once Bunny has it and its preview exists. If something fails it stays in
// the folder, and the next run does what is missing without uploading it again.
// Needs python, ffmpeg and ffprobe in the PATH.
//
// .env:
//   BUNNY_STREAM_LIBRARY_ID   Stream > your library > API > "Video Library ID"
//   BUNNY_STREAM_API_KEY      Stream > your library > API > "API Key"
//   (or BUNNY_API_KEY, the account key from Account > API: used to look up the library key,
//    and to list your libraries when BUNNY_STREAM_LIBRARY_ID is missing)
//
// The video title is the code taken from the file name ("4k688.com@DVAJ-765.mp4" -> "DVAJ-765",
// "gg5.co@MIAA-937-C_GG5.mp4" -> "MIAA-937").
// Progress is saved in <folder>/bunny-upload-state-<library id>.json, so each library starts from
// zero: run the command again after an interruption and it resumes each video where it stopped. Videos already uploaded are skipped,
// and so are titles that already exist in the library.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { VIDEO_EXTENSIONS, STREAM_API, CODE, codeFromName, bunnyJson, resolveCredentials } = require('./bunny');
const { torrentProgress, unfinishedReason } = require('./downloads');

const TUS_ENDPOINT = `${STREAM_API}/tusupload`;
const CHUNK_SIZE = 64 * 1024 * 1024;
const MAX_RETRIES = 8;
const PREVIEW_SCRIPT = path.join(__dirname, 'jav_preview.py');
// Status of a video in Bunny: 0 is created but without its file.
const NOT_RECEIVED = 0;
const BROKEN = new Set([5, 6]); // could not be processed, or uploaded

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function findVideos(folder) {
  const out = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      out.push(...findVideos(full));
    } else if (VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out.sort();
}

function formatBytes(bytes) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function loadState(file) {
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  // Old entries can have the whole name as the key ("CJOD-393-C_GG5").
  return Object.fromEntries(Object.entries(saved).map(([title, entry]) => [codeFromName(title), entry]));
}

function saveState(file, state) {
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
}

async function findExistingByTitle({ libraryId, apiKey }, title) {
  const data = await bunnyJson(
    `${STREAM_API}/library/${libraryId}/videos?page=1&itemsPerPage=100&search=${encodeURIComponent(title)}`,
    apiKey
  );
  return (data.items || []).find(video => video.title === title);
}

function tusHeaders({ libraryId, apiKey }, videoId) {
  const expire = Math.floor(Date.now() / 1000) + 24 * 3600;
  const signature = crypto.createHash('sha256').update(`${libraryId}${apiKey}${expire}${videoId}`).digest('hex');
  return {
    'Tus-Resumable': '1.0.0',
    AuthorizationSignature: signature,
    AuthorizationExpire: String(expire),
    VideoId: videoId,
    LibraryId: String(libraryId)
  };
}

async function createTusUpload(creds, videoId, size, title) {
  const b64 = value => Buffer.from(value).toString('base64');
  const res = await fetch(TUS_ENDPOINT, {
    method: 'POST',
    headers: {
      ...tusHeaders(creds, videoId),
      'Upload-Length': String(size),
      'Upload-Metadata': `filetype ${b64('video/mp4')},title ${b64(title)}`
    }
  });
  if (res.status !== 201) {
    throw new Error(`TUS create -> ${res.status} ${await res.text()}`);
  }
  return new URL(res.headers.get('location'), TUS_ENDPOINT).toString();
}

async function getRemoteOffset(creds, videoId, uploadUrl) {
  const res = await fetch(uploadUrl, { method: 'HEAD', headers: tusHeaders(creds, videoId) });
  if (!res.ok) {
    return null;
  }
  return Number(res.headers.get('upload-offset'));
}

async function readChunk(fd, offset, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await fd.read(buffer, 0, length, offset);
  return buffer.subarray(0, bytesRead);
}

async function uploadFile(creds, entry, file, size, onProgress) {
  const fd = await fs.promises.open(file, 'r');
  try {
    let offset = (await getRemoteOffset(creds, entry.videoId, entry.uploadUrl)) ?? 0;
    let failures = 0;
    while (offset < size) {
      try {
        const chunk = await readChunk(fd, offset, Math.min(CHUNK_SIZE, size - offset));
        const res = await fetch(entry.uploadUrl, {
          method: 'PATCH',
          headers: {
            ...tusHeaders(creds, entry.videoId),
            'Upload-Offset': String(offset),
            'Content-Type': 'application/offset+octet-stream'
          },
          body: chunk
        });
        if (res.status !== 204) {
          throw new Error(`TUS patch -> ${res.status} ${await res.text()}`);
        }
        offset = Number(res.headers.get('upload-offset'));
        failures = 0;
        onProgress(offset);
      } catch (err) {
        failures++;
        if (failures > MAX_RETRIES) {
          throw err;
        }
        const wait = Math.min(60, 2 ** failures) * 1000;
        console.warn(`\n  ${err.message} - retry ${failures}/${MAX_RETRIES} in ${wait / 1000}s`);
        await sleep(wait);
        const remote = await getRemoteOffset(creds, entry.videoId, entry.uploadUrl).catch(() => null);
        if (remote !== null) {
          offset = remote;
        }
      }
    }
  } finally {
    await fd.close();
  }
}

/**
 * Videos of the folder: the ones ready to upload, the ones uploaded that still have to get their
 * preview or be moved, and the others with the reason.
 */
function scan(folder, state) {
  const progress = torrentProgress();
  const ready = new Map();
  const uploaded = new Map();
  const waiting = [];
  const files = findVideos(folder);
  for (const file of files) {
    const title = codeFromName(file);
    const done = state[title]?.done;
    // By its name only: the folder may have been in another drive.
    if (done && path.win32.basename(state[title].file) !== path.basename(file)) {
      waiting.push({ title, file, reason: `already uploaded from another file, ${state[title].file}` });
      continue;
    }
    const reason = unfinishedReason(file, progress);
    if (reason) {
      waiting.push({ title, file, reason });
      continue;
    }
    // Two files with the same code: the largest one has the best quality.
    const video = { title, file, size: fs.statSync(file).size };
    const list = done ? uploaded : ready;
    const other = list.get(title);
    const [best, worse] = other && other.size >= video.size ? [other, video] : [video, other];
    list.set(title, best);
    if (worse) {
      waiting.push({ title, file: worse.file, reason: `same code as ${best.file}` });
    }
  }
  return { total: files.length, ready: [...ready.values()], uploaded: [...uploaded.values()], waiting };
}

function printWaiting(waiting) {
  if (waiting.length) {
    console.log(`Not ready, left for another run (${waiting.length}):`);
    waiting.forEach(({ title, reason }) => console.log(`  ${title}\t${reason}`));
  }
}

/** Uploads one video. Returns false if it was already in the library. */
async function uploadVideo(creds, { title, file, size }, state, save, label) {
  let entry = state[title];
  if (!entry) {
    const existing = await findExistingByTitle(creds, title);
    if (existing && existing.status !== 0 && existing.status !== 6) {
      console.log(`${label}: already in the library (${existing.guid}), skipped.`);
      state[title] = { videoId: existing.guid, file, done: true };
      save();
      return false;
    }
    const video = existing || await bunnyJson(`${STREAM_API}/library/${creds.libraryId}/videos`, creds.apiKey, {
      method: 'POST',
      body: JSON.stringify({ title })
    });
    entry = state[title] = { videoId: video.guid, file };
    save();
  }
  if (!entry.uploadUrl || (await getRemoteOffset(creds, entry.videoId, entry.uploadUrl)) === null) {
    entry.uploadUrl = await createTusUpload(creds, entry.videoId, size, title);
    save();
  }

  const started = Date.now();
  await uploadFile(creds, entry, file, size, offset => {
    const seconds = (Date.now() - started) / 1000;
    const pct = ((offset / size) * 100).toFixed(1);
    process.stdout.write(`\r${label}: ${pct}% of ${formatBytes(size)}  ${(offset / 1024 ** 2 / seconds).toFixed(1)} MB/s   `);
  });
  entry.done = true;
  entry.uploadedAt = new Date().toISOString();
  delete entry.uploadUrl;
  save();
  console.log(`\n${label}: uploaded, video id ${entry.videoId}`);
  return true;
}

/** The programs that make the previews, checked before uploading anything. */
function checkTools() {
  const missing = [['python', '--version'], ['ffmpeg', '-version'], ['ffprobe', '-version']]
    .filter(([tool, option]) => spawnSync(tool, [option]).status !== 0)
    .map(([tool]) => tool);
  if (missing.length) {
    throw new Error(`Not found in the PATH: ${missing.join(', ')}. If you have just installed it, open a new terminal.`);
  }
}

/** Makes the preview clip, unless it is already there. */
function makePreview({ title, file }, previews) {
  const target = path.join(previews, `${title}-preview.mp4`);
  if (fs.existsSync(target)) {
    return;
  }
  const { status, stdout, stderr, error } = spawnSync('python', [PREVIEW_SCRIPT, '--input', file, '--output', previews], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
  });
  if (error || status !== 0 || !fs.existsSync(target)) {
    throw new Error(`no preview: ${error?.message || stderr.trim() || stdout.split(/\r?\n/)[0]}`);
  }
}

/** Fails unless Bunny has the whole file, because the local one may be deleted later. */
async function checkReceived(creds, videoId) {
  for (let attempt = 1; ; attempt++) {
    const { status } = await bunnyJson(`${STREAM_API}/library/${creds.libraryId}/videos/${videoId}`, creds.apiKey);
    if (BROKEN.has(status)) {
      throw new Error(`Bunny could not process the video ${videoId} (status ${status})`);
    }
    if (status !== NOT_RECEIVED) {
      return;
    }
    if (attempt === 5) {
      throw new Error(`Bunny does not show the file of the video ${videoId} yet`);
    }
    await sleep(3000);
  }
}

/** Moves the video out of `folder`, and removes its own subfolder if it is left empty. */
function moveVideo(file, folder, finished) {
  const target = path.join(finished, path.basename(file));
  if (fs.existsSync(target)) {
    throw new Error(`not moved: ${target} already exists`);
  }
  fs.mkdirSync(finished, { recursive: true });
  try {
    fs.renameSync(file, target);
  } catch (err) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) {
      throw new Error('not moved: another program is using it (uTorrent, while it shares it?)');
    }
    throw err;
  }
  const parent = path.dirname(file);
  if (path.resolve(parent) !== path.resolve(folder)) {
    try {
      fs.rmdirSync(parent); // only works if it is empty
    } catch {
      // It has something else: it stays.
    }
  }
}

async function run() {
  const folder = process.argv[2];
  const dryRun = process.argv.includes('--dry-run');
  if (!folder || !fs.existsSync(folder)) {
    throw new Error('Usage: npm run bunny:upload -- <folder with videos> [--dry-run]');
  }

  const creds = await resolveCredentials();
  const stateFile = path.join(folder, `bunny-upload-state-${creds.libraryId}.json`);
  const state = loadState(stateFile);
  const save = () => saveState(stateFile, state);
  const previews = path.join(path.resolve(folder), '..', 'Previews');
  const finished = path.join(path.resolve(folder), '..', 'Finished');

  let { total, ready, uploaded: pending, waiting } = scan(folder, state);
  const totalBytes = ready.reduce((sum, video) => sum + video.size, 0);
  console.log(`Library ${creds.libraryId}: ${total} videos found, ${ready.length} to upload (${formatBytes(totalBytes)}).`);
  ready.forEach(({ title, size, file }) => {
    console.log(`  ${title}\t${formatBytes(size)}\t${file}`);
    if (!CODE.test(title)) {
      console.warn('    WARNING: the name is not a code, so the site will not add this video. Rename the file.');
    }
  });
  if (pending.length) {
    console.log(`Already uploaded, to make the preview if missing and move to ${finished} (${pending.length}):`);
    console.log(`  ${pending.map(video => video.title).join(', ')}`);
  }
  printWaiting(waiting);
  if (dryRun || !(ready.length || pending.length)) {
    return;
  }
  checkTools();

  const failed = [];
  const unfinished = []; // uploaded, but without preview or not moved
  let uploaded = 0;
  let moved = 0;

  const finish = async (video, label) => {
    try {
      makePreview(video, previews);
      await checkReceived(creds, state[video.title].videoId);
      moveVideo(video.file, folder, finished);
      moved++;
      console.log(`${label}: preview ready, video moved to ${finished}`);
    } catch (err) {
      console.error(`${label}: uploaded, but ${err.message}. It stays in the folder.`);
      unfinished.push(video.title);
    }
  };

  for (const [index, video] of pending.entries()) {
    await finish(video, `[${index + 1}/${pending.length}] ${video.title}`);
  }

  // An upload takes long enough for other downloads to finish, so it looks again after each batch.
  while (ready.length) {
    for (const [index, video] of ready.entries()) {
      const label = `[${index + 1}/${ready.length}] ${video.title}`;
      try {
        if (await uploadVideo(creds, video, state, save, label)) {
          uploaded++;
        }
      } catch (err) {
        console.error(`\n${label}: FAILED - ${err.message}`);
        failed.push(video.title);
        continue;
      }
      await finish(video, label);
    }
    ({ ready, waiting } = scan(folder, state));
    ready = ready.filter(video => !failed.includes(video.title));
    if (ready.length) {
      console.log(`\n${ready.length} more finished downloading: ${ready.map(video => video.title).join(', ')}`);
    }
  }

  console.log(`\nDone. ${uploaded} uploaded, ${moved} moved, ${failed.length} failed${failed.length ? `: ${failed.join(', ')}` : ''}.`);
  if (unfinished.length) {
    console.log(`Uploaded, but still in the folder (run it again to finish them): ${unfinished.join(', ')}`);
  }
  printWaiting(waiting);
  console.log(`Video ids saved in ${stateFile}`);
  if (failed.length || unfinished.length) {
    process.exitCode = 1;
  }
}

run().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
