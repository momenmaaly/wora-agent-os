/**
 * Standalone research runner.
 *
 *   WORA_OS_DB=... npx tsx src/scripts/research-worker.ts --workspace <id>
 *
 * Runs the durable research queue outside the operational worker, so a benchmark that takes
 * minutes cannot slow a recovery cycle down.
 */
import { getOsDb } from '../os/db.js';
import { startResearchWorker } from '../os/research-worker.js';
import { researchJobSnapshot } from '../os/research-jobs.js';

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] ?? null : null;
};

const workspaceId = flag('workspace') ?? process.env['WORA_RESEARCH_WORKSPACE'] ?? null;
if (!workspaceId) {
  console.error('usage: research-worker --workspace <workspaceId> [--interval <ms>] [--max-jobs <n>] [--once]');
  process.exit(2);
}

const intervalMs = Number(flag('interval') ?? process.env['WORA_RESEARCH_INTERVAL_MS'] ?? 30_000);
const maxJobsPerCycle = Number(flag('max-jobs') ?? 2);
getOsDb();

if (args.includes('--once')) {
  const handle = startResearchWorker({ workspaceId, intervalMs, maxJobsPerCycle, autoEnqueue: true });
  const summary = await handle.cycle();
  handle.stop();
  console.log(JSON.stringify({ summary, snapshot: researchJobSnapshot(workspaceId) }, null, 2));
} else {
  const handle = startResearchWorker({
    workspaceId, intervalMs, maxJobsPerCycle,
    onCycle: (summary) => console.log(JSON.stringify({ at: new Date().toISOString(), ...summary })),
  });
  const shutdown = () => { handle.stop(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await handle.done;
}
