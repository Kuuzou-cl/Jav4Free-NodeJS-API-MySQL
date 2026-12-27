// The last run of each scheduled script, as pm2 and systemd know it, and how to start one. Without them (on a
// development computer) there is simply nothing to tell.
const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);
const OPTIONS = { timeout: 7000, maxBuffer: 32 * 1024 * 1024, windowsHide: true };
const STATS_BACKUP = 'umami-backup.service';

/** { result: running | ok | failed, startedAt } from what pm2 says of a process, or null if it has not run. */
function runOfProcess({ status, exit_code: exitCode, pm_uptime: startedAt }) {
  if (!startedAt) return null;
  if (status === 'online' || status === 'launching') return { result: 'running', startedAt };
  return { result: status === 'errored' || exitCode ? 'failed' : 'ok', startedAt };
}

/** Map from the name of each pm2 process to its last run. */
async function getPm2Runs() {
  try {
    // On Windows pm2 is a .cmd, which needs the shell. There is nothing variable in the command.
    const { stdout } = await run('pm2', ['jlist'], { ...OPTIONS, shell: process.platform === 'win32' });
    // It may print notices before the list. The list has the whole environment of each process,
    // passwords included: nothing but these fields leaves this function.
    const processes = JSON.parse(stdout.slice(stdout.search(/\[(\{|\])/)));
    return new Map(processes.map(({ name, pm2_env: env }) => [name, runOfProcess(env)]));
  } catch (err) {
    console.error('Error while asking pm2 for the last runs ', err.code ?? err.name);
    return new Map();
  }
}

/** The last run from the output of `systemctl show`, or null. */
function runOfUnit(output) {
  const values = Object.fromEntries(output.split('\n').map(line => line.trim().split(/=(.*)/s).slice(0, 2)));
  const startedAt = Number(/^@(\d+)/.exec(values.ExecMainStartTimestamp ?? '')?.[1]) * 1000;
  if (!startedAt) return null;
  if (values.ActiveState === 'activating') return { result: 'running', startedAt };
  return { result: values.Result === 'success' ? 'ok' : 'failed', startedAt };
}

async function getStatsBackupRun() {
  try {
    const { stdout } = await run('systemctl', ['show', STATS_BACKUP, '--timestamp=unix', '--property=ActiveState,Result,ExecMainStartTimestamp'], OPTIONS);
    return runOfUnit(stdout);
  } catch (err) {
    console.error(`Error while asking systemd for ${STATS_BACKUP} `, err.code ?? err.name);
    return null;
  }
}

/** Starts a stopped pm2 process now, whatever its hours. It would cut short one that is running. */
async function startPm2(name) {
  const shell = process.platform === 'win32';
  await run('pm2', ['restart', shell ? `"${name}"` : name], { ...OPTIONS, shell });
}

/** Without waiting for it to finish. If it is running, systemd leaves it as it is. */
async function startStatsBackup() {
  await run('systemctl', ['start', '--no-block', STATS_BACKUP], OPTIONS);
  // systemd takes a moment to tell it as running.
  await new Promise(resolve => setTimeout(resolve, 500));
}

module.exports = { getPm2Runs, getStatsBackupRun, startPm2, startStatsBackup, runOfUnit };
