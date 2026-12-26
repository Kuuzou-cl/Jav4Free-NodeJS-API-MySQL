// Administrators of the website and their sessions. Passwords are kept as scrypt hashes and
// session tokens as SHA-256 hashes: with a copy of the database nobody can log in.
const { createHash, randomBytes, scrypt, timingSafeEqual } = require('crypto');
const { promisify } = require('util');
const db = require('./db');

const SESSION_SECONDS = 7 * 24 * 60 * 60;
const HASH_BYTES = 64;
const SCRYPT = { N: 16384, r: 8, p: 5 };
const scryptAsync = promisify(scrypt);

const tokenHash = token => createHash('sha256').update(token).digest();

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, HASH_BYTES, SCRYPT);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':').map(part => Buffer.from(part, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, HASH_BYTES, SCRYPT), hash);
}

// Checked when the user does not exist, so that the time taken does not tell it.
const NO_USER = `${'00'.repeat(16)}:${'00'.repeat(HASH_BYTES)}`;

/** Starts a session: { user, token, maxAge }, or null if the username or password are wrong. */
async function logIn(username, password) {
  const [admin] = await db.query('SELECT id, username, password_hash FROM jav.admin_user WHERE username = ?', [username]);
  if (!await checkPassword(password, admin?.password_hash ?? NO_USER) || !admin) return null;

  const token = randomBytes(32).toString('base64url');
  await db.query('DELETE FROM jav.admin_session WHERE expires_at <= NOW()');
  await db.query(
    'INSERT INTO jav.admin_session (token_hash, admin_user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ? SECOND)',
    [tokenHash(token), admin.id, SESSION_SECONDS]
  );
  return { user: admin.username, token, maxAge: SESSION_SECONDS };
}

/** { id, username } of the administrator of a session, or null if it is not open. */
async function getBySession(token) {
  const [admin] = await db.query(
    `SELECT u.id, u.username FROM jav.admin_session s JOIN jav.admin_user u ON u.id = s.admin_user_id
    WHERE s.token_hash = ? AND s.expires_at > NOW()`,
    [tokenHash(token)]
  );
  return admin ?? null;
}

async function logOut(token) {
  await db.query('DELETE FROM jav.admin_session WHERE token_hash = ?', [tokenHash(token)]);
}

/** Creates the administrator, or changes the password and closes the open sessions. */
async function save(username, password) {
  const hash = await hashPassword(password);
  await db.transaction(async tx => {
    await tx.query(
      'INSERT INTO jav.admin_user (username, password_hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE password_hash = ?',
      [username, hash, hash]
    );
    await tx.query('DELETE s FROM jav.admin_session s JOIN jav.admin_user u ON u.id = s.admin_user_id WHERE u.username = ?', [username]);
  });
}

module.exports = {
  logIn,
  getBySession,
  logOut,
  save,
}
