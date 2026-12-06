/**
 * Opt-in WORA OS worker process. Requires a file-backed WORA_OS_DB and a
 * workspace id. It does not start an API listener and does not deploy anything.
 *
 * WORA_OS_ROLE=worker is set before the database module loads. Workers are
 * separate SQLite write clients; mission/task leases prevent duplicate work.
 */
process.env['WORA_OS_ROLE'] = 'worker';

const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? process.argv[2] ?? '';
if (!workspaceId) {
  console.error('WORA_OS_WORKSPACE_ID (or argv[2]) is required');
  process.exit(2);
}
if (process.env['WORA_OS_DB'] === ':memory:') {
  console.error('The worker needs a file-backed WORA_OS_DB; :memory: cannot be shared with the API process');
  process.exit(2);
}
/**
 * A workspace id the API never writes to is the quiet failure mode: missions are
 * queued as `wora-<userId>` (os/router.ts) while the worker polls whatever
 * WORA_OS_WORKSPACE_ID says, nothing errors, and the queue never drains. Check
 * the database before the loops start so a mismatch stops the process instead of
 * leaving it healthy and idle. An empty database is a first boot, not a fault.
 */
const { inspectWorkerWorkspace } = await import('../os/worker-workspace.js');
const workspaceCheck = inspectWorkerWorkspace({
  workspaceId,
  allowForeign: process.env['WORA_OS_ALLOW_FOREIGN_WORKSPACE'] === '1',
});
if (workspaceCheck.fatal) {
  console.error(JSON.stringify({ event: 'worker.workspace_mismatch', ...workspaceCheck }));
  console.error(`WORA_OS_WORKSPACE_ID="${workspaceId}" is not one of this database's workspaces. Point it at one of [${workspaceCheck.knownWorkspaces.join(', ')}], or set WORA_OS_ALLOW_FOREIGN_WORKSPACE=1 if the API will create it later.`);
  process.exit(2);
}
if (workspaceCheck.exists) {
  console.log(JSON.stringify({ event: 'worker.workspace_ok', workspaceId }));
} else {
  console.warn(JSON.stringify({ event: 'worker.workspace_unclaimed', workspaceId, reason: workspaceCheck.reason }));
}
const { startWorker, workerStatus } = await import('../os/worker.js');
const { startResearchWorker } = await import('../os/research-worker.js');
const intervalMs = Number(process.env['WORA_OS_WORKER_INTERVAL_MS'] ?? 15_000);
const handle = startWorker({ workspaceId, intervalMs, actor: 'os-worker', maxMissions: 1 });
/**
 * Research runs on its own loop, in the same process.
 *
 * The operational tick only queues work; something has to drain that queue, or the research the
 * missions ship would silently stop happening in production. This is that something — a separate
 * loop with its own cadence, so a seven-minute experiment delays the next experiment and nothing
 * else. `npm run research:worker` runs the same loop in a dedicated process when a deployment
 * would rather keep the two apart.
 */
/**
 * Set `WORA_OS_RESEARCH_INTERVAL_MS=0` to disable, or `npm run research:worker` to run research in
 * its own process instead. Tests that spawn this worker to exercise mission or job lifecycles get
 * the operational loop only: a research cycle started behind their assertions would run a real
 * benchmark inside the fixture.
 */
const researchSetting = process.env['WORA_OS_RESEARCH_INTERVAL_MS'];
const researchEnabled = researchSetting !== '0' && !(process.env['NODE_ENV'] === 'test' && researchSetting === undefined);
const researchIntervalMs = Number(researchSetting ?? 30_000);
const research = startResearchWorker({
  workspaceId, intervalMs: researchIntervalMs, actor: 'research-worker', maxJobsPerCycle: 1,
  enabled: researchEnabled,
  onCycle: (summary) => {
    if (summary.ran || summary.enqueued) console.log(JSON.stringify({ event: 'research.cycle', workspaceId, ...summary }));
  },
});
// The worker-loop sleep timer is unref'ed, so the process needs one ref'ed
// handle to stay alive between cycles in every environment.
const keepAlive = setInterval(() => undefined, 60_000);
console.log(JSON.stringify({ event: 'worker.started', workspaceId, intervalMs, researchIntervalMs, pid: process.pid, status: workerStatus() }));
const shutdown = () => {
  handle.stop();
  research.stop();
  void Promise.allSettled([handle.done, research.done]).finally(() => { clearInterval(keepAlive); process.exit(0); });
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
await handle.done;
clearInterval(keepAlive);
