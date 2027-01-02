// What the administrators see of the catalogue: also what the website hides.
const db = require('./db');
const helper = require('../helper');
const config = require('../config');

// What `sort` and `filter` accept in each list. The first sort is the default one.
const JAV_SORTS = {
  added: 'j.id DESC',
  release: 'j.release_date DESC, j.id DESC',
  views: 'views DESC, j.id DESC',
  code: 'j.code'
};
const JAV_FILTERS = {
  published: 'j.hide = 0',
  hidden: 'j.hide = 1',
  incomplete: 'j.code IN (SELECT code FROM jav.incomplete_video)'
};
const NAME_SORTS = {
  name: 't.name',
  videos: 'published DESC, hidden DESC, t.name'
};
const NO_VIDEOS = 'v.published IS NULL';
const NO_POSTER = "COALESCE(t.poster, '') = ''";

// A blocked word in the title or categories keeps a video for a person (scripts/blocked-words.js),
// who publishes it from its own page. The preview clips have other words, which do not count here.
const HELD = `EXISTS (SELECT 1 FROM jav.sync_log l WHERE l.code = j.code AND l.source IN ('metadata', 'posters')
  AND l.level = 'warning' AND l.resolved_at IS NULL AND l.message LIKE '%: blocked word %')`;

const option = (options, name) => (Object.hasOwn(options, name ?? '') ? options[name] : undefined);

/** Conditions for the words of `q`, in any order: each one in some of the `columns`. */
function searchWords(q, columns) {
  const words = String(q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
  return {
    where: words.map(() => `(${columns.map(column => `${column} LIKE ?`).join(' OR ')})`),
    params: words.flatMap(word => columns.map(() => `%${word.replace(/[\\%_]/g, '\\$&')}%`))
  };
}

/** One page of a list: { rows, total, page, lastPage }. */
async function getPage({ select, from, where, params, orderBy, page }) {
  const perPage = config.listPerPageAdmin;
  const current = helper.toInt(page, 1, 1, 1e6);
  const source = `${from} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const [rows, [{ total }]] = await Promise.all([
    db.query(`SELECT ${select} ${source} ORDER BY ${orderBy} LIMIT ?,?`, [...params, helper.getOffset(current, perPage), perPage]),
    db.query(`SELECT COUNT(*) AS total ${source}`, params)
  ]);
  return { rows, total, page: current, lastPage: Math.ceil(total / perPage) };
}

async function getSummary() {
  const [[javs], [categories], [idols]] = await Promise.all([
    db.query(`SELECT COUNT(*) AS total, COUNT(IF(hide = 0, 1, NULL)) AS published, COUNT(IF(hide = 1, 1, NULL)) AS hidden,
      COUNT(IF(hide = 1 AND ${HELD}, 1, NULL)) AS held, COUNT(IF(reviewed = 0, 1, NULL)) AS unreviewed,
      (SELECT COUNT(*) FROM jav.incomplete_video) AS incomplete FROM jav.jav j`),
    db.query(`SELECT COUNT(*) AS total,
      COUNT(IF(NOT EXISTS (SELECT 1 FROM jav.jav_category jc WHERE jc.category_id = c.id), 1, NULL)) AS withoutVideos
      FROM jav.category c`),
    db.query(`SELECT COUNT(*) AS total, COUNT(IF(${NO_POSTER}, 1, NULL)) AS withoutPoster,
      COUNT(IF(NOT EXISTS (SELECT 1 FROM jav.jav_idol ji WHERE ji.idol_id = t.id), 1, NULL)) AS withoutVideos
      FROM jav.idol t`)
  ]);
  return { Response: { javs, categories, idols } };
}

/** Videos, with their idols, categories, views and what they miss (jav.incomplete_video). */
async function getJavs({ page, q, sort, filter }) {
  const { where, params } = searchWords(q, [
    'j.code',
    'j.title',
    `(SELECT GROUP_CONCAT(i.name SEPARATOR ' ') FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id WHERE ji.jav_id = j.id)`
  ]);
  const condition = option(JAV_FILTERS, filter);
  if (condition) where.push(condition);

  const list = await getPage({
    select: `j.id, j.code, j.title, DATE_FORMAT(j.release_date, '%Y-%m-%d') AS release_date, j.poster, j.hide,
      (SELECT COUNT(*) FROM jav.jav_view jv WHERE jv.jav_id = j.id) AS views`,
    from: 'FROM jav.jav j',
    where,
    params,
    orderBy: option(JAV_SORTS, sort) ?? JAV_SORTS.added,
    page
  });

  // The names, only for the videos of this page.
  const ids = list.rows.map(row => row.id);
  const [idols, categories, incomplete] = ids.length ? await Promise.all([
    db.query('SELECT ji.jav_id, i.name FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id WHERE ji.jav_id IN (?) ORDER BY i.name', [ids]),
    db.query('SELECT jc.jav_id, c.name FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id WHERE jc.jav_id IN (?) ORDER BY c.name', [ids]),
    db.query('SELECT code, missing FROM jav.incomplete_video WHERE code IN (?)', [list.rows.map(row => row.code)])
  ]) : [[], [], []];
  const namesOf = (rows, id) => rows.filter(row => row.jav_id === id).map(row => row.name);
  const missing = new Map(incomplete.map(row => [row.code, row.missing]));

  return {
    Response: {
      ...list,
      rows: list.rows.map(row => ({
        ...row,
        idols: namesOf(idols, row.id),
        categories: namesOf(categories, row.id),
        missing: missing.get(row.code) ?? ''
      }))
    }
  };
}

/** A video with everything its form needs, or null if it does not exist. */
async function getJav(id) {
  const [jav] = await db.query(
    `SELECT id, code, title, DATE_FORMAT(release_date, '%Y-%m-%d') AS release_date, poster, video, hide, reviewed FROM jav.jav WHERE id = ?`,
    [id]
  );
  if (!jav) return null;

  const [idols, categories, warnings, allIdols, allCategories] = await Promise.all([
    db.query('SELECT i.id, i.name FROM jav.jav_idol ji JOIN jav.idol i ON i.id = ji.idol_id WHERE ji.jav_id = ? ORDER BY i.name', [id]),
    db.query('SELECT c.id, c.name FROM jav.jav_category jc JOIN jav.category c ON c.id = jc.category_id WHERE jc.jav_id = ? ORDER BY c.name', [id]),
    // What the scheduled scripts left for a person, such as a blocked word in the title.
    db.query("SELECT message FROM jav.sync_log WHERE code = ? AND level <> 'info' AND resolved_at IS NULL ORDER BY id", [jav.code]),
    db.query('SELECT id, name FROM jav.idol ORDER BY name'),
    db.query('SELECT id, name FROM jav.category ORDER BY name')
  ]);
  return {
    Response: {
      ...jav,
      idols,
      categories,
      warnings: warnings.map(row => row.message),
      options: { idols: allIdols, categories: allCategories }
    }
  };
}

const invalid = message => Object.assign(new Error(message), { statusCode: 400 });

/** YYYY-MM-DD of a day that exists. */
function isDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** The lists that updateJav replaces, by their name in the body. */
const JAV_LINKS = {
  idols: { table: 'jav.jav_idol', key: 'idol_id', target: 'jav.idol' },
  categories: { table: 'jav.jav_category', key: 'category_id', target: 'jav.category' }
};

/**
 * Changes a video: only the fields that come in `body`, so that what a scheduled script fills in
 * meanwhile is kept. `idols` and `categories` are the ids of the whole list. False if there is no such video.
 */
async function updateJav(id, body) {
  const fields = {};
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.trim().length > 500) throw invalid('The title has 500 characters at most');
    fields.title = body.title.trim() || null;
  }
  if (body.release_date !== undefined) {
    if (body.release_date !== null && !isDate(body.release_date)) throw invalid('The release date is not right');
    fields.release_date = body.release_date;
  }
  for (const name of ['hide', 'reviewed']) {
    if (body[name] === undefined) continue;
    if (typeof body[name] !== 'boolean') throw invalid(`${name} is true or false`);
    fields[name] = body[name];
  }
  const links = Object.keys(JAV_LINKS).filter(name => body[name] !== undefined);
  for (const name of links) {
    if (!Array.isArray(body[name]) || body[name].length > 200 || !body[name].every(value => Number.isInteger(value) && value > 0)) {
      throw invalid(`${name} is a list of ids`);
    }
  }

  return db.transaction(async tx => {
    const [jav] = await tx.query('SELECT id FROM jav.jav WHERE id = ? FOR UPDATE', [id]);
    if (!jav) return false;
    if (Object.keys(fields).length) await tx.query('UPDATE jav.jav SET ? WHERE id = ?', [fields, id]);

    for (const name of links) {
      const { table, key, target } = JAV_LINKS[name];
      const ids = [...new Set(body[name])];
      if (!ids.length) {
        await tx.query(`DELETE FROM ${table} WHERE jav_id = ?`, [id]);
        continue;
      }
      const [{ found }] = await tx.query(`SELECT COUNT(*) AS found FROM ${target} WHERE id IN (?)`, [ids]);
      if (found !== ids.length) throw invalid(`Some of the ${name} no longer exist`);
      await tx.query(`DELETE FROM ${table} WHERE jav_id = ? AND ${key} NOT IN (?)`, [id, ids]);
      await tx.query(`INSERT IGNORE INTO ${table} (jav_id, ${key}) VALUES ?`, [ids.map(value => [id, value])]);
    }
    return true;
  });
}

/**
 * Publishes `count` hidden videos, the last added first, whatever they miss, except the HELD ones.
 * Returns the codes of the published ones, which are fewer if there are not so many.
 */
async function publishJavs(count) {
  if (!Number.isSafeInteger(count) || count < 1) throw invalid('count is a whole number from 1');
  return db.transaction(async tx => {
    const javs = await tx.query(
      `SELECT j.id, j.code FROM jav.jav j WHERE j.hide = 1 AND NOT ${HELD} ORDER BY j.id DESC LIMIT ? FOR UPDATE`,
      [count]
    );
    if (javs.length) await tx.query('UPDATE jav.jav SET hide = 0 WHERE id IN (?)', [javs.map(jav => jav.id)]);
    return javs.map(jav => jav.code);
  });
}

/** Marks every video as reviewed, hidden ones too: they leave jav.incomplete_video. Returns how many were not. */
async function reviewJavs() {
  return (await db.query('UPDATE jav.jav SET reviewed = 1 WHERE reviewed = 0')).affectedRows;
}

/** Rows of `table` with how many published and hidden videos `join` gives them. */
async function getNames({ table, join, key, columns, filters }, { page, q, sort, filter }) {
  const { where, params } = searchWords(q, ['t.name']);
  const condition = option(filters, filter);
  if (condition) where.push(condition);

  return {
    Response: await getPage({
      select: `${columns}, COALESCE(v.published, 0) AS published, COALESCE(v.hidden, 0) AS hidden`,
      from: `FROM ${table} t LEFT JOIN (
          SELECT x.${key}, COUNT(IF(j.hide = 0, 1, NULL)) AS published, COUNT(IF(j.hide = 1, 1, NULL)) AS hidden
          FROM ${join} x JOIN jav.jav j ON j.id = x.jav_id GROUP BY x.${key}
        ) v ON v.${key} = t.id`,
      where,
      params,
      orderBy: option(NAME_SORTS, sort) ?? NAME_SORTS.name,
      page
    })
  };
}

const getCategories = query => getNames({
  table: 'jav.category', join: 'jav.jav_category', key: 'category_id', columns: 't.id, t.name',
  filters: { empty: NO_VIDEOS }
}, query);

const getIdols = query => getNames({
  table: 'jav.idol', join: 'jav.jav_idol', key: 'idol_id', columns: 't.id, t.name, t.poster',
  filters: { empty: NO_VIDEOS, 'no-poster': NO_POSTER }
}, query);

module.exports = {
  getSummary,
  getJavs,
  getJav,
  updateJav,
  publishJavs,
  reviewJavs,
  getCategories,
  getIdols,
}
