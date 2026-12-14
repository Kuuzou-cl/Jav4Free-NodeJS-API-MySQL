const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const env = process.env;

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
  const caPath = env.DB_SSL_CA || path.join(__dirname, 'ca-certificate.crt');
  return fs.existsSync(caPath) ? { ca: fs.readFileSync(caPath) } : {};
}

const config = {
  port: toInt(env.PORT, 8080),
  db: {
    host: required('DB_HOST'),
    port: toInt(env.DB_PORT, 3306),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
    database: env.DB_NAME || 'jav',
    ssl: buildSsl(),
    waitForConnections: true,
    connectionLimit: toInt(env.DB_POOL_SIZE, 5),
    enableKeepAlive: true
  },
  // Used to sign/verify the JWT session tokens. Changing it logs every user out.
  jwtSecret: required('JWT_SECRET'),
  // Key used with MySQL AES_ENCRYPT for user passwords. Changing it breaks every existing login.
  passwordAesKey: required('PASSWORD_AES_KEY'),
  cors: {
    origin: env.CORS_ORIGIN || '*',
    credentials: false
  },
  // Public CDN (Bunny) where idol images live as <base><file name>, e.g. kaede-karen.jpg
  idolPosterBaseUrl: withTrailingSlash(env.IDOL_POSTER_BASE_URL || 'https://jav4free-images.b-cdn.net/'),
  cloudflare: {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    imagesToken: env.CLOUDFLARE_IMAGES_TOKEN,
    r2: {
      endpoint: env.R2_ENDPOINT || (env.CLOUDFLARE_ACCOUNT_ID ? `https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined),
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET || 'jav'
    }
  },
  listPerPageJavs: 20,
  listPerPageScenes: 20,
  listPerPageIdols: 18
};

module.exports = config;
