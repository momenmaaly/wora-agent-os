/**
 * Write `state/live.json`, the file the office page reads.
 *
 * Usage (the block runs this after it has read the checkpoint back):
 *   WORA_OS_DB=<verified db> npx tsx src/scripts/write-state-live.ts --out ../state/live.json
 *
 * Environment:
 *   WORA_OS_DB              the database to read (the copy read back from the store)
 *   WORA_OS_WORKSPACE_ID    the workspace whose missions and queue to report (default `window`)
 *   WORA_STATE_RUN_ID       the run this file is written for
 *   WORA_STATE_WRITTEN_AT   the timestamp to record (default: now)
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

function arg(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? null : process.argv[index + 1] ?? null;
}

const out = arg('out');
if (!out) {
  console.error('write-state-live: --out <path> is required');
  process.exit(2);
}
if (!process.env['WORA_OS_DB']?.trim()) {
  console.error('write-state-live: WORA_OS_DB must name the database to read');
  process.exit(2);
}

const workspaceId = process.env['WORA_OS_WORKSPACE_ID']?.trim() || 'window';
const runId = process.env['WORA_STATE_RUN_ID']?.trim() || 'unknown';
const writtenAt = process.env['WORA_STATE_WRITTEN_AT']?.trim() || new Date().toISOString();

const { buildLiveState } = await import('../os/state-live.js');

const state = buildLiveState(workspaceId, { runId, writtenAt });
const target = path.resolve(process.cwd(), out);
mkdirSync(path.dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(state, null, 2)}\n`, 'utf8');

const running = state.missions.filter((mission) => mission.status === 'running').length;
console.log(
  `live state: ${state.missions.length} mission(s) (${running} running), queue depth ${state.queue.depth}, `
  + `${state.agents.length} agent(s); written to ${target}`,
);
