# Jav4Free-NodeJS-API-MySQL

REST API (Express 5 + MySQL) used by the `Jav4Free-Nuxt3-FrontEnd` project.

## Requirements

- Node.js 20 or newer
- MySQL 8 with the `jav` schema

## Setup

```bash
npm ci
cp .env.example .env   # then fill in the values
npm start              # or: npm run dev (restarts on file changes)
```

The server listens on `PORT` (default `8080`). All configuration (database, JWT secret,
password AES key, Cloudflare R2 / Images) is read from environment variables; see
`.env.example`. `.env` is git-ignored and must never be committed.

`PASSWORD_AES_KEY` must stay the same key that existing users registered with, otherwise
nobody can log in. Changing `JWT_SECRET` logs every user out.

## Database

The schema lives in `database/schema.sql` (database name must be `jav`).

```bash
npm run db:init    # create the schema on the server configured in .env
npm run db:seed    # schema + placeholder data for local development
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before running either command to create an admin
user (needed for the `/dashboard` pages of the frontend). For a local server without TLS
use `DB_SSL=false`.

## Production (pm2)

```bash
npm ci --omit=dev
pm2 start ecosystem.config.js
```

`ecosystem.config.js` runs one process per CPU; each process opens up to `DB_POOL_SIZE`
MySQL connections, so keep `CPUs × DB_POOL_SIZE` under the database's connection limit.
