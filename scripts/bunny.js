// Shared by the Bunny Stream scripts: credentials, API requests and video codes.
const path = require('path');

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.wmv', '.m4v', '.webm']);
const STREAM_API = 'https://video.bunnycdn.com';

/** Code from a file name or video title: "4k688.com@DVAJ-765.mp4" -> "DVAJ-765". */
function codeFromName(name) {
  const file = path.basename(name);
  const ext = path.extname(file);
  const base = VIDEO_EXTENSIONS.has(ext.toLowerCase()) ? file.slice(0, -ext.length) : file;
  return base.slice(base.lastIndexOf('@') + 1).trim().toUpperCase();
}

async function bunnyJson(url, accessKey, options = {}) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(60000),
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

module.exports = { VIDEO_EXTENSIONS, STREAM_API, codeFromName, bunnyJson, resolveCredentials };
