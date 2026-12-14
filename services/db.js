const mysql = require('mysql2/promise');
const config = require('../config');

let pool;

function getPool() {
  if (!pool) {
    pool = mysql.createPool(config.db);
  }
  return pool;
}

/**
 * Runs a query using `?` placeholders for values. Values are escaped by mysql2,
 * so never interpolate user input into the SQL string itself.
 */
async function query(sql, params) {
  const [results] = await getPool().query(sql, params);
  return results;
}

/**
 * Runs `work(tx)` inside a transaction. `tx.query` has the same signature as `query`.
 */
async function transaction(work) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const tx = {
      query: async (sql, params) => {
        const [results] = await connection.query(sql, params);
        return results;
      }
    };
    const result = await work(tx);
    await connection.commit();
    return result;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function close() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

module.exports = {
  query,
  transaction,
  close
}
