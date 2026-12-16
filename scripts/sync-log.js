// Log of the scheduled scripts: printed, and kept in the jav.sync_log table.
// A repeated message updates its row (times, updated_at) instead of adding another one, and
// warnings and errors get a resolved_at once a later run no longer reports them.
const db = require('../services/db');

const MAX_MESSAGE = 500;

/** `write: false` only prints (dry runs). */
function createLog(source, { write = true } = {}) {
  const reported = new Set();
  const keyOf = (code, message) => `${code}\n${message}`;

  async function add(level, code, text) {
    const message = text.slice(0, MAX_MESSAGE);
    console[level === 'info' ? 'log' : 'error'](code ? `${code}: ${message}` : message);
    if (!write) return;
    reported.add(keyOf(code, message));
    await db.query(
      `INSERT INTO jav.sync_log (source, level, code, message) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE level = VALUES(level), times = times + 1, updated_at = CURRENT_TIMESTAMP, resolved_at = NULL`,
      [source, level, code, message]
    );
  }

  return {
    info: (code, message) => add('info', code, message),
    warn: (code, message) => add('warning', code, message),

    /** Never throws: the database may be what failed. */
    async error(err) {
      try {
        await add('error', '', err.message);
      } catch (dbError) {
        console.error(`could not write to sync_log: ${dbError.message}`);
      }
    },

    /** Ends a complete run: closes what it did not report again (only for `codes`, if given). */
    async finish(codes) {
      if (!write) return;
      const open = await db.query(
        `SELECT id, code, message FROM jav.sync_log WHERE source = ? AND level <> 'info' AND resolved_at IS NULL`,
        [source]
      );
      const ids = open
        .filter(row => !reported.has(keyOf(row.code, row.message)))
        .filter(row => !codes || row.code === '' || codes.includes(row.code))
        .map(row => row.id);
      if (ids.length) {
        await db.query('UPDATE jav.sync_log SET resolved_at = CURRENT_TIMESTAMP WHERE id IN (?)', [ids]);
      }
    }
  };
}

module.exports = { createLog };
