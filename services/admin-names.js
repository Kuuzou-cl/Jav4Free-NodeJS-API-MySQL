// Categories and idols, as the administrators edit them. The scheduled scripts know them by name:
// the name that one leaves is kept as an alias, so that they do not create it again.
const db = require('./db');
const config = require('../config');

const KINDS = {
  categories: { table: 'jav.category', aliases: 'jav.category_alias', links: 'jav.jav_category', key: 'category_id', maxLength: 100, poster: false },
  idols: { table: 'jav.idol', aliases: 'jav.idol_alias', links: 'jav.jav_idol', key: 'idol_id', maxLength: 150, poster: true }
};

const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// The error to show if the name is another one's; any other error, as it is.
const nameTaken = (err, name) => (err.code === 'ER_DUP_ENTRY' ? failure(409, `There is already another one called ${name}`) : err);

// The scripts and the website look for it by this name.
const hasFixedName = (kind, name) => kind === 'idols' && name === config.unknownIdol;

/** A category or idol with everything its form needs, or null if it does not exist. */
async function getItem(kind, id) {
  const { table, aliases, links, key, poster } = KINDS[kind];
  const [[item], former, [videos], others] = await Promise.all([
    db.query(`SELECT id, name${poster ? ', poster' : ''} FROM ${table} WHERE id = ?`, [id]),
    db.query(`SELECT name FROM ${aliases} WHERE ${key} = ? ORDER BY name`, [id]),
    db.query(
      `SELECT COUNT(IF(j.hide = 0, 1, NULL)) AS published, COUNT(IF(j.hide = 1, 1, NULL)) AS hidden
      FROM ${links} x JOIN jav.jav j ON j.id = x.jav_id WHERE x.${key} = ?`,
      [id]
    ),
    db.query(`SELECT id, name FROM ${table} WHERE id <> ? ORDER BY name`, [id])
  ]);
  if (!item) return null;
  return {
    Response: {
      ...item,
      ...videos,
      aliases: former.map(row => row.name),
      fixedName: hasFixedName(kind, item.name),
      mergeOptions: others.filter(other => !hasFixedName(kind, other.name))
    }
  };
}

/** The categories whose videos get no preview clip are in jav.blocked_word by name. */
async function renameBlockedWord(tx, from, to) {
  await tx.query("UPDATE IGNORE jav.blocked_word SET word = ? WHERE kind = 'category' AND only_preview = 1 AND word = ?", [to, from]);
}

function readName(value, maxLength) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > maxLength) throw failure(400, `The name has 1 to ${maxLength} characters`);
  return name;
}

/** An https address, or null for none. */
function readPoster(value) {
  if (value === null || value === '') return null;
  const url = typeof value === 'string' && value.length <= 500 && URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (url?.protocol !== 'https:' || url.href.length > 500) throw failure(400, 'The portrait is an address that starts with https://');
  return url.href;
}

/** Creates a category or idol from { name, poster } (poster only in idols) and returns its id. */
async function createItem(kind, body) {
  const { table, aliases, key, maxLength, poster } = KINDS[kind];
  const fields = { name: readName(body.name, maxLength) };
  if (poster && body.poster !== undefined) fields.poster = readPoster(body.poster);

  const [renamed] = await db.query(`SELECT t.name FROM ${aliases} a JOIN ${table} t ON t.id = a.${key} WHERE a.name = ?`, [fields.name]);
  if (renamed && renamed.name !== fields.name) throw failure(409, `${fields.name} is a former name of ${renamed.name}`);
  try {
    return (await db.query(`INSERT INTO ${table} SET ?`, [fields])).insertId;
  } catch (err) {
    throw nameTaken(err, fields.name);
  }
}

/** Changes the fields that come in `body`: { name, poster } (poster only in idols). False if there is no such item. */
async function updateItem(kind, id, body) {
  const { table, aliases, key, maxLength, poster } = KINDS[kind];
  const fields = {};
  if (body.name !== undefined) fields.name = readName(body.name, maxLength);
  if (poster && body.poster !== undefined) fields.poster = readPoster(body.poster);

  try {
    return await db.transaction(async tx => {
      const [item] = await tx.query(`SELECT name FROM ${table} WHERE id = ? FOR UPDATE`, [id]);
      if (!item) return false;
      const renamed = fields.name !== undefined && fields.name !== item.name;
      if (renamed && hasFixedName(kind, item.name)) throw failure(400, `${item.name} cannot be renamed`);
      if (Object.keys(fields).length) await tx.query(`UPDATE ${table} SET ? WHERE id = ?`, [fields, id]);
      if (!renamed) return true;

      await tx.query(`INSERT INTO ${aliases} (name, ${key}) VALUES (?, ?) ON DUPLICATE KEY UPDATE ${key} = ?`, [item.name, id, id]);
      // The new name is nobody's former name (nor the same with other capitals).
      await tx.query(`DELETE FROM ${aliases} WHERE name = ?`, [fields.name]);
      if (kind === 'categories') await renameBlockedWord(tx, item.name, fields.name);
      return true;
    });
  } catch (err) {
    throw nameTaken(err, fields.name);
  }
}

/**
 * Moves the videos of an item to another one of its kind and deletes it. Its names lead to the
 * other one from then on. Returns { from, into }, the names, or null if one does not exist.
 */
async function mergeItem(kind, id, intoId) {
  const { table, aliases, links, key, poster } = KINDS[kind];
  if (!Number.isInteger(intoId) || intoId < 1) throw failure(400, 'Choose the one that stays');
  if (intoId === id) throw failure(400, 'It cannot be merged into itself');

  return db.transaction(async tx => {
    const rows = await tx.query(`SELECT * FROM ${table} WHERE id IN (?) ORDER BY id FOR UPDATE`, [[id, intoId]]);
    const from = rows.find(row => row.id === id);
    const into = rows.find(row => row.id === intoId);
    if (!from || !into) return null;
    for (const { name } of rows) {
      if (hasFixedName(kind, name)) throw failure(400, `${name} cannot be merged`);
    }

    // A video may have both already.
    await tx.query(`INSERT IGNORE INTO ${links} (jav_id, ${key}) SELECT jav_id, ? FROM ${links} WHERE ${key} = ?`, [intoId, id]);
    await tx.query(`UPDATE ${aliases} SET ${key} = ? WHERE ${key} = ?`, [intoId, id]);
    if (poster && from.poster && !into.poster) await tx.query(`UPDATE ${table} SET poster = ? WHERE id = ?`, [from.poster, intoId]);
    if (kind === 'categories') await renameBlockedWord(tx, from.name, into.name);
    await tx.query(`DELETE FROM ${table} WHERE id = ?`, [id]);
    await tx.query(`INSERT INTO ${aliases} (name, ${key}) VALUES (?, ?) ON DUPLICATE KEY UPDATE ${key} = ?`, [from.name, intoId, intoId]);
    return { from: from.name, into: into.name };
  });
}

/** Map from the former names that nobody has now, each one through `keyOf`, to the current one. For the scripts. */
async function getAliases(kind, keyOf = name => name) {
  const { table, aliases, key } = KINDS[kind];
  const rows = await db.query(
    `SELECT a.name AS former, t.name FROM ${aliases} a JOIN ${table} t ON t.id = a.${key}
    WHERE a.name NOT IN (SELECT name FROM ${table})`
  );
  return new Map(rows.map(({ former, name }) => [keyOf(former), name]).filter(([former]) => former));
}

/** The current name of the category or idol called `name`, now or formerly, or null. For the website. */
async function getCurrentName(kind, name) {
  const { table, aliases, key } = KINDS[kind];
  const [item] = await db.query(
    `SELECT t.name, 0 AS former FROM ${table} t WHERE t.name = ?
    UNION ALL SELECT t.name, 1 FROM ${aliases} a JOIN ${table} t ON t.id = a.${key} WHERE a.name = ?
    ORDER BY former LIMIT 1`,
    [name, name]
  );
  return item?.name ?? null;
}

module.exports = {
  getItem,
  createItem,
  updateItem,
  mergeItem,
  getAliases,
  getCurrentName,
}
