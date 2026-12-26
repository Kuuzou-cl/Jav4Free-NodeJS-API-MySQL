const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const env = process.env;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

function required(name) {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

function toInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function withTrailingSlash(url) {
  return url.endsWith('/') ? url : `${url}/`;
}

function buildSsl() {
  if (String(env.DB_SSL ?? 'true').toLowerCase() === 'false') {
    return undefined;
  }
  // TLS with the system CAs, or with the CA file at DB_SSL_CA if set.
  return env.DB_SSL_CA ? { ca: fs.readFileSync(env.DB_SSL_CA) } : {};
}

const config = {
  port: toInt(env.PORT, 8080),
  db: {
    // DB_SOCKET (Unix socket, e.g. /var/run/mysqld/mysqld.sock) replaces DB_HOST/DB_PORT
    // when MySQL runs on the same server.
    socketPath: env.DB_SOCKET || undefined,
    host: env.DB_SOCKET ? undefined : required('DB_HOST'),
    port: toInt(env.DB_PORT, 3306),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
    database: env.DB_NAME || 'jav',
    ssl: buildSsl(),
    // MySQL 8 logins without TLS need the server's public key, and mysql2 refuses to ask for
    // it by default. Asking is safe on this machine (or through an SSH tunnel), not over a network.
    allowPublicKeyRetrieval: LOOPBACK.has(env.DB_HOST),
    waitForConnections: true,
    connectionLimit: toInt(env.DB_POOL_SIZE, 5),
    enableKeepAlive: true
  },
  // Public CDN (Bunny) where idol images live as <base><file name>, e.g. idols/kaede-karen.jpg
  idolPosterBaseUrl: withTrailingSlash(env.IDOL_POSTER_BASE_URL || 'https://jav4free-images.b-cdn.net/idols/'),
  // Same for the video covers, e.g. javs/start684.jpg
  javPosterBaseUrl: withTrailingSlash(env.JAV_POSTER_BASE_URL || 'https://jav4free-images.b-cdn.net/javs/'),
  // Same for the preview clips, e.g. preview/DVAJ-762-preview.mp4
  javPreviewBaseUrl: withTrailingSlash(env.JAV_PREVIEW_BASE_URL || 'https://jav4free-images.b-cdn.net/preview/'),
  // The idol of the videos whose actress is not known. Always last among idols, and no
  // reason to relate two videos.
  unknownIdol: 'Unknown/Amateur',
  listPerPageJavs: 20,
  listPerPageScenes: 20,
  // Fills every row of the website's idol grid, which has 2, 3, 4, 6 or 8 columns.
  listPerPageIdols: 24,
  listPerPageAdmin: 50
};

module.exports = config;
