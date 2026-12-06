/**
 * WORA Personal — direct scheduler liveness and resource evidence.
 *
 * A lease proves ownership, not that the scheduler is alive. Every worker tick
 * records its own start/completion, outcome and resource sample. A lease can
 * therefore remain in the database after a worker dies without being reported
 * as scheduler health.
 */
import { statfsSync, statSync } from 'node:fs';
import path from 'node:path';
import { getOsDb, newId, nowIso } from './db.js';
import { executionBudgetSnapshot } from './execution-budget.js';
import { normalizeWorkerIntervalMs, WORKER_STALE_INTERVAL_MULTIPLIER } from './worker-health.js';

export type SchedulerLiveness = 'not_started' | 'alive' | 'executing' | 'stale';

export interface UnavailableMeasurement {
  field: string;
  reason: string;
}

export interface ResourceSnapshot {
  capturedAt: string;
  cpuUserMs: number | null;
  cpuSystemMs: number | null;
  uptimeMs: number | null;
  rssBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
  constrainedMemoryBytes: number | null;
  diskTotalBytes: number | null;
  diskFreeBytes: number | null;
  diskUsedBytes: number | null;
  dbBytes: number | null;
  researchActiveCycles: number | null;
  researchActiveRuns: number | null;
  researchRuntimeMinutesToday: number | null;
  aiRequestsToday: number | null;
  aiTokensToday: number | null;
  aiCostUsdToday: number | null;
  unavailable: UnavailableMeasurement[];
}

export interface SchedulerTickWork {
  attempted?: string[];
  completed?: string[];
  failed?: string[];
  skipped?: string[];
  budgetStopped?: string[];
  resourceStopped?: string[];
  autonomyActed?: boolean;
  briefingActed?: boolean;
  approvalAttentionActed?: boolean;
  experimentActed?: boolean;
  asiExperimentActed?: boolean;
  researchActed?: boolean;
  missionRuntimeActed?: boolean;
  missionRuntimeReason?: string | null;
  researchCycleId?: string | null;
  researchRunId?: string | null;
  researchStatus?: string | null;
  researchResult?: string | null;
  generalizationSeeded?: string | null;
  continualSeeded?: string | null;
  crossDomainSeeded?: string | null;
  causalSeeded?: string | null;
  causalLatentSeeded?: string | null;
  causalNonStationarySeeded?: string | null;
  causalFeedbackSeeded?: string | null;
  causalRepresentationSeeded?: string | null;
  causalLagOrderSeeded?: string | null;
  selfImprovementActed?: boolean;
  selfImprovementCandidate?: string | null;
  selfImprovementStatus?: string | null;
  researchJobId?: string | null;
  selfImprovementNext?: string | null;
  resourceHeld?: string[];
}

export interface SchedulerTickRecord {
  id: string;
  workspaceId: string;
  schedulerId: string;
  workerBootId: string;
  pid: number;
  startedAt: string;
  completedAt: string | null;
  status: 'running' | 'completed' | 'failed';
  outcome: string;
  attempted: number;
  completed: number;
  failed: number;
  skipped: number;
  budgetStopped: number;
  resourceStopped: number;
  researchActed: boolean;
  autonomyActed: boolean;
  briefingActed: boolean;
  experimentActed: boolean;
  asiExperimentActed: boolean;
  error: string;
  durationMs: number | null;
  resource: ResourceSnapshot;
}

export interface SchedulerTickStatus {
  schemaVersion: '1.0';
  generatedAt: string;
  workspaceId: string;
  configured: boolean;
  liveness: SchedulerLiveness;
  intervalMs: number;
  staleAfterMs: number;
  latest: SchedulerTickRecord | null;
  latestStartedAt: string | null;
  latestCompletedAt: string | null;
  latestAgeMs: number | null;
  currentGapMs: number | null;
  longestGapMs: number;
  restartCount: number;
  completedTicks: number;
  failedTicks: number;
  runningTicks: number;
  recentTicks: Array<Pick<SchedulerTickRecord, 'id' | 'startedAt' | 'completedAt' | 'status' | 'outcome' | 'attempted' | 'completed' | 'failed' | 'researchActed' | 'resourceStopped'>>;
  notes: string[];
}

export interface ResourceTrend {
  windowStart: string;
  windowEnd: string;
  sampleCount: number;
  elapsedMs: number;
  cpuMsDelta: number | null;
  cpuPercent: number | null;
  rssBytesStart: number | null;
  rssBytesEnd: number | null;
  rssGrowthBytes: number | null;
  diskUsedBytesStart: number | null;
  diskUsedBytesEnd: number | null;
  diskGrowthBytes: number | null;
  dbBytesStart: number | null;
  dbBytesEnd: number | null;
  dbGrowthBytes: number | null;
}

export interface ResourceObservability {
  schemaVersion: '1.0';
  generatedAt: string;
  workspaceId: string;
  source: 'latest-scheduler-tick' | 'api-process-fallback';
  liveness: SchedulerLiveness;
  worker: ResourceSnapshot | null;
  apiProcess: ResourceSnapshot;
  latestTick: SchedulerTickRecord | null;
  trend: ResourceTrend | null;
  pressure: { blocked: boolean; reasons: string[]; thresholds: { minFreeDiskMb: number; maxRssMb: number | null } };
  restartCount: number;
  unavailable: UnavailableMeasurement[];
}

let bootSequence = 0;

export function newWorkerBootId(now = Date.now()): string {
  bootSequence += 1;
  return `${process.pid}:${now}:${bootSequence}`;
}

function numberEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function fileBytes(file: string): number {
  try { return statSync(file).size; } catch { return 0; }
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function resourceSnapshot(workspaceId: string, now = Date.now()): ResourceSnapshot {
  const unavailable: UnavailableMeasurement[] = [];
  const db = getOsDb();
  let cpuUserMs: number | null = null;
  let cpuSystemMs: number | null = null;
  let uptimeMs: number | null = null;
  let rssBytes: number | null = null;
  let heapUsedBytes: number | null = null;
  let heapTotalBytes: number | null = null;
  let externalBytes: number | null = null;
  try {
    const cpu = process.cpuUsage();
    cpuUserMs = Math.round(cpu.user / 1000);
    cpuSystemMs = Math.round(cpu.system / 1000);
    uptimeMs = Math.round(process.uptime() * 1000);
    const memory = process.memoryUsage();
    rssBytes = memory.rss;
    heapUsedBytes = memory.heapUsed;
    heapTotalBytes = memory.heapTotal;
    externalBytes = memory.external;
  } catch (error) {
    unavailable.push({ field: 'process', reason: `process metrics unavailable: ${error instanceof Error ? error.message : String(error)}` });
  }
  let constrainedMemoryBytes: number | null = null;
  try {
    const constrained = (process as unknown as { constrainedMemory?: () => number }).constrainedMemory?.();
    if (Number.isFinite(constrained) && Number(constrained) > 0) constrainedMemoryBytes = Number(constrained);
    else unavailable.push({ field: 'constrainedMemoryBytes', reason: 'the runtime reports no constrained memory limit' });
  } catch (error) {
    unavailable.push({ field: 'constrainedMemoryBytes', reason: `constrained memory unavailable: ${error instanceof Error ? error.message : String(error)}` });
  }

  let diskTotalBytes: number | null = null;
  let diskFreeBytes: number | null = null;
  let diskUsedBytes: number | null = null;
  const dbPath = process.env['WORA_OS_DB'] ?? 'data/wora-os.db';
  const diskPath = process.env['WORA_RESOURCE_DISK_PATH']
    ?? (dbPath !== ':memory:' ? path.dirname(path.resolve(dbPath)) : path.resolve(process.env['WORA_WORKSPACE'] ?? process.cwd()));
  try {
    const stats = statfsSync(diskPath);
    const blockSize = Number(stats.bsize);
    const blocks = Number(stats.blocks);
    const freeBlocks = Number(stats.bavail);
    diskTotalBytes = Math.round(blockSize * blocks);
    diskFreeBytes = Math.round(blockSize * freeBlocks);
    diskUsedBytes = Math.max(0, diskTotalBytes - Math.round(blockSize * Number(stats.bfree)));
  } catch (error) {
    unavailable.push({ field: 'disk', reason: `statfs failed for ${diskPath}: ${error instanceof Error ? error.message : String(error)}` });
  }

  let dbBytes: number | null = null;
  if (dbPath === ':memory:') {
    unavailable.push({ field: 'dbBytes', reason: 'the database is in-memory; there is no file size' });
  } else {
    dbBytes = fileBytes(dbPath) + fileBytes(`${dbPath}-wal`) + fileBytes(`${dbPath}-shm`);
  }

  let researchActiveCycles: number | null = null;
  let researchActiveRuns: number | null = null;
  let researchRuntimeMinutesToday: number | null = null;
  try {
    researchActiveCycles = Number((db.prepare("SELECT COUNT(*) AS n FROM os_research_cycles WHERE workspace_id = ? AND status = 'started'").get(workspaceId) as { n?: number } | undefined)?.n ?? 0);
    researchActiveRuns = Number((db.prepare("SELECT COUNT(*) AS n FROM os_research_run_leases WHERE workspace_id = ? AND status = 'running' AND expires_at > ?").get(workspaceId, now) as { n?: number } | undefined)?.n ?? 0);
    researchRuntimeMinutesToday = executionBudgetSnapshot(workspaceId, { nowMs: now }).usage.researchRuntimeMinutesToday;
  } catch (error) {
    unavailable.push({ field: 'research', reason: `research counters unavailable: ${error instanceof Error ? error.message : String(error)}` });
  }

  let aiRequestsToday: number | null = null;
  let aiTokensToday: number | null = null;
  let aiCostUsdToday: number | null = null;
  try {
    const start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);
    const row = db.prepare(`SELECT COUNT(*) AS calls,
        COALESCE(SUM(input_tokens_est + output_tokens_est), 0) AS tokens,
        COALESCE(SUM(cost_usd), 0) AS cost
      FROM os_ai_usage WHERE workspace_id = ? AND created_at >= ?`).get(workspaceId, start.toISOString()) as
      { calls?: number; tokens?: number; cost?: number } | undefined;
    aiRequestsToday = Number(row?.calls ?? 0);
    aiTokensToday = Number(row?.tokens ?? 0);
    aiCostUsdToday = Number(Number(row?.cost ?? 0).toFixed(6));
  } catch (error) {
    unavailable.push({ field: 'aiUsage', reason: `AI usage ledger unavailable: ${error instanceof Error ? error.message : String(error)}` });
  }

  return {
    capturedAt: iso(now), cpuUserMs, cpuSystemMs, uptimeMs, rssBytes, heapUsedBytes, heapTotalBytes, externalBytes,
    constrainedMemoryBytes, diskTotalBytes, diskFreeBytes, diskUsedBytes, dbBytes,
    researchActiveCycles, researchActiveRuns, researchRuntimeMinutesToday,
    aiRequestsToday, aiTokensToday, aiCostUsdToday, unavailable,
  };
}

export function pressureFromSnapshot(snapshot: ResourceSnapshot): { blocked: boolean; reasons: string[]; thresholds: { minFreeDiskMb: number; maxRssMb: number | null } } {
  const minFreeDiskMb = numberEnv('WORA_RESOURCE_MIN_FREE_DISK_MB', 256);
  const configuredMaxRssMb = numberEnv('WORA_RESOURCE_MAX_RSS_MB', 0);
  const maxRssMb = configuredMaxRssMb > 0
    ? configuredMaxRssMb
    : snapshot.constrainedMemoryBytes
      ? Math.max(1, Math.floor((snapshot.constrainedMemoryBytes / (1024 * 1024)) * 0.9))
      : null;
  const reasons: string[] = [];
  if (snapshot.diskFreeBytes !== null && snapshot.diskFreeBytes < minFreeDiskMb * 1024 * 1024) {
    reasons.push(`free disk ${Math.round(snapshot.diskFreeBytes / (1024 * 1024))}MB is below the ${minFreeDiskMb}MB floor`);
  }
  if (snapshot.rssBytes !== null && maxRssMb !== null && snapshot.rssBytes > maxRssMb * 1024 * 1024) {
    reasons.push(`resident memory ${Math.round(snapshot.rssBytes / (1024 * 1024))}MB exceeds the ${maxRssMb}MB ceiling`);
  }
  return { blocked: reasons.length > 0, reasons, thresholds: { minFreeDiskMb, maxRssMb } };
}

export function resourcePressure(workspaceId: string, now = Date.now()): { blocked: boolean; reasons: string[]; thresholds: { minFreeDiskMb: number; maxRssMb: number | null }; snapshot: ResourceSnapshot } {
  const snapshot = resourceSnapshot(workspaceId, now);
  return { ...pressureFromSnapshot(snapshot), snapshot };
}

function rowResource(row: Record<string, unknown>): ResourceSnapshot {
  let unavailable: UnavailableMeasurement[] = [];
  try {
    const parsed = JSON.parse(String(row['unavailable_json'] ?? '[]')) as unknown;
    if (Array.isArray(parsed)) unavailable = parsed.filter((entry): entry is UnavailableMeasurement => Boolean(entry) && typeof entry === 'object');
  } catch { unavailable = [{ field: 'unavailable_json', reason: 'stored resource limitations are not valid JSON' }]; }
  const nullable = (key: string): number | null => row[key] == null ? null : Number(row[key]);
  return {
    capturedAt: String(row['started_at']), cpuUserMs: nullable('cpu_user_ms'), cpuSystemMs: nullable('cpu_system_ms'),
    uptimeMs: nullable('uptime_ms'), rssBytes: nullable('rss_bytes'), heapUsedBytes: nullable('heap_used_bytes'),
    heapTotalBytes: nullable('heap_total_bytes'), externalBytes: nullable('external_bytes'),
    constrainedMemoryBytes: nullable('constrained_memory_bytes'), diskTotalBytes: nullable('disk_total_bytes'),
    diskFreeBytes: nullable('disk_free_bytes'), diskUsedBytes: nullable('disk_used_bytes'), dbBytes: nullable('db_bytes'),
    researchActiveCycles: nullable('research_active_cycles'), researchActiveRuns: nullable('research_active_runs'),
    researchRuntimeMinutesToday: nullable('research_runtime_minutes_today'), aiRequestsToday: nullable('ai_requests_today'),
    aiTokensToday: nullable('ai_tokens_today'), aiCostUsdToday: nullable('ai_cost_usd_today'), unavailable,
  };
}

function rowRecord(row: Record<string, unknown>): SchedulerTickRecord {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), schedulerId: String(row['scheduler_id']),
    workerBootId: String(row['worker_boot_id']), pid: Number(row['pid']), startedAt: String(row['started_at']),
    completedAt: row['completed_at'] == null ? null : String(row['completed_at']), status: String(row['status']) as SchedulerTickRecord['status'],
    outcome: String(row['outcome'] ?? ''), attempted: Number(row['attempted'] ?? 0), completed: Number(row['completed'] ?? 0),
    failed: Number(row['failed'] ?? 0), skipped: Number(row['skipped'] ?? 0), budgetStopped: Number(row['budget_stopped'] ?? 0),
    resourceStopped: Number(row['resource_stopped'] ?? 0), researchActed: Number(row['research_acted'] ?? 0) > 0,
    autonomyActed: Number(row['autonomy_acted'] ?? 0) > 0, briefingActed: Number(row['briefing_acted'] ?? 0) > 0,
    experimentActed: Number(row['experiment_acted'] ?? 0) > 0, asiExperimentActed: Number(row['asi_experiment_acted'] ?? 0) > 0,
    error: String(row['error'] ?? ''), durationMs: row['duration_ms'] == null ? null : Number(row['duration_ms']), resource: rowResource(row),
  };
}

function didWork(record: SchedulerTickRecord): boolean {
  return record.attempted > 0 || record.researchActed || record.autonomyActed || record.briefingActed
    || record.experimentActed || record.asiExperimentActed;
}

export function beginSchedulerTick(input: { workspaceId: string; schedulerId?: string; workerBootId?: string; nowMs?: number; pid?: number }): { tickId: string; startedAt: string; resource: ResourceSnapshot } {
  const now = input.nowMs ?? Date.now();
  const tickId = newId('stk');
  const startedAt = iso(now);
  const resource = resourceSnapshot(input.workspaceId, now);
  const schedulerId = input.schedulerId ?? 'durable-worker';
  const workerBootId = input.workerBootId ?? newWorkerBootId(now);
  getOsDb().prepare(`INSERT INTO os_scheduler_ticks
    (id, workspace_id, scheduler_id, worker_boot_id, pid, started_at, status, outcome, uptime_ms, cpu_user_ms, cpu_system_ms,
     rss_bytes, heap_used_bytes, heap_total_bytes, external_bytes, constrained_memory_bytes, disk_total_bytes, disk_free_bytes,
     disk_used_bytes, db_bytes, research_active_cycles, research_active_runs, research_runtime_minutes_today,
     ai_requests_today, ai_tokens_today, ai_cost_usd_today, unavailable_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'running', 'started', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(tickId, input.workspaceId, schedulerId, workerBootId, input.pid ?? process.pid, startedAt,
      resource.uptimeMs, resource.cpuUserMs, resource.cpuSystemMs, resource.rssBytes, resource.heapUsedBytes,
      resource.heapTotalBytes, resource.externalBytes, resource.constrainedMemoryBytes, resource.diskTotalBytes,
      resource.diskFreeBytes, resource.diskUsedBytes, resource.dbBytes, resource.researchActiveCycles,
      resource.researchActiveRuns, resource.researchRuntimeMinutesToday, resource.aiRequestsToday, resource.aiTokensToday,
      resource.aiCostUsdToday, JSON.stringify(resource.unavailable), startedAt, startedAt);
  return { tickId, startedAt, resource };
}

function summarizeWork(work: SchedulerTickWork, status: 'completed' | 'failed', error: string): string {
  const parts = [
    `status=${status}`,
    `attempted=${work.attempted?.length ?? 0}`,
    `completed=${work.completed?.length ?? 0}`,
    `failed=${work.failed?.length ?? 0}`,
    `budgetStopped=${work.budgetStopped?.length ?? 0}`,
    `resourceStopped=${work.resourceStopped?.length ?? 0}`,
    `research=${work.researchActed ? 'acted' : 'idle'}`,
    `autonomy=${work.autonomyActed ? 'acted' : 'idle'}`,
    `briefing=${work.briefingActed ? 'acted' : 'idle'}`,
    `experiment=${work.experimentActed ? 'acted' : 'idle'}`,
    `asiExperiment=${work.asiExperimentActed ? 'acted' : 'idle'}`,
    `selfImprovement=${work.selfImprovementActed ? `${work.selfImprovementCandidate ?? 'candidate'}:${work.selfImprovementStatus ?? 'queued'}` : 'idle'}`,
    `researchJob=${work.researchJobId ?? 'none'}`,
  ];
  if (work.missionRuntimeReason) parts.push(`runtime=${work.missionRuntimeReason.slice(0, 300)}`);
  if (work.researchCycleId) parts.push(`cycle=${work.researchCycleId}`);
  if (work.researchRunId) parts.push(`run=${work.researchRunId}`);
  if (work.resourceHeld?.length) parts.push(`resourceHeld=${work.resourceHeld.join(';').slice(0, 300)}`);
  if (error) parts.push(`error=${error.slice(0, 500)}`);
  return parts.join(' ');
}

export function finishSchedulerTick(input: { tickId: string; workspaceId: string; status: 'completed' | 'failed'; work?: SchedulerTickWork; error?: string; nowMs?: number }): SchedulerTickRecord | null {
  const now = input.nowMs ?? Date.now();
  const row = getOsDb().prepare('SELECT started_at FROM os_scheduler_ticks WHERE id = ? AND workspace_id = ?').get(input.tickId, input.workspaceId) as { started_at?: string } | undefined;
  if (!row?.started_at) return null;
  const work = input.work ?? {};
  const error = (input.error ?? '').slice(0, 2000);
  const completedAt = iso(now);
  const durationMs = Math.max(0, now - Date.parse(row.started_at));
  const resource = resourceSnapshot(input.workspaceId, now);
  getOsDb().prepare(`UPDATE os_scheduler_ticks SET completed_at = ?, status = ?, outcome = ?, attempted = ?, completed = ?,
      failed = ?, skipped = ?, budget_stopped = ?, resource_stopped = ?, research_acted = ?, autonomy_acted = ?,
      briefing_acted = ?, experiment_acted = ?, asi_experiment_acted = ?, error = ?, duration_ms = ?, uptime_ms = ?,
      cpu_user_ms = ?, cpu_system_ms = ?, rss_bytes = ?, heap_used_bytes = ?, heap_total_bytes = ?, external_bytes = ?,
      constrained_memory_bytes = ?, disk_total_bytes = ?, disk_free_bytes = ?, disk_used_bytes = ?, db_bytes = ?,
      research_active_cycles = ?, research_active_runs = ?, research_runtime_minutes_today = ?, ai_requests_today = ?,
      ai_tokens_today = ?, ai_cost_usd_today = ?, unavailable_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`)
    .run(completedAt, input.status, summarizeWork(work, input.status, error), work.attempted?.length ?? 0, work.completed?.length ?? 0,
      work.failed?.length ?? 0, work.skipped?.length ?? 0, work.budgetStopped?.length ?? 0, work.resourceStopped?.length ?? 0,
      work.researchActed ? 1 : 0, work.autonomyActed ? 1 : 0, work.briefingActed ? 1 : 0, work.experimentActed ? 1 : 0,
      work.asiExperimentActed ? 1 : 0, error, durationMs, resource.uptimeMs, resource.cpuUserMs, resource.cpuSystemMs,
      resource.rssBytes, resource.heapUsedBytes, resource.heapTotalBytes, resource.externalBytes, resource.constrainedMemoryBytes,
      resource.diskTotalBytes, resource.diskFreeBytes, resource.diskUsedBytes, resource.dbBytes, resource.researchActiveCycles,
      resource.researchActiveRuns, resource.researchRuntimeMinutesToday, resource.aiRequestsToday, resource.aiTokensToday,
      resource.aiCostUsdToday, JSON.stringify(resource.unavailable), completedAt, input.tickId, input.workspaceId);
  const updated = getOsDb().prepare('SELECT * FROM os_scheduler_ticks WHERE id = ?').get(input.tickId) as Record<string, unknown> | undefined;
  return updated ? rowRecord(updated) : null;
}

export function schedulerTickStatus(workspaceId: string, now = Date.now(), intervalMs?: number): SchedulerTickStatus {
  const db = getOsDb();
  const interval = normalizeWorkerIntervalMs(intervalMs ?? process.env['WORA_OS_WORKER_INTERVAL_MS']);
  const staleAfterMs = interval * WORKER_STALE_INTERVAL_MULTIPLIER;
  const rows = db.prepare('SELECT * FROM os_scheduler_ticks WHERE workspace_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 500').all(workspaceId) as Array<Record<string, unknown>>;
  const records = rows.map(rowRecord);
  const latest = records[0] ?? null;
  const persistedConfig = Number((db.prepare("SELECT COUNT(*) AS n FROM os_settings WHERE workspace_id = ? AND key = 'execution_limits'").get(workspaceId) as { n?: number } | undefined)?.n ?? 0) > 0;
  const heartbeat = Number((db.prepare('SELECT COUNT(*) AS n FROM os_continuous_tests WHERE workspace_id = ?').get(workspaceId) as { n?: number } | undefined)?.n ?? 0) > 0;
  const configured = records.length > 0 || persistedConfig || heartbeat;
  const latestReferenceMs = latest
    ? Date.parse(latest.completedAt ?? latest.startedAt)
    : null;
  const latestAgeMs = latestReferenceMs === null ? null : Math.max(0, now - latestReferenceMs);
  const currentGapMs = latest ? Math.max(0, now - Date.parse(latest.startedAt)) : null;
  const liveness: SchedulerLiveness = !latest
    ? 'not_started'
    : latestAgeMs !== null && latestAgeMs > staleAfterMs
      ? 'stale'
      : latest.status === 'running'
        ? 'alive'
        : latest.status === 'completed' && didWork(latest)
          ? 'executing'
          : 'alive';
  const ordered = [...records].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  let longestGapMs = 0;
  for (let index = 1; index < ordered.length; index += 1) {
    longestGapMs = Math.max(longestGapMs, Date.parse(ordered[index]!.startedAt) - Date.parse(ordered[index - 1]!.startedAt));
  }
  if (latest) longestGapMs = Math.max(longestGapMs, Math.max(0, now - Date.parse(latest.startedAt)));
  const notes: string[] = [];
  if (!latest) notes.push('No scheduler tick has been recorded. A lease is not proof of scheduler health.');
  else if (liveness === 'stale') notes.push(`The latest scheduler tick started ${latestAgeMs}ms ago; stale after ${staleAfterMs}ms.`);
  else if (liveness === 'alive') notes.push('The scheduler is alive but the latest tick has not completed identifiable work.');
  else notes.push('The latest completed scheduler tick performed identifiable work.');
  if (latest?.status === 'failed') notes.push(`The latest scheduler tick failed: ${latest.error || 'no error recorded'}`);
  if (latest?.resource.unavailable.length) notes.push(`Unavailable measurements: ${latest.resource.unavailable.map((entry) => entry.field).join(', ')}`);
  return {
    schemaVersion: '1.0', generatedAt: iso(now), workspaceId, configured, liveness, intervalMs: interval, staleAfterMs,
    latest, latestStartedAt: latest?.startedAt ?? null, latestCompletedAt: latest?.completedAt ?? null, latestAgeMs,
    currentGapMs, longestGapMs, restartCount: new Set(records.map((record) => record.workerBootId)).size,
    completedTicks: records.filter((record) => record.status === 'completed').length,
    failedTicks: records.filter((record) => record.status === 'failed').length,
    runningTicks: records.filter((record) => record.status === 'running').length,
    recentTicks: records.slice(0, 20).map((record) => ({
      id: record.id, startedAt: record.startedAt, completedAt: record.completedAt, status: record.status, outcome: record.outcome,
      attempted: record.attempted, completed: record.completed, failed: record.failed, researchActed: record.researchActed,
      resourceStopped: record.resourceStopped,
    })),
    notes,
  };
}

function trendFromRows(rows: SchedulerTickRecord[], now: number, windowMs: number): ResourceTrend | null {
  const start = now - windowMs;
  const samples = rows
    .filter((record) => Date.parse(record.startedAt) >= start && record.resource.cpuUserMs !== null && record.resource.cpuSystemMs !== null)
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  if (samples.length < 2) return null;
  const first = samples[0]!;
  const last = samples.at(-1)!;
  const elapsedMs = Math.max(1, Date.parse(last.startedAt) - Date.parse(first.startedAt));
  const firstCpu = Number(first.resource.cpuUserMs) + Number(first.resource.cpuSystemMs);
  const lastCpu = Number(last.resource.cpuUserMs) + Number(last.resource.cpuSystemMs);
  const cpuMsDelta = Math.max(0, lastCpu - firstCpu);
  const delta = (end: number | null, begin: number | null): number | null => end === null || begin === null ? null : end - begin;
  return {
    windowStart: first.startedAt, windowEnd: last.startedAt, sampleCount: samples.length, elapsedMs, cpuMsDelta,
    cpuPercent: Number(((cpuMsDelta / elapsedMs) * 100).toFixed(2)),
    rssBytesStart: first.resource.rssBytes, rssBytesEnd: last.resource.rssBytes,
    rssGrowthBytes: delta(last.resource.rssBytes, first.resource.rssBytes),
    diskUsedBytesStart: first.resource.diskUsedBytes, diskUsedBytesEnd: last.resource.diskUsedBytes,
    diskGrowthBytes: delta(last.resource.diskUsedBytes, first.resource.diskUsedBytes),
    dbBytesStart: first.resource.dbBytes, dbBytesEnd: last.resource.dbBytes,
    dbGrowthBytes: delta(last.resource.dbBytes, first.resource.dbBytes),
  };
}

export function resourceObservability(workspaceId: string, now = Date.now(), windowMs = 86_400_000): ResourceObservability {
  const status = schedulerTickStatus(workspaceId, now);
  const rows = getOsDb().prepare('SELECT * FROM os_scheduler_ticks WHERE workspace_id = ? AND started_at >= ? ORDER BY started_at ASC LIMIT 2000')
    .all(workspaceId, iso(now - windowMs)) as Array<Record<string, unknown>>;
  const records = rows.map(rowRecord);
  const latest = status.latest;
  const apiProcess = resourceSnapshot(workspaceId, now);
  const worker = latest?.resource ?? null;
  const pressureSource = worker ?? apiProcess;
  const pressure = pressureFromSnapshot(pressureSource);
  const unavailable = [...(worker?.unavailable ?? apiProcess.unavailable)];
  if (!latest) unavailable.push({ field: 'workerResources', reason: 'no scheduler tick has recorded worker resource metrics; showing the API process instead' });
  if (records.length < 2) unavailable.push({ field: 'resourceTrend', reason: 'at least two scheduler ticks are required for a trend' });
  return {
    schemaVersion: '1.0', generatedAt: iso(now), workspaceId,
    source: latest ? 'latest-scheduler-tick' : 'api-process-fallback',
    liveness: status.liveness,
    worker, apiProcess, latestTick: latest, trend: trendFromRows(records, now, windowMs), pressure,
    restartCount: status.restartCount, unavailable,
  };
}
