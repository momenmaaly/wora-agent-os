/**
 * WORA Personal — autonomous operations manager.
 *
 * The worker is the executor; this module is the durable control plane the
 * owner and the worker share. It never starts an unbounded in-process loop:
 * execution remains in the lease-protected worker, while this module records
 * control decisions, queue state and continuous-operation evidence.
 */
import { existsSync } from 'node:fs';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { getAutonomyState, setAutonomyEnabled, autonomyTick, listDiscoveries, type AutonomyState } from './autonomy.js';
import { cancelMission } from './orchestrator.js';
import { getActiveMasterMission, listMasterMissions, setMasterStatus } from './mission-runtime.js';
import { recoveryReport } from './recovery.js';
import { getExecutionLimits, listMissionLeases, listTaskLeases } from './task-queue.js';
import { evaluateWorkerHealth, normalizeWorkerIntervalMs, type WorkerHealthStatus } from './worker-health.js';
import { resourceObservability, schedulerTickStatus, type ResourceObservability, type SchedulerTickStatus } from './scheduler-ticks.js';
import { executionBudgetSnapshot, type ExecutionBudgetSnapshot } from './execution-budget.js';
import { getAsiProgram } from './asi-program.js';
import {
  cancelResearchCycle, getResearchLoopState, getResearchWorkspaceLease, listResearchBacklog,
  listResearchCycles, listResearchRuns, type ResearchCycleCancellation,
} from './research-loop.js';

export type OperationsControl = 'running' | 'paused' | 'stopped';

export interface OperationsSnapshot {
  schemaVersion: '1.0';
  generatedAt: string;
  workspaceId: string;
  control: OperationsControl;
  autonomy: AutonomyState;
  scheduler: {
    executor: 'opt-in-durable-worker';
    durableStore: boolean;
    missionLeases: true;
    taskLeases: true;
    checkpoints: true;
    activeMissionLeases: number;
    activeTaskLeases: number;
    limits: ReturnType<typeof getExecutionLimits>;
    ticks: SchedulerTickStatus;
    resources: ResourceObservability;
  };
  queue: {
    missions: Record<string, number>;
    tasks: Record<string, number>;
    pendingObjectives: number;
    activeMissionIds: string[];
  };
  objectives: Array<{ id: string; objective: string; score: number; status: string; sourceCount: number }>;
  recovery: ReturnType<typeof recoveryReport>;
  continuous: ContinuousTestRecord;
  research: {
    program: { id: string; version: number; status: string } | null;
    state: { cycles: number; failures: number; nextCycleAt: string | null; lastCycleAt: string | null; lastError: string };
    activeLease: { cycleId: string | null; manifestId: string | null; fencing: number; heartbeatAt: number; expiresAt: number } | null;
    counts: { proposed: number; ready: number; running: number; completed: number; failed: number; blocked: number; rejected: number; runs: number; cycles: number };
    latestCycle: { id: string; status: string; reason: string; error: string; manifestId: string | null; runId: string | null; startedAt: string; completedAt: string | null } | null;
    latestRun: { id: string; manifestId: string; status: string; result: string; durationMs: number; metricCount: number; createdAt: string } | null;
    nextCandidate: { id: string; title: string; question: string; priority: number; suggestedKind: string; status: string } | null;
  };
  budget: ExecutionBudgetSnapshot;
  persistence: { durableStore: boolean; databasePath: string; backupDirectoryExists: boolean };
  blockers: Array<{ source: string; detail: string; at: string }>;
  limitations: string[];
}

export interface ContinuousTestRecord {
  id: string | null;
  startedAt: string | null;
  lastHeartbeatAt: string | null;
  longestGapMs: number;
  durationMs: number;
  cycles: number;
  status: 'running' | 'stale' | 'stopped' | 'not_started';
  health: WorkerHealthStatus;
  healthy: boolean;
  heartbeatAgeMs: number | null;
  expectedIntervalMs: number;
  staleAfterMs: number;
  notes: string;
}

function counts(table: 'os_missions' | 'os_tasks', workspaceId: string): Record<string, number> {
  const rows = getOsDb().prepare(`SELECT status, COUNT(*) AS n FROM ${table} WHERE workspace_id = ? GROUP BY status`).all(workspaceId) as Array<{ status: string; n: number }>;
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
}

function activeMissionIds(workspaceId: string): string[] {
  return (getOsDb().prepare("SELECT id FROM os_missions WHERE workspace_id = ? AND status IN ('planning','running','awaiting_approval','paused') ORDER BY updated_at DESC LIMIT 20").all(workspaceId) as Array<{ id: string }>).map((row) => row.id);
}

/** Record progress inside a long worker cycle without inflating the cycle count. */
export function touchContinuousTest(workspaceId: string, now = Date.now()): void {
  const stamp = new Date(now).toISOString();
  getOsDb().prepare('UPDATE os_continuous_tests SET last_heartbeat_at = ?, updated_at = ? WHERE workspace_id = ?')
    .run(stamp, stamp, workspaceId);
}

/** Record one real worker heartbeat. The longest observed gap is evidence, not a claim of uptime. */
export function heartbeatContinuousTest(workspaceId: string, now = Date.now()): ContinuousTestRecord {
  const db = getOsDb();
  const stamp = new Date(now).toISOString();
  const current = db.prepare('SELECT * FROM os_continuous_tests WHERE workspace_id = ?').get(workspaceId) as Record<string, unknown> | undefined;
  if (!current) {
    db.prepare(`INSERT INTO os_continuous_tests (id, workspace_id, started_at, last_heartbeat_at, longest_gap_ms, cycles, status, notes, updated_at)
      VALUES (?, ?, ?, ?, 0, 1, 'running', ?, ?)`)
      .run(newId('run7'), workspaceId, stamp, stamp, 'Started by the durable worker; survives worker and container restarts.', stamp);
  } else {
    const previous = Date.parse(String(current['last_heartbeat_at']));
    const gap = Number.isFinite(previous) ? Math.max(0, now - previous) : 0;
    db.prepare(`UPDATE os_continuous_tests SET last_heartbeat_at = ?, longest_gap_ms = ?, cycles = cycles + 1,
      status = 'running', updated_at = ? WHERE workspace_id = ?`)
      .run(stamp, Math.max(gap, Number(current['longest_gap_ms'] ?? 0)), stamp, workspaceId);
  }
  return continuousTestStatus(workspaceId, now);
}

export function continuousTestStatus(workspaceId: string, now = Date.now(), intervalMs?: number): ContinuousTestRecord {
  const row = getOsDb().prepare('SELECT * FROM os_continuous_tests WHERE workspace_id = ?').get(workspaceId) as Record<string, unknown> | undefined;
  const expectedIntervalMs = normalizeWorkerIntervalMs(intervalMs ?? process.env['WORA_OS_WORKER_INTERVAL_MS']);
  if (!row) {
    return {
      id: null, startedAt: null, lastHeartbeatAt: null, longestGapMs: 0, durationMs: 0, cycles: 0,
      status: 'not_started', health: 'not_started', healthy: false, heartbeatAgeMs: null,
      expectedIntervalMs, staleAfterMs: expectedIntervalMs * 3,
      notes: 'The seven-day test begins on the first worker heartbeat.',
    };
  }
  const started = Date.parse(String(row['started_at']));
  const last = Date.parse(String(row['last_heartbeat_at']));
  const health = evaluateWorkerHealth({
    lastHeartbeatAt: row['last_heartbeat_at'] ? String(row['last_heartbeat_at']) : null,
    cycles: Number(row['cycles'] ?? 0),
    storedStatus: String(row['status'] ?? 'not_started'),
    now,
    intervalMs: expectedIntervalMs,
  });
  const status: ContinuousTestRecord['status'] = health.status === 'stale'
    ? 'stale'
    : health.status === 'stopped'
      ? 'stopped'
      : health.status === 'not_started'
        ? 'not_started'
        : 'running';
  return {
    id: String(row['id']), startedAt: String(row['started_at']), lastHeartbeatAt: String(row['last_heartbeat_at']),
    longestGapMs: Number(row['longest_gap_ms'] ?? 0), durationMs: Number.isFinite(started) && Number.isFinite(last) ? Math.max(0, last - started) : 0,
    cycles: Number(row['cycles'] ?? 0), status,
    health: health.status, healthy: health.healthy, heartbeatAgeMs: health.ageMs,
    expectedIntervalMs: health.intervalMs, staleAfterMs: health.staleAfterMs,
    notes: health.notes,
  };
}

export function operationsControl(workspaceId: string): OperationsControl {
  const state = getAutonomyState(workspaceId);
  if (state.enabled) return 'running';
  if (/stop/iu.test(state.reason)) return 'stopped';
  return 'paused';
}

export function operationsSnapshot(workspaceId: string): OperationsSnapshot {
  const db = getOsDb();
  const autonomy = getAutonomyState(workspaceId);
  const missionStatuses = counts('os_missions', workspaceId);
  const taskStatuses = counts('os_tasks', workspaceId);
  const discoveries = listDiscoveries(workspaceId, 10, 'proposed');
  const blockerRows = db.prepare(`SELECT action, subject, detail, created_at FROM os_audit
    WHERE workspace_id = ? AND (action LIKE '%.failed' OR action LIKE '%failure%' OR action LIKE 'voice.%blocked')
    ORDER BY created_at DESC LIMIT 10`).all(workspaceId) as Array<{ action: string; subject: string; detail: string; created_at: string }>;
  const generatedAt = nowIso();
  const budget = executionBudgetSnapshot(workspaceId);
  const researchState = getResearchLoopState(workspaceId);
  const researchLease = getResearchWorkspaceLease(workspaceId);
  const researchBacklog = listResearchBacklog(workspaceId, 200);
  const researchCycles = listResearchCycles(workspaceId, 5);
  const researchRuns = listResearchRuns(workspaceId, 5);
  const program = getAsiProgram(workspaceId);
  const nextCandidate = researchBacklog.find((item) => item.status === 'proposed' || item.status === 'ready') ?? null;
  const latestCycle = researchCycles[0] ?? null;
  const latestRun = researchRuns[0] ?? null;
  const blockerView = blockerRows.map((row) => ({ source: row.action, detail: `${row.subject}: ${row.detail}`.slice(0, 500), at: row.created_at }));
  if (budget.stopReason) blockerView.push({ source: 'execution-budget', detail: budget.stopReason, at: generatedAt });
  if (researchState.lastError) blockerView.push({ source: 'research-loop', detail: researchState.lastError.slice(0, 500), at: researchState.updatedAt });
  const dbPath = process.env['WORA_OS_DB'] ?? 'data/wora-os.db';
  return {
    schemaVersion: '1.0', generatedAt, workspaceId, control: operationsControl(workspaceId), autonomy,
    scheduler: {
      executor: 'opt-in-durable-worker', durableStore: dbPath !== ':memory:' && existsSync(dbPath),
      missionLeases: true, taskLeases: true, checkpoints: true,
      activeMissionLeases: listMissionLeases(workspaceId).length, activeTaskLeases: listTaskLeases(workspaceId).length,
      limits: getExecutionLimits(workspaceId), ticks: schedulerTickStatus(workspaceId), resources: resourceObservability(workspaceId),
    },
    queue: { missions: missionStatuses, tasks: taskStatuses, pendingObjectives: discoveries.length, activeMissionIds: activeMissionIds(workspaceId) },
    objectives: discoveries.map((item) => ({ id: item.id, objective: item.objective, score: item.score, status: item.status, sourceCount: item.sources.length })),
    recovery: recoveryReport(workspaceId),
    continuous: continuousTestStatus(workspaceId),
    research: {
      program: program ? { id: program.id, version: program.version, status: program.status } : null,
      state: {
        cycles: researchState.cycles, failures: researchState.failures, nextCycleAt: researchState.nextCycleAt,
        lastCycleAt: researchState.lastCycleAt, lastError: researchState.lastError,
      },
      activeLease: researchLease ? {
        cycleId: researchLease.cycleId, manifestId: researchLease.manifestId, fencing: researchLease.fencing,
        heartbeatAt: researchLease.heartbeatAt, expiresAt: researchLease.expiresAt,
      } : null,
      counts: {
        proposed: researchBacklog.filter((item) => item.status === 'proposed').length,
        ready: researchBacklog.filter((item) => item.status === 'ready').length,
        running: researchBacklog.filter((item) => item.status === 'running').length,
        completed: researchBacklog.filter((item) => item.status === 'completed').length,
        failed: researchBacklog.filter((item) => item.status === 'failed').length,
        blocked: researchBacklog.filter((item) => item.status === 'blocked').length,
        rejected: researchBacklog.filter((item) => item.status === 'rejected').length,
        runs: researchRuns.length,
        cycles: researchCycles.length,
      },
      latestCycle: latestCycle ? {
        id: latestCycle.id, status: latestCycle.status, reason: latestCycle.reason, error: latestCycle.error,
        manifestId: latestCycle.manifestId, runId: latestCycle.runId, startedAt: latestCycle.startedAt, completedAt: latestCycle.completedAt,
      } : null,
      latestRun: latestRun ? {
        id: latestRun.id, manifestId: latestRun.manifestId, status: latestRun.status, result: latestRun.result,
        durationMs: latestRun.durationMs, metricCount: latestRun.metrics.length, createdAt: latestRun.createdAt,
      } : null,
      nextCandidate: nextCandidate ? {
        id: nextCandidate.id, title: nextCandidate.title, question: nextCandidate.question,
        priority: nextCandidate.priority, suggestedKind: nextCandidate.suggestedKind, status: nextCandidate.status,
      } : null,
    },
    budget,
    persistence: {
      durableStore: dbPath !== ':memory:' && existsSync(dbPath),
      databasePath: dbPath,
      backupDirectoryExists: existsSync(process.env['WORA_BACKUP_DIR'] ?? 'backups'),
    },
    blockers: blockerView.slice(0, 20),
    limitations: [
      'The API does not run an unbounded in-process loop; the separate durable worker owns execution.',
      'Scheduler liveness comes from persisted worker ticks, not from the presence of a lease. Resource metrics are the latest worker tick unless the fallback is labeled.',
      'SQLite serializes writers and mission/task leases prevent duplicate execution; this is not a distributed queue.',
      'A seven-day claim is only valid after the recorded duration reaches seven days without a restart gap.',
      'Research counts are from the current workspace only; an empty count is not evidence that a capability works.',
    ],
  };
}

export function pauseOperations(workspaceId: string, actor: string, reason = 'paused by owner'): AutonomyState {
  const state = setAutonomyEnabled(workspaceId, false, actor, `paused: ${reason}`);
  const master = getActiveMasterMission(workspaceId);
  if (master) setMasterStatus(workspaceId, master.id, 'paused', actor, `paused with operations: ${reason}`);
  return state;
}

export function resumeOperations(workspaceId: string, actor: string, reason = 'resumed by owner'): AutonomyState {
  const state = setAutonomyEnabled(workspaceId, true, actor, `running: ${reason}`);
  const pausedMaster = listMasterMissions(workspaceId).find((master) => master.status === 'paused');
  if (pausedMaster) setMasterStatus(workspaceId, pausedMaster.id, 'active', actor, `resumed with operations: ${reason}`);
  return state;
}

/** Stop autonomy and cancel only missions it created; owner-created missions are untouched. */
export function stopOperations(workspaceId: string, actor: string, reason = 'stopped by owner'): { state: AutonomyState; cancelled: string[]; researchCycle: ResearchCycleCancellation } {
  const db = getOsDb();
  const rows = db.prepare("SELECT id FROM os_missions WHERE workspace_id = ? AND requested_by IN ('autonomy','mission-runtime') AND status IN ('planning','running','awaiting_approval','paused')").all(workspaceId) as Array<{ id: string }>;
  const cancelled = rows.map((row) => row.id).filter((id) => cancelMission(workspaceId, id, actor));
  const state = setAutonomyEnabled(workspaceId, false, actor, `stopped: ${reason}; cancelled ${cancelled.length} autonomous mission(s)`);
  const master = getActiveMasterMission(workspaceId);
  if (master) setMasterStatus(workspaceId, master.id, 'paused', actor, `stopped with operations: ${reason}`);
  const researchCycle = cancelResearchCycle({ workspaceId, actor, reason: `stopped: ${reason}` });
  audit(db, { workspaceId, actor, action: 'operations.stop', subject: workspaceId, detail: { reason, cancelled, researchCycle } });
  return { state, cancelled, researchCycle };
}

export async function tickOperations(workspaceId: string, actor: string, force = false) {
  return autonomyTick({ workspaceId, actor, force });
}

export function claimOperationsObjective(workspaceId: string): { id: string; objective: string } | null {
  const row = getOsDb().prepare("SELECT id, objective FROM os_discoveries WHERE workspace_id = ? AND status = 'proposed' ORDER BY score DESC, created_at ASC LIMIT 1").get(workspaceId) as { id: string; objective: string } | undefined;
  return row ?? null;
}

export function operationsAuditSummary(workspaceId: string): Array<Record<string, unknown>> {
  return getOsDb().prepare('SELECT action, subject, detail, created_at FROM os_audit WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 20').all(workspaceId) as Array<Record<string, unknown>>;
}

export function parseOperationsDetail(value: unknown): Record<string, unknown> {
  return parseJson<Record<string, unknown>>(String(value ?? '{}'), {});
}
