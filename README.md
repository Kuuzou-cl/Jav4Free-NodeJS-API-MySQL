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
password AES key, Bunny CDN base URL) is read from environment variables; see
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
user. For a local server without TLS use `DB_SSL=false`.

The API has no endpoints to create or edit videos, idols or categories: the catalogue is
changed directly in the database.

## Production (pm2)

```bash
npm ci --omit=dev
pm2 start ecosystem.config.js
```

`ecosystem.config.js` runs one process per CPU; each process opens up to `DB_POOL_SIZE`
MySQL connections, so keep `CPUs × DB_POOL_SIZE` under the database's connection limit.

## Deployment (VPS)

The API runs on an Ubuntu VPS in `/opt/jav4free` (pm2 behind nginx on port 80, MySQL on
the same server). First-time setup, as root on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/Kuuzou-cl/Jav4Free-NodeJS-API-MySQL/main/scripts/server-setup.sh -o server-setup.sh
bash server-setup.sh [data.sql]
```

After that, every push to `main` deploys automatically: `.github/workflows/deploy.yml`
connects over SSH with a key that can only run `scripts/deploy.sh`, which pulls `main`,
runs `npm ci`, applies `database/schema.sql` and reloads pm2. It needs the repository
secrets `VPS_HOST`, `VPS_SSH_KEY` and `VPS_KNOWN_HOSTS` (see the workflow file).
A deploy can also be started by hand from the Actions tab (Run workflow).
