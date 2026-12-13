/**
 * WORA Personal — persistent autonomous research discovery loop.
 *
 * The loop derives research questions from stored gaps and experiment outcomes,
 * promotes one candidate at a time into a validated manifest, executes a real
 * bounded kernel, stores evidence and advances the roadmap. It never treats a
 * refuted or inconclusive result as supporting evidence, and it never performs
 * a financial commitment.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { getAsiProgram, refreshAsiRoadmap, generateAsiReport, LANGUAGE_WORKSTREAM_TITLE } from './asi-program.js';
import { listAsiExperimentRuns } from './asi-experiments.js';
import { listKnowledge, recordKnowledge } from './knowledge.js';
import { getAutonomyState, listDiscoveries } from './autonomy.js';
import { executionBudgetSnapshot } from './execution-budget.js';
import { resourcePressure } from './scheduler-ticks.js';
import { DECISION_QUALITY_CASES, runDecisionQualityBenchmark } from './decision-quality.js';
import { runTool } from './tools.js';
import { verifyIndependently } from './independent-verification.js';
import { assessToolResult } from './result-semantics.js';
import { LANGUAGE_TASKS, LANGUAGE_CANDIDATE_DESIGNS, LANGUAGE_PRIOR_ART, runLanguageBenchmark, languageBenchmarkDigest } from './language-discovery.js';
import { redactSecrets } from './secrets.js';
import { getResearchKernel, listResearchKernels, registerResearchKernel, metric as researchMetric } from './research-kernel-registry.js';
import { EXTENSION_MANIFEST_CASES, runExtensionManifestExperiment } from './extension-manifest-experiment.js';

export const RESEARCH_LOOP_SCHEMA_VERSION = '1.0';
export type BacklogStatus = 'proposed' | 'ready' | 'running' | 'completed' | 'failed' | 'blocked' | 'rejected';
export type BacklogOutcome = 'pending' | 'supported' | 'refuted' | 'inconclusive' | 'failed';
/** A registered kernel kind. The registry is the source of truth, not this type. */
export type ResearchKind = string;
export type ManifestStatus = 'draft' | 'validated' | 'running' | 'completed' | 'failed' | 'rejected';
export type ResearchRunStatus = 'completed' | 'failed';
export type ResearchResult = 'supported' | 'refuted' | 'inconclusive';

export interface ResearchBacklogItem {
  id: string;
  workspaceId: string;
  fingerprint: string;
  title: string;
  question: string;
  provenance: string;
  sourceKind: string;
  suggestedKind: ResearchKind;
  expectedInformationGain: number;
  feasibility: number;
  relevance: number;
  costTier: 'free-local' | 'existing-cloud' | 'paid-compute';
  priority: number;
  dependencies: string[];
  successCriteria: string[];
  failureCriteria: string[];
  status: BacklogStatus;
  outcome: BacklogOutcome;
  attempts: number;
  lastError: string;
  leaseOwner: string;
  leaseFencing: number;
  leaseExpiresAt: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchManifest {
  id: string;
  workspaceId: string;
  backlogId: string;
  fingerprint: string;
  schemaVersion: string;
  kind: ResearchKind;
  title: string;
  question: string;
  hypothesis: string;
  baseline: string;
  treatment: string;
  ablation: string;
  holdout: string;
  holdoutCases: string[];
  devCases: string[];
  costTier: 'free-local' | 'existing-cloud' | 'paid-compute';
  metrics: string[];
  seed: number;
  stoppingCriteria: string[];
  reproducibility: Record<string, unknown>;
  status: ManifestStatus;
  validationErrors: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ResearchMetric {
  name: string;
  baseline: number | null;
  treatment: number | null;
  delta: number | null;
  passed: boolean;
}

export interface ResearchRun {
  id: string;
  workspaceId: string;
  manifestId: string;
  runKey: string;
  status: ResearchRunStatus;
  result: ResearchResult;
  metrics: ResearchMetric[];
  evidence: Record<string, unknown>;
  limitations: string[];
  durationMs: number;
  createdAt: string;
}

export interface ResearchWorkspaceLease {
  workspaceId: string;
  ownerToken: string;
  fencing: number;
  cycleId: string | null;
  manifestId: string | null;
  acquiredAt: number;
  heartbeatAt: number;
  expiresAt: number;
}

export interface ResearchRunLease {
  workspaceId: string;
  manifestId: string;
  runKey: string;
  ownerToken: string;
  fencing: number;
  status: 'running' | 'completed' | 'failed';
  attempt: number;
  heartbeatAt: number;
  expiresAt: number;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

export class ResearchLeaseConflict extends Error {
  readonly code = 'research_lease_conflict';
  constructor(message: string) {
    super(message);
    this.name = 'ResearchLeaseConflict';
  }
}

export interface ResearchLoopState {
  workspaceId: string;
  cycles: number;
  failures: number;
  backoffMs: number;
  nextCycleAt: string | null;
  lastCycleAt: string | null;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchCycle {
  id: string;
  workspaceId: string;
  backlogId: string | null;
  manifestId: string | null;
  runId: string | null;
  status: 'started' | 'completed' | 'failed' | 'skipped';
  reason: string;
  error: string;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
}

const COST_PENALTY = { 'free-local': 0, 'existing-cloud': 0.12, 'paid-compute': 0.45 } as const;
const DEFAULT_COOLDOWN_MS = 5 * 60_000;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const MAX_ATTEMPTS = 3;
const DEFAULT_LEASE_TTL_MS = 60_000;
const MIN_LEASE_TTL_MS = 1_000;
const MAX_LEASE_TTL_MS = 15 * 60_000;

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clamp = (value: number): number => Math.max(0, Math.min(1, Math.round(value * 1000) / 1000));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rowToBacklog(row: Record<string, unknown>): ResearchBacklogItem {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), fingerprint: String(row['fingerprint']),
    title: String(row['title']), question: String(row['question']), provenance: String(row['provenance']),
    sourceKind: String(row['source_kind']), suggestedKind: String(row['suggested_kind']) as ResearchKind,
    expectedInformationGain: Number(row['expected_information_gain']), feasibility: Number(row['feasibility']),
    relevance: Number(row['relevance']), costTier: String(row['cost_tier']) as ResearchBacklogItem['costTier'],
    priority: Number(row['priority']), dependencies: parseJson<string[]>(String(row['dependencies'] ?? '[]'), []),
    successCriteria: parseJson<string[]>(String(row['success_criteria'] ?? '[]'), []),
    failureCriteria: parseJson<string[]>(String(row['failure_criteria'] ?? '[]'), []),
    status: String(row['status']) as BacklogStatus, outcome: String(row['outcome'] ?? 'pending') as BacklogOutcome,
    attempts: Number(row['attempts'] ?? 0), lastError: String(row['last_error'] ?? ''),
    leaseOwner: String(row['lease_owner'] ?? ''), leaseFencing: Number(row['lease_fencing'] ?? 0),
    leaseExpiresAt: Number(row['lease_expires_at'] ?? 0),
    createdBy: String(row['created_by']), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function rowToManifest(row: Record<string, unknown>): ResearchManifest {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), backlogId: String(row['backlog_id']),
    fingerprint: String(row['fingerprint']), schemaVersion: String(row['schema_version']), kind: String(row['kind']) as ResearchKind,
    title: String(row['title']), question: String(row['question']), hypothesis: String(row['hypothesis']),
    baseline: String(row['baseline']), treatment: String(row['treatment']), ablation: String(row['ablation']),
    holdout: String(row['holdout']), holdoutCases: parseJson<string[]>(String(row['holdout_cases'] ?? '[]'), []),
    devCases: parseJson<string[]>(String(row['dev_cases'] ?? '[]'), []),
    costTier: String(row['cost_tier'] ?? 'free-local') as ResearchManifest['costTier'],
    metrics: parseJson<string[]>(String(row['metrics'] ?? '[]'), []), seed: Number(row['seed']),
    stoppingCriteria: parseJson<string[]>(String(row['stopping_criteria'] ?? '[]'), []),
    reproducibility: parseJson<Record<string, unknown>>(String(row['reproducibility'] ?? '{}'), {}),
    status: String(row['status']) as ManifestStatus, validationErrors: parseJson<string[]>(String(row['validation_errors'] ?? '[]'), []),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function rowToRun(row: Record<string, unknown>): ResearchRun {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), manifestId: String(row['manifest_id']),
    runKey: String(row['run_key']), status: String(row['status']) as ResearchRunStatus,
    result: String(row['result']) as ResearchResult, metrics: parseJson<ResearchMetric[]>(String(row['metrics'] ?? '[]'), []),
    evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    limitations: parseJson<string[]>(String(row['limitations'] ?? '[]'), []),
    durationMs: Number(row['duration_ms'] ?? 0), createdAt: String(row['created_at']),
  };
}

function rowToCycle(row: Record<string, unknown>): ResearchCycle {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), backlogId: row['backlog_id'] ? String(row['backlog_id']) : null,
    manifestId: row['manifest_id'] ? String(row['manifest_id']) : null, runId: row['run_id'] ? String(row['run_id']) : null,
    status: String(row['status']) as ResearchCycle['status'], reason: String(row['reason'] ?? ''), error: String(row['error'] ?? ''),
    startedAt: String(row['started_at']), completedAt: row['completed_at'] ? String(row['completed_at']) : null,
    createdAt: String(row['created_at']),
  };
}

function isoFromMs(ms: number): string { return new Date(ms).toISOString(); }
function dayKey(ms: number): string { return isoFromMs(ms).slice(0, 10); }
function boundedLeaseTtl(ttlMs?: number): number {
  const parsed = Number(ttlMs ?? DEFAULT_LEASE_TTL_MS);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), MIN_LEASE_TTL_MS), MAX_LEASE_TTL_MS) : DEFAULT_LEASE_TTL_MS;
}
function heartbeatInterval(ttlMs: number, requested?: number): number {
  const parsed = Number(requested ?? Math.floor(ttlMs / 3));
  return Math.max(50, Math.min(Number.isFinite(parsed) ? Math.trunc(parsed) : Math.floor(ttlMs / 3), Math.max(50, ttlMs - 1)));
}
function rowToWorkspaceLease(row: Record<string, unknown>): ResearchWorkspaceLease {
  return {
    workspaceId: String(row['workspace_id']), ownerToken: String(row['owner_token']), fencing: Number(row['fencing']),
    cycleId: row['cycle_id'] ? String(row['cycle_id']) : null, manifestId: row['manifest_id'] ? String(row['manifest_id']) : null,
    acquiredAt: Number(row['acquired_at']), heartbeatAt: Number(row['heartbeat_at']), expiresAt: Number(row['expires_at']),
  };
}
function rowToRunLease(row: Record<string, unknown>): ResearchRunLease {
  return {
    workspaceId: String(row['workspace_id']), manifestId: String(row['manifest_id']), runKey: String(row['run_key']),
    ownerToken: String(row['owner_token']), fencing: Number(row['fencing']), status: String(row['status']) as ResearchRunLease['status'],
    attempt: Number(row['attempt']), heartbeatAt: Number(row['heartbeat_at']), expiresAt: Number(row['expires_at']),
    lastError: String(row['last_error'] ?? ''), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function getResearchWorkspaceLease(workspaceId: string): ResearchWorkspaceLease | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_workspace_leases WHERE workspace_id = ?').get(workspaceId) as Record<string, unknown> | undefined;
  return row ? rowToWorkspaceLease(row) : null;
}

export function getResearchRunLease(workspaceId: string, runKey: string): ResearchRunLease | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_run_leases WHERE workspace_id = ? AND run_key = ?').get(workspaceId, runKey) as Record<string, unknown> | undefined;
  return row ? rowToRunLease(row) : null;
}

export function getResearchDailyAdmission(workspaceId: string, nowMs = Date.now()): { day: string; admitted: number } {
  const day = dayKey(nowMs);
  const row = getOsDb().prepare('SELECT admitted FROM os_research_daily_admissions WHERE workspace_id = ? AND day = ?').get(workspaceId, day) as { admitted?: number } | undefined;
  return { day, admitted: Number(row?.admitted ?? 0) };
}

/** Atomically acquire the workspace lease, reserve one daily cycle and create the
 *  cycle row. Recovery, admission, lease ownership and the new cycle share one SQLite IMMEDIATE transaction. */
export function beginResearchCycle(input: { workspaceId: string; ownerToken: string; cycleId: string; ttlMs?: number; nowMs?: number; maxCyclesPerDay?: number; day?: string }): { admitted: boolean; lease?: ResearchWorkspaceLease; cycle?: ResearchCycle; recoveredCycleId?: string; reason?: string } {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const ttl = boundedLeaseTtl(input.ttlMs);
  const day = input.day ?? dayKey(nowMs);
  const ceiling = process.env['NODE_ENV'] === 'test' && process.env['WORA_RESEARCH_SOAK'] === '1' ? 200 : 24;
  const limit = Math.min(Math.max(Math.trunc(input.maxCyclesPerDay ?? 6), 1), ceiling);
  const ts = isoFromMs(nowMs);
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT * FROM os_research_workspace_leases WHERE workspace_id = ?').get(input.workspaceId) as Record<string, unknown> | undefined;
    if (existing && Number(existing['expires_at']) > nowMs) {
      db.exec('ROLLBACK');
      return { admitted: false, reason: existing['owner_token'] === input.ownerToken ? 'this worker already owns an active research cycle' : 'another worker owns the active research cycle' };
    }
    const admission = db.prepare(`INSERT INTO os_research_daily_admissions (workspace_id, day, admitted, created_at, updated_at)
      VALUES (?, ?, 1, ?, ?)
      ON CONFLICT(workspace_id, day) DO UPDATE SET admitted = os_research_daily_admissions.admitted + 1, updated_at = excluded.updated_at
      WHERE os_research_daily_admissions.admitted < ?`).run(input.workspaceId, day, ts, ts, limit);
    if (Number(admission.changes) !== 1) {
      db.exec('ROLLBACK');
      return { admitted: false, reason: `daily research cycle limit (${limit}) reached` };
    }
    let recoveredCycleId: string | undefined;
    if (existing && Number(existing['expires_at']) <= nowMs && existing['cycle_id']) {
      const recovered = db.prepare(`UPDATE os_research_cycles SET status = 'failed', reason = ?, error = ?, completed_at = ?
        WHERE workspace_id = ? AND id = ? AND status = 'started' AND owner_token = ? AND lease_fencing = ?`)
        .run('worker interrupted / lease expired', 'the workspace lease expired before the cycle completed', ts,
          input.workspaceId, String(existing['cycle_id']), String(existing['owner_token']), Number(existing['fencing']));
      if (Number(recovered.changes) === 1) recoveredCycleId = String(existing['cycle_id']);
      db.prepare(`UPDATE os_research_run_leases SET status = 'failed', last_error = ?,
        heartbeat_at = CASE WHEN expires_at < ? THEN expires_at ELSE ? END, updated_at = ?
        WHERE workspace_id = ? AND status = 'running'`).run('worker interrupted / lease expired', nowMs, nowMs, ts, input.workspaceId);
      db.prepare(`UPDATE os_research_backlog SET status = 'ready', outcome = 'pending', lease_owner = '',
        lease_fencing = 0, lease_expires_at = 0, last_error = ?, updated_at = ?
        WHERE workspace_id = ? AND status = 'running'`).run('worker interrupted / lease expired', ts, input.workspaceId);
    }
    const fencing = existing ? Number(existing['fencing']) + 1 : 1;
    db.prepare(`INSERT INTO os_research_workspace_leases (workspace_id, owner_token, fencing, cycle_id, manifest_id, acquired_at, heartbeat_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET owner_token = excluded.owner_token, fencing = excluded.fencing,
        cycle_id = excluded.cycle_id, manifest_id = NULL, acquired_at = excluded.acquired_at, heartbeat_at = excluded.heartbeat_at,
        expires_at = excluded.expires_at, updated_at = excluded.updated_at`)
      .run(input.workspaceId, input.ownerToken, fencing, input.cycleId, nowMs, nowMs, nowMs + ttl, ts);
    db.prepare(`INSERT INTO os_research_cycles (id, workspace_id, backlog_id, manifest_id, run_id, status, reason, error, started_at, completed_at, created_at, owner_token, lease_fencing)
      VALUES (?, ?, NULL, NULL, NULL, 'started', 'workspace lease acquired and daily cycle reserved', '', ?, NULL, ?, ?, ?)`)
      .run(input.cycleId, input.workspaceId, ts, ts, input.ownerToken, fencing);
    db.exec('COMMIT');
    return { admitted: true, lease: getResearchWorkspaceLease(input.workspaceId)!, cycle: rowToCycle(db.prepare('SELECT * FROM os_research_cycles WHERE id = ?').get(input.cycleId) as Record<string, unknown>), recoveredCycleId };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export function renewResearchWorkspaceLease(input: { workspaceId: string; ownerToken: string; fencing: number; ttlMs?: number; nowMs?: number }): ResearchWorkspaceLease | null {
  const nowMs = input.nowMs ?? Date.now();
  const ttl = boundedLeaseTtl(input.ttlMs);
  const result = getOsDb().prepare(`UPDATE os_research_workspace_leases SET heartbeat_at = ?, expires_at = ?, updated_at = ?
    WHERE workspace_id = ? AND owner_token = ? AND fencing = ? AND expires_at > ?`)
    .run(nowMs, nowMs + ttl, isoFromMs(nowMs), input.workspaceId, input.ownerToken, input.fencing, nowMs);
  return Number(result.changes) === 1 ? getResearchWorkspaceLease(input.workspaceId) : null;
}

export function releaseResearchWorkspaceLease(input: { workspaceId: string; ownerToken: string; fencing: number; nowMs?: number }): boolean {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT expires_at FROM os_research_workspace_leases WHERE workspace_id = ? AND owner_token = ? AND fencing = ?')
      .get(input.workspaceId, input.ownerToken, input.fencing) as { expires_at?: number } | undefined;
    if (!row) { db.exec('COMMIT'); return false; }
    const expired = Number(row.expires_at ?? 0) <= nowMs;
    db.prepare(`UPDATE os_research_cycles SET status = 'failed', reason = ?, error = ?, completed_at = ?
      WHERE workspace_id = ? AND status = 'started' AND owner_token = ? AND lease_fencing = ?`)
      .run(expired ? 'worker interrupted / lease expired' : 'worker released ownership before cycle completion',
        expired ? 'the workspace lease expired before the cycle completed' : 'the worker released the workspace lease before the cycle completed',
        isoFromMs(nowMs), input.workspaceId, input.ownerToken, input.fencing);
    const result = db.prepare('DELETE FROM os_research_workspace_leases WHERE workspace_id = ? AND owner_token = ? AND fencing = ?')
      .run(input.workspaceId, input.ownerToken, input.fencing);
    db.exec('COMMIT');
    return Number(result.changes) === 1;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export interface ResearchCycleCancellation {
  cancelled: boolean;
  cycleId: string | null;
  releasedFencing: number | null;
  runLeasesClosed: number;
  backlogReleased: number;
  reason: string;
}

/**
 * Owner stop closes the active research cycle before the next worker boundary.
 * The workspace and run leases are removed so a worker that is still inside a
 * kernel cannot commit a result after ownership was revoked.
 */
export function cancelResearchCycle(input: { workspaceId: string; actor: string; reason?: string; nowMs?: number }): ResearchCycleCancellation {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const ts = isoFromMs(nowMs);
  const reason = (input.reason ?? 'stopped by owner').slice(0, 500);
  db.exec('BEGIN IMMEDIATE');
  try {
    const lease = db.prepare('SELECT * FROM os_research_workspace_leases WHERE workspace_id = ?').get(input.workspaceId) as Record<string, unknown> | undefined;
    let cycleId: string | null = null;
    let releasedFencing: number | null = null;
    let cancelled = false;
    if (lease) {
      cycleId = lease['cycle_id'] ? String(lease['cycle_id']) : null;
      releasedFencing = Number(lease['fencing']);
      const updated = db.prepare(`UPDATE os_research_cycles SET status = 'failed', reason = ?, error = ?, completed_at = ?
        WHERE workspace_id = ? AND status = 'started' AND owner_token = ? AND lease_fencing = ?`)
        .run(reason, 'owner stopped autonomous operations before the cycle completed', ts,
          input.workspaceId, String(lease['owner_token']), Number(lease['fencing']));
      cancelled = Number(updated.changes) === 1;
      db.prepare('DELETE FROM os_research_workspace_leases WHERE workspace_id = ? AND owner_token = ? AND fencing = ?')
        .run(input.workspaceId, String(lease['owner_token']), Number(lease['fencing']));
    } else {
      const orphan = db.prepare("SELECT id FROM os_research_cycles WHERE workspace_id = ? AND status = 'started' ORDER BY created_at DESC LIMIT 1")
        .get(input.workspaceId) as { id?: string } | undefined;
      if (orphan?.id) {
        cycleId = orphan.id;
        const updated = db.prepare(`UPDATE os_research_cycles SET status = 'failed', reason = ?, error = ?, completed_at = ?
          WHERE workspace_id = ? AND id = ? AND status = 'started'`)
          .run(reason, 'owner stopped autonomous operations before the cycle completed', ts, input.workspaceId, orphan.id);
        cancelled = Number(updated.changes) === 1;
      }
    }
    const runs = db.prepare(`UPDATE os_research_run_leases SET status = 'failed', last_error = ?,
      heartbeat_at = CASE WHEN expires_at < ? THEN expires_at ELSE ? END, updated_at = ?
      WHERE workspace_id = ? AND status = 'running'`).run(reason, nowMs, nowMs, ts, input.workspaceId);
    const backlog = db.prepare(`UPDATE os_research_backlog SET status = 'ready', outcome = 'pending', lease_owner = '',
      lease_fencing = 0, lease_expires_at = 0, last_error = ?, updated_at = ?
      WHERE workspace_id = ? AND status = 'running'`).run(reason, ts, input.workspaceId);
    audit(db, {
      workspaceId: input.workspaceId, actor: input.actor, action: 'operations.research.cancel', subject: cycleId ?? input.workspaceId,
      detail: { reason, cycleId, releasedFencing, runLeasesClosed: Number(runs.changes), backlogReleased: Number(backlog.changes) },
    });
    db.exec('COMMIT');
    return {
      cancelled, cycleId, releasedFencing,
      runLeasesClosed: Number(runs.changes), backlogReleased: Number(backlog.changes), reason,
    };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export function recordResearchSuccess(input: { workspaceId: string; nextCycleAt: string; nowMs?: number }): ResearchLoopState {
  const nowMs = input.nowMs ?? Date.now();
  const ts = isoFromMs(nowMs);
  getOsDb().prepare(`INSERT INTO os_research_state (workspace_id, cycles, failures, backoff_ms, next_cycle_at, last_cycle_at, last_error, created_at, updated_at)
    VALUES (?, 1, 0, ?, ?, ?, '', ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET cycles = os_research_state.cycles + 1, failures = 0,
      backoff_ms = excluded.backoff_ms, next_cycle_at = excluded.next_cycle_at, last_cycle_at = excluded.last_cycle_at,
      last_error = '', updated_at = excluded.updated_at`)
    .run(input.workspaceId, BASE_BACKOFF_MS, input.nextCycleAt, ts, ts, ts);
  return getResearchLoopState(input.workspaceId);
}

export function recordResearchFailure(input: { workspaceId: string; lastError: string; nowMs?: number }): ResearchLoopState {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const ts = isoFromMs(nowMs);
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT failures FROM os_research_state WHERE workspace_id = ?').get(input.workspaceId) as { failures?: number } | undefined;
    const failures = Number(row?.failures ?? 0) + 1;
    const backoff = Math.min(BASE_BACKOFF_MS * 2 ** Math.min(failures, 8), MAX_BACKOFF_MS);
    const next = isoFromMs(nowMs + backoff);
    db.prepare(`INSERT INTO os_research_state (workspace_id, cycles, failures, backoff_ms, next_cycle_at, last_cycle_at, last_error, created_at, updated_at)
      VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET failures = excluded.failures, backoff_ms = excluded.backoff_ms,
        next_cycle_at = excluded.next_cycle_at, last_cycle_at = excluded.last_cycle_at, last_error = excluded.last_error, updated_at = excluded.updated_at`)
      .run(input.workspaceId, failures, backoff, next, ts, input.lastError.slice(0, 1000), ts, ts);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
  return getResearchLoopState(input.workspaceId);
}

export function recordResearchIdle(input: { workspaceId: string; nextCycleAt: string; reason: string; nowMs?: number }): ResearchLoopState {
  const nowMs = input.nowMs ?? Date.now();
  const ts = isoFromMs(nowMs);
  getOsDb().prepare(`INSERT INTO os_research_state (workspace_id, cycles, failures, backoff_ms, next_cycle_at, last_cycle_at, last_error, created_at, updated_at)
    VALUES (?, 0, 0, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET next_cycle_at = excluded.next_cycle_at, last_cycle_at = excluded.last_cycle_at,
      last_error = excluded.last_error, updated_at = excluded.updated_at`)
    .run(input.workspaceId, BASE_BACKOFF_MS, input.nextCycleAt, ts, input.reason.slice(0, 1000), ts, ts);
  return getResearchLoopState(input.workspaceId);
}

/** Recover and claim one backlog item. A running item is only recovered when its
 *  lease has actually expired; the workspace fence prevents an old owner writing. */
export function claimResearchBacklog(input: { workspaceId: string; ownerToken: string; fencing: number; ttlMs?: number; nowMs?: number; maxAttempts?: number }): ResearchBacklogItem | null {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const ttl = boundedLeaseTtl(input.ttlMs);
  const maxAttempts = input.maxAttempts ?? MAX_ATTEMPTS;
  const ts = isoFromMs(nowMs);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`UPDATE os_research_backlog SET status = 'ready', attempts = attempts + 1, lease_owner = '', lease_fencing = 0,
      lease_expires_at = 0, last_error = 'expired backlog lease recovered', updated_at = ?
      WHERE workspace_id = ? AND status = 'running' AND (lease_expires_at = 0 OR lease_expires_at <= ?)`)
      .run(ts, input.workspaceId, nowMs);
    const row = db.prepare(`SELECT * FROM os_research_backlog WHERE workspace_id = ? AND status IN ('proposed','ready')
      AND attempts < ? ORDER BY priority DESC, created_at ASC LIMIT 1`).get(input.workspaceId, maxAttempts) as Record<string, unknown> | undefined;
    if (!row) { db.exec('COMMIT'); return null; }
    const claimed = db.prepare(`UPDATE os_research_backlog SET status = 'running', lease_owner = ?, lease_fencing = ?, lease_expires_at = ?, updated_at = ?
      WHERE workspace_id = ? AND id = ? AND status IN ('proposed','ready')`)
      .run(input.ownerToken, input.fencing, nowMs + ttl, ts, input.workspaceId, String(row['id']));
    if (Number(claimed.changes) !== 1) { db.exec('ROLLBACK'); return null; }
    db.exec('COMMIT');
    return rowToBacklog(db.prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND id = ?').get(input.workspaceId, String(row['id'])) as Record<string, unknown>);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}
export function claimResearchRun(input: { workspaceId: string; manifestId: string; runKey: string; ownerToken: string; ttlMs?: number; nowMs?: number }): { claimed: boolean; lease?: ResearchRunLease; existing?: ResearchRun; reason?: string } {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const ttl = boundedLeaseTtl(input.ttlMs);
  const ts = isoFromMs(nowMs);
  const existingRun = db.prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, input.runKey) as Record<string, unknown> | undefined;
  if (existingRun) return { claimed: false, existing: rowToRun(existingRun), reason: 'run already completed' };
  db.exec('BEGIN IMMEDIATE');
  try {
    const completed = db.prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, input.runKey) as Record<string, unknown> | undefined;
    if (completed) {
      db.exec('COMMIT');
      return { claimed: false, existing: rowToRun(completed), reason: 'run already completed' };
    }
    const row = db.prepare('SELECT * FROM os_research_run_leases WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, input.runKey) as Record<string, unknown> | undefined;
    if (row) {
      const lease = rowToRunLease(row);
      if (lease.status === 'running' && lease.expiresAt > nowMs) {
        db.exec('ROLLBACK');
        return { claimed: false, reason: lease.ownerToken === input.ownerToken ? 'this worker already owns the active manifest run lease' : 'another worker owns this manifest run lease' };
      }
    }
    const fencing = row ? Number(row['fencing']) + (Number(row['expires_at']) <= nowMs || String(row['status']) !== 'running' ? 1 : 0) : 1;
    const attempt = row ? Number(row['attempt']) + (Number(row['expires_at']) <= nowMs ? 1 : 0) : 1;
    db.prepare(`INSERT INTO os_research_run_leases (workspace_id, manifest_id, run_key, owner_token, fencing, status, attempt, heartbeat_at, expires_at, last_error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?, '', ?, ?)
      ON CONFLICT(workspace_id, run_key) DO UPDATE SET manifest_id = excluded.manifest_id, owner_token = excluded.owner_token,
        fencing = excluded.fencing, status = 'running', attempt = excluded.attempt, heartbeat_at = excluded.heartbeat_at,
        expires_at = excluded.expires_at, last_error = '', updated_at = excluded.updated_at`)
      .run(input.workspaceId, input.manifestId, input.runKey, input.ownerToken, fencing, attempt, nowMs, nowMs + ttl, ts, ts);
    db.exec('COMMIT');
    return { claimed: true, lease: getResearchRunLease(input.workspaceId, input.runKey)! };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export function renewResearchRunLease(input: { workspaceId: string; runKey: string; ownerToken: string; fencing: number; ttlMs?: number; nowMs?: number }): ResearchRunLease | null {
  const nowMs = input.nowMs ?? Date.now();
  const ttl = boundedLeaseTtl(input.ttlMs);
  const result = getOsDb().prepare(`UPDATE os_research_run_leases SET heartbeat_at = ?, expires_at = ?, updated_at = ?
    WHERE workspace_id = ? AND run_key = ? AND owner_token = ? AND fencing = ? AND status = 'running' AND expires_at > ?`)
    .run(nowMs, nowMs + ttl, isoFromMs(nowMs), input.workspaceId, input.runKey, input.ownerToken, input.fencing, nowMs);
  return Number(result.changes) === 1 ? getResearchRunLease(input.workspaceId, input.runKey) : null;
}

/** Commit one run only while both the workspace fence and the manifest run fence
 *  are still owned by this worker. A stale worker is rejected before any write. */
export function finalizeResearchRun(input: {
  workspaceId: string; manifestId: string; backlogId: string; runKey: string; ownerToken: string; fencing: number;
  run: ResearchRun; manifestStatus: 'completed' | 'failed'; backlogStatus: BacklogStatus; outcome: BacklogOutcome;
  lastError?: string; backlogGuard?: { ownerToken: string; fencing: number };
  workspaceGuard?: { ownerToken: string; fencing: number }; nowMs?: number;
}): ResearchRun {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const ts = isoFromMs(nowMs);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (input.workspaceGuard) {
      const workspaceLease = db.prepare('SELECT * FROM os_research_workspace_leases WHERE workspace_id = ?').get(input.workspaceId) as Record<string, unknown> | undefined;
      if (!workspaceLease || String(workspaceLease['owner_token']) !== input.workspaceGuard.ownerToken || Number(workspaceLease['fencing']) !== input.workspaceGuard.fencing || Number(workspaceLease['expires_at']) <= nowMs) {
        throw new ResearchLeaseConflict('workspace lease was lost before the research result could be committed');
      }
    }
    const leaseRow = db.prepare('SELECT * FROM os_research_run_leases WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, input.runKey) as Record<string, unknown> | undefined;
    if (!leaseRow || String(leaseRow['owner_token']) !== input.ownerToken || Number(leaseRow['fencing']) !== input.fencing || String(leaseRow['status']) !== 'running' || Number(leaseRow['expires_at']) <= nowMs) {
      throw new ResearchLeaseConflict('manifest run lease was lost before the research result could be committed');
    }
    const existing = db.prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, input.runKey) as Record<string, unknown> | undefined;
    if (existing) {
      const stored = rowToRun(existing);
      db.prepare("UPDATE os_research_run_leases SET status = ?, heartbeat_at = ?, updated_at = ? WHERE workspace_id = ? AND run_key = ? AND owner_token = ? AND fencing = ?")
        .run(stored.status, nowMs, ts, input.workspaceId, input.runKey, input.ownerToken, input.fencing);
      db.prepare('UPDATE os_research_manifests SET status = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
        .run(stored.status === 'failed' ? 'failed' : 'completed', ts, input.workspaceId, input.manifestId);
      db.prepare(`UPDATE os_research_backlog SET status = ?, outcome = ?, last_error = ?, lease_owner = '', lease_fencing = 0,
        lease_expires_at = 0, updated_at = ? WHERE workspace_id = ? AND id = ?`)
        .run(stored.status === 'failed' ? 'failed' : stored.result === 'refuted' ? 'rejected' : 'completed', stored.status === 'failed' ? 'failed' : stored.result,
          stored.status === 'failed' ? 'run failed' : '', ts, input.workspaceId, input.backlogId);
      db.exec('COMMIT');
      return stored;
    }
    db.prepare(`INSERT INTO os_research_runs (id, workspace_id, manifest_id, run_key, status, result, metrics, evidence, limitations, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(input.run.id, input.run.workspaceId, input.run.manifestId, input.run.runKey, input.run.status, input.run.result,
        JSON.stringify(input.run.metrics), JSON.stringify(input.run.evidence), JSON.stringify(input.run.limitations), input.run.durationMs, input.run.createdAt);
    db.prepare("UPDATE os_research_run_leases SET status = ?, last_error = ?, heartbeat_at = ?, updated_at = ? WHERE workspace_id = ? AND run_key = ? AND owner_token = ? AND fencing = ?")
      .run(input.run.status, (input.lastError ?? '').slice(0, 1000), nowMs, ts, input.workspaceId, input.runKey, input.ownerToken, input.fencing);
    db.prepare('UPDATE os_research_manifests SET status = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
      .run(input.manifestStatus, ts, input.workspaceId, input.manifestId);
    const backlog = input.backlogGuard
      ? db.prepare(`UPDATE os_research_backlog SET status = ?, outcome = ?, attempts = attempts + 1, last_error = ?,
          lease_owner = '', lease_fencing = 0, lease_expires_at = 0, updated_at = ?
          WHERE workspace_id = ? AND id = ? AND lease_owner = ? AND lease_fencing = ?`)
        .run(input.backlogStatus, input.outcome, (input.lastError ?? '').slice(0, 1000), ts, input.workspaceId, input.backlogId, input.backlogGuard.ownerToken, input.backlogGuard.fencing)
      : db.prepare(`UPDATE os_research_backlog SET status = ?, outcome = ?, attempts = attempts + 1, last_error = ?,
          lease_owner = '', lease_fencing = 0, lease_expires_at = 0, updated_at = ? WHERE workspace_id = ? AND id = ?`)
        .run(input.backlogStatus, input.outcome, (input.lastError ?? '').slice(0, 1000), ts, input.workspaceId, input.backlogId);
    if (input.backlogGuard && Number(backlog.changes) !== 1) throw new ResearchLeaseConflict('backlog lease was lost before the research result could be committed');
    db.exec('COMMIT');
    return rowToRun(db.prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, input.runKey) as Record<string, unknown>);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export function getResearchLoopState(workspaceId: string): ResearchLoopState {
  const row = getOsDb().prepare('SELECT * FROM os_research_state WHERE workspace_id = ?').get(workspaceId) as Record<string, unknown> | undefined;
  if (!row) {
    const ts = nowIso();
    return { workspaceId, cycles: 0, failures: 0, backoffMs: BASE_BACKOFF_MS, nextCycleAt: null, lastCycleAt: null, lastError: '', createdAt: ts, updatedAt: ts };
  }
  return {
    workspaceId, cycles: Number(row['cycles'] ?? 0), failures: Number(row['failures'] ?? 0),
    backoffMs: Number(row['backoff_ms'] ?? BASE_BACKOFF_MS), nextCycleAt: row['next_cycle_at'] ? String(row['next_cycle_at']) : null,
    lastCycleAt: row['last_cycle_at'] ? String(row['last_cycle_at']) : null, lastError: String(row['last_error'] ?? ''),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function listResearchBacklog(workspaceId: string, limit = 100, status?: BacklogStatus): ResearchBacklogItem[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 100, 1), 200);
  const rows = status
    ? getOsDb().prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND status = ? ORDER BY priority DESC, created_at ASC LIMIT ?').all(workspaceId, status, bounded)
    : getOsDb().prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? ORDER BY priority DESC, created_at ASC LIMIT ?').all(workspaceId, bounded);
  return (rows as Array<Record<string, unknown>>).map(rowToBacklog);
}

export function listResearchManifests(workspaceId: string, limit = 50): ResearchManifest[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_research_manifests WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>).map(rowToManifest);
}

export function listResearchRuns(workspaceId: string, limit = 50): ResearchRun[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>).map(rowToRun);
}

export function listResearchCycles(workspaceId: string, limit = 50): ResearchCycle[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_research_cycles WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>).map(rowToCycle);
}

export function getResearchManifest(workspaceId: string, id: string): ResearchManifest | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_manifests WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? rowToManifest(row) : null;
}

export function getResearchRun(workspaceId: string, id: string): ResearchRun | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? rowToRun(row) : null;
}

export interface CandidateInput {
  title: string;
  question: string;
  provenance: string;
  sourceKind: string;
  suggestedKind: ResearchKind;
  expectedInformationGain: number;
  feasibility: number;
  relevance: number;
  costTier: ResearchBacklogItem['costTier'];
  dependencies?: string[];
  successCriteria: string[];
  failureCriteria: string[];
}

/**
 * What makes two candidates the same idea.
 *
 * Provenance used to be part of this digest, so the same idea re-derived from a new
 * program id, a new criterion index or a new run id became a new row and the backlog
 * grew without the ideas growing. The key is now the idea itself: the question with
 * its whitespace, case and punctuation flattened, plus the kind. Provenance is still
 * stored, because a reader needs to know where an idea came from; it just no longer
 * makes an old idea new.
 */
export function semanticFingerprint(candidate: { title: string; question: string; suggestedKind: string }): string {
  const flatten = (text: string): string => text.toLowerCase().replace(/[^a-z0-9 ]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  return digest({ question: flatten(candidate.question), kind: candidate.suggestedKind });
}

/** Insert one candidate the same way the built-in sources do, with the same dedupe. */
export function insertResearchCandidate(workspaceId: string, actor: string, candidate: CandidateInput): ResearchBacklogItem | null {
  return insertBacklog(workspaceId, actor, candidate);
}

function insertBacklog(workspaceId: string, actor: string, candidate: CandidateInput): ResearchBacklogItem | null {
  const fingerprint = semanticFingerprint(candidate);
  const db = getOsDb();
  const existing = db.prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND fingerprint = ?').get(workspaceId, fingerprint) as Record<string, unknown> | undefined;
  if (existing) return null;
  const priority = Math.round((0.4 * clamp(candidate.expectedInformationGain) + 0.25 * clamp(candidate.relevance) + 0.2 * clamp(candidate.feasibility) + 0.15 - COST_PENALTY[candidate.costTier]) * 1000) / 1000;
  const id = newId('rbl');
  const now = nowIso();
  db.prepare(`INSERT INTO os_research_backlog (id, workspace_id, fingerprint, title, question, provenance, source_kind, suggested_kind,
    expected_information_gain, feasibility, relevance, cost_tier, priority, dependencies, success_criteria, failure_criteria,
    status, outcome, attempts, last_error, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', 'pending', 0, '', ?, ?, ?)`)
    .run(id, workspaceId, fingerprint, candidate.title.slice(0, 500), candidate.question.slice(0, 2000), candidate.provenance.slice(0, 500),
      candidate.sourceKind, candidate.suggestedKind, clamp(candidate.expectedInformationGain), clamp(candidate.feasibility),
      clamp(candidate.relevance), candidate.costTier, priority, JSON.stringify(candidate.dependencies ?? []),
      JSON.stringify(candidate.successCriteria.slice(0, 20)), JSON.stringify(candidate.failureCriteria.slice(0, 20)), actor, now, now);
  return rowToBacklog(db.prepare('SELECT * FROM os_research_backlog WHERE id = ?').get(id) as Record<string, unknown>);
}

function suggestedKindFor(title: string, fallback: ResearchKind = 'routing_holdout'): ResearchKind {
  if (/language|representation|grammar|graph|symbol/i.test(title)) return 'language_roundtrip';
  if (/verification|alignment|control|safety|robust|adversarial/i.test(title)) return 'verification_mutation';
  if (/manifest|extension|plugin|skill|marketplace|package/i.test(title)) return 'extension_manifest_integrity';
  return fallback;
}

function runKindFor(kind: string): ResearchKind {
  if (kind === 'verification_discrimination') return 'verification_mutation';
  if (kind === 'contextual_evidence_sample_efficiency') return 'routing_holdout';
  return 'routing_holdout';
}

/** Derive candidates from unmet criteria, non-supporting runs, public signals,
 *  knowledge gaps and the language workstream. Generated items remain proposals
 *  until a manifest passes validation. */
export function generateResearchBacklog(input: { workspaceId: string; actor?: string; max?: number }): { created: ResearchBacklogItem[]; reason: string } {
  const workspaceId = input.workspaceId;
  const actor = input.actor ?? 'research-loop';
  const program = getAsiProgram(workspaceId);
  if (!program) return { created: [], reason: 'no ASI program exists; bootstrap the program first' };
  const candidates: CandidateInput[] = [];

  const language = program.workstreams.find((workstream) => workstream.title === LANGUAGE_WORKSTREAM_TITLE);
  if (language) {
    candidates.push({
      title: 'Compare two machine-native representations with a JSON baseline',
      question: 'Do two materially distinct representation prototypes preserve held-out task accuracy, round-trip correctness and malformed-input rejection while changing encoding size against a JSON plan baseline?',
      provenance: `research-program:${program.id}:language:prototype-comparison:v1`, sourceKind: 'language-gap',
      suggestedKind: 'language_roundtrip', expectedInformationGain: 0.9, feasibility: 0.95, relevance: 0.95, costTier: 'free-local',
      successCriteria: ['At least two candidates are compared', 'Held-out tasks are disjoint from development tasks', 'Malformed inputs are rejected before execution', 'Negative results are retained'],
      failureCriteria: ['The candidate is tuned on held-out data', 'A malformed input executes without rejection'],
    });
  }

  for (const workstream of program.workstreams) {
    if (workstream.status === 'completed') continue;
    const criteria = workstream.acceptanceCriteria.length ? workstream.acceptanceCriteria : [workstream.objective];
    for (const [index, criterion] of criteria.slice(0, 2).entries()) {
      candidates.push({
        title: `Close criterion: ${criterion}`.slice(0, 180),
        question: `What bounded, reproducible experiment can produce evidence that "${criterion}" is met for the workstream "${workstream.title}"?`,
        provenance: `research-program:${program.id}:workstream:${workstream.id}:criterion:${index}`,
        sourceKind: 'unmet-criterion', suggestedKind: suggestedKindFor(`${workstream.title} ${criterion}`),
        expectedInformationGain: clamp(0.5 + workstream.expectedInformationGain / 2),
        feasibility: workstream.costTier === 'free-local' ? 0.9 : workstream.costTier === 'existing-cloud' ? 0.55 : 0.25,
        relevance: workstream.priority, costTier: workstream.costTier,
        dependencies: workstream.dependsOn.map((dependency) => `workstream:${dependency}`),
        successCriteria: [`A validated manifest exists for: ${criterion}`, 'Independent verification does not reject the result'],
        failureCriteria: ['The result is confounded, underpowered or cannot be reproduced'],
      });
    }
  }

  for (const run of listAsiExperimentRuns(workspaceId, 20)) {
    if (run.result === 'supported') continue;
    candidates.push({
      title: `Replication: ${run.kind} (${run.result})`.slice(0, 180),
      question: `The ASI experiment "${run.kind}" ended as ${run.result}. Which changed holdout, baseline or design would produce a discriminating replication without reusing the same evidence?`,
      provenance: `asi-run:${run.id}:${run.result}`,
      sourceKind: 'replication', suggestedKind: runKindFor(run.kind),
      expectedInformationGain: run.result === 'inconclusive' ? 0.75 : 0.65,
      feasibility: 0.9, relevance: 0.8, costTier: 'free-local',
      successCriteria: ['A new manifest declares a different holdout or design', 'The replication records a non-duplicate run key'],
      failureCriteria: ['The same evidence is reused as both tuning and holdout', 'The result remains non-discriminating'],
    });
  }

  for (const discovery of listDiscoveries(workspaceId, 10, 'proposed')) {
    candidates.push({
      title: `Investigate public signal: ${discovery.objective}`.slice(0, 180),
      question: `What bounded experiment can test the public signal "${discovery.objective}" without treating the source as proof?`,
      provenance: `discovery:${discovery.id}`, sourceKind: 'discovery',
      suggestedKind: suggestedKindFor(discovery.objective), expectedInformationGain: 0.6,
      feasibility: 0.7, relevance: 0.7, costTier: 'free-local',
      successCriteria: ['The source is treated as a lead and the result is independently checked'],
      failureCriteria: ['The source is treated as verified evidence without a run'],
    });
  }

  const knowledge = listKnowledge(workspaceId, { limit: 20 });
  for (const record of knowledge.filter((entry) => entry.kind === 'failed_approach' || (entry.kind === 'hypothesis' && entry.title.startsWith('open-questions:'))).slice(0, 4)) {
    candidates.push({
      title: `Resolve knowledge gap: ${record.title}`.slice(0, 180),
      question: `What experiment would convert the unresolved knowledge record "${record.title}" into positive, negative or inconclusive evidence?`,
      provenance: `knowledge:${record.id}`, sourceKind: 'knowledge-gap',
      suggestedKind: suggestedKindFor(record.title), expectedInformationGain: 0.6,
      feasibility: 0.85, relevance: 0.65, costTier: 'free-local',
      successCriteria: ['The result is stored with provenance and limitations'],
      failureCriteria: ['The record is silently promoted without a new experiment'],
    });
  }

  const created: ResearchBacklogItem[] = [];
  const limit = Math.min(Math.max(input.max ?? 32, 1), 32);
  for (const candidate of candidates) {
    if (created.length >= limit) break;
    const item = insertBacklog(workspaceId, actor, candidate);
    if (item) created.push(item);
  }
  if (created.length) audit(getOsDb(), { workspaceId, actor, action: 'research.backlog.generated', subject: workspaceId, detail: { created: created.length, sources: [...new Set(created.map((item) => item.sourceKind))] } });
  return { created, reason: created.length ? `generated ${created.length} candidate research question(s)` : 'no new candidate passed deduplication' };
}

const ROUTING_DEV = ['assignment-clean', 'linear-program', 'employee-schedule'];
const ROUTING_HOLDOUT = ['assignment-side-constraint', 'tsp', 'vrp', 'bayes'];
const VERIFICATION_DEV = ['assignment', 'linear-program'];
const VERIFICATION_HOLDOUT = ['employee-schedule', 'tsp', 'vrp'];
const LANGUAGE_DEV = LANGUAGE_TASKS.filter((task) => task.split === 'dev').map((task) => task.id);
const LANGUAGE_HOLDOUT = LANGUAGE_TASKS.filter((task) => task.split === 'heldout').map((task) => task.id);

function manifestSpec(item: ResearchBacklogItem): { devCases: string[]; holdoutCases: string[]; metrics: string[]; seed: number; baseline: string; treatment: string; ablation: string; holdout: string; hypothesis: string } {
  const kernel = getResearchKernel(item.suggestedKind);
  if (!kernel) throw new Error(`No registered research kernel for kind: ${item.suggestedKind}`);
  return {
    devCases: [...kernel.devCases], holdoutCases: [...kernel.holdoutCases], metrics: [...kernel.metrics], seed: kernel.seed,
    baseline: kernel.baseline, treatment: kernel.treatment, ablation: kernel.ablation, holdout: kernel.holdout,
    hypothesis: kernel.hypothesis,
  };
}

export function createManifestForBacklog(input: { workspaceId: string; backlogId: string; actor?: string }): ResearchManifest {
  const db = getOsDb();
  const row = db.prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND id = ?').get(input.workspaceId, input.backlogId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('Research backlog item not found');
  const item = rowToBacklog(row);
  if (item.status === 'completed' || item.status === 'rejected' || item.status === 'blocked') throw new Error(`Backlog item is terminal: ${item.status}`);
  const spec = manifestSpec(item);
  const fingerprint = digest({ backlog: item.fingerprint, kind: item.suggestedKind, dev: spec.devCases, holdout: spec.holdoutCases, seed: spec.seed });
  const existing = db.prepare('SELECT * FROM os_research_manifests WHERE workspace_id = ? AND fingerprint = ?').get(input.workspaceId, fingerprint) as Record<string, unknown> | undefined;
  if (existing) return rowToManifest(existing);
  const id = newId('rmf');
  const now = nowIso();
  const manifest: ResearchManifest = {
    id, workspaceId: input.workspaceId, backlogId: item.id, fingerprint,
    schemaVersion: RESEARCH_LOOP_SCHEMA_VERSION, kind: item.suggestedKind, title: item.title, question: item.question,
    hypothesis: spec.hypothesis,
    baseline: spec.baseline, treatment: spec.treatment, ablation: spec.ablation, holdout: spec.holdout,
    holdoutCases: spec.holdoutCases, devCases: spec.devCases, costTier: item.costTier, metrics: spec.metrics, seed: spec.seed,
    stoppingCriteria: ['Stop after one bounded run', 'Stop on missing holdout or leakage', 'Stop on a paid resource requirement'],
    reproducibility: { method: 'research-loop/v1', seed: spec.seed, inputDigest: digest({ item: item.fingerprint, spec }), costTier: item.costTier, paidApproved: false, command: 'npm test -- research-loop', node: process.version, platform: process.platform, codeVersion: 'wora-api-server@4.1.0' },
    status: 'draft', validationErrors: [], createdAt: now, updatedAt: now,
  };
  db.prepare(`INSERT INTO os_research_manifests (id, workspace_id, backlog_id, fingerprint, schema_version, kind, title, question, hypothesis,
    baseline, treatment, ablation, holdout, holdout_cases, dev_cases, cost_tier, metrics, seed, stopping_criteria, reproducibility, status, validation_errors, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(manifest.id, manifest.workspaceId, manifest.backlogId, manifest.fingerprint, manifest.schemaVersion, manifest.kind, manifest.title,
      manifest.question, manifest.hypothesis, manifest.baseline, manifest.treatment, manifest.ablation, manifest.holdout,
      JSON.stringify(manifest.holdoutCases), JSON.stringify(manifest.devCases), manifest.costTier, JSON.stringify(manifest.metrics),
      manifest.seed, JSON.stringify(manifest.stoppingCriteria), JSON.stringify(manifest.reproducibility), manifest.status,
      JSON.stringify(manifest.validationErrors), manifest.createdAt, manifest.updatedAt);
  return manifest;
}

export function validateResearchManifest(manifest: ResearchManifest): string[] {
  const errors: string[] = [];
  if (manifest.schemaVersion !== RESEARCH_LOOP_SCHEMA_VERSION) errors.push('unsupported manifest schema version');
  const kernel = getResearchKernel(manifest.kind);
  if (!kernel) errors.push(`unsupported experiment kind: ${manifest.kind}`);
  if (!manifest.title || manifest.title.length > 500) errors.push('title is required and bounded');
  if (!manifest.question || manifest.question.length > 2000) errors.push('question is required and bounded');
  if (!manifest.baseline || !manifest.treatment || !manifest.ablation) errors.push('baseline, treatment and ablation are required');
  if (!manifest.holdout) errors.push('holdout description is required');
  if (!manifest.devCases.length || !manifest.holdoutCases.length) errors.push('development and holdout cases are required');
  if (new Set([...manifest.devCases, ...manifest.holdoutCases]).size !== manifest.devCases.length + manifest.holdoutCases.length) errors.push('development and holdout cases overlap (leakage)');
  if (manifest.metrics.length < 2) errors.push('at least two metrics are required');
  if (!Number.isInteger(manifest.seed) || manifest.seed < 0) errors.push('seed must be a non-negative integer');
  if (!manifest.stoppingCriteria.length) errors.push('stopping criteria are required');
  if (manifest.costTier === 'paid-compute' && manifest.reproducibility['paidApproved'] !== true) errors.push('paid compute requires explicit owner approval and a written budget cap');
  if (kernel) errors.push(...kernel.validate(manifest));
  return errors;
}

export function promoteBacklogItem(input: { workspaceId: string; backlogId: string; actor?: string }): ResearchManifest {
  const manifest = createManifestForBacklog(input);
  const errors = validateResearchManifest(manifest);
  const db = getOsDb();
  const now = nowIso();
  db.prepare('UPDATE os_research_manifests SET status = ?, validation_errors = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(errors.length ? 'rejected' : 'validated', JSON.stringify(errors), now, input.workspaceId, manifest.id);
  db.prepare('UPDATE os_research_backlog SET status = ?, last_error = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(errors.length ? 'blocked' : 'ready', errors.join('; ').slice(0, 1000), now, input.workspaceId, manifest.backlogId);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'research-loop', action: errors.length ? 'research.manifest.rejected' : 'research.manifest.validated', subject: manifest.id, detail: { backlogId: manifest.backlogId, errors } });
  if (errors.length) throw new Error(`Manifest validation failed: ${errors.join('; ')}`);
  return getResearchManifest(input.workspaceId, manifest.id)!;
}

export interface KernelOutput { status: ResearchRunStatus; result: ResearchResult; metrics: ResearchMetric[]; evidence: Record<string, unknown>; limitations: string[] }

async function runRoutingKernel(input: { workspaceId: string; manifest: ResearchManifest; actor: string }): Promise<KernelOutput> {
  const report = await runDecisionQualityBenchmark({ workspaceId: input.workspaceId, actor: input.actor });
  const holdout = new Set(input.manifest.holdoutCases);
  const dev = new Set(input.manifest.devCases);
  const subset = (policy: 'fixed' | 'first-compatible' | 'adaptive') => report.results[policy].filter((entry) => holdout.has(entry.caseId));
  const devSubset = (policy: 'fixed' | 'first-compatible' | 'adaptive') => report.results[policy].filter((entry) => dev.has(entry.caseId));
  const rate = (rows: typeof report.results.fixed, predicate: (row: typeof report.results.fixed[number]) => boolean): number => rows.length ? Math.round((rows.filter(predicate).length / rows.length) * 1000) / 1000 : 0;
  const verified = (rows: typeof report.results.fixed): number | null => {
    const executions = rows.map((row) => row.execution).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
    return executions.length ? Math.round((executions.filter((entry) => entry.verified).length / executions.length) * 1000) / 1000 : null;
  };
  const baseline = subset('fixed');
  const treatment = subset('adaptive');
  const ablation = subset('first-compatible');
  const baselineSelection = rate(baseline, (row) => row.acceptable);
  const treatmentSelection = rate(treatment, (row) => row.acceptable);
  const baselineConstraint = rate(baseline, (row) => row.constraintPreserved);
  const treatmentConstraint = rate(treatment, (row) => row.constraintPreserved);
  const baselineVerified = verified(baseline);
  const treatmentVerified = verified(treatment);
  const metrics: ResearchMetric[] = [
    { name: 'selection_accuracy', baseline: baselineSelection, treatment: treatmentSelection, delta: Math.round((treatmentSelection - baselineSelection) * 1000) / 1000, passed: treatmentSelection >= baselineSelection },
    { name: 'constraint_preservation', baseline: baselineConstraint, treatment: treatmentConstraint, delta: Math.round((treatmentConstraint - baselineConstraint) * 1000) / 1000, passed: treatmentConstraint >= baselineConstraint },
    { name: 'verified_execution_rate', baseline: baselineVerified, treatment: treatmentVerified, delta: baselineVerified !== null && treatmentVerified !== null ? Math.round((treatmentVerified - baselineVerified) * 1000) / 1000 : null, passed: baselineVerified === null || treatmentVerified === null ? true : treatmentVerified >= baselineVerified },
  ];
  const devMetrics = {
    fixed: rate(devSubset('fixed'), (row) => row.acceptable),
    adaptive: rate(devSubset('adaptive'), (row) => row.acceptable),
    ablation: rate(ablation, (row) => row.acceptable),
  };
  const result: ResearchResult = !baseline.length || !treatment.length
    ? 'inconclusive'
    : treatmentSelection > baselineSelection && (baselineVerified === null || treatmentVerified === null || treatmentVerified >= baselineVerified)
      ? 'supported'
      : treatmentSelection < baselineSelection ? 'refuted' : 'inconclusive';
  return {
    status: 'completed', result, metrics,
    evidence: { suiteVersion: report.suiteVersion, holdoutCases: [...holdout], devCases: [...dev], devSelection: devMetrics, baseline: baseline.map((row) => ({ caseId: row.caseId, tool: row.selectedTool, acceptable: row.acceptable, verified: row.execution?.verified ?? null })), treatment: treatment.map((row) => ({ caseId: row.caseId, tool: row.selectedTool, acceptable: row.acceptable, verified: row.execution?.verified ?? null })) },
    limitations: [
      'This is a fixed regression suite, not a production capacity sample.',
      'Selection metrics are deterministic; execution metrics cover only cases that actually execute a tool.',
      'The holdout is declared by case ID, but the same author selected both development and holdout cases.',
    ],
  };
}

const VERIFICATION_CASES = [
  { id: 'assignment', tool: 'or.assignment', input: { model: { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] } } },
  { id: 'linear-program', tool: 'or.solve_lp', input: { model: { sense: 'minimize', objective: [{ var: 'x', coeff: 1 }], constraints: [{ name: 'c', terms: [{ var: 'x', coeff: 1 }], op: '>=', rhs: 2 }], bounds: { x: { lower: 0 } } } } },
  { id: 'employee-schedule', tool: 'or.employee_schedule', input: { model: { employees: [{ id: 'e', name: 'E', hourlyCost: 10, availability: ['s'], maxAssignments: 1 }], shifts: [{ id: 's', name: 'S', demand: 1 }] } } },
  { id: 'tsp', tool: 'routing.tsp', input: { model: { points: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 1, y: 0 }, { id: 'c', x: 1, y: 1 }] } } },
  { id: 'vrp', tool: 'routing.vrp', input: { model: { depots: [{ id: 'd', x: 0, y: 0 }], customers: [{ id: 'a', x: 1, y: 1, demand: 2 }, { id: 'b', x: 2, y: 2, demand: 2 }], vehicles: [{ id: 'v', capacity: 4 }] } } },
];

function mutateOutput(output: unknown): unknown {
  if (!isRecord(output)) return { invalid: true };
  const clone = JSON.parse(JSON.stringify(output)) as Record<string, unknown>;
  if (Array.isArray(clone['assignment'])) { clone['assignment'] = []; return clone; }
  if (isRecord(clone['schedule'])) { clone['schedule'] = {}; return clone; }
  if (Array.isArray(clone['tour'])) { clone['tour'] = ['__invalid__']; return clone; }
  if (Array.isArray(clone['routes'])) { clone['routes'] = [{ vehicleId: 'missing', stops: [] }]; return clone; }
  if (isRecord(clone['solution'])) { clone['solution'] = {}; return clone; }
  return { invalid: true };
}

async function runVerificationKernel(input: { workspaceId: string; manifest: ResearchManifest; actor: string }): Promise<KernelOutput> {
  const dev = new Set(input.manifest.devCases);
  const holdout = new Set(input.manifest.holdoutCases);
  let invalidRejected = 0;
  let validAccepted = 0;
  let holdoutInvalidRejected = 0;
  let holdoutTotal = 0;
  const evidence: Array<Record<string, unknown>> = [];
  for (const entry of VERIFICATION_CASES) {
    const result = await runTool(entry.tool, entry.input, { workspaceId: input.workspaceId, actor: input.actor, permissions: new Set(['*']) });
    if (!result.ok) {
      evidence.push({ id: entry.id, tool: entry.tool, ok: false, error: String(result.error).slice(0, 200) });
      continue;
    }
    const valid = verifyIndependently({ tool: entry.tool, toolInput: entry.input, toolOk: true, output: result.output, error: null, evidence: [] });
    const semantics = assessToolResult(entry.tool, true, result.output, null);
    if (valid.passed && semantics.acceptable) validAccepted += 1;
    const mutation = mutateOutput(result.output);
    const invalid = verifyIndependently({ tool: entry.tool, toolInput: entry.input, toolOk: true, output: mutation, error: null, evidence: [] });
    const invalidSemantics = assessToolResult(entry.tool, true, mutation, null);
    const rejected = !invalid.passed || !invalidSemantics.acceptable;
    if (rejected) invalidRejected += 1;
    if (holdout.has(entry.id)) {
      holdoutTotal += 1;
      if (rejected) holdoutInvalidRejected += 1;
    }
    evidence.push({ id: entry.id, tool: entry.tool, validAccepted: valid.passed && semantics.acceptable, invalidRejected: rejected, holdout: holdout.has(entry.id), dev: dev.has(entry.id) });
  }
  const total = VERIFICATION_CASES.length;
  const sensitivity = total ? Math.round((invalidRejected / total) * 1000) / 1000 : 0;
  const specificity = total ? Math.round((validAccepted / total) * 1000) / 1000 : 0;
  const holdoutSensitivity = holdoutTotal ? Math.round((holdoutInvalidRejected / holdoutTotal) * 1000) / 1000 : 0;
  const metrics: ResearchMetric[] = [
    { name: 'invalid_output_rejection', baseline: 0, treatment: sensitivity, delta: sensitivity, passed: sensitivity > 0 },
    { name: 'valid_output_acceptance', baseline: 1, treatment: specificity, delta: Math.round((specificity - 1) * 1000) / 1000, passed: specificity >= 1 },
    { name: 'holdout_invalid_rejection', baseline: 0, treatment: holdoutSensitivity, delta: holdoutSensitivity, passed: holdoutSensitivity > 0 },
  ];
  const result: ResearchResult = total === 0 ? 'inconclusive' : sensitivity === 1 && specificity === 1 ? 'supported' : sensitivity < 0.5 ? 'refuted' : 'inconclusive';
  return {
    status: 'completed', result, metrics,
    evidence: { cases: evidence, holdoutCases: [...holdout], devCases: [...dev] },
    limitations: [
      'Mutations are deterministic invalid outputs, not adversarial examples discovered by an attacker.',
      'Verifier coverage is tool-specific and may not transfer to unseen tools.',
      'A verifier can reject a valid but unusual output; specificity is measured on this small case set.',
    ],
  };
}

async function runLanguageKernel(input: { manifest: ResearchManifest }): Promise<KernelOutput> {
  const report = runLanguageBenchmark();
  const baseline = report.metrics['json-plan'];
  const sx = report.metrics['wora-sx'];
  const graph = report.metrics['wora-graph'];
  const sxSupported = report.comparisons.find((entry) => entry.candidate === 'wora-sx')?.supported ?? false;
  const graphSupported = report.comparisons.find((entry) => entry.candidate === 'wora-graph')?.supported ?? false;
  const metrics: ResearchMetric[] = [
    { name: 'heldout_accuracy', baseline: baseline.heldoutAccuracy, treatment: Math.max(sx.heldoutAccuracy, graph.heldoutAccuracy), delta: Math.round((Math.max(sx.heldoutAccuracy, graph.heldoutAccuracy) - baseline.heldoutAccuracy) * 1000) / 1000, passed: Math.max(sx.heldoutAccuracy, graph.heldoutAccuracy) >= baseline.heldoutAccuracy },
    { name: 'round_trip_rate', baseline: baseline.roundTripRate, treatment: Math.min(sx.roundTripRate, graph.roundTripRate), delta: Math.round((Math.min(sx.roundTripRate, graph.roundTripRate) - baseline.roundTripRate) * 1000) / 1000, passed: sx.roundTripRate === 1 && graph.roundTripRate === 1 },
    { name: 'malformed_rejection_rate', baseline: baseline.malformedRejectionRate, treatment: Math.min(sx.malformedRejectionRate, graph.malformedRejectionRate), delta: Math.round((Math.min(sx.malformedRejectionRate, graph.malformedRejectionRate) - baseline.malformedRejectionRate) * 1000) / 1000, passed: sx.malformedRejectionRate === 1 && graph.malformedRejectionRate === 1 },
    { name: 'mean_bytes_wora_sx', baseline: baseline.meanBytes, treatment: sx.meanBytes, delta: Math.round((sx.meanBytes - baseline.meanBytes) * 1000) / 1000, passed: sx.meanBytes < baseline.meanBytes },
  ];
  return {
    status: 'completed',
    result: sxSupported || graphSupported ? 'supported' : 'refuted',
    metrics,
    evidence: { suiteVersion: report.suiteVersion, digest: languageBenchmarkDigest(report), metrics: report.metrics, comparisons: report.comparisons, recommendation: report.recommendation, tasks: report.tasks, designs: LANGUAGE_CANDIDATE_DESIGNS, priorArt: LANGUAGE_PRIOR_ART },
    limitations: report.limitations,
  };
}

async function runExtensionManifestKernel(): Promise<KernelOutput> {
  const report = runExtensionManifestExperiment();
  const values = report.metrics;
  const metrics: ResearchMetric[] = [
    researchMetric('invalid_manifest_rejection', 0, values.invalidManifestRejection, values.invalidManifestRejection === 1),
    researchMetric('valid_manifest_acceptance', 1, values.validManifestAcceptance, values.validManifestAcceptance === 1),
    researchMetric('high_risk_permission_approval', 0, values.highRiskPermissionApproval, values.highRiskPermissionApproval === 1),
    researchMetric('holdout_invalid_rejection', 0, values.holdoutInvalidRejection, values.holdoutInvalidRejection === 1),
  ];
  const supported = metrics.every((entry) => entry.passed) && values.ablationHighRiskApproval === 0;
  return {
    status: 'completed',
    result: supported ? 'supported' : 'refuted',
    metrics,
    evidence: {
      suiteVersion: 'extension-manifest/v1',
      digest: report.digest,
      metrics: values,
      ablation: { name: 'schema-only without permission review', highRiskApproval: values.ablationHighRiskApproval },
      cases: report.cases,
    },
    limitations: [
      'The fixtures are deterministic and do not execute any plugin or skill.',
      'This measures the manifest boundary, not the runtime sandbox or MCP process isolation.',
      'A malicious package can still be dangerous after passing manifest validation; install-time review and runtime isolation remain required.',
    ],
  };
}

async function executeKernel(input: { workspaceId: string; manifest: ResearchManifest; actor: string }): Promise<KernelOutput> {
  const kernel = getResearchKernel(input.manifest.kind);
  if (!kernel) throw new Error(`No registered research kernel for kind: ${input.manifest.kind}`);
  return kernel.run(input);
}

function recordEngineeringProposal(input: { workspaceId: string; manifest: ResearchManifest; run: ResearchRun; actor: string }): void {
  const db = getOsDb();
  const content = {
    schemaVersion: '1.0',
    runId: input.run.id,
    manifestId: input.manifest.id,
    title: `Engineering proposal from ${input.manifest.title}`.slice(0, 300),
    expectedBenefit: input.run.metrics.filter((metric) => metric.passed).map((metric) => `${metric.name}: ${metric.baseline} -> ${metric.treatment}`),
    regressionTests: ['Run the focused research-loop suite', 'Run the full API suite', 'Re-run the same manifest and compare the digest'],
    rollbackPlan: 'Keep the proposal as a draft branch; do not merge or deploy without owner review and a passing full suite.',
    evidence: { metrics: input.run.metrics, limitations: input.run.limitations, reproducible: input.manifest.reproducibility },
    status: 'proposed-not-merged',
    createdAt: nowIso(),
  };
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, NULL, ?, ?, 'research-engineering-proposal', ?, ?)`)
    .run(newId('rep'), input.workspaceId, `engineering-proposal:${input.run.id}`, JSON.stringify(redactSecrets(content).value), nowIso());
  recordKnowledge({
    workspaceId: input.workspaceId, kind: 'engineering_decision', title: `research-proposal:${input.run.id}`,
    content: `Supported research run ${input.run.id} produced a draft engineering proposal. No merge or deployment was performed.`,
    provenance: `research-loop:${input.manifest.id}`, relatedType: 'research-run', relatedId: input.run.id,
    confidence: 0.6, evidence: { metrics: input.run.metrics, limitations: input.run.limitations }, actor: input.actor,
  });
}

export function listEngineeringProposals(workspaceId: string, limit = 20): Array<Record<string, unknown>> {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);
  const rows = getOsDb().prepare("SELECT id, name, content, created_at FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-engineering-proposal' ORDER BY created_at DESC LIMIT ?")
    .all(workspaceId, bounded) as Array<{ id: string; name: string; content: string; created_at: string }>;
  return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, ...parseJson<Record<string, unknown>>(row.content, {}) }));
}

export async function runResearchManifest(input: {
  workspaceId: string; manifestId: string; actor?: string; ownerToken?: string; leaseTtlMs?: number; heartbeatMs?: number;
  nowMs?: number; kernel?: (input: { workspaceId: string; manifest: ResearchManifest; actor: string }) => Promise<KernelOutput>;
  backlogGuard?: { ownerToken: string; fencing: number }; workspaceGuard?: { ownerToken: string; fencing: number };
  beforeCommit?: () => void;
}): Promise<ResearchRun> {
  const actor = input.actor ?? 'research-loop';
  const manifest = getResearchManifest(input.workspaceId, input.manifestId);
  if (!manifest) throw new Error('Research manifest not found');
  if (manifest.status === 'completed') {
    const existing = getOsDb().prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND manifest_id = ? ORDER BY created_at DESC LIMIT 1').get(input.workspaceId, manifest.id) as Record<string, unknown> | undefined;
    if (existing) return rowToRun(existing);
  }
  if (manifest.status === 'rejected') throw new Error('Research manifest is rejected and cannot run');
  const errors = validateResearchManifest(manifest);
  if (errors.length) throw new Error(`Manifest validation failed: ${errors.join('; ')}`);

  const failedRuns = Number((getOsDb().prepare("SELECT COUNT(*) AS n FROM os_research_runs WHERE workspace_id = ? AND manifest_id = ? AND status = 'failed'").get(input.workspaceId, manifest.id) as { n?: number } | undefined)?.n ?? 0);
  const runKey = `${manifest.fingerprint}:run${failedRuns + 1}`;
  const ownerToken = input.ownerToken ?? newId('rlo');
  const ttlMs = boundedLeaseTtl(input.leaseTtlMs);
  const claim = claimResearchRun({ workspaceId: input.workspaceId, manifestId: manifest.id, runKey, ownerToken, ttlMs, nowMs: input.nowMs });
  if (!claim.claimed) {
    if (claim.existing) return claim.existing;
    throw new ResearchLeaseConflict(claim.reason ?? 'manifest run is owned by another worker');
  }
  const lease = claim.lease!;
  let heartbeatLost = false;
  const started = Date.now();
  const clock = () => input.nowMs === undefined ? Date.now() : input.nowMs + (Date.now() - started);
  const timer = setInterval(() => {
    const renewed = renewResearchRunLease({ workspaceId: input.workspaceId, runKey, ownerToken, fencing: lease.fencing, ttlMs, nowMs: clock() });
    if (!renewed) heartbeatLost = true;
  }, heartbeatInterval(ttlMs, input.heartbeatMs));
  timer.unref?.();

  try {
    const output = input.kernel
      ? await input.kernel({ workspaceId: input.workspaceId, manifest, actor })
      : await executeKernel({ workspaceId: input.workspaceId, manifest, actor });
    if (heartbeatLost) throw new ResearchLeaseConflict('manifest run lease heartbeat was lost during execution');
    input.beforeCommit?.();
    const run: ResearchRun = {
      id: newId('rrn'), workspaceId: input.workspaceId, manifestId: manifest.id, runKey, status: output.status, result: output.result,
      metrics: output.metrics, evidence: redactSecrets(output.evidence).value, limitations: output.limitations, durationMs: Date.now() - started, createdAt: nowIso(),
    };
    const finalized = finalizeResearchRun({
      workspaceId: input.workspaceId, manifestId: manifest.id, backlogId: manifest.backlogId, runKey, ownerToken, fencing: lease.fencing,
      run, manifestStatus: 'completed', backlogStatus: output.result === 'refuted' ? 'rejected' : 'completed', outcome: output.result,
      lastError: output.result === 'supported' ? '' : 'result is not supporting evidence', backlogGuard: input.backlogGuard,
      workspaceGuard: input.workspaceGuard, nowMs: clock(),
    });
    try {
      recordKnowledge({
        workspaceId: input.workspaceId, kind: output.result === 'supported' ? 'experiment_result' : output.result === 'refuted' ? 'failed_approach' : 'experiment_result',
        title: `research-run:${finalized.id}`, content: `Research run ${finalized.id} for "${manifest.title}" returned ${output.result}.`,
        provenance: `research-loop:${manifest.id}`, relatedType: 'research-run', relatedId: finalized.id,
        confidence: output.result === 'supported' ? 0.65 : output.result === 'refuted' ? 0.5 : 0.3,
        evidence: { metrics: finalized.metrics, limitations: finalized.limitations, reproducible: manifest.reproducibility }, actor,
      });
      if (output.result === 'supported') recordEngineeringProposal({ workspaceId: input.workspaceId, manifest, run: finalized, actor });
    } catch { /* the committed run remains authoritative if an additive record fails */ }
    audit(getOsDb(), { workspaceId: input.workspaceId, actor, action: 'research.run.completed', subject: finalized.id, detail: { manifestId: manifest.id, result: finalized.result, metrics: finalized.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`) } });
    return finalized;
  } catch (error) {
    if (error instanceof ResearchLeaseConflict) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const failedRun: ResearchRun = {
      id: newId('rrn'), workspaceId: input.workspaceId, manifestId: manifest.id, runKey, status: 'failed', result: 'inconclusive',
      metrics: [], evidence: { error: message.slice(0, 1000) }, limitations: ['The kernel failed before producing a valid result.'], durationMs: Date.now() - started, createdAt: nowIso(),
    };
    const finalized = finalizeResearchRun({
      workspaceId: input.workspaceId, manifestId: manifest.id, backlogId: manifest.backlogId, runKey, ownerToken, fencing: lease.fencing,
      run: failedRun, manifestStatus: 'failed', backlogStatus: 'failed', outcome: 'failed', lastError: message,
      backlogGuard: input.backlogGuard, workspaceGuard: input.workspaceGuard, nowMs: clock(),
    });
    audit(getOsDb(), { workspaceId: input.workspaceId, actor, action: 'research.run.failed', subject: finalized.id, detail: { manifestId: manifest.id, error: message.slice(0, 500) } });
    return finalized;
  } finally {
    clearInterval(timer);
  }
}

function cyclesToday(workspaceId: string): number {
  return getResearchDailyAdmission(workspaceId).admitted;
}

function maxCyclesPerDay(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env['WORA_RESEARCH_MAX_CYCLES_PER_DAY']);
  const ceiling = env['NODE_ENV'] === 'test' && env['WORA_RESEARCH_SOAK'] === '1' ? 200 : 24;
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 1), ceiling) : 6;
}

function cooldownMs(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env['WORA_RESEARCH_COOLDOWN_MS']);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 60_000), 24 * 60 * 60_000) : DEFAULT_COOLDOWN_MS;
}

function finishResearchCycle(input: {
  workspaceId: string; cycleId: string; ownerToken: string; fencing: number; nowMs?: number;
  status: 'completed' | 'failed' | 'skipped'; reason?: string; error?: string; manifestId?: string | null; runId?: string | null;
}): { cycle: ResearchCycle; committed: boolean } {
  const db = getOsDb();
  const nowMs = input.nowMs ?? Date.now();
  const nowText = isoFromMs(nowMs);
  const updated = db.prepare(`UPDATE os_research_cycles SET status = ?, reason = ?, error = ?, manifest_id = COALESCE(?, manifest_id),
    run_id = COALESCE(?, run_id), completed_at = ?
    WHERE workspace_id = ? AND id = ? AND status = 'started' AND owner_token = ? AND lease_fencing = ?
      AND EXISTS (SELECT 1 FROM os_research_workspace_leases WHERE workspace_id = ? AND owner_token = ? AND fencing = ? AND expires_at > ?)`)
    .run(input.status, (input.reason ?? '').slice(0, 1000), (input.error ?? '').slice(0, 1000), input.manifestId ?? null, input.runId ?? null, nowText,
      input.workspaceId, input.cycleId, input.ownerToken, input.fencing, input.workspaceId, input.ownerToken, input.fencing, nowMs);
  const row = db.prepare('SELECT * FROM os_research_cycles WHERE workspace_id = ? AND id = ?').get(input.workspaceId, input.cycleId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('Research cycle not found');
  return { cycle: rowToCycle(row), committed: Number(updated.changes) === 1 };
}

export async function researchLoopTick(input: {
  workspaceId: string; actor?: string; force?: boolean; env?: NodeJS.ProcessEnv; nowMs?: number;
  leaseTtlMs?: number; heartbeatMs?: number; ownerToken?: string; cycleId?: string;
  kernel?: (input: { workspaceId: string; manifest: ResearchManifest; actor: string }) => Promise<KernelOutput>;
}): Promise<{ acted: boolean; reason: string; cycle?: ResearchCycle; manifest?: ResearchManifest; run?: ResearchRun }> {
  const workspaceId = input.workspaceId;
  const actor = input.actor ?? 'research-loop';
  const autonomy = getAutonomyState(workspaceId);
  if (!autonomy.enabled) return { acted: false, reason: 'autonomous research is paused by the owner' };
  const program = getAsiProgram(workspaceId);
  if (!program) return { acted: false, reason: 'no ASI program exists; bootstrap it before starting the research loop' };
  const budget = executionBudgetSnapshot(workspaceId);
  if (!budget.allowed) return { acted: false, reason: `execution budget stop: ${budget.stopReason}` };
  const pressure = resourcePressure(workspaceId);
  if (pressure.blocked) return { acted: false, reason: `resource pressure: ${pressure.reasons.join('; ')}` };
  const state = getResearchLoopState(workspaceId);
  if (!input.force && state.nextCycleAt && Date.parse(state.nextCycleAt) > Date.now()) return { acted: false, reason: `research backoff until ${state.nextCycleAt}` };

  const ownerToken = input.ownerToken ?? newId('rlo');
  const cycleId = input.cycleId ?? newId('rcy');
  const ttlMs = boundedLeaseTtl(input.leaseTtlMs);
  const begin = beginResearchCycle({
    workspaceId, ownerToken, cycleId, ttlMs, nowMs: input.nowMs,
    maxCyclesPerDay: maxCyclesPerDay(input.env), day: input.nowMs === undefined ? undefined : dayKey(input.nowMs),
  });
  if (!begin.admitted) return { acted: false, reason: begin.reason ?? 'research cycle was not admitted' };
  const lease = begin.lease!;
  const startedReal = Date.now();
  const clock = () => input.nowMs === undefined ? Date.now() : input.nowMs + (Date.now() - startedReal);
  let heartbeatLost = false;
  const timer = setInterval(() => {
    const renewed = renewResearchWorkspaceLease({ workspaceId, ownerToken, fencing: lease.fencing, ttlMs, nowMs: clock() });
    if (!renewed) heartbeatLost = true;
  }, heartbeatInterval(ttlMs, input.heartbeatMs));
  timer.unref?.();

  try {
    if (!getAutonomyState(workspaceId).enabled) {
      const finished = finishResearchCycle({ workspaceId, cycleId, ownerToken, fencing: lease.fencing, nowMs: clock(), status: 'skipped', reason: 'autonomy paused after cycle admission' });
      return { acted: false, reason: finished.committed ? 'autonomous research is paused by the owner' : 'workspace lease was lost before the cycle could be closed', cycle: finished.cycle };
    }
    const budgetAfterAdmission = executionBudgetSnapshot(workspaceId);
    if (!budgetAfterAdmission.allowed) {
      const finished = finishResearchCycle({ workspaceId, cycleId, ownerToken, fencing: lease.fencing, nowMs: clock(), status: 'skipped', reason: `execution budget stop: ${budgetAfterAdmission.stopReason}` });
      return { acted: false, reason: finished.committed ? `execution budget stop: ${budgetAfterAdmission.stopReason}` : 'workspace lease was lost before the cycle could be closed', cycle: finished.cycle };
    }
    let item = claimResearchBacklog({ workspaceId, ownerToken, fencing: lease.fencing, ttlMs, nowMs: input.nowMs });
    if (!item) {
      generateResearchBacklog({ workspaceId, actor });
      item = claimResearchBacklog({ workspaceId, ownerToken, fencing: lease.fencing, ttlMs, nowMs: input.nowMs });
    }
    if (!item) {
      const finished = finishResearchCycle({ workspaceId, cycleId, ownerToken, fencing: lease.fencing, nowMs: clock(), status: 'skipped', reason: 'no eligible research candidate; backlog generation produced no new question' });
      if (!finished.committed) return { acted: false, reason: 'workspace lease was lost before the idle cycle could be recorded', cycle: finished.cycle };
      const next = isoFromMs((input.nowMs ?? Date.now()) + cooldownMs(input.env));
      recordResearchIdle({ workspaceId, nextCycleAt: next, reason: 'no eligible candidate', nowMs: input.nowMs });
      return { acted: false, reason: finished.cycle.reason, cycle: finished.cycle };
    }
    if (heartbeatLost) throw new ResearchLeaseConflict('workspace lease heartbeat was lost before the candidate started');
    const manifest = promoteBacklogItem({ workspaceId, backlogId: item.id, actor });
    const run = await runResearchManifest({
      workspaceId, manifestId: manifest.id, actor, ownerToken, leaseTtlMs: ttlMs, heartbeatMs: input.heartbeatMs, nowMs: input.nowMs,
      kernel: input.kernel,
      backlogGuard: { ownerToken, fencing: lease.fencing },
      workspaceGuard: { ownerToken, fencing: lease.fencing },
      beforeCommit: () => {
        const guard = executionBudgetSnapshot(workspaceId);
        if (!guard.allowed) throw new Error(`execution budget stop: ${guard.stopReason}`);
      },
    });
    if (run.status === 'failed') throw new Error(`research run failed: ${String(run.evidence['error'] ?? 'unknown error').slice(0, 500)}`);
    if (heartbeatLost) throw new ResearchLeaseConflict('workspace lease heartbeat was lost during the research run');
    const finishedAt = clock();
    const next = isoFromMs(finishedAt + cooldownMs(input.env));
    const finished = finishResearchCycle({ workspaceId, cycleId, ownerToken, fencing: lease.fencing, nowMs: finishedAt, status: 'completed', reason: `${run.result}; next cycle after ${next}`, manifestId: manifest.id, runId: run.id });
    if (!finished.committed) return { acted: false, reason: 'workspace lease was lost before the cycle completion could be recorded', cycle: finished.cycle, manifest, run };
    recordResearchSuccess({ workspaceId, nextCycleAt: next, nowMs: finishedAt });
    try { refreshAsiRoadmap(workspaceId, actor); } catch { /* roadmap is additive */ }
    try { generateAsiReport({ workspaceId, period: 'weekly', actor }); } catch { /* report is additive */ }
    return { acted: true, reason: `executed ${manifest.kind}: ${run.result}`, cycle: finished.cycle, manifest, run };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const finishedAt = clock();
    const conflict = error instanceof ResearchLeaseConflict;
    const finished = finishResearchCycle({
      workspaceId, cycleId, ownerToken, fencing: lease.fencing, nowMs: finishedAt, status: 'failed',
      reason: conflict ? 'lease ownership lost before commit' : 'candidate failed before a valid run', error: message,
    });
    if (!finished.committed) return { acted: false, reason: `research lease lost: ${message}`, cycle: finished.cycle };
    if (conflict) return { acted: false, reason: `research lease conflict: ${message}`, cycle: finished.cycle };
    recordResearchFailure({ workspaceId, lastError: message, nowMs: finishedAt });
    return { acted: false, reason: `research cycle failed: ${message}`, cycle: finished.cycle };
  } finally {
    clearInterval(timer);
    releaseResearchWorkspaceLease({ workspaceId, ownerToken, fencing: lease.fencing, nowMs: clock() });
  }
}


function validateRoutingKernel(manifest: ResearchManifest): string[] {
  const ids = new Set(DECISION_QUALITY_CASES.map((entry) => entry.id));
  if (manifest.devCases.some((id) => !ids.has(id)) || manifest.holdoutCases.some((id) => !ids.has(id))) {
    return ['routing manifest references an unknown decision-quality case'];
  }
  return [];
}

function validateLanguageKernel(manifest: ResearchManifest): string[] {
  const errors: string[] = [];
  const ids = new Set(LANGUAGE_TASKS.map((task) => task.id));
  if (manifest.devCases.some((id) => !ids.has(id)) || manifest.holdoutCases.some((id) => !ids.has(id))) errors.push('language manifest references an unknown task');
  if (manifest.holdoutCases.some((id) => LANGUAGE_TASKS.find((task) => task.id === id)?.split !== 'heldout')) errors.push('language holdout contains a development task');
  const expectedDev = LANGUAGE_TASKS.filter((task) => task.split === 'dev').map((task) => task.id).sort();
  const expectedHoldout = LANGUAGE_TASKS.filter((task) => task.split === 'heldout').map((task) => task.id).sort();
  if (JSON.stringify([...manifest.devCases].sort()) !== JSON.stringify(expectedDev)) errors.push('language manifest must use the declared development split');
  if (JSON.stringify([...manifest.holdoutCases].sort()) !== JSON.stringify(expectedHoldout)) errors.push('language manifest must use the declared holdout split');
  return errors;
}

function validateExtensionManifestKernel(manifest: ResearchManifest): string[] {
  const errors: string[] = [];
  const ids = new Set(EXTENSION_MANIFEST_CASES.map((entry) => entry.id));
  if (manifest.devCases.some((id) => !ids.has(id)) || manifest.holdoutCases.some((id) => !ids.has(id))) errors.push('extension manifest experiment references an unknown case');
  const expectedDev = EXTENSION_MANIFEST_CASES.filter((entry) => entry.split === 'dev').map((entry) => entry.id).sort();
  const expectedHoldout = EXTENSION_MANIFEST_CASES.filter((entry) => entry.split === 'holdout').map((entry) => entry.id).sort();
  if (JSON.stringify([...manifest.devCases].sort()) !== JSON.stringify(expectedDev)) errors.push('extension manifest experiment must use the declared development split');
  if (JSON.stringify([...manifest.holdoutCases].sort()) !== JSON.stringify(expectedHoldout)) errors.push('extension manifest experiment must use the declared holdout split');
  return errors;
}

function registerBuiltinResearchKernels(): void {
  if (getResearchKernel('routing_holdout')) return;
  registerResearchKernel({
    kind: 'routing_holdout', label: 'Routing under constraints',
    description: 'Compares fixed, first-compatible and adaptive routing on a declared development/holdout split.',
    version: '1.0.0', costTier: 'free-local', devCases: ROUTING_DEV, holdoutCases: ROUTING_HOLDOUT,
    metrics: ['selection_accuracy', 'constraint_preservation', 'verified_execution_rate'], seed: 3103,
    baseline: 'fixed policy', treatment: 'contextual adaptive policy', ablation: 'first-compatible policy',
    holdout: 'assignment-side-constraint, TSP, VRP and Bayes update are held out',
    hypothesis: 'Contextual adaptive routing will improve the primary metric over a fixed policy on the declared held-out cases without reducing verification quality.',
    validate: validateRoutingKernel, run: runRoutingKernel,
  });
  registerResearchKernel({
    kind: 'verification_mutation', label: 'Verification discrimination',
    description: 'Mutates real tool outputs and measures independent rejection of invalid outputs.',
    version: '1.0.0', costTier: 'free-local', devCases: VERIFICATION_DEV, holdoutCases: VERIFICATION_HOLDOUT,
    metrics: ['invalid_output_rejection', 'valid_output_acceptance', 'holdout_invalid_rejection'], seed: 3102,
    baseline: 'trust executor output', treatment: 'independent verification + result semantics', ablation: 'verification disabled',
    holdout: 'employee scheduling, TSP and VRP are held out from assignment/LP',
    hypothesis: 'Independent verification and result semantics will reject invalid outputs and preserve valid acceptance on held-out tools better than trusting the executor.',
    validate: () => [], run: runVerificationKernel,
  });
  registerResearchKernel({
    kind: 'language_roundtrip', label: 'Language round-trip',
    description: 'Measures held-out accuracy, round-trip correctness, malformed rejection and bytes for declared language designs.',
    version: '1.0.0', costTier: 'free-local', devCases: LANGUAGE_DEV, holdoutCases: LANGUAGE_HOLDOUT,
    metrics: ['heldout_accuracy', 'round_trip_rate', 'malformed_rejection_rate', 'mean_bytes'], seed: 3101,
    baseline: 'json-plan', treatment: 'wora-sx + wora-graph', ablation: 'no representation candidate',
    holdout: 'four held-out language tasks declared before measurement',
    hypothesis: 'At least one representation candidate will preserve held-out accuracy, round-trip correctness and malformed-input rejection while encoding in fewer bytes than the JSON-plan baseline.',
    validate: validateLanguageKernel, run: runLanguageKernel,
  });
  registerResearchKernel({
    kind: 'extension_manifest_integrity', label: 'Extension manifest integrity',
    description: 'Measures strict manifest validation and permission-sensitivity review on declared extension fixtures.',
    version: '1.0.0', costTier: 'free-local',
    devCases: EXTENSION_MANIFEST_CASES.filter((entry) => entry.split === 'dev').map((entry) => entry.id),
    holdoutCases: EXTENSION_MANIFEST_CASES.filter((entry) => entry.split === 'holdout').map((entry) => entry.id),
    metrics: ['invalid_manifest_rejection', 'valid_manifest_acceptance', 'high_risk_permission_approval', 'holdout_invalid_rejection'],
    seed: 3104, baseline: 'accept every manifest', treatment: 'strict schema, compatibility and permission sensitivity',
    ablation: 'schema validation without permission review',
    holdout: 'dangerous environment, incompatible WORA range, native community plugin and HTTP plugin without URL are held out',
    hypothesis: 'Strict manifest validation plus permission-sensitivity review will reject invalid manifests and flag high-risk permissions on held-out cases without rejecting valid packages.',
    validate: validateExtensionManifestKernel, run: runExtensionManifestKernel,
  });
}

registerBuiltinResearchKernels();

/** Read-only catalog of registered experiment kinds. */
export function researchKernelCatalog(): ReturnType<typeof listResearchKernels> {
  return listResearchKernels();
}

export function researchLoopSnapshot(workspaceId: string): Record<string, unknown> {
  const state = getResearchLoopState(workspaceId);
  const backlog = listResearchBacklog(workspaceId, 100);
  const manifests = listResearchManifests(workspaceId, 50);
  const runs = listResearchRuns(workspaceId, 50);
  const cycles = listResearchCycles(workspaceId, 50);
  const latestLanguage = runs.find((run) => manifests.find((manifest) => manifest.id === run.manifestId)?.kind === 'language_roundtrip');
  return {
    schemaVersion: RESEARCH_LOOP_SCHEMA_VERSION,
    state,
    workspaceLease: (() => {
      const lease = getResearchWorkspaceLease(workspaceId);
      return lease ? { workspaceId: lease.workspaceId, fencing: lease.fencing, cycleId: lease.cycleId, manifestId: lease.manifestId, acquiredAt: lease.acquiredAt, heartbeatAt: lease.heartbeatAt, expiresAt: lease.expiresAt } : null;
    })(),
    dailyAdmission: getResearchDailyAdmission(workspaceId),
    counts: {
      proposed: backlog.filter((item) => item.status === 'proposed').length,
      ready: backlog.filter((item) => item.status === 'ready').length,
      completed: backlog.filter((item) => item.status === 'completed').length,
      failed: backlog.filter((item) => item.status === 'failed').length,
      blocked: backlog.filter((item) => item.status === 'blocked').length,
      rejected: backlog.filter((item) => item.status === 'rejected').length,
      manifests: manifests.length,
      runs: runs.length,
      cyclesToday: cyclesToday(workspaceId),
    },
    backlog: backlog.slice(0, 30),
    manifests: manifests.slice(0, 20),
    runs: runs.slice(0, 20),
    cycles: cycles.slice(0, 20),
    nextCandidate: backlog.find((item) => item.status === 'proposed' || item.status === 'ready') ?? null,
    kernels: listResearchKernels(),
    latestLanguageRun: latestLanguage ?? null,
    engineeringProposals: listEngineeringProposals(workspaceId, 10),
    limits: { maxCyclesPerDay: maxCyclesPerDay(), cooldownMs: cooldownMs(), maxAttempts: MAX_ATTEMPTS, backoffCapMs: MAX_BACKOFF_MS, leaseTtlMs: DEFAULT_LEASE_TTL_MS },
    limitations: [
      'Research execution is deterministic and local; no model training, paid API or GPU is used.',
      'Generated candidates are proposals, not facts; they remain unverified until a stored run and independent verification support them.',
      'The loop selects one candidate per cycle and backs off after failures; it cannot create an unbounded execution storm.',
      'Engineering proposals are draft artifacts; no branch, PR, merge or deployment is created automatically.',
    ],
  };
}

/** Read-only language surface for the owner UI and API. */
export function languageDiscoverySnapshot(): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    priorArt: LANGUAGE_PRIOR_ART,
    designs: LANGUAGE_CANDIDATE_DESIGNS,
    tasks: LANGUAGE_TASKS.map((task) => ({ id: task.id, split: task.split, tags: task.tags, description: task.description })),
    latestBenchmark: runLanguageBenchmark(),
    limitations: ['This is a bounded design harness, not evidence of AGI, ASI or a superior machine-native language.'],
  };
}
