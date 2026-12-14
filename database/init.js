// Creates the `jav` schema (database/schema.sql) on the server configured in .env.
//   npm run db:init            -> schema only
//   npm run db:init -- --seed  -> schema + placeholder data (database/seed.sql)
// If ADMIN_EMAIL and ADMIN_PASSWORD are set, an admin user is created (or promoted).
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

    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;
    if (email && password) {
      await connection.query(
        `INSERT INTO jav.user (email, pswd, admin) VALUES (?, AES_ENCRYPT(?, ?), 1)
         ON DUPLICATE KEY UPDATE admin = 1`,
        [email, password, config.passwordAesKey]
      );
      console.log(`admin user ready: ${email}`);
    }
  } finally {
    await connection.end();
  }
}

run().catch(err => {
  console.error(err.message);
  process.exit(1);
});
