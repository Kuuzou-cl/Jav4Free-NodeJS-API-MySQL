// Imports idols from a folder of images named like "usagi-aika.jpg".
//   npm run db:import-idols -- "E:\J4F\idol"
// The idol name is built from the file name ("usagi-aika" -> "Usagi Aika") and the
// poster is IDOL_POSTER_BASE_URL (Bunny CDN by default) + file name. Existing idols (same name) get their
// poster updated; nothing is deleted.
const fs = require('fs');
const path = require('path');
const db = require('../services/db');
const config = require('../config');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function toIdolName(slug) {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

async function run() {
  const folder = process.argv[2];
  if (!folder || !fs.existsSync(folder)) {
    throw new Error('Usage: npm run db:import-idols -- <folder with idol images>');
  }
  const baseUrl = config.idolPosterBaseUrl;

  const idols = fs.readdirSync(folder)
    .filter(file => IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase()))
    .sort()
    .map(file => ({
      name: toIdolName(path.basename(file, path.extname(file))),
      poster: baseUrl + encodeURIComponent(file)
    }));

  if (idols.length === 0) {
    console.log('No images found.');
    return;
  }

  const [{ total: before }] = await db.query(`SELECT COUNT(*) AS total FROM jav.idol`);
  await db.query(
    `INSERT INTO jav.idol (name, poster) VALUES ? ON DUPLICATE KEY UPDATE poster = VALUES(poster)`,
    [idols.map(idol => [idol.name, idol.poster])]
  );
  const [{ total: after }] = await db.query(`SELECT COUNT(*) AS total FROM jav.idol`);
  const inserted = after - before;
  console.log(`${idols.length} images: ${inserted} inserted, ${idols.length - inserted} already existed.`);
}

run()
  .catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
