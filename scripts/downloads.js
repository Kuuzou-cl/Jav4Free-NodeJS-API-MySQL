// Tells whether a video file is complete or still being downloaded.
//
// uTorrent creates each video with its final name and size from the start, so neither says
// anything. A file is complete when:
//   1. uTorrent has all its pieces (its own record, resume.dat), if the torrent is in its list;
//   2. all its bytes are on the disk: the parts still to download take no space;
//   3. nobody has written to it in the last two minutes (it could be a copy in progress).
const fs = require('fs');
const path = require('path');

const QUIET_MS = 2 * 60 * 1000;

const key = file => path.resolve(file).toLowerCase();

/** Reads the format of .torrent files and resume.dat. Texts are returned as buffers. */
function decode(buffer) {
  let pos = 0;
  const until = char => {
    const end = buffer.indexOf(char, pos);
    if (end === -1) {
      throw new Error('unexpected end of file');
    }
    const text = buffer.toString('latin1', pos, end);
    pos = end + 1;
    return text;
  };
  const value = () => {
    const type = String.fromCharCode(buffer[pos]);
    if (type === 'i') {
      pos++;
      return Number(until('e'));
    }
    if (type === 'l' || type === 'd') {
      pos++;
      const items = [];
      while (buffer[pos] !== 0x65) {
        items.push(value());
      }
      pos++;
      if (type === 'l') {
        return items;
      }
      const dict = {};
      for (let i = 0; i < items.length; i += 2) {
        dict[items[i].toString()] = items[i + 1];
      }
      return dict;
    }
    const length = Number(until(':'));
    if (!Number.isInteger(length) || pos + length > buffer.length) {
      throw new Error('unexpected content');
    }
    pos += length;
    return buffer.subarray(pos - length, pos);
  };
  return value();
}

/** Part (0 to 1) of the pieces from byte `start` to `start + length` that are in `have`. */
function completed(have, pieceLength, start, length) {
  const first = Math.floor(start / pieceLength);
  const last = Math.floor((start + length - 1) / pieceLength);
  let count = 0;
  for (let i = first; i <= last; i++) {
    count += (have[i >> 3] >> (i % 8)) & 1;
  }
  return count / (last - first + 1);
}

/** Map of file path -> part downloaded (0 to 1), for every file of the torrents in uTorrent. */
function torrentProgress(folder = path.join(process.env.APPDATA || '', 'uTorrent')) {
  const progress = new Map();
  const resumeFile = path.join(folder, 'resume.dat');
  if (!fs.existsSync(resumeFile)) {
    return progress;
  }
  let torrents;
  try {
    torrents = decode(fs.readFileSync(resumeFile));
  } catch (err) {
    console.warn(`uTorrent: its list could not be read (${err.message}), only the disk is checked.`);
    return progress;
  }
  for (const [name, torrent] of Object.entries(torrents)) {
    if (!torrent.path || !torrent.have) {
      continue;
    }
    try {
      const { info } = decode(fs.readFileSync(path.resolve(folder, name)));
      const root = torrent.path.toString();
      const renamed = new Map((torrent.targets || []).map(([index, target]) => [index, target.toString()]));
      const files = info.files || [{ length: info.length, path: [] }];
      let start = 0;
      files.forEach((file, index) => {
        if (file.length) {
          const target = renamed.get(index) ?? path.join(...file.path.map(String), '');
          const full = path.resolve(root, target);
          progress.set(key(full), completed(torrent.have, info['piece length'], start, file.length));
        }
        start += file.length;
      });
    } catch (err) {
      console.warn(`uTorrent: "${name}" could not be read (${err.message}), only the disk is checked for it.`);
    }
  }
  return progress;
}

/** Why the file is not ready to upload, or null if it is. */
function unfinishedReason(file, progress) {
  const percent = part => `${(Math.floor(part * 1000) / 10).toFixed(1)}%`;
  const stat = fs.statSync(file);
  const part = progress.get(key(file));
  if (part !== undefined && part < 1) {
    return `downloading, ${percent(part)}`;
  }
  if (stat.size === 0) {
    return 'empty';
  }
  const onDisk = stat.blocks * 512;
  if (onDisk < stat.size) {
    return `incomplete, ${percent(onDisk / stat.size)} on the disk`;
  }
  if (Date.now() - stat.mtimeMs < QUIET_MS) {
    return 'modified less than 2 minutes ago';
  }
  return null;
}

module.exports = { torrentProgress, unfinishedReason };
