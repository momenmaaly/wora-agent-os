/**
 * WORA Personal — worker liveness based on durable progress.
 *
 * The process-existence check cannot distinguish a live event loop from a
 * worker that has stopped making progress. This module reads the last durable
 * worker heartbeat and treats three missed worker intervals as stale.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_WORKER_INTERVAL_MS = 15_000;
export const WORKER_STALE_INTERVAL_MULTIPLIER = 3;

export type WorkerHealthStatus = 'healthy' | 'delayed' | 'stale' | 'stopped' | 'not_started';

export interface WorkerHealth {
  status: WorkerHealthStatus;
  healthy: boolean;
  lastHeartbeatAt: string | null;
  ageMs: number | null;
  intervalMs: number;
  staleAfterMs: number;
  cycles: number;
  notes: string;
}

export function normalizeWorkerIntervalMs(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_WORKER_INTERVAL_MS;
  return Math.min(Math.max(Math.trunc(parsed), 1_000), 3_600_000);
}

export function resolveWorkerIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  return normalizeWorkerIntervalMs(env['WORA_OS_WORKER_INTERVAL_MS']);
}

function notStarted(intervalMs: number, notes: string): WorkerHealth {
  return {
    status: 'not_started', healthy: false, lastHeartbeatAt: null, ageMs: null,
    intervalMs, staleAfterMs: intervalMs * WORKER_STALE_INTERVAL_MULTIPLIER, cycles: 0, notes,
  };
}

/** Pure health decision used by the API snapshot, health check and tests. */
export function evaluateWorkerHealth(input: {
  lastHeartbeatAt?: string | null;
  cycles?: number;
  storedStatus?: string | null;
  now?: number;
  intervalMs?: number;
}): WorkerHealth {
  const intervalMs = normalizeWorkerIntervalMs(input.intervalMs);
  const staleAfterMs = intervalMs * WORKER_STALE_INTERVAL_MULTIPLIER;
  const cycles = Math.max(0, Math.trunc(Number(input.cycles) || 0));
  const storedStatus = String(input.storedStatus ?? '').trim().toLowerCase();
  if (storedStatus === 'stopped') {
    return {
      status: 'stopped', healthy: false, lastHeartbeatAt: input.lastHeartbeatAt ?? null,
      ageMs: null, intervalMs, staleAfterMs, cycles, notes: 'Worker was explicitly stopped.',
    };
  }
  if (!input.lastHeartbeatAt) return notStarted(intervalMs, 'No worker heartbeat has been recorded.');
  const last = Date.parse(input.lastHeartbeatAt);
  if (!Number.isFinite(last)) return notStarted(intervalMs, 'The recorded worker heartbeat timestamp is invalid.');
  const ageMs = Math.max(0, (input.now ?? Date.now()) - last);
  if (ageMs > staleAfterMs) {
    return {
      status: 'stale', healthy: false, lastHeartbeatAt: input.lastHeartbeatAt, ageMs, intervalMs, staleAfterMs, cycles,
      notes: `Worker heartbeat is ${ageMs}ms old; stale after ${staleAfterMs}ms (three worker intervals).`,
    };
  }
  if (ageMs > intervalMs) {
    return {
      status: 'delayed', healthy: true, lastHeartbeatAt: input.lastHeartbeatAt, ageMs, intervalMs, staleAfterMs, cycles,
      notes: 'Worker heartbeat is delayed but still within the three-interval stale threshold.',
    };
  }
  return {
    status: 'healthy', healthy: true, lastHeartbeatAt: input.lastHeartbeatAt, ageMs, intervalMs, staleAfterMs, cycles,
    notes: 'Worker heartbeat is within one expected interval.',
  };
}

/** Read the durable heartbeat without taking the API writer lease. */
export function readWorkerHealth(input: {
  dbPath?: string;
  workspaceId?: string;
  now?: number;
  intervalMs?: number;
} = {}): WorkerHealth {
  const dbPath = (input.dbPath ?? process.env['WORA_OS_DB'] ?? '').trim();
  const workspaceId = (input.workspaceId ?? process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
  const intervalMs = normalizeWorkerIntervalMs(input.intervalMs ?? process.env['WORA_OS_WORKER_INTERVAL_MS']);
  if (!dbPath || dbPath === ':memory:' || !existsSync(dbPath)) {
    return notStarted(intervalMs, 'The worker database is missing or not file-backed.');
  }
  if (!workspaceId) return notStarted(intervalMs, 'WORA_OS_WORKSPACE_ID is not set.');
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare('SELECT last_heartbeat_at, cycles, status FROM os_continuous_tests WHERE workspace_id = ?').get(workspaceId) as
      { last_heartbeat_at?: string | null; cycles?: number; status?: string | null } | undefined;
    if (!row) return notStarted(intervalMs, 'No continuous-operation heartbeat exists for this workspace.');
    return evaluateWorkerHealth({
      lastHeartbeatAt: row.last_heartbeat_at ?? null,
      cycles: Number(row.cycles ?? 0),
      storedStatus: row.status ?? null,
      now: input.now,
      intervalMs,
    });
  } catch (error) {
    return notStarted(intervalMs, `Could not read the worker heartbeat: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try { db?.close(); } catch { /* best effort */ }
  }
}

/** Docker health checks use zero only while the heartbeat is within the threshold. */
export function workerHealthExitCode(health: WorkerHealth): number {
  return health.healthy ? 0 : 1;
}
