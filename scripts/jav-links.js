// Checks that the URLs in the `video`, `poster` and `preview` columns of jav.jav answer. Those
// that do not are written to jav.sync_log with the source "links", and get their resolved_at
// once a later run finds them right. It changes nothing else.
//   npm run jav:links                        -> every video, hidden ones too
//   npm run jav:links -- --dry-run           -> only print them
//   npm run jav:links -- --dry-run DVAJ-762  -> only these codes
//
// pm2 runs it every 6 hours. Empty columns are skipped: they are in jav.incomplete_video.
const db = require('../services/db');
const { createLog } = require('./sync-log');

const COLUMNS = ['video', 'poster', 'preview'];
const CONCURRENCY = 8;
const TIMEOUT = 20000;
const ATTEMPTS = 3;
const RETRY_INTERVAL = 5000;
// The video library only answers to the domains allowed in Bunny.
const HEADERS = { referer: 'https://jav4free.watch/' };

/** What is wrong with the URL, or null. `answered` is false if no server replied. */
async function checkUrl(url, retryInterval) {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return { problem: 'not a valid URL', answered: true };
  for (let attempt = 1; ; attempt++) {
    let result;
    let temporary = true;
    try {
      const res = await fetch(url, { method: 'HEAD', headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT) });
      if (res.ok) return { problem: null, answered: true };
      temporary = res.status >= 500 || res.status === 429 || res.status === 408;
      result = { problem: String(res.status), answered: true };
    } catch {
      result = { problem: 'no answer', answered: false };
    }
    // A 404 is final; a busy server or a cut connection gets another chance.
    if (!temporary || attempt === ATTEMPTS) return result;
    await new Promise(resolve => setTimeout(resolve, retryInterval));
  }
}

/** Checks every video, or only those in `codes`. */
async function checkLinks({ codes, dryRun = false, retryInterval = RETRY_INTERVAL } = {}) {
  const log = createLog('links', { write: !dryRun });
  const only = codes && new Set(codes);
  let links;
  let broken;
  try {
    const rows = await db.query(`SELECT code, ${COLUMNS.join(', ')} FROM jav.jav ORDER BY id`);
    links = rows
      .filter(row => !only || only.has(row.code))
      .flatMap(row => COLUMNS.filter(column => row[column]?.trim()).map(column => ({ code: row.code, column, url: row[column].trim() })));

    let next = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (next < links.length) {
        const link = links[next++];
        Object.assign(link, await checkUrl(link.url, retryInterval));
      }
    }));

    // Then the fault is the connection of this server, not the links.
    if (links.length && !links.some(link => link.answered)) throw new Error('no URL answered: is there a connection to the Internet?');

    broken = links.filter(link => link.problem);
    for (const { code, column, problem, url } of broken) {
      await log.warn(code, `${column}: ${problem} ${url}`);
    }
    await log.finish(codes);
  } catch (err) {
    await log.error(err);
    throw err;
  }
  console.log(`${new Date().toISOString()} links: ${links.length} checked, ${broken.length} broken`);
  return broken;
}

module.exports = { checkLinks };

if (require.main === module) {
  const args = process.argv.slice(2);
  const codes = args.filter(arg => !arg.startsWith('--')).map(arg => arg.toUpperCase());
  checkLinks({ codes: codes.length ? codes : undefined, dryRun: args.includes('--dry-run') })
    .catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
