// Creates the `jav` schema (database/schema.sql) on the server configured in .env.
//   npm run db:init            -> schema only
//   npm run db:init -- --seed  -> schema + placeholder data (database/seed.sql)
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config');

async function run() {
  const { database, connectionLimit, waitForConnections, enableKeepAlive, ...conn } = config.db;
  const connection = await mysql.createConnection({ ...conn, multipleStatements: true });
  try {
    const files = ['schema.sql'];
    if (process.argv.includes('--seed')) {
      files.push('seed.sql');
    }
    for (const file of files) {
      await connection.query(fs.readFileSync(path.join(__dirname, file), 'utf8'));
      console.log(`applied ${file}`);
    }
  } finally {
    await connection.end();
  }
}

run().catch(err => {
  console.error(err.message);
  process.exit(1);
});
