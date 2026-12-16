// Fills in title, release date, idols and categories of the hidden videos, from r18.dev.
//   npm run jav:metadata                          -> every hidden video with something missing
//   npm run jav:metadata -- --dry-run             -> only show what it would write
//   npm run jav:metadata -- --dry-run DVAJ-765    -> only these codes
//   npm run jav:metadata -- --refresh-categories  -> every hidden video: also add the categories
//                                                    it lacks (after changing the list in r18.js)
//
// bunny-sync.js runs it for each new video, and pm2 for all of them every 6 hours, because
// new releases often get their English title some days later. It only writes what is empty,
// and never touches published videos (hide = 0) or publishes anything.
const db = require('../services/db');
const { getMetadata } = require('./r18');
const { createLog } = require('./sync-log');

const HIDDEN = `
  SELECT j.id, j.code, j.title, j.release_date,
    (SELECT JSON_ARRAYAGG(c.name) FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id
      WHERE jc.jav_id = j.id) AS categories,
    EXISTS (SELECT 1 FROM jav.jav_idol ji WHERE ji.jav_id = j.id) AS has_idols
  FROM jav.jav j WHERE j.hide = 1
  ORDER BY j.id`;

const isIncomplete = row => !row.title || !row.release_date || !row.has_idols || !row.categories;

const compact = name => name.toLowerCase().replace(/[^a-z]/g, '');

/** Names of the idols to link, or null (and a warning) if one of them cannot be resolved. */
async function resolveIdols(code, idols, known, log) {
  const names = [];
  for (const idol of idols) {
    const name = known.get(idol.key) || idol.name;
    if (!name) {
      await log.warn(code, `create the idol "${idol.key}" in jav.idol as "Surname Given" and she will be linked`);
      return null;
    }
    names.push(name);
  }
  return names;
}

async function fillRow(row, data, known, { dryRun, refreshCategories, log }) {
  const title = !row.title && !data.needsReview ? data.title : null;
  const releaseDate = !row.release_date ? data.releaseDate : null;
  const idols = !row.has_idols ? (await resolveIdols(row.code, data.idols, known, log)) || [] : [];
  const current = row.categories || [];
  const categories = (refreshCategories || !current.length) && !data.needsReview
    ? data.categories.filter(name => !current.includes(name))
    : [];
  if (!title && !releaseDate && !idols.length && !categories.length) return false;

  if (!dryRun) {
    await db.transaction(async tx => {
      if (title) {
        await tx.query(`UPDATE jav.jav SET title = ? WHERE id = ? AND hide = 1 AND (title IS NULL OR title = '')`, [title, row.id]);
      }
      if (releaseDate) {
        await tx.query('UPDATE jav.jav SET release_date = ? WHERE id = ? AND hide = 1 AND release_date IS NULL', [releaseDate, row.id]);
      }
      if (idols.length) {
        await tx.query('INSERT IGNORE INTO jav.idol (name) VALUES ?', [idols.map(name => [name])]);
        await tx.query('INSERT IGNORE INTO jav.jav_idol (jav_id, idol_id) SELECT ?, id FROM jav.idol WHERE name IN (?)', [row.id, idols]);
      }
      if (categories.length) {
        const existing = new Set((await tx.query('SELECT name FROM jav.category')).map(({ name }) => name));
        const missing = categories.filter(name => !existing.has(name));
        if (missing.length) {
          await tx.query('INSERT IGNORE INTO jav.category (name) VALUES ?', [missing.map(name => [name])]);
        }
        await tx.query('INSERT IGNORE INTO jav.jav_category (jav_id, category_id) SELECT ?, id FROM jav.category WHERE name IN (?)', [row.id, categories]);
      }
    });
  }
  for (const name of idols) known.set(compact(name), name);
  await log.info(row.code, `${dryRun ? 'would fill in' : 'filled in'} from ${data.contentId}: ${[
    title && `title "${title.slice(0, 60)}"`,
    releaseDate,
    idols.length && `idols ${idols.join(' / ')}`,
    categories.length && `categories ${categories.join(' / ')}`
  ].filter(Boolean).join('; ')}`);
  return true;
}

/** Completes the hidden videos, or only those in `codes`. */
async function fillMetadata({ codes, dryRun = false, refreshCategories = false } = {}) {
  const log = createLog('metadata', { write: !dryRun });
  const only = codes && new Set(codes);
  const rows = (await db.query(HIDDEN))
    .filter(row => (refreshCategories || isIncomplete(row)) && (!only || only.has(row.code)));
  const known = new Map((await db.query('SELECT name FROM jav.idol')).map(({ name }) => [compact(name), name]));
  let updated = 0;
  try {
    for (const row of rows) {
      const data = await getMetadata(row.code);
      if (!data) {
        await log.warn(row.code, 'not found in r18.dev: fill it in by hand');
        continue;
      }
      if (data.needsReview && !row.title) {
        await log.warn(row.code, 'title and categories left for manual review');
      }
      if (await fillRow(row, data, known, { dryRun, refreshCategories, log })) updated++;
      if (!row.title && !data.title && !data.needsReview) {
        await log.warn(row.code, 'no English title yet: it will be retried');
      }
    }
    await log.finish(codes);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} metadata: ${rows.length} ${refreshCategories ? 'hidden' : 'incomplete'}, ${updated} ${dryRun ? 'to update' : 'updated'}`);
}

module.exports = { fillMetadata };

if (require.main === module) {
  const args = process.argv.slice(2);
  const codes = args.filter(arg => !arg.startsWith('--')).map(arg => arg.toUpperCase());
  fillMetadata({
    codes: codes.length ? codes : undefined,
    dryRun: args.includes('--dry-run'),
    refreshCategories: args.includes('--refresh-categories')
  })
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
