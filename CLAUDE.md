# Jav4Free API

Express 5 + MySQL 8, CommonJS. Setup, scripts, blocked words, backups and deployment are in `README.md`.

## The three repositories

They sit side by side in the same folder and run on the same VPS. The three are public: no secrets,
server addresses or business data in them.

| Repository | What it is |
|---|---|
| `Jav4Free-NodeJS-API-MySQL` | Internal API and database, shared by both sites |
| `Jav4Free-Nuxt3-FrontEnd` | https://jav4free.watch, with the admin area |
| `JavVerse-Nuxt3-FrontEnd` | https://javverse.watch, a copy of the former with its own look, ads and statistics |

## Before publishing

- **Pushing `main` deploys to production** and affects both sites. Commit and push only when asked, then
  follow the run (`gh run watch`) and check that both sites answer.
- Each deploy applies `database/schema.sql` to the real database: it must be safe to run again, and never
  drop or rewrite data.
- There are no automated tests: try the change against a local MySQL (`npm run db:seed`) and with a site
  that points to it (`NUXT_API_INTERNAL_URL=http://localhost:8080`).
- A response that changes shape breaks the sites until they are updated: add fields instead of renaming them.

## Conventions

- Code, comments, README and commits in English (`feat:`, `fix:`, `chore:`); `scripts/jav_preview.py` is in Spanish.
- The scheduled scripts only fill in what is empty and never change what a person wrote. Keep it so.
- Everything under `/admin` needs the session token: new routes go below that check in `routes/admin.js`.
- Rename categories and idols in the website's `/admin`, not with SQL.
- Use `--dry-run` first with the scripts that have it.
