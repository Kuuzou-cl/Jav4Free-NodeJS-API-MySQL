// Uploads every video in a folder to a Bunny Stream library using resumable (TUS) uploads.
//   npm run bunny:upload -- "E:\J4F\Pending"
//   npm run bunny:upload -- "E:\J4F\Pending" --dry-run   -> only lists what would be uploaded
//
// .env:
//   BUNNY_STREAM_LIBRARY_ID   Stream > your library > API > "Video Library ID"
//   BUNNY_STREAM_API_KEY      Stream > your library > API > "API Key"
//   (or BUNNY_API_KEY, the account key from Account > API: used to look up the library key,
//    and to list your libraries when BUNNY_STREAM_LIBRARY_ID is missing)
//
// The video title is the code taken from the file name ("4k688.com@DVAJ-765.mp4" -> "DVAJ-765").
// Progress is saved in <folder>/bunny-upload-state.json: run the command again after an
// interruption and it resumes each video where it stopped. Videos already uploaded are skipped,
// and so are titles that already exist in the library. Nothing is moved or deleted.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.wmv', '.m4v', '.webm']);
const STREAM_API = 'https://video.bunnycdn.com';
const TUS_ENDPOINT = `${STREAM_API}/tusupload`;
const CHUNK_SIZE = 64 * 1024 * 1024;
const MAX_RETRIES = 8;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function codeFromFile(file) {
  const base = path.basename(file, path.extname(file));
  return (base.includes('@') ? base.slice(base.lastIndexOf('@') + 1) : base).trim().toUpperCase();
}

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

async function bunnyJson(url, accessKey, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { AccessKey: accessKey, accept: 'application/json', 'content-type': 'application/json', ...options.headers }
  });
  if (!res.ok) {
    throw new Error(`${options.method || 'GET'} ${url} -> ${res.status} ${await res.text()}`);
  }
  return res.json();
}

async function resolveCredentials() {
  const accountKey = process.env.BUNNY_API_KEY;
  const libraryId = process.env.BUNNY_STREAM_LIBRARY_ID;
  let apiKey = process.env.BUNNY_STREAM_API_KEY;

  if (!libraryId) {
    if (!accountKey) {
      throw new Error('Set BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY (or BUNNY_API_KEY) in .env');
    }
    const libraries = await bunnyJson('https://api.bunny.net/videolibrary?perPage=1000', accountKey);
    const items = Array.isArray(libraries) ? libraries : libraries.Items || [];
    console.log('Your Stream libraries:');
    for (const lib of items) {
      console.log(`  ${lib.Id}\t${lib.Name}`);
    }
    throw new Error('Set BUNNY_STREAM_LIBRARY_ID in .env to one of the ids above and run again.');
  }
  if (!apiKey) {
    if (!accountKey) {
      throw new Error('Set BUNNY_STREAM_API_KEY (or BUNNY_API_KEY) in .env');
    }
    apiKey = (await bunnyJson(`https://api.bunny.net/videolibrary/${libraryId}`, accountKey)).ApiKey;
  }
  return { libraryId, apiKey };
}

function loadState(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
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

async function run() {
  const folder = process.argv[2];
  const dryRun = process.argv.includes('--dry-run');
  if (!folder || !fs.existsSync(folder)) {
    throw new Error('Usage: npm run bunny:upload -- <folder with videos> [--dry-run]');
  }

  const files = findVideos(folder);
  const stateFile = path.join(folder, 'bunny-upload-state.json');
  const state = loadState(stateFile);
  const pending = files.filter(file => !state[codeFromFile(file)]?.done);
  const totalBytes = pending.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  console.log(`${files.length} videos found, ${pending.length} to upload (${formatBytes(totalBytes)}).`);

  if (dryRun) {
    pending.forEach(file => console.log(`  ${codeFromFile(file)}\t${formatBytes(fs.statSync(file).size)}\t${file}`));
    return;
  }

  const creds = await resolveCredentials();
  const failed = [];

  for (const [index, file] of pending.entries()) {
    const title = codeFromFile(file);
    const size = fs.statSync(file).size;
    const label = `[${index + 1}/${pending.length}] ${title}`;
    try {
      let entry = state[title];
      if (!entry) {
        const existing = await findExistingByTitle(creds, title);
        if (existing && existing.status !== 0 && existing.status !== 6) {
          console.log(`${label}: already in the library (${existing.guid}), skipped.`);
          state[title] = { videoId: existing.guid, file, done: true };
          saveState(stateFile, state);
          continue;
        }
        const video = existing || await bunnyJson(`${STREAM_API}/library/${creds.libraryId}/videos`, creds.apiKey, {
          method: 'POST',
          body: JSON.stringify({ title })
        });
        entry = state[title] = { videoId: video.guid, file };
        saveState(stateFile, state);
      }
      if (!entry.uploadUrl || (await getRemoteOffset(creds, entry.videoId, entry.uploadUrl)) === null) {
        entry.uploadUrl = await createTusUpload(creds, entry.videoId, size, title);
        saveState(stateFile, state);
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
      saveState(stateFile, state);
      console.log(`\n${label}: uploaded, video id ${entry.videoId}`);
    } catch (err) {
      console.error(`\n${label}: FAILED - ${err.message}`);
      failed.push(title);
    }
  }

  console.log(`\nDone. ${pending.length - failed.length} uploaded, ${failed.length} failed${failed.length ? `: ${failed.join(', ')}` : ''}.`);
  console.log(`Video ids saved in ${stateFile}`);
  if (failed.length) {
    process.exitCode = 1;
  }
}

run().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
