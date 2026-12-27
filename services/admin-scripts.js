// The scripts that the server runs by itself, for the administrators to read about them and start them. Name,
// path and hours come from ecosystem.config.js; here are the command to run each one by hand and
// what it does, with the `source` of its errors in jav.sync_log (`log`). A new scheduled script
// needs its text here.
const { readFile } = require('fs/promises');
const path = require('path');
const { apps } = require('../ecosystem.config');
const db = require('./db');
const { getPm2Runs, getStatsBackupRun, startPm2, startStatsBackup } = require('./script-runs');

const TEXTS = {
  'Jav4Free Bunny sync': {
    log: 'bunny',
    command: 'npm run bunny:sync',
    description: 'Looks in the Bunny library for videos that have finished processing and creates their JAV, hidden, with the code as its name. It also fills in the video of the JAVs that have none. For each new one it then runs Metadata, Posters and Previews.'
  },
  'Jav4Free Metadata': {
    log: 'metadata',
    command: 'npm run jav:metadata',
    description: 'Fills in the title, release date, idols and categories that a JAV is missing, with the data of r18.dev, and creates the idols and categories that do not exist. It never changes what is already filled in. JAVs with a blocked word are left without title or categories, for a person to review.'
  },
  'Jav4Free Posters': {
    log: 'posters',
    command: 'npm run jav:posters',
    description: 'Finds the cover of the JAVs that have none, uploads it to Bunny Storage and saves its address. Those with a blocked word are left for a person.'
  },
  'Jav4Free Previews': {
    log: 'previews',
    command: 'npm run jav:previews',
    description: 'Links the preview clips that are already in Bunny Storage to their JAV. It does not make the clips. JAVs with a blocked word in the title or categories are left without one.'
  },
  'Jav4Free Idol posters': {
    log: 'idol-posters',
    command: 'npm run idol:posters',
    description: 'Makes the portrait of the idols that have none, from the cover of a video where she is the only idol and her face is clear. If no cover is suitable, the portrait has to be added by hand.'
  },
  'Jav4Free English titles': {
    log: 'titles',
    command: 'npm run jav:english-titles',
    description: 'Replaces the Japanese titles with the English one, once r18.dev has it. The other titles stay as they are.'
  },
  'Jav4Free Links': {
    log: 'links',
    command: 'npm run jav:links',
    description: 'Checks that the video, cover and preview addresses of every JAV answer. It changes nothing: what fails is shown as a warning when editing the JAV.'
  },
  'Jav4Free Backup': {
    command: 'bash scripts/db-backup.sh',
    description: 'Saves a compressed copy of the whole database in /var/backups/jav4free and deletes the copies older than 30 days. It also runs on every deployment of the API.'
  }
};

// Not in pm2: scripts/stats-setup.sh of the website installs it as a systemd timer.
const STATS_BACKUP = {
  name: 'Umami backup',
  path: '/usr/local/bin/umami-backup',
  folder: '',
  command: 'systemctl start umami-backup',
  schedule: 'Every day at 05:20 UTC',
  description: 'Saves a copy of the visit statistics in /var/backups/umami and deletes the copies older than 14 days.'
};

/** What names a script in an address: "Jav4Free Bunny sync" is bunny-sync. */
const idOf = name => name.replace(/^Jav4Free /, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');

const twoDigits = number => String(number).padStart(2, '0');

/** A cron expression in words, for the kinds that ecosystem.config.js uses; any other, as it is. */
function describeCron(cron) {
  const [, everyMinutes] = /^\*\/(\d+) \* \* \* \*$/.exec(cron) ?? [];
  if (everyMinutes) return `Every ${everyMinutes} minutes`;
  const [, minute, everyHours] = /^(\d+) \*\/(\d+) \* \* \*$/.exec(cron) ?? [];
  if (everyHours) return `Every ${everyHours} hours, at minute ${twoDigits(minute)}`;
  const [, dayMinute, hour] = /^(\d+) (\d+) \* \* \*$/.exec(cron) ?? [];
  if (hour) return `Every day at ${twoDigits(hour)}:${twoDigits(dayMinute)} UTC`;
  return cron;
}

/** The error that ended the last run of each script, by its `source` in jav.sync_log. */
async function getErrors() {
  const rows = await db.query("SELECT source, message FROM jav.sync_log WHERE level = 'error' AND resolved_at IS NULL ORDER BY updated_at");
  return new Map(rows.map(({ source, message }) => [source, message]));
}

/** `lastRun`: { result, startedAt, secondsAgo, error }, or null if it is not known. */
async function getScripts() {
  const [runs, statsBackupRun, errors] = await Promise.all([getPm2Runs(), getStatsBackupRun(), getErrors()]);
  const now = Date.now();
  const lastRun = (run, error = '') => run && {
    result: run.result,
    startedAt: new Date(run.startedAt).toISOString(),
    secondsAgo: Math.max(0, Math.round((now - run.startedAt) / 1000)),
    error: run.result === 'failed' ? error : ''
  };
  const scheduled = apps.filter(app => app.cron_restart).map(app => ({
    id: idOf(app.name),
    name: app.name,
    args: [app.args ?? []].flat().join(' '),
    path: path.join(app.cwd, app.script),
    folder: app.cwd, // where the command has to be run
    command: TEXTS[app.name]?.command ?? '',
    schedule: describeCron(app.cron_restart),
    description: TEXTS[app.name]?.description ?? '',
    lastRun: lastRun(runs.get(app.name) ?? null, errors.get(TEXTS[app.name]?.log))
  }));
  return { Response: [...scheduled, { id: idOf(STATS_BACKUP.name), ...STATS_BACKUP, args: '', lastRun: lastRun(statsBackupRun) }] };
}

/**
 * The code in `file` and in the modules of its own folder that it uses, and those that they use:
 * [{ name, code }], the file itself first. `code` is null if it cannot be read.
 */
async function readCode(file) {
  const files = [];
  const pending = [file];
  for (const current of pending) {
    const code = await readFile(current, 'utf8').catch(err => {
      console.error(`Error while reading ${current} `, err.code);
      return null;
    });
    files.push({ name: path.basename(current), code });
    if (path.extname(current) !== '.js') continue;
    for (const [, name] of (code ?? '').matchAll(/require\('\.\/([\w-]+)'\)/g)) {
      const used = path.join(path.dirname(file), `${name}.js`);
      if (!pending.includes(used)) pending.push(used);
    }
  }
  return files;
}

/** One of the scripts with its code (`files`), or null. Only those of the list can be read. */
async function getScript(id) {
  const script = await findScript(id);
  return script ? { Response: { ...script, files: await readCode(script.path) } } : null;
}

const findScript = async id => (await getScripts()).Response.find(item => item.id === id);

/**
 * Starts one of the scripts now, without waiting for it to finish. Returns it with its new run,
 * null if there is none with that id, or 'running' if it was already running.
 */
async function runScript(id) {
  const script = await findScript(id);
  if (!script) return null;
  if (script.lastRun?.result === 'running') return 'running';
  if (script.name === STATS_BACKUP.name) await startStatsBackup();
  else await startPm2(script.name);
  return { Response: await findScript(id) };
}

module.exports = {
  getScripts,
  getScript,
  runScript,
}
