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

The server listens on `127.0.0.1` only, on `PORT` (default `8080`). All configuration
(database, Bunny CDN base URL) is read from environment variables; see `.env.example`. `.env` is git-ignored and must never be committed.

## Database

The schema lives in `database/schema.sql` (database name must be `jav`).

```bash
npm run db:init    # create the schema on the server configured in .env
npm run db:seed    # schema + placeholder data for local development
```

For a local server without TLS use `DB_SSL=false`.

The VPS database only accepts connections from the VPS itself: reach it through an SSH
tunnel. In DBeaver, enable the connection's SSH tab (root, key file) with host `127.0.0.1`,
and set the driver property `allowPublicKeyRetrieval` to `true`; without it the login fails
with "Public Key Retrieval is not allowed" whenever MySQL has restarted.

The videos, categories and idols are edited in the website (`/admin`), which also creates and
merges categories and idols and describes the scheduled scripts, with their last run (`services/admin-scripts.js`); the rest, directly in the database.
Rename a category or idol there and not with SQL: its former name is kept in `category_alias` or
`idol_alias`, so that the scripts do not create it again and its old address leads to the new one, and in `blocked_word` it changes too.
The scheduled scripts below only fill in what is empty, so they keep what an administrator writes,
but they also fill in again a title, date, idol or category list left empty.

### Administrators

The accounts that log in to the website (`/login`) are in `jav.admin_user`, with the password as a
hash, and their sessions, which last a week, in `jav.admin_session`. To create one or change its
password, which also closes its sessions:

```bash
npm run admin:user     # on the VPS, in /opt/jav4free
```

To remove one: `DELETE FROM jav.admin_user WHERE username = '...';`

`POST /admin/session` logs in and returns a token. Everything else under `/admin` needs it, in
`Authorization: Bearer <token>`; new routes go below that check in `routes/admin.js`. Its lists
(`services/admin-catalog.js`) have the hidden videos too, unlike the rest of the API.

## New videos (Bunny Stream)

`npm run bunny:upload -- "D:\J4F\Pending"` uploads the videos of a local folder and its
subfolders to Bunny. Add `--dry-run` to only list them. Videos uTorrent is still downloading are
left out, with their percentage: it creates them with their final name and size, so the script asks
uTorrent's own record and checks that all the bytes are on the disk (`scripts/downloads.js`).
When the uploads end it looks again, and uploads the ones that finished in the meantime.
After each upload it makes the preview clip (`scripts/jav_preview.py`, which needs Python and ffmpeg) in
`Previews`, uploads it to `preview/` in Bunny Storage and moves the video to the folder of
`BUNNY_FINISHED_DIR`, so that you can delete it whenever you want. It can be in another drive: the original is deleted
only when the copy is complete. Without that setting it is `Finished`, which like `Previews` is next to that one. The clips need the `BUNNY_STORAGE_*` settings of
`jav:posters`: without them they wait in `Previews`, and a later run uploads every one that is missing. The video is moved only if Bunny has received it and the preview exists; otherwise it stays, and the
next run does what is missing. If the torrent is still in uTorrent, remove it from its list (without
deleting the data): it no longer finds the file. The
title is the code without the version marks (`gg5.co@MIAA-937-C_GG5.mp4` -> `MIAA-937`). If two
files have the same code, the largest one is uploaded. An interrupted upload resumes when the
command is run again.

To move to another Stream library, put its id and key in the `.env` of this computer and of the VPS,
and run the upload with all the videos: it keeps a separate record for each library
(`bunny-upload-state-<library id>.json`). `bunny:sync` then changes the link of each video when the
new one is ready; until then the site plays the old one, so delete the old library only at the end.

`npm run bunny:sync` creates the missing `jav` rows for the videos Bunny has finished
processing. The video title is the `code`. On the VPS pm2 runs it every 10 minutes
(`pm2 logs "Jav4Free Bunny sync"`); it needs `BUNNY_STREAM_LIBRARY_ID` and
`BUNNY_STREAM_API_KEY` (the read-only key is enough) in `/opt/jav4free/.env`.

New rows are hidden. `npm run jav:metadata` then fills in their title, release date, idols
and categories from [r18.dev](https://r18.dev/dumps) (CC0 data), without overwriting
anything. It also completes published videos, so one can be published before its data is. It runs for each new video and again every 2 hours
(`pm2 logs "Jav4Free Metadata"`). English titles can take days to appear on r18.dev: until
then the title is the Japanese one, and `npm run jav:english-titles` replaces it once r18.dev
has it in English, in hidden and published videos alike. pm2 runs it once a day
(`pm2 logs "Jav4Free English titles"`). Its log names
what needs a person: codes r18.dev does not have, idols whose surname it cannot tell apart,
and videos with a blocked word (see below), which get no automatic title or categories.
A video whose idol is not known is linked to `Unknown/Amateur`; the link is replaced when r18.dev
names her, also if the video is already published.

`npm run jav:posters` finds the cover of the videos without `poster` (on DMM, through
r18.dev), uploads it to Bunny Storage as `javs/start684.jpg` and saves its CDN URL. It also runs
for each new video and every 2 hours (`pm2 logs "Jav4Free Posters"`), and needs
`BUNNY_STORAGE_ZONE`, `BUNNY_STORAGE_PASSWORD` and `BUNNY_STORAGE_HOST` in
`/opt/jav4free/.env`. It never changes a poster already set, and a file already in the storage
with that name (also `START684.JPG` or `START-684.jpg`) is used as it is. The same videos left for manual review get no poster.

`npm run jav:previews` saves the URL of the preview clip of the videos without `preview`, once the clip is in
Bunny Storage as `preview/DVAJ-762-preview.mp4`. It runs for each new video and every 2 hours
(`pm2 logs "Jav4Free Previews"`), with the same storage settings. It does not make nor upload the
clips: `bunny:upload` does. A `preview` already set is never changed. `NULL` is pending; an empty text is "no preview":
the script leaves it so when the title or the categories have a word of `jav.blocked_word` (see below),
also in the videos of `approved_video`. To review a video again after changing the words, set its
`preview` to `NULL`.

`npm run idol:posters` makes the portrait (head and shoulders, 450x600) of the idols without
`poster`, from the cover of a video where she is the only idol, `Solowork` first. It uploads it as
`idols/mikami-yua-<hash>.jpg` and runs every 2 hours (`pm2 logs "Jav4Free Idol posters"`), with the same
storage settings. A cover without one clear face is skipped; if none works, or she only has videos
with other idols, the log asks for a person. A poster already set is never changed,
unless you ask for it: `npm run idol:posters -- --replace "Mikami Yua"`.

To choose the cover yourself, give its code and the name of the idol. It works whether she has a poster
or not, and also with covers that the automatic one leaves out (several idols, a tilted face):

```bash
npm run idol:posters -- --from=SSNI-703 "Mikami Yua"
npm run idol:posters -- --from=SSNI-703 --face=2 "Mikami Yua"   # the second face from the left
```

If several faces are alike it lists them and changes nothing until you add `--face`. Add `--dry-run` to only
try it. It prints the previous URL, whose file stays in the storage, in case you want it back. The
scheduled run does not touch a portrait chosen this way.

### Blocked words

The `jav.blocked_word` table has the words that leave a video for a person: while its title or its
categories on r18.dev have one, it gets no automatic title, categories or (if hidden) poster. They
are the ones that present a character as a minor or a school pupil. The log says which word it was.

| Column | |
| --- | --- |
| `kind` | Where it is looked for: `title_en` (whole words), `title_ja` (anywhere) or `category` (its whole Japanese name) |
| `word` | Capitals do not matter. In titles `*` is any letters (`teen*`), `?` one character or none, and a space or hyphen also matches the other or nothing |
| `allowed` | `1` for an exception: `college student` excuses the `student` inside it |
| `only_preview` | `1` for a word that only leaves the video without preview clip, and does not stop its title, categories or poster. Its categories are the names in `jav.category` |

```sql
INSERT INTO jav.blocked_word (kind, word) VALUES ('title_en', 'cheerleader');
DELETE FROM jav.blocked_word WHERE kind = 'title_en' AND word = 'cheerleader';
```

To complete a video that you have reviewed without changing the words, approve its code. From the
next run it gets its title, categories and poster like any other:

```sql
INSERT INTO jav.approved_video (code) VALUES ('ABC-123');
```

A change counts from the next run; titles already saved stay as they are. If the table is empty
the scripts stop with an error, and the next deploy fills it in again with the initial words.

The videos that still miss something, with what and why, are in the `jav.incomplete_video` view. It is
always up to date, and a video leaves it once it is complete, or once you mark it as reviewed because
there is nothing more to add:

```sql
SELECT * FROM jav.incomplete_video ORDER BY status, code;
UPDATE jav.jav SET reviewed = 1 WHERE code = 'DVAJ-762';
```

The page of each video in the website's `/admin` has a button for it, which can be undone, and the
overview has another that marks them all at once, hidden ones too. The scripts go on completing them, and the videos added later start as not reviewed.

These scripts also write to the `jav.sync_log` table. What still needs a person:

```sql
SELECT code, level, message, times, updated_at FROM jav.sync_log
WHERE level <> 'info' AND resolved_at IS NULL ORDER BY code;
```

`npm run jav:links` checks that the URLs in `video`, `poster` and `preview` answer, in hidden videos too. pm2
runs it every 2 hours (`pm2 logs "Jav4Free Links"`). It only writes to `sync_log`: one warning for each
URL that fails, with the column and the error, closed by itself once the URL works again:

```sql
SELECT code, message, created_at, updated_at FROM jav.sync_log
WHERE source = 'links' AND resolved_at IS NULL ORDER BY code;
```

The overview of the website's `/admin` publishes the number of hidden videos you write, the last added
first, even if they are incomplete. It skips those with a pending warning of a blocked word: a person
publishes them one by one. With SQL, check the data and publish (add `poster = 'https://...'` if no cover was found):

```sql
UPDATE jav.jav SET hide = 0
WHERE code = 'DVAJ-765';
```

In existing rows only an empty `video` is filled in. A deleted row comes back while its video is still in
Bunny: to take a video down, set `hide = 1`. Add `-- --dry-run` to only list what it would create.

## Production (pm2)

```bash
npm ci --omit=dev
pm2 start ecosystem.config.js
```

`ecosystem.config.js` runs one process per CPU; each process opens up to `DB_POOL_SIZE`
MySQL connections, so keep `CPUs × DB_POOL_SIZE` under the database's connection limit.

## Backups

pm2 runs `scripts/db-backup.sh` every day at 05:17 UTC and on every deployment
(`pm2 logs "Jav4Free Backup"`). It leaves a compressed copy of the whole `jav` database in
`/var/backups/jav4free`, readable only by root, and deletes those older than 30 days once the new
one is complete. To restore one, which **replaces the current data**:

```bash
gzip -dc /var/backups/jav4free/jav-<date>.sql.gz | mysql jav
```

The copies are on the same server: keep another one, and the `.env`, somewhere else. Never in the
Bunny storage zone, which is public.

## Deployment (VPS)

The API runs on an Ubuntu VPS in `/opt/jav4free` (pm2, MySQL on the same
server). It is internal: nginx has no route to it and only the website, on the same server,
can call it (`http://127.0.0.1:8080`). The nginx site belongs to the website's repository.

First-time setup, as root on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/Kuuzou-cl/Jav4Free-NodeJS-API-MySQL/main/scripts/server-setup.sh -o server-setup.sh
bash server-setup.sh [data.sql]
```

After that, every push to `main` deploys automatically: `.github/workflows/deploy.yml`
connects over SSH with a key that can only run `scripts/deploy.sh`, which pulls `main`,
runs `npm ci`, applies `database/schema.sql` and reloads pm2. It needs the repository
secrets `VPS_HOST`, `VPS_SSH_KEY` and `VPS_KNOWN_HOSTS` (see the workflow file).
A deploy can also be started by hand from the Actions tab (Run workflow).
