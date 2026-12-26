// Fills in title, release date, idols and categories of the videos, hidden or published, from r18.dev.
//   npm run jav:metadata                          -> every video with something missing
//   npm run jav:metadata -- --dry-run             -> only show what it would write
//   npm run jav:metadata -- --dry-run DVAJ-765    -> only these codes
//   npm run jav:metadata -- --refresh-categories  -> every hidden video: also add the categories
//                                                    it lacks (after changing the list in r18.js)
//   npm run jav:english-titles                    -> replace the Japanese titles with the English
//                                                    ones r18.dev has since added (also published
//                                                    videos); takes --dry-run and codes too
//
// bunny-sync.js runs it for each new video, and pm2 for all of them every 2 hours. It only
// writes what is empty, so a video can be published before its data is complete, and it never
// publishes anything.
// A video whose idol is not known is linked to UNKNOWN_IDOL, until r18.dev names her.
// New releases often get their English title some days later: until then the title is the
// Japanese one, and pm2 runs --english-titles once a day to replace it.
const config = require('../config');
const db = require('../services/db');
const { getAliases } = require('../services/admin-names');
const { getMetadata } = require('./r18');
const { createLog } = require('./sync-log');

const UNKNOWN_IDOL = config.unknownIdol;

const VIDEOS = `
  SELECT j.id, j.code, j.hide, j.title, j.release_date,
    (SELECT JSON_ARRAYAGG(c.name) FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id
      WHERE jc.jav_id = j.id) AS categories,
    EXISTS (SELECT 1 FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id
      WHERE ji.jav_id = j.id AND i.name <> ?) AS has_idols,
    EXISTS (SELECT 1 FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id
      WHERE ji.jav_id = j.id AND i.name = ?) AS has_unknown
  FROM jav.jav j
  ORDER BY j.id`;

const isIncomplete = row => !row.title || !row.release_date || !row.has_idols || !row.categories;

// Hiragana, katakana (not the "・" also used in English titles) or kanji.
const JAPANESE = /[\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff]/;

const compact = name => name.toLowerCase().replace(/[^a-z]/g, '');

/** Names of the idols to link, or null (and a warning) if one of them cannot be resolved. */
async function resolveIdols(code, idols, known, log) {
  const names = [];
  for (const idol of idols) {
    // She may already be in jav.idol under one of her other names.
    const name = [idol.key, ...idol.aliases].map(key => known.get(key)).find(Boolean) || idol.name;
    if (!name) {
      await log.warn(code, `create the idol "${idol.key}" in jav.idol as "Surname Given" and she will be linked`);
      return null;
    }
    names.push(name);
  }
  return names;
}

/** Links a video without idols to UNKNOWN_IDOL. Returns whether it had to. */
async function linkUnknown(row, { dryRun, log }) {
  if (row.has_idols || row.has_unknown) return false;
  if (!dryRun) {
    await db.query('INSERT INTO jav.idol (name) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM jav.idol WHERE name = ?)', [UNKNOWN_IDOL, UNKNOWN_IDOL]);
    // Only if nobody has linked an idol since the SELECT.
    await db.query(
      `INSERT IGNORE INTO jav.jav_idol (jav_id, idol_id)
       SELECT j.id, i.id FROM jav.jav j JOIN jav.idol i ON i.name = ?
       WHERE j.id = ? AND NOT EXISTS (SELECT 1 FROM jav.jav_idol ji WHERE ji.jav_id = j.id)`,
      [UNKNOWN_IDOL, row.id]
    );
  }
  await log.info(row.code, `${dryRun ? 'would link' : 'linked'} to ${UNKNOWN_IDOL}: its idol is not known`);
  return true;
}

async function fillRow(row, data, known, categoryAliases, { dryRun, refreshCategories, log }) {
  const title = !row.title && !data.blockedBy ? data.title || data.titleJa : null;
  const releaseDate = !row.release_date ? data.releaseDate : null;
  const idols = !row.has_idols ? (await resolveIdols(row.code, data.idols, known, log)) || [] : [];
  const current = row.categories || [];
  const categories = (refreshCategories || !current.length) && !data.blockedBy
    ? [...new Set(data.categories.map(name => categoryAliases.get(name) || name))].filter(name => !current.includes(name))
    : [];
  const unknown = !idols.length && await linkUnknown(row, { dryRun, log });
  if (!title && !releaseDate && !idols.length && !categories.length) return unknown;

  if (!dryRun) {
    await db.transaction(async tx => {
      if (title) {
        await tx.query(`UPDATE jav.jav SET title = ? WHERE id = ? AND (title IS NULL OR title = '')`, [title, row.id]);
      }
      if (releaseDate) {
        await tx.query('UPDATE jav.jav SET release_date = ? WHERE id = ? AND release_date IS NULL', [releaseDate, row.id]);
      }
      if (idols.length) {
        await tx.query('INSERT IGNORE INTO jav.idol (name) VALUES ?', [idols.map(name => [name])]);
        await tx.query('INSERT IGNORE INTO jav.jav_idol (jav_id, idol_id) SELECT ?, id FROM jav.idol WHERE name IN (?)', [row.id, idols]);
        await tx.query('DELETE ji FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id WHERE ji.jav_id = ? AND i.name = ?', [row.id, UNKNOWN_IDOL]);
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
  await log.info(row.code, `${dryRun ? 'would fill in' : 'filled in'} from ${data.contentId}: ${[
    title && `${title === data.title ? 'title' : 'Japanese title'} "${title.slice(0, 60)}"`,
    releaseDate,
    idols.length && `idols ${idols.join(' / ')}`,
    categories.length && `categories ${categories.join(' / ')}`
  ].filter(Boolean).join('; ')}`);
  return true;
}

/** Completes the videos, or only those in `codes`. `refreshCategories` is only for hidden ones. */
async function fillMetadata({ codes, dryRun = false, refreshCategories = false } = {}) {
  const log = createLog('metadata', { write: !dryRun });
  const only = codes && new Set(codes);
  const rows = (await db.query(VIDEOS, [UNKNOWN_IDOL, UNKNOWN_IDOL]))
    .filter(row => ((refreshCategories && row.hide) || isIncomplete(row)) && (!only || only.has(row.code)));
  let updated = 0;
  try {
    for (const row of rows) {
      const data = await getMetadata(row.code);
      if (!data) {
        await log.warn(row.code, 'not found in r18.dev: fill it in by hand');
        if (await linkUnknown(row, { dryRun, log })) updated++;
        continue;
      }
      // Read for each video: an administrator may rename them during a long run.
      const known = new Map([
        ...await getAliases('idols', compact),
        ...(await db.query('SELECT name FROM jav.idol')).map(({ name }) => [compact(name), name])
      ]);
      const categoryAliases = await getAliases('categories');
      if (data.blockedBy && !row.title) {
        await log.warn(row.code, `title and categories left for manual review: blocked word "${data.blockedBy}"`);
      }
      if (await fillRow(row, data, known, categoryAliases, { dryRun, refreshCategories: refreshCategories && row.hide, log })) updated++;
      if (!row.title && !data.title && !data.titleJa && !data.blockedBy) {
        await log.warn(row.code, 'r18.dev has no title for it yet: it will be retried');
      }
    }
    await log.finish(codes);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} metadata: ${rows.length} ${refreshCategories ? 'hidden or incomplete' : 'incomplete'}, ${updated} ${dryRun ? 'to update' : 'updated'}`);
}

/**
 * Replaces the Japanese titles (of hidden and published videos, or only those in `codes`)
 * with the English title, once r18.dev has one. A title left for manual review stays as it is.
 */
async function replaceJapaneseTitles({ codes, dryRun = false } = {}) {
  const log = createLog('titles', { write: !dryRun });
  const only = codes && new Set(codes);
  const rows = (await db.query('SELECT id, code, title FROM jav.jav WHERE title IS NOT NULL ORDER BY id'))
    .filter(row => JAPANESE.test(row.title) && (!only || only.has(row.code)));
  let updated = 0;
  try {
    for (const row of rows) {
      const data = await getMetadata(row.code);
      if (!data || !data.title || data.blockedBy) continue;
      if (!dryRun) {
        await db.query('UPDATE jav.jav SET title = ? WHERE id = ? AND title = ?', [data.title, row.id, row.title]);
      }
      updated++;
      await log.info(row.code, `${dryRun ? 'would replace' : 'replaced'} the Japanese title with "${data.title.slice(0, 60)}"`);
    }
    await log.finish(codes);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} titles: ${rows.length} in Japanese, ${updated} ${dryRun ? 'to replace' : 'replaced'}`);
}

module.exports = { fillMetadata, replaceJapaneseTitles, UNKNOWN_IDOL };

if (require.main === module) {
  const args = process.argv.slice(2);
  const codes = args.filter(arg => !arg.startsWith('--')).map(arg => arg.toUpperCase());
  const options = { codes: codes.length ? codes : undefined, dryRun: args.includes('--dry-run') };
  (args.includes('--english-titles')
    ? replaceJapaneseTitles(options)
    : fillMetadata({ ...options, refreshCategories: args.includes('--refresh-categories') }))
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
