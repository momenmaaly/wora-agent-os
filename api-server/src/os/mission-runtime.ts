/**
 * WORA Personal — durable master-mission runtime.
 *
 * The runtime is a controller over the existing mission, task, lease,
 * checkpoint and worker subsystems. It owns no second queue and no second
 * scheduler: a backlog item becomes a normal `os_mission`, executed by the
 * existing orchestrator under the existing task/mission leases.
 */
import { reconcileApprovals } from './approval-reconcile.js';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { isRepairObjective } from './repair-plan-guard.js';
import { modelProblem, type UnifiedProblem } from './problem-model.js';
import { beliefSignature, evidenceClassFor, objectiveTypeFor, readMeasuredBelief } from './belief.js';
import { findingForBacklogItem } from './health-findings.js';
import { expectationForHealthItem, recordExpectation } from './expectation.js';
import { createMission, createPlannedMission, executeMission, getMissionDetail, pauseMission, resumeMission, cancelMission, type PlanTask } from './orchestrator.js';
import { claimMissionLease, releaseMissionLease, recoverExpiredTaskLeases, recoverExpiredMissionLeases, getExecutionLimits } from './task-queue.js';
import { executionBudgetSnapshot, type ExecutionBudgetSnapshot, chainBudgetStatus } from './execution-budget.js';
import { resourcePressure } from './scheduler-ticks.js';
import { modelRegistrySnapshot } from './model-registry.js';
import { resolvePlannerConfig } from './planner.js';
import { classifyFailure } from './evaluation-engine.js';
import { getMissionOutcome } from './outcome-verification.js';
import { redactSecrets } from './secrets.js';

export const MISSION_RUNTIME_SCHEMA_VERSION = '1.0';

export type MasterStatus = 'active' | 'paused' | 'completed' | 'blocked' | 'cancelled';
export type ObjectiveStatus = 'pending' | 'active' | 'completed' | 'blocked' | 'cancelled';
export type BacklogStatus = 'pending' | 'ready' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
export type BacklogKind = 'research' | 'engineering' | 'verification' | 'operations' | 'recovery';

export interface MasterMission {
  schemaVersion: typeof MISSION_RUNTIME_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  key: string;
  title: string;
  objective: string;
  version: number;
  status: MasterStatus;
  phase: string;
  budgetUsdMonth: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface MasterObjective {
  id: string;
  masterId: string;
  workspaceId: string;
  title: string;
  description: string;
  priority: number;
  status: ObjectiveStatus;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface MasterMilestone {
  id: string;
  masterId: string;
  objectiveId: string;
  workspaceId: string;
  title: string;
  acceptance: string[];
  status: 'pending' | 'completed' | 'blocked' | 'cancelled';
  evidence: Record<string, unknown>;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface BacklogItem {
  id: string;
  masterId: string;
  workspaceId: string;
  objectiveId: string | null;
  milestoneId: string | null;
  title: string;
  objective: string;
  kind: BacklogKind;
  track: string | null;
  priority: number;
  status: BacklogStatus;
  dependsOn: string[];
  missionId: string | null;
  attempts: number;
  maxAttempts: number;
  requiresModel: boolean;
  recoveryOf: string | null;
  blockerReason: string;
  /** Every failure this item has had, oldest first. `blockerReason` is the latest. */
  failureHistory: Array<{ attempt: number; at: string; blocker: string }>;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface MasterEvent {
  id: string;
  masterId: string;
  workspaceId: string;
  backlogId: string | null;
  event: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface MasterMissionSpec {
  key: string;
  title: string;
  objective: string;
  version?: number;
  status?: MasterStatus;
  phase?: string;
  budgetUsdMonth?: number;
  objectives?: Array<{
    title: string;
    description?: string;
    priority?: number;
    milestones?: Array<{ title: string; acceptance?: string[] }>;
    backlog?: Array<{
      title: string;
      objective: string;
      kind?: BacklogKind;
      track?: string | null;
      priority?: number;
      status?: BacklogStatus;
      dependsOn?: number[];
      maxAttempts?: number;
      requiresModel?: boolean;
      milestoneIndex?: number;
      blockerReason?: string;
    }>;
  }>;
}

export interface ModelReadiness {
  verifiedLocal: number;
  verifiedAny: number;
  /** A provider, a model and a key are configured, so a model call can actually be made. */
  plannerConfigured: boolean;
  deterministicFallback: boolean;
  blocker: string | null;
}

export interface MissionRuntimeTickResult {
  schemaVersion: typeof MISSION_RUNTIME_SCHEMA_VERSION;
  generatedAt: string;
  workspaceId: string;
  masterId: string | null;
  acted: boolean;
  action: 'none' | 'reconciled' | 'created' | 'executed' | 'blocked' | 'completed';
  reason: string;
  backlogId: string | null;
  missionId: string | null;
  nextBacklogId: string | null;
  budget: Pick<ExecutionBudgetSnapshot, 'allowed' | 'stopReason' | 'usage' | 'limits'> | null;
  model: ModelReadiness;
  reconciled: { expiredTaskLeases: number; expiredMissionLeases: number; completed: number; failed: number; retried: number; recovered: number; resumed: number };
  /** What the reconcile did with missions parked on an approval this tick. */
  approvals: { resumed: number; blocked: number; renewed: number; waiting: number };
}

const TERMINAL: BacklogStatus[] = ['completed', 'failed', 'blocked', 'cancelled'];

function masterView(row: Record<string, unknown>): MasterMission {
  return {
    schemaVersion: MISSION_RUNTIME_SCHEMA_VERSION, id: String(row['id']), workspaceId: String(row['workspace_id']),
    key: String(row['mission_key']), title: String(row['title']), objective: String(row['objective']),
    version: Number(row['version'] ?? 1), status: String(row['status']) as MasterStatus,
    phase: String(row['phase'] ?? ''), budgetUsdMonth: Number(row['budget_usd_month'] ?? 30),
    createdBy: String(row['created_by'] ?? 'owner'), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function objectiveView(row: Record<string, unknown>): MasterObjective {
  return {
    id: String(row['id']), masterId: String(row['master_id']), workspaceId: String(row['workspace_id']),
    title: String(row['title']), description: String(row['description'] ?? ''), priority: Number(row['priority'] ?? 100),
    status: String(row['status']) as ObjectiveStatus, orderIndex: Number(row['order_index'] ?? 0),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']), completedAt: row['completed_at'] ? String(row['completed_at']) : null,
  };
}

function milestoneView(row: Record<string, unknown>): MasterMilestone {
  return {
    id: String(row['id']), masterId: String(row['master_id']), objectiveId: String(row['objective_id']), workspaceId: String(row['workspace_id']),
    title: String(row['title']), acceptance: parseJson<string[]>(String(row['acceptance'] ?? '[]'), []),
    status: String(row['status']) as MasterMilestone['status'], evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    orderIndex: Number(row['order_index'] ?? 0), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
    completedAt: row['completed_at'] ? String(row['completed_at']) : null,
  };
}

function backlogView(row: Record<string, unknown>): BacklogItem {
  return {
    id: String(row['id']), masterId: String(row['master_id']), workspaceId: String(row['workspace_id']),
    objectiveId: row['objective_id'] ? String(row['objective_id']) : null,
    milestoneId: row['milestone_id'] ? String(row['milestone_id']) : null,
    title: String(row['title']), objective: String(row['objective']), kind: String(row['kind']) as BacklogKind,
    track: row['track'] ? String(row['track']) : null, priority: Number(row['priority'] ?? 100),
    status: String(row['status']) as BacklogStatus, dependsOn: parseJson<string[]>(String(row['depends_on'] ?? '[]'), []),
    missionId: row['mission_id'] ? String(row['mission_id']) : null, attempts: Number(row['attempts'] ?? 0),
    maxAttempts: Number(row['max_attempts'] ?? 2), requiresModel: Number(row['requires_model'] ?? 0) === 1,
    recoveryOf: row['recovery_of'] ? String(row['recovery_of']) : null,
    blockerReason: String(row['blocker_reason'] ?? ''),
    failureHistory: parseJson<Array<{ attempt: number; at: string; blocker: string }>>(String(row['failure_history'] ?? '[]'), []), evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']), completedAt: row['completed_at'] ? String(row['completed_at']) : null,
  };
}

function eventView(row: Record<string, unknown>): MasterEvent {
  return {
    id: String(row['id']), masterId: String(row['master_id']), workspaceId: String(row['workspace_id']),
    backlogId: row['backlog_id'] ? String(row['backlog_id']) : null, event: String(row['event']),
    detail: parseJson<Record<string, unknown>>(String(row['detail'] ?? '{}'), {}), createdAt: String(row['created_at']),
  };
}

export function recordMasterEvent(masterId: string, workspaceId: string, event: string, detail: Record<string, unknown> = {}, backlogId: string | null = null): MasterEvent {
  const id = newId('mre');
  const createdAt = nowIso();
  getOsDb().prepare('INSERT INTO os_master_mission_events (id, master_id, workspace_id, backlog_id, event, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, masterId, workspaceId, backlogId, event.slice(0, 120), JSON.stringify(redactSecrets(detail).value).slice(0, 20_000), createdAt);
  return { id, masterId, workspaceId, backlogId, event, detail, createdAt };
}

function listMasterEvents(workspaceId: string, masterId: string, limit = 50): MasterEvent[] {
  const rows = getOsDb().prepare('SELECT * FROM os_master_mission_events WHERE workspace_id = ? AND master_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(workspaceId, masterId, Math.min(Math.max(limit, 1), 200));
  return (rows as Array<Record<string, unknown>>).map(eventView);
}

export function registerMasterMission(workspaceId: string, spec: MasterMissionSpec, actor: string): MasterMission {
  if (!/^[a-z0-9][a-z0-9._-]{2,80}$/u.test(spec.key)) throw new Error('master mission key must be lowercase alphanumeric with dots, dashes or underscores');
  const title = spec.title.trim().slice(0, 160);
  const objective = spec.objective.trim().slice(0, 8_000);
  if (title.length < 3) throw new Error('master mission title is required');
  if (objective.length < 10) throw new Error('master mission objective is required');
  const db = getOsDb();
  const now = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT * FROM os_master_missions WHERE workspace_id = ? AND mission_key = ?').get(workspaceId, spec.key) as Record<string, unknown> | undefined;
    const masterId = existing ? String(existing['id']) : newId('mmn');
    const versions = existing
      ? Number((db.prepare('SELECT COALESCE(MAX(version), 0) AS n FROM os_master_mission_versions WHERE master_id = ?').get(masterId) as { n?: number } | undefined)?.n ?? 0)
      : 0;
    const version = spec.version ?? versions + 1;
    if (spec.version !== undefined && spec.version <= versions) throw new Error(`master mission version ${spec.version} already exists`);
    if (existing) {
      db.prepare('UPDATE os_master_missions SET title = ?, objective = ?, version = ?, status = ?, phase = ?, budget_usd_month = ?, updated_at = ? WHERE id = ?')
        .run(title, objective, version, spec.status ?? String(existing['status']), spec.phase ?? String(existing['phase'] ?? ''), spec.budgetUsdMonth ?? Number(existing['budget_usd_month'] ?? 30), now, masterId);
    } else {
      db.prepare('INSERT INTO os_master_missions (id, workspace_id, mission_key, title, objective, version, status, phase, budget_usd_month, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(masterId, workspaceId, spec.key, title, objective, version, spec.status ?? 'active', spec.phase ?? '', spec.budgetUsdMonth ?? 30, actor, now, now);
    }
    const milestoneSnapshot = (spec.objectives ?? []).flatMap((objectiveSpec) => (objectiveSpec.milestones ?? []).map((milestone) => ({ title: milestone.title, acceptance: milestone.acceptance ?? [] })));
    db.prepare('INSERT INTO os_master_mission_versions (id, master_id, workspace_id, version, objective, milestones, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(newId('mvr'), masterId, workspaceId, version, objective, JSON.stringify(milestoneSnapshot), actor, now);

    if (!existing) {
      (spec.objectives ?? []).forEach((objectiveSpec, objectiveIndex) => {
        const objectiveId = newId('mob');
        db.prepare('INSERT INTO os_master_mission_objectives (id, master_id, workspace_id, title, description, priority, status, order_index, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(objectiveId, masterId, workspaceId, objectiveSpec.title.trim().slice(0, 240), (objectiveSpec.description ?? '').trim().slice(0, 2_000), objectiveSpec.priority ?? 100, 'pending', objectiveIndex, now, now);
        const milestoneIds: string[] = [];
        (objectiveSpec.milestones ?? []).forEach((milestone, milestoneIndex) => {
          const milestoneId = newId('mml');
          milestoneIds.push(milestoneId);
          db.prepare('INSERT INTO os_master_mission_milestones (id, master_id, objective_id, workspace_id, title, acceptance, status, evidence, order_index, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(milestoneId, masterId, objectiveId, workspaceId, milestone.title.trim().slice(0, 240), JSON.stringify(milestone.acceptance ?? []), 'pending', '{}', milestoneIndex, now, now);
        });
        const backlogIds: string[] = [];
        (objectiveSpec.backlog ?? []).forEach((item) => {
          const id = newId('bkl');
          backlogIds.push(id);
          db.prepare(`INSERT INTO os_master_mission_backlog
            (id, master_id, workspace_id, objective_id, milestone_id, title, objective, kind, track, priority, status, depends_on, mission_id, attempts, max_attempts, requires_model, recovery_of, blocker_reason, evidence, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', NULL, 0, ?, ?, NULL, ?, '{}', ?, ?)`)
            .run(id, masterId, workspaceId, objectiveId, item.milestoneIndex !== undefined ? milestoneIds[item.milestoneIndex] ?? null : null,
              item.title.trim().slice(0, 240), item.objective.trim().slice(0, 4_000), item.kind ?? 'engineering', item.track ?? null,
              item.priority ?? 100, item.status ?? 'pending', item.maxAttempts ?? 2, item.requiresModel ? 1 : 0, item.blockerReason ?? '', now, now);
        });
        (objectiveSpec.backlog ?? []).forEach((item, itemIndex) => {
          const deps = (item.dependsOn ?? []).map((index) => backlogIds[index]).filter((value): value is string => Boolean(value));
          if (deps.length) db.prepare('UPDATE os_master_mission_backlog SET depends_on = ? WHERE id = ?').run(JSON.stringify(deps), backlogIds[itemIndex]!);
        });
      });
      recordMasterEvent(masterId, workspaceId, 'master.registered', { key: spec.key, version }, null);
    } else {
      recordMasterEvent(masterId, workspaceId, 'master.versioned', { key: spec.key, version }, null);
    }
    db.exec('COMMIT');
    audit(db, { workspaceId, actor, action: 'mission_runtime.register', subject: masterId, detail: { key: spec.key, version } });
    return getMasterMission(workspaceId, masterId)!;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export function getMasterMission(workspaceId: string, masterId: string): MasterMission | null {
  const row = getOsDb().prepare('SELECT * FROM os_master_missions WHERE workspace_id = ? AND id = ?').get(workspaceId, masterId) as Record<string, unknown> | undefined;
  return row ? masterView(row) : null;
}

export function getActiveMasterMission(workspaceId: string): MasterMission | null {
  const row = getOsDb().prepare("SELECT * FROM os_master_missions WHERE workspace_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1").get(workspaceId) as Record<string, unknown> | undefined;
  return row ? masterView(row) : null;
}

export function listMasterMissions(workspaceId: string, limit = 20): MasterMission[] {
  const rows = getOsDb().prepare('SELECT * FROM os_master_missions WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ?').all(workspaceId, Math.min(Math.max(limit, 1), 100));
  return (rows as Array<Record<string, unknown>>).map(masterView);
}

export function listMasterObjectives(workspaceId: string, masterId: string): MasterObjective[] {
  const rows = getOsDb().prepare('SELECT * FROM os_master_mission_objectives WHERE workspace_id = ? AND master_id = ? ORDER BY priority DESC, order_index').all(workspaceId, masterId);
  return (rows as Array<Record<string, unknown>>).map(objectiveView);
}

export function listMasterMilestones(workspaceId: string, masterId: string): MasterMilestone[] {
  const rows = getOsDb().prepare('SELECT * FROM os_master_mission_milestones WHERE workspace_id = ? AND master_id = ? ORDER BY order_index').all(workspaceId, masterId);
  return (rows as Array<Record<string, unknown>>).map(milestoneView);
}

export function listBacklog(workspaceId: string, masterId: string): BacklogItem[] {
  const rows = getOsDb().prepare('SELECT * FROM os_master_mission_backlog WHERE workspace_id = ? AND master_id = ? ORDER BY priority DESC, created_at').all(workspaceId, masterId);
  return (rows as Array<Record<string, unknown>>).map(backlogView);
}

export function addBacklogItem(workspaceId: string, masterId: string, input: {
  title: string; objective: string; kind?: BacklogKind; track?: string | null; priority?: number;
  objectiveId?: string | null; milestoneId?: string | null; dependsOn?: string[]; maxAttempts?: number;
  requiresModel?: boolean; status?: BacklogStatus; blockerReason?: string;
  /** Who asked for this work. 'agent' means the machine proposed it; everything else is a person. */
  requestedBy?: 'owner' | 'agent';
}, actor: string): BacklogItem {
  const master = getMasterMission(workspaceId, masterId);
  if (!master) throw new Error('Master mission not found');
  const dependsOn = [...new Set(input.dependsOn ?? [])];
  if (dependsOn.length) {
    const existing = new Set(listBacklog(workspaceId, masterId).map((item) => item.id));
    const missing = dependsOn.filter((id) => !existing.has(id));
    if (missing.length) throw new Error(`Backlog dependencies do not belong to this master mission: ${missing.join(', ')}`);
  }
  const id = newId('bkl');
  const now = nowIso();
  getOsDb().prepare(`INSERT INTO os_master_mission_backlog
    (id, master_id, workspace_id, objective_id, milestone_id, title, objective, kind, track, priority, status, depends_on, mission_id, attempts, max_attempts, requires_model, recovery_of, blocker_reason, evidence, requested_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, NULL, ?, '{}', ?, ?, ?)`)
    .run(id, masterId, workspaceId, input.objectiveId ?? null, input.milestoneId ?? null, input.title.trim().slice(0, 240), input.objective.trim().slice(0, 4_000),
      input.kind ?? 'engineering', input.track ?? null, input.priority ?? 100, input.status ?? 'pending', JSON.stringify(dependsOn),
      input.maxAttempts ?? 2, input.requiresModel ? 1 : 0, input.blockerReason ?? '', input.requestedBy ?? 'owner', now, now);
  audit(getOsDb(), { workspaceId, actor, action: 'mission_runtime.backlog.add', subject: id, detail: { masterId, title: input.title.slice(0, 200), kind: input.kind ?? 'engineering' } });
  recordMasterEvent(masterId, workspaceId, 'backlog.created', { title: input.title.slice(0, 200), kind: input.kind ?? 'engineering' }, id);
  return backlogView(getOsDb().prepare('SELECT * FROM os_master_mission_backlog WHERE id = ?').get(id) as Record<string, unknown>);
}

export function setMasterStatus(workspaceId: string, masterId: string, status: MasterStatus, actor: string, reason = ''): MasterMission | null {
  const db = getOsDb();
  const result = db.prepare('UPDATE os_master_missions SET status = ?, updated_at = ? WHERE workspace_id = ? AND id = ?').run(status, nowIso(), workspaceId, masterId);
  if (Number(result.changes ?? 0) === 0) return null;
  const linked = db.prepare("SELECT mission_id FROM os_master_mission_backlog WHERE workspace_id = ? AND master_id = ? AND mission_id IS NOT NULL AND status = 'running'").all(workspaceId, masterId) as Array<{ mission_id: string }>;
  if (status === 'paused' || status === 'cancelled') {
    for (const row of linked) {
      if (status === 'paused') pauseMission(workspaceId, row.mission_id, actor);
      else cancelMission(workspaceId, row.mission_id, actor);
    }
    db.prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ?, updated_at = ? WHERE workspace_id = ? AND master_id = ? AND status IN ('pending','ready','running')")
      .run(`master ${status}${reason ? `: ${reason}` : ''}`.slice(0, 500), nowIso(), workspaceId, masterId);
  }
  if (status === 'active') {
    for (const row of linked) resumeMission(workspaceId, row.mission_id, actor);
    db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = '', updated_at = ? WHERE workspace_id = ? AND master_id = ? AND status = 'blocked' AND blocker_reason LIKE 'master paused%'")
      .run(nowIso(), workspaceId, masterId);
  }
  audit(db, { workspaceId, actor, action: 'mission_runtime.status', subject: masterId, detail: { status, reason: reason.slice(0, 500) } });
  recordMasterEvent(masterId, workspaceId, `master.${status}`, { reason: reason.slice(0, 500) }, null);
  return getMasterMission(workspaceId, masterId);
}

export function retryBacklogItem(workspaceId: string, itemId: string, actor: string): BacklogItem | null {
  const db = getOsDb();
  const row = db.prepare('SELECT * FROM os_master_mission_backlog WHERE workspace_id = ? AND id = ?').get(workspaceId, itemId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const item = backlogView(row);
  if (item.status === 'completed' || item.status === 'running') return item;
  db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = '', mission_id = NULL, updated_at = ? WHERE id = ?")
    .run(nowIso(), itemId);
  audit(db, { workspaceId, actor, action: 'mission_runtime.backlog.retry', subject: itemId, detail: { masterId: item.masterId } });
  recordMasterEvent(item.masterId, workspaceId, 'backlog.retry', { previousStatus: item.status }, itemId);
  return backlogView(db.prepare('SELECT * FROM os_master_mission_backlog WHERE id = ?').get(itemId) as Record<string, unknown>);
}

export function modelReadiness(env: NodeJS.ProcessEnv = process.env): ModelReadiness {
  const snapshot = modelRegistrySnapshot({ env });
  const verified = snapshot.models.filter((model) => model.status === 'verified');
  const verifiedLocal = verified.filter((model) => snapshot.providers.find((provider) => provider.id === model.provider)?.kind === 'local').length;
  /* A planner that is configured with a provider, a model and a key can answer, whether
     or not a discovery probe ever wrote a 'verified' row. The registry only marks a model
     verified after a probe, and no block ever probes, so gating model work on 'verified'
     alone meant no model-requiring item could ever run: every research item was blocked
     with model_unavailable while a working Gemini key sat in the environment. That is
     what starved the queue. */
  const planner = resolvePlannerConfig(env);
  const plannerConfigured = !('error' in planner);
  return {
    verifiedLocal, verifiedAny: verified.length, plannerConfigured, deterministicFallback: true,
    blocker: verifiedLocal || verified.length || plannerConfigured ? null : 'No verified local or remote model is available; deterministic CPU work continues.',
  };
}

function recomputeBacklogStatuses(workspaceId: string, masterId: string): BacklogItem[] {
  const db = getOsDb();
  const items = listBacklog(workspaceId, masterId);
  const byId = new Map(items.map((item) => [item.id, item]));
  const model = modelReadiness();
  for (const item of items) {
    const dependencyBlocked = item.status === 'blocked' && item.blockerReason.startsWith('dependency_');
    const modelBlocked = item.status === 'blocked' && item.blockerReason.startsWith('model_unavailable');
    if (!['pending', 'ready'].includes(item.status) && !dependencyBlocked && !modelBlocked) continue;
    if (modelBlocked) {
      if (model.verifiedLocal || model.plannerConfigured) {
        db.prepare("UPDATE os_master_mission_backlog SET status = 'pending', blocker_reason = '', updated_at = ? WHERE id = ?").run(nowIso(), item.id);
      }
      continue;
    }
    const deps = item.dependsOn.map((id) => byId.get(id)).filter((dep): dep is BacklogItem => Boolean(dep));
    const failed = deps.find((dep) => dep.status === 'failed' || dep.status === 'blocked' || dep.status === 'cancelled');
    if (failed) {
      if (item.status !== 'blocked' || !item.blockerReason.startsWith('dependency_')) {
        db.prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ?, updated_at = ? WHERE id = ?")
          .run(`dependency_${failed.status}:${failed.id}`.slice(0, 500), nowIso(), item.id);
      }
      continue;
    }
    const allDone = deps.every((dep) => dep.status === 'completed');
    if (allDone && item.status !== 'ready') {
      db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = '', updated_at = ? WHERE id = ?").run(nowIso(), item.id);
    } else if (!allDone && item.status === 'ready') {
      db.prepare("UPDATE os_master_mission_backlog SET status = 'pending', updated_at = ? WHERE id = ?").run(nowIso(), item.id);
    }
  }
  return listBacklog(workspaceId, masterId);
}

function nextReadyBacklog(workspaceId: string, masterId: string): BacklogItem | null {
  const items = listBacklog(workspaceId, masterId);
  const byId = new Map(items.map((item) => [item.id, item]));
  const ready = items.filter((item) => {
    if (item.status !== 'ready' && item.status !== 'pending') return false;
    return item.dependsOn.every((id) => byId.get(id)?.status === 'completed');
  });
  return ready.sort((left, right) => right.priority - left.priority || left.createdAt.localeCompare(right.createdAt))[0] ?? null;
}

function objectiveStatuses(workspaceId: string, masterId: string): MasterObjective[] {
  const db = getOsDb();
  const objectives = listMasterObjectives(workspaceId, masterId);
  const items = listBacklog(workspaceId, masterId);
  for (const objective of objectives) {
    if (objective.status === 'completed' || objective.status === 'cancelled') continue;
    const own = items.filter((item) => item.objectiveId === objective.id);
    if (!own.length) continue;
    const allDone = own.every((item) => item.status === 'completed');
    const anyActive = own.some((item) => item.status === 'running');
    const allTerminal = own.every((item) => TERMINAL.includes(item.status));
    const next: ObjectiveStatus = allDone ? 'completed' : anyActive ? 'active' : allTerminal ? 'blocked' : 'pending';
    if (next !== objective.status) {
      db.prepare('UPDATE os_master_mission_objectives SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?')
        .run(next, next === 'completed' ? nowIso() : null, nowIso(), objective.id);
    }
  }
  return listMasterObjectives(workspaceId, masterId);
}

function completeBacklogItem(item: BacklogItem, actor: string): void {
  const db = getOsDb();
  const detail = item.missionId ? getMissionDetail(item.workspaceId, item.missionId) : null;
  const outcome = item.missionId ? getMissionOutcome(item.workspaceId, item.missionId) : null;
  const evidence = {
    missionId: item.missionId, missionStatus: detail?.status ?? 'missing', outcomeStatus: detail?.outcomeStatus ?? outcome?.status ?? 'unverified',
    artifactId: detail?.artifactId ?? null, verificationCount: detail?.verifications.length ?? 0,
    summary: (detail?.summary ?? '').slice(0, 2_000), completedAt: nowIso(),
  };
  db.prepare("UPDATE os_master_mission_backlog SET status = 'completed', completed_at = ?, evidence = ?, blocker_reason = '', updated_at = ? WHERE id = ?")
    .run(nowIso(), JSON.stringify(evidence), nowIso(), item.id);
  if (item.milestoneId) {
    db.prepare("UPDATE os_master_mission_milestones SET status = 'completed', evidence = ?, completed_at = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(evidence), nowIso(), nowIso(), item.milestoneId);
  }
  recordMasterEvent(item.masterId, item.workspaceId, 'backlog.completed', { missionId: item.missionId, outcomeStatus: evidence.outcomeStatus }, item.id);
  audit(db, { workspaceId: item.workspaceId, actor, action: 'mission_runtime.backlog.completed', subject: item.id, detail: { missionId: item.missionId, outcomeStatus: evidence.outcomeStatus } });
}

function createRecoveryItem(item: BacklogItem, reason: string): void {
  const db = getOsDb();
  const existing = db.prepare('SELECT id FROM os_master_mission_backlog WHERE master_id = ? AND recovery_of = ?').get(item.masterId, item.id) as { id?: string } | undefined;
  if (existing?.id || item.kind === 'recovery') return;
  const id = newId('bkl');
  const now = nowIso();
  db.prepare(`INSERT INTO os_master_mission_backlog
    (id, master_id, workspace_id, objective_id, milestone_id, title, objective, kind, track, priority, status, depends_on, mission_id, attempts, max_attempts, requires_model, recovery_of, blocker_reason, evidence, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, 'recovery', 'generic', ?, 'ready', '[]', NULL, 0, 1, 0, ?, '', ?, ?, ?)`)
    .run(id, item.masterId, item.workspaceId, item.objectiveId, `Diagnose and recover: ${item.title}`.slice(0, 240),
      `Diagnose why this task failed and propose a different, verifiable approach: ${item.title}. Failure evidence: ${reason}`.slice(0, 4_000),
      Math.max(0, item.priority - 1), item.id, JSON.stringify({ originalBacklogId: item.id, originalMissionId: item.missionId, reason: reason.slice(0, 2_000) }), now, now);
  recordMasterEvent(item.masterId, item.workspaceId, 'backlog.recovery_created', { original: item.id, recovery: id, reason: reason.slice(0, 500) }, id);
}

/**
 * The text a failed mission leaves behind: its summary plus every task's detail.
 * Recovery reads this, so it is built in exactly one place.
 */
function failureMessage(detail: ReturnType<typeof getMissionDetail>): string {
  return `${detail?.summary ?? ''} ${(detail?.tasks ?? []).map((task) => `${task.status}: ${task.detail}`).join('; ')}`.slice(0, 2_000);
}

/**
 * A mission the process killed is not a mission that failed on its own merits.
 * Boot recovery (orchestrator.ts markInterruptedMissions) stamps such a mission
 * 'failed' and leaves this marker in its summary and in its task details; it is
 * the only thing that separates a restart from a real failure, so it alone
 * decides which recovery path runs.
 */
const INTERRUPTED_MARKER = /interrupted|process restart|lease_expired|orphaned_assignment/iu;

function interruptedByRestart(message: string): boolean {
  return INTERRUPTED_MARKER.test(message);
}

function failBacklogItem(item: BacklogItem, detail: ReturnType<typeof getMissionDetail>, actor: string): 'retried' | 'recovered' | 'blocked' | 'failed' {
  const db = getOsDb();
  const message = failureMessage(detail);
  const classification = classifyFailure(message).classification;
  const interrupted = interruptedByRestart(message);
  const retryable = interrupted || classification === 'infrastructure' || classification === 'model';
  /* A prescribed plan survives the retry: an item seeded with one keeps it, so a
     second attempt is the same real action rather than a different plan that
     happens to succeed and hides the failure. */
  /* The attempt count comes from the store, not from the snapshot the tick began
     with: a limit read from a stale row is not a limit. */
  const stored = db.prepare('SELECT attempts, max_attempts FROM os_master_mission_backlog WHERE id = ?')
    .get(item.id) as { attempts?: number; max_attempts?: number } | undefined;
  const attempts = Number(stored?.attempts ?? item.attempts);
  const maxAttempts = Number(stored?.max_attempts ?? item.maxAttempts);
  const carriedPlan = prescribedPlan(item);
  const evidence = { missionId: item.missionId, missionStatus: detail?.status ?? 'missing', classification, message, failedAt: nowIso(), attempts, maxAttempts, ...(carriedPlan ? { plan: carriedPlan } : {}) };
  /* A prescribed plan is binding. An item that carries one fails with the
     mission's reason instead of being retried into a different plan that then
     reports success: a proof item that passes by doing something else proves
     nothing. */
  if (carriedPlan) {
    appendFailureHistory(db, item.id, `prescribed_plan_failed: ${message}`.slice(0, 500), attempts);
    db.prepare("UPDATE os_master_mission_backlog SET status = 'failed', blocker_reason = ?, evidence = ?, updated_at = ? WHERE id = ?")
      .run(`prescribed_plan_failed: ${message}`.slice(0, 500), JSON.stringify({ ...evidence, prescribedPlanFailed: true }), nowIso(), item.id);
    recordMasterEvent(item.masterId, item.workspaceId, 'backlog.failed', { classification, missionId: item.missionId, reason: 'prescribed_plan_failed', attempts, maxAttempts }, item.id);
    audit(db, { workspaceId: item.workspaceId, actor, action: 'mission_runtime.backlog.failed', subject: item.id, detail: { missionId: item.missionId, classification, prescribedPlan: true } });
    return 'failed';
  }
  if (retryable && attempts < maxAttempts) {
    appendFailureHistory(db, item.id, `retryable_${classification}: ${message}`.slice(0, 500), attempts);
    db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', mission_id = NULL, blocker_reason = ?, evidence = ?, updated_at = ? WHERE id = ?")
      .run(`retryable_${classification}: ${message}`.slice(0, 500), JSON.stringify(evidence), nowIso(), item.id);
    recordMasterEvent(item.masterId, item.workspaceId, 'backlog.retry', { classification, attempts: item.attempts, maxAttempts: item.maxAttempts }, item.id);
    return 'retried';
  }
  if (item.kind !== 'recovery') {
    appendFailureHistory(db, item.id, `mission_${detail?.status ?? 'failed'}: ${message}`.slice(0, 500), attempts);
    db.prepare("UPDATE os_master_mission_backlog SET status = 'failed', blocker_reason = ?, evidence = ?, updated_at = ? WHERE id = ?")
      .run(`mission_${detail?.status ?? 'failed'}: ${message}`.slice(0, 500), JSON.stringify(evidence), nowIso(), item.id);
    createRecoveryItem(item, message);
    recordMasterEvent(item.masterId, item.workspaceId, 'backlog.failed', { classification, missionId: item.missionId }, item.id);
    audit(db, { workspaceId: item.workspaceId, actor, action: 'mission_runtime.backlog.failed', subject: item.id, detail: { missionId: item.missionId, classification } });
    return 'recovered';
  }
  appendFailureHistory(db, item.id, `recovery_failed_${classification}: ${message}`.slice(0, 500), attempts);
  db.prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ?, evidence = ?, updated_at = ? WHERE id = ?")
    .run(`recovery_failed_${classification}: ${message}`.slice(0, 500), JSON.stringify(evidence), nowIso(), item.id);
  recordMasterEvent(item.masterId, item.workspaceId, 'backlog.blocked', { classification, missionId: item.missionId }, item.id);
  return 'blocked';
}

function reconcileMaster(workspaceId: string, master: MasterMission, actor: string): { completed: number; failed: number; retried: number; recovered: number; resumed: number } {
  const db = getOsDb();
  let completed = 0, failed = 0, retried = 0, recovered = 0, resumed = 0;
  let items = recomputeBacklogStatuses(workspaceId, master.id);
  for (const item of items) {
    if (item.status !== 'running' || !item.missionId) continue;
    const detail = getMissionDetail(workspaceId, item.missionId);
    if (!detail) {
      db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', mission_id = NULL, blocker_reason = 'mission_missing', updated_at = ? WHERE id = ?").run(nowIso(), item.id);
      continue;
    }
    if (detail.status === 'completed') {
      completeBacklogItem(item, actor);
      completed += 1;
      continue;
    }
    if (detail.status === 'cancelled') {
      db.prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = 'mission_cancelled_by_owner', updated_at = ? WHERE id = ?").run(nowIso(), item.id);
      recordMasterEvent(master.id, workspaceId, 'backlog.blocked', { reason: 'mission_cancelled_by_owner', missionId: item.missionId }, item.id);
      failed += 1;
      continue;
    }
    if (detail.status === 'failed') {
      // A restart resumes the mission it killed, in place: the tasks it had
      // already completed keep their checkpoints and only the unfinished ones
      // run again. Replacing the mission re-plans the item and redoes work that
      // was already finished, which is duplicated work, not a retry.
      if (interruptedByRestart(failureMessage(detail)) && resumeMission(workspaceId, item.missionId, actor)) {
        recordMasterEvent(master.id, workspaceId, 'backlog.resumed', { missionId: item.missionId, reason: 'interrupted_by_process_restart' }, item.id);
        resumed += 1;
        continue;
      }
      const outcome = failBacklogItem(item, detail, actor);
      if (outcome === 'retried') retried += 1;
      else if (outcome === 'recovered') recovered += 1;
      else failed += 1;
      continue;
    }
    if (detail.status === 'paused') {
      db.prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = 'mission_paused_by_owner', updated_at = ? WHERE id = ?").run(nowIso(), item.id);
      recordMasterEvent(master.id, workspaceId, 'backlog.blocked', { reason: 'mission_paused_by_owner', missionId: item.missionId }, item.id);
    }
  }
  items = recomputeBacklogStatuses(workspaceId, master.id);
  const objectives = objectiveStatuses(workspaceId, master.id);
  const activeObjective = objectives.find((objective) => objective.status === 'active') ?? objectives.find((objective) => objective.status === 'pending') ?? null;
  if (activeObjective) db.prepare('UPDATE os_master_missions SET phase = ?, updated_at = ? WHERE id = ?').run(activeObjective.title.slice(0, 240), nowIso(), master.id);
  const allObjectivesDone = objectives.length > 0 && objectives.every((objective) => objective.status === 'completed');
  const hasLiveObjective = objectives.some((objective) => objective.status === 'active' || objective.status === 'pending');
  if (allObjectivesDone) {
    db.prepare("UPDATE os_master_missions SET status = 'completed', phase = 'completed', updated_at = ? WHERE id = ? AND status = 'active'").run(nowIso(), master.id);
    recordMasterEvent(master.id, workspaceId, 'master.completed', { objectives: objectives.length }, null);
  } else if (!items.some((item) => ['pending', 'ready', 'running'].includes(item.status)) && !hasLiveObjective) {
    db.prepare("UPDATE os_master_missions SET status = 'blocked', updated_at = ? WHERE id = ? AND status = 'active'").run(nowIso(), master.id);
  }
  return { completed, failed, retried, recovered, resumed };
}

/**
 * Every failure an item has had, appended and never replaced.
 *
 * `blocker_reason` is the latest failure, which is what every existing reader wants. It is
 * also the only copy of the reason an item failed, and the next attempt overwrites it: block
 * 37 failed an item at the 30-second exec wall, retried it in the same block, and the retry's
 * reason replaced the timeout - which is why an afternoon went into a cause the record had
 * already erased. The history keeps both, capped, each entry stamped with the attempt that
 * produced it and when.
 */
export const FAILURE_HISTORY_CAP = 10;

export function appendFailureHistory(db: ReturnType<typeof getOsDb>, itemId: string, blocker: string, attempt: number): void {
  const row = db.prepare('SELECT failure_history FROM os_master_mission_backlog WHERE id = ?').get(itemId) as { failure_history?: string } | undefined;
  if (!row) return;
  let history: unknown[] = [];
  try { const parsed = JSON.parse(String(row.failure_history ?? '[]')) as unknown; if (Array.isArray(parsed)) history = parsed; } catch { history = []; }
  history.push({ attempt: Number.isFinite(attempt) ? attempt : 0, at: nowIso(), blocker: String(blocker).slice(0, 300) });
  db.prepare('UPDATE os_master_mission_backlog SET failure_history = ? WHERE id = ?')
    .run(JSON.stringify(history.slice(-FAILURE_HISTORY_CAP)), itemId);
}

export function backlogFailureHistory(itemId: string): Array<{ attempt: number; at: string; blocker: string }> {
  const row = getOsDb().prepare('SELECT failure_history FROM os_master_mission_backlog WHERE id = ?').get(itemId) as { failure_history?: string } | undefined;
  try { const parsed = JSON.parse(String(row?.failure_history ?? '[]')) as unknown; return Array.isArray(parsed) ? parsed as Array<{ attempt: number; at: string; blocker: string }> : []; } catch { return []; }
}

/**
 * How many refused plans an item may collect before it stops being offered. A refusal is
 * bounded because the planner already retries once with the violation as feedback: a
 * second refusal is the same plan being produced again, and three of those is a defect for
 * a person, not a queue item to keep spending plans on.
 */
const PLAN_REFUSAL_CAP = 3;

function claimBacklogItem(workspaceId: string, itemId: string): BacklogItem | null {
  const db = getOsDb();
  const result = db.prepare("UPDATE os_master_mission_backlog SET status = 'running', attempts = attempts + 1, mission_id = NULL, blocker_reason = '', updated_at = ? WHERE workspace_id = ? AND id = ? AND status IN ('pending','ready') AND mission_id IS NULL")
    .run(nowIso(), workspaceId, itemId);
  if (Number(result.changes ?? 0) !== 1) return null;
  const row = db.prepare('SELECT * FROM os_master_mission_backlog WHERE id = ?').get(itemId) as Record<string, unknown>;
  return backlogView(row);
}

/**
 * A plan the queue item was seeded with, if any. Stage 5's two proof items carry
 * one so the tool that runs is the tool under test, not whatever the deterministic
 * planner makes of the objective text.
 */
function prescribedPlan(item: BacklogItem): PlanTask[] | null {
  const row = getOsDb().prepare('SELECT evidence FROM os_master_mission_backlog WHERE id = ?').get(item.id) as { evidence?: string | null } | undefined;
  try {
    const parsed = JSON.parse(String(row?.evidence ?? '{}')) as { plan?: unknown };
    return Array.isArray(parsed.plan) && parsed.plan.length ? parsed.plan as PlanTask[] : null;
  } catch {
    return null;
  }
}

async function createMissionForItem(item: BacklogItem, actor: string): Promise<string | null> {
  const budget = executionBudgetSnapshot(item.workspaceId);
  if (!budget.allowed) {
    recordMasterEvent(item.masterId, item.workspaceId, 'runtime.budget_blocked', { reason: budget.stopReason, backlogId: item.id }, item.id);
    getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = ?, updated_at = ? WHERE id = ?")
      .run(`budget: ${budget.stopReason}`.slice(0, 500), nowIso(), item.id);
    return null;
  }
  const pressure = resourcePressure(item.workspaceId);
  if (pressure.blocked) {
    recordMasterEvent(item.masterId, item.workspaceId, 'runtime.resource_blocked', { reasons: pressure.reasons, backlogId: item.id }, item.id);
    getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = ?, updated_at = ? WHERE id = ?")
      .run(`resource: ${pressure.reasons.join('; ')}`.slice(0, 500), nowIso(), item.id);
    return null;
  }
  if (item.requiresModel) {
    const model = modelReadiness();
    if (!model.verifiedLocal && !model.plannerConfigured) {
      getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ?, updated_at = ? WHERE id = ?")
        .run(`model_unavailable: ${model.blocker ?? 'no verified local model'}`.slice(0, 500), nowIso(), item.id);
      recordMasterEvent(item.masterId, item.workspaceId, 'runtime.model_blocked', { backlogId: item.id, blocker: model.blocker }, item.id);
      return null;
    }
  }
  // The chain is the line of work the item serves: every mission that answers
  // the same objective belongs to one chain, and a chain that keeps producing
  // missions without an artifact is capped by the execution budget.
  const chainId = item.objectiveId ?? item.milestoneId ?? null;
  if (chainId) {
    const chain = chainBudgetStatus(item.workspaceId, chainId);
    if (!chain.allowed) {
      recordMasterEvent(item.masterId, item.workspaceId, 'runtime.chain_blocked', { reason: chain.stopReason, backlogId: item.id, chainId }, item.id);
      getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = ?, updated_at = ? WHERE id = ?")
        .run(`chain: ${chain.stopReason}`.slice(0, 500), nowIso(), item.id);
      return null;
    }
  }
  /* The plan travels with the item into the mission and stays in the item's
     evidence: failBacklogItem reads it back to decide that a prescribed plan
     binds the item, and a plan erased here would let the retry path substitute
     a different one. */
  const plan = prescribedPlan(item);
  /* A repair is planned by the model, everything else deterministically. The deterministic
     planner has no repair plan and cannot have one - reading code is the thing it cannot do -
     so a repair item routed to it can only produce a plan that cannot change source or a
     refusal. Only repairs take the model route: the queue does not spend a call on an item
     the deterministic builder plans correctly, and the guard still refuses a model plan that
     cannot change source, so the routing does not bypass it. */
  /* The problem model is built here, before the route is chosen, because the route is the decision the
     retrieved evidence has to be able to inform. It used to be built inside createMission, downstream of
     this line, so nothing here could see what had been retrieved. The model travels into the mission so it
     is built once rather than twice, and the mission id is minted here for the same reason: a retrieval
     records the mission it served, and a row with a null mission id cannot be found from that mission.
     Composite items are skipped because createMission prefers the composed model over a built one, so
     building one here would be a second retrieval that nothing reads. */
  const mintedMissionId = newId('msn');
  const problemModel: UnifiedProblem | undefined = item.track === 'composite' ? undefined : modelProblem({
    workspaceId: item.workspaceId, objective: item.objective, track: item.track ?? undefined, actor, missionId: mintedMissionId,
  });
  /* The belief, read where the route is chosen. The signature is the item's kind and whether the hoisted
     retrieval hit, and it is the same signature finalisation updates, so the decision and its outcome name the
     same thing. `bothLegal` is the rule that keeps the belief from acting where something else already decides:
     a prescribed plan, a composite or generic track the planner handles itself, or requires_model, which stays
     mandatory and is recorded rather than overridden. */
  const evidenceClass = evidenceClassFor(problemModel);
  /* The key carries the kind of work as well as its kind of item: a row learned on a summarisation item must not
     decide the route for a repair, because the two have different success conditions and a deterministic plan that
     summarises correctly is still incapable of repairing anything. */
  const objectiveType = objectiveTypeFor(item.objective, item.kind);
  const signature = beliefSignature(objectiveType, item.kind, evidenceClass);
  const measured = problemModel ? readMeasuredBelief(item.workspaceId, signature) : null;
  const bothLegal = !plan && !item.requiresModel && item.track !== 'composite' && item.track !== 'generic';
  const defaultPlanWithModel = !plan && isRepairObjective(item.objective) && item.kind !== 'recovery';
  const planWithModel = bothLegal && measured ? measured.expectedSuccess < 0.5 : defaultPlanWithModel;
  /* The row was read and the route it produced is not the route the old rule would have produced. That is the only
     sense in which the belief "acted": a row that agrees with the default changes nothing, and a line claiming it
     did would be the same false record as a count that includes work that never ran. */
  const beliefActed = Boolean(bothLegal && measured) && planWithModel !== defaultPlanWithModel;
  const belief = {
    signature, decisionSource: (measured ? 'measured' : 'default') as 'measured' | 'default',
    beliefHash: measured?.hash ?? null,
  };
  /* One line per item, from the place that chooses the route.
     Three findings in three blocks - the rearm loop, the prescribed-plan note, the provenance of
     a deterministic refusal - were all answers to one question asked one item at a time: why did
     this repair item not reach a model plan. The question is answered here now, for every item,
     in the same line the block already prints. */
  console.log(routeTraceLine({
    backlogId: item.id, objective: item.objective, kind: item.kind,
    planWithModel, prescribed: Boolean(plan), repairObjective: isRepairObjective(item.objective),
    belief: {
      signature, decisionSource: belief.decisionSource, expectedSuccess: measured?.expectedSuccess ?? null,
      hash: belief.beliefHash, acted: beliefActed,
    },
  }));
  let missionId: string;
  try {
    missionId = planWithModel
      ? (await createPlannedMission({
        workspaceId: item.workspaceId, objective: item.objective, actor,
        requestedBy: 'mission-runtime', track: item.track ?? undefined,
        correlationId: `mission-runtime:${item.masterId}:${item.id}`,
        chainId, missionId: mintedMissionId, problemModel, belief,
      })).missionId
      : createMission({
        workspaceId: item.workspaceId, objective: item.objective, actor,
        requestedBy: 'mission-runtime', track: item.track ?? undefined,
        correlationId: `mission-runtime:${item.masterId}:${item.id}`,
        chainId, missionId: mintedMissionId, problemModel, belief,
        ...(plan ? { plan } : {}),
        /* The deterministic route's provenance travels with its plan, so a refusal from it can
           say why the model was not asked: a prescribed plan, an objective that is not a repair,
           or a repair item the route simply did not take. Without it the refusal describes the
           plan and hides the route, which is how twelve refusals a block read as one wall. */
        planProvenance: {
          source: 'deterministic' as const, provider: null, model: null, latencyMs: 0,
          fallbackReason: plan ? 'prescribed_plan'
            : isRepairObjective(item.objective) ? 'model_route_not_taken' : 'not_a_repair_objective',
          validationErrors: [], promptHash: null, modelPlanAccepted: false,
        },
      });
  } catch (error) {
    /* A plan the repair guard refuses never becomes a mission, and the item is not the
       thing that failed: a refused plan is a planning failure. It is blocked with the
       refusal and the attempt the claim already counted, so the defect it names keeps an
       owner instead of dying in 'failed' with nothing filed against it - which is what
       happened to eight items in block 34, where the health finding still pointed at a
       dead row and nothing was ever filed again.
       Blocked items are not in OPEN_STATUSES and nextReadyBacklog takes pending and ready
       only, so the drain cannot take it again inside this block; the only way back is a
       deliberate retryBacklogItem, which is what makes the count below a real bound rather
       than a number that moves on its own. */
    const refusal = error as Error & { code?: string };
    if (refusal.code !== 'repair_plan_refused') throw error;
    /* Why the model was not asked, when it was not. A prescribed plan suppresses the model
       route, and the refusal used to describe the plan while hiding that fact - which is how
       six rearmed items were refused twice a block without anyone seeing the loop. */
    /* The note goes first for the same reason: the block's tick line keeps 160 characters, so a
       cause written after a long plan description is a cause nobody reads. */
    const routeNote = !planWithModel && plan
      ? 'The item carried a prescribed plan from a rearm, so it was not planned by a model. '
      : '';
    const message = `${routeNote}${refusal.message.replace(/^plan refused: /u, '')}`.slice(0, 900);
    const db = getOsDb();
    const stored = db.prepare('SELECT evidence FROM os_master_mission_backlog WHERE id = ?').get(item.id) as { evidence?: string } | undefined;
    let evidence: Record<string, unknown> = {};
    try { evidence = JSON.parse(String(stored?.evidence ?? '{}')) as Record<string, unknown>; } catch { evidence = {}; }
    const refusals = Number(evidence['planRefusals'] ?? 0) + 1;
    const exhausted = refusals >= PLAN_REFUSAL_CAP;
    const reason = exhausted
      ? `repair_plan_refused: ${message} (refused ${refusals} times, the cap; it is out of the re-plannable set and needs an owner)`
      : `repair_plan_refused: ${message} (refusal ${refusals} of ${PLAN_REFUSAL_CAP})`;
    db.prepare('UPDATE os_master_mission_backlog SET status = ?, blocker_reason = ?, evidence = ?, updated_at = ? WHERE id = ?')
      .run(exhausted ? 'failed' : 'blocked', reason.slice(0, 1000), JSON.stringify({ ...evidence, planRefusals: refusals, planRefusedAt: nowIso() }), nowIso(), item.id);
    recordMasterEvent(item.masterId, item.workspaceId, exhausted ? 'backlog.defect' : 'backlog.refused', { backlogId: item.id, reason: 'repair_plan_refused', refusals, cap: PLAN_REFUSAL_CAP, detail: message.slice(0, 500) }, item.id);
    audit(db, { workspaceId: item.workspaceId, actor, action: 'mission_runtime.plan.refused', subject: item.id, detail: { reason: 'repair_plan_refused', refusals, cap: PLAN_REFUSAL_CAP, exhausted } });
    return null;
  }
  getOsDb().prepare('UPDATE os_master_mission_backlog SET mission_id = ?, status = ?, evidence = ?, updated_at = ? WHERE id = ?')
    .run(missionId, 'running', JSON.stringify({ ...(plan ? { plan } : {}), missionId, createdAt: nowIso() }), nowIso(), item.id);
  /* The prediction is written here, before the item is executed and before any task runs, and
     the database refuses every later write to it. Only an item with a measured observable gets
     one: a health-filed item names a test that fails today, so the prediction can be checked
     against that test's result. An expectation that cannot be checked would come back 'held'
     whatever happened, which is the decoration this column exists to avoid. */
  try {
    const finding = findingForBacklogItem(item.workspaceId, item.id);
    if (finding) recordExpectation(missionId, expectationForHealthItem({ workspaceId: item.workspaceId, item, finding }));
  } catch (error) {
    /* A mission without a prediction is still a mission; a mission that ran with a prediction
       nobody noticed was refused is a silent lie, so the refusal is recorded and printed. */
    const why = error instanceof Error ? error.message : String(error);
    recordMasterEvent(item.masterId, item.workspaceId, 'runtime.expectation_failed', { missionId, backlogId: item.id, reason: why.slice(0, 300) }, item.id);
    console.log(`EXPECTATION_REFUSED ${JSON.stringify({ missionId, backlogId: item.id, reason: why.slice(0, 300) })}`);
  }
  recordMasterEvent(item.masterId, item.workspaceId, 'mission.created', { missionId, backlogId: item.id, objective: item.objective.slice(0, 500) }, item.id);
  audit(getOsDb(), { workspaceId: item.workspaceId, actor, action: 'mission_runtime.mission.create', subject: missionId, detail: { masterId: item.masterId, backlogId: item.id } });
  return missionId;
}

async function executeMissionForItem(item: BacklogItem, actor: string): Promise<void> {
  if (!item.missionId) return;
  const workspaceId = item.workspaceId;
  const owner = `mission-runtime:${process.pid}:${item.missionId}`;
  const lease = claimMissionLease({ workspaceId, missionId: item.missionId, ownerId: owner, ttlMs: getExecutionLimits(workspaceId).leaseTtlMs });
  if (!lease) return;
  try {
    await executeMission(item.missionId, actor, {
      missionLeaseOwner: owner, skipMissionLease: true,
      missionLeaseTtlMs: getExecutionLimits(workspaceId).leaseTtlMs,
    });
  } finally {
    releaseMissionLease({ workspaceId, missionId: item.missionId, ownerId: owner });
  }
}

export interface RouteTraceInput {
  backlogId: string;
  objective: string;
  kind?: string | null;
  planWithModel: boolean;
  prescribed: boolean;
  repairObjective: boolean;
  /* The belief the route was chosen with, named on the line so a decision can be traced to the row that moved it
     rather than to a route that happened to differ. `acted` is true only when the row is the reason the route is
     what it is. */
  belief?: { signature: string; decisionSource: 'measured' | 'default'; expectedSuccess: number | null; hash: string | null; acted: boolean } | null;
}

/**
 * Which route an item took, and why, in one line.
 *
 * The reason is chosen in the same order the decision is: a recovery item is not a repair, a
 * non-repair objective is planned deterministically by design, a prescribed plan suppresses the
 * model, and everything else goes to the model. Printing it beside the choice is what turns
 * twelve refusals a block into one readable answer.
 */
export function routeTraceLine(input: RouteTraceInput): string {
  const route = input.planWithModel ? 'model' : 'deterministic';
  const reason = input.belief?.acted ? 'belief_choice'
    : input.planWithModel ? 'repair_objective'
      : input.kind === 'recovery' ? 'recovery_item'
        : !input.repairObjective ? 'not_a_repair_objective'
          : input.prescribed ? 'prescribed_plan'
            : 'model_route_not_taken';
  return `ROUTE ${JSON.stringify({
    backlogId: input.backlogId, route, reason, objective: String(input.objective ?? '').slice(0, 160),
    belief: input.belief ?? null,
  })}`;
}

export async function missionRuntimeTick(input: {
  workspaceId: string; masterId?: string; actor?: string; execute?: boolean;
}): Promise<MissionRuntimeTickResult> {
  const workspaceId = input.workspaceId;
  const actor = input.actor ?? 'mission-runtime';
  const model = modelReadiness();
  const master = input.masterId ? getMasterMission(workspaceId, input.masterId) : getActiveMasterMission(workspaceId);
  const base: MissionRuntimeTickResult = {
    schemaVersion: MISSION_RUNTIME_SCHEMA_VERSION, generatedAt: nowIso(), workspaceId, masterId: master?.id ?? null,
    acted: false, action: 'none', reason: 'no active master mission', backlogId: null, missionId: null, nextBacklogId: null,
    budget: null, model, reconciled: { expiredTaskLeases: 0, expiredMissionLeases: 0, completed: 0, failed: 0, retried: 0, recovered: 0, resumed: 0 },
    approvals: { resumed: 0, blocked: 0, renewed: 0, waiting: 0 },
  };
  if (!master) return base;
  if (master.status !== 'active') return { ...base, reason: `master mission is ${master.status}` };
  const expiredTaskLeases = recoverExpiredTaskLeases(workspaceId);
  const expiredMissionLeases = recoverExpiredMissionLeases(workspaceId);
  /* A decision the owner already made has to reach the mission before anything
     else reasons about it. Until this ran, a mission parked at awaiting_approval
     stayed parked whatever he answered, and approving it moved nothing. */
  const approvalResults = reconcileApprovals({ workspaceId, actor });
  const approvals = {
    resumed: approvalResults.filter((entry) => entry.outcome === 'resumed').length,
    blocked: approvalResults.filter((entry) => entry.outcome === 'blocked').length,
    renewed: approvalResults.filter((entry) => entry.outcome === 'renewed').length,
    waiting: approvalResults.filter((entry) => entry.outcome === 'waiting').length,
  };
  const reconciled = { ...reconcileMaster(workspaceId, master, actor), expiredTaskLeases, expiredMissionLeases };
  const budget = executionBudgetSnapshot(workspaceId);
  const pressure = resourcePressure(workspaceId);
  const refreshed = getMasterMission(workspaceId, master.id)!;
  const next = nextReadyBacklog(workspaceId, master.id);
  const approvalActions = approvals.resumed + approvals.blocked + approvals.renewed;
  const reconciledActions = reconciled.completed + reconciled.failed + reconciled.retried + reconciled.recovered + reconciled.resumed + approvalActions;
  const approvalNote = approvals.resumed ? `${approvals.resumed} mission(s) resumed on an approval`
    : approvals.blocked ? `${approvals.blocked} mission(s) blocked by an approval`
      : approvals.renewed ? `${approvals.renewed} approval(s) renewed once` : '';
  const result: MissionRuntimeTickResult = {
    ...base, masterId: master.id, acted: reconciledActions > 0, approvals,
    action: reconciledActions > 0 ? 'reconciled' : 'none',
    reason: approvalNote || (reconciled.completed ? `${reconciled.completed} backlog item(s) completed` : 'reconciled persisted mission state'),
    nextBacklogId: next?.id ?? null, budget: { allowed: budget.allowed, stopReason: budget.stopReason, usage: budget.usage, limits: budget.limits }, reconciled,
  };
  if (refreshed.status !== 'active') return { ...result, action: refreshed.status === 'completed' ? 'completed' : 'blocked', reason: `master mission is ${refreshed.status}` };
  if (!budget.allowed) {
    recordMasterEvent(master.id, workspaceId, 'runtime.budget_blocked', { reason: budget.stopReason }, null);
    return { ...result, action: 'blocked', reason: `execution budget stop: ${budget.stopReason}` };
  }
  if (pressure.blocked) {
    recordMasterEvent(master.id, workspaceId, 'runtime.resource_blocked', { reasons: pressure.reasons }, null);
    return { ...result, action: 'blocked', reason: `resource pressure: ${pressure.reasons.join('; ')}` };
  }
  /* An item whose mission stopped at the gate is waiting on a person, not on a
     worker: executing it again every tick spends ticks to change nothing. It is
     set aside here and named in the result, and an approval decision resumes the
     mission through its own path. */
  const running = listBacklog(workspaceId, master.id).filter((item) => item.status === 'running' && item.missionId);
  const awaitingItem = running.find((item) => getMissionDetail(workspaceId, item.missionId!)?.status === 'awaiting_approval') ?? null;
  const activeItem = running.find((item) => item.id !== awaitingItem?.id) ?? null;
  if (activeItem) {
    if (input.execute) {
      const detail = getMissionDetail(workspaceId, activeItem.missionId!);
      if (detail && ['planning', 'running', 'awaiting_approval'].includes(detail.status)) {
        await executeMissionForItem(activeItem, actor);
        const after = reconcileMaster(workspaceId, master, actor);
        return {
          ...result, acted: true, action: 'executed', backlogId: activeItem.id, missionId: activeItem.missionId,
          reason: detail.status === 'awaiting_approval' ? 'mission is awaiting owner approval' : 'continued an active mission',
          nextBacklogId: nextReadyBacklog(workspaceId, master.id)?.id ?? null,
          reconciled: { ...reconciled, ...after },
        };
      }
    }
    return { ...result, acted: false, action: 'none', backlogId: activeItem.id, missionId: activeItem.missionId, reason: 'an active mission is already running' };
  }
  if (!next) {
    if (awaitingItem) {
      return {
        ...result, acted: false, action: 'none', backlogId: awaitingItem.id, missionId: awaitingItem.missionId,
        reason: `item is waiting on an owner approval: ${awaitingItem.title}`,
        nextBacklogId: null,
      };
    }
    const items = listBacklog(workspaceId, master.id);
    const blocked = items.filter((item) => item.status === 'blocked');
    const liveObjective = listMasterObjectives(workspaceId, master.id).some((objective) => objective.status === 'active' || objective.status === 'pending');
    if (!items.length && liveObjective) return { ...result, action: 'none', reason: 'active research objective; no executable backlog' };
    return { ...result, action: blocked.length ? 'blocked' : 'completed', reason: blocked.length ? `no unblocked backlog item; ${blocked.length} blocked` : 'no backlog item remains' };
  }
  const claimed = claimBacklogItem(workspaceId, next.id);
  if (!claimed) return { ...result, action: 'none', reason: 'backlog item was claimed by another worker' };
  const missionId = await createMissionForItem(claimed, actor);
  if (!missionId) {
    const item = listBacklog(workspaceId, master.id).find((candidate) => candidate.id === claimed.id);
    return { ...result, acted: true, action: 'blocked', backlogId: claimed.id, reason: item?.blockerReason || 'mission creation was blocked' };
  }
  result.acted = true;
  result.action = 'created';
  result.backlogId = claimed.id;
  result.missionId = missionId;
  result.reason = `created mission for "${claimed.title}"`;
  if (input.execute) {
    const linked = listBacklog(workspaceId, master.id).find((item) => item.id === claimed.id)!;
    await executeMissionForItem(linked, actor);
    const after = reconcileMaster(workspaceId, master, actor);
    const refreshedItem = listBacklog(workspaceId, master.id).find((item) => item.id === claimed.id);
    result.action = 'executed';
    result.reason = `executed "${claimed.title}" with status ${refreshedItem?.status ?? 'unknown'}`;
    result.reconciled = { ...reconciled, ...after };
    result.nextBacklogId = nextReadyBacklog(workspaceId, master.id)?.id ?? null;
  }
  return result;
}

export interface MissionRuntimeSnapshot {
  schemaVersion: typeof MISSION_RUNTIME_SCHEMA_VERSION;
  generatedAt: string;
  workspaceId: string;
  master: MasterMission | null;
  masters: MasterMission[];
  objectives: MasterObjective[];
  milestones: MasterMilestone[];
  backlog: BacklogItem[];
  next: BacklogItem | null;
  active: BacklogItem[];
  events: MasterEvent[];
  budget: ExecutionBudgetSnapshot;
  model: ModelReadiness;
  resource: { blocked: boolean; reasons: string[] };
  counts: Record<string, number>;
  limitations: string[];
}

export function missionRuntimeSnapshot(workspaceId: string, masterId?: string): MissionRuntimeSnapshot {
  const master = masterId ? getMasterMission(workspaceId, masterId) : getActiveMasterMission(workspaceId);
  const objectives = master ? listMasterObjectives(workspaceId, master.id) : [];
  const milestones = master ? listMasterMilestones(workspaceId, master.id) : [];
  const backlog = master ? listBacklog(workspaceId, master.id) : [];
  const counts = backlog.reduce<Record<string, number>>((result, item) => { result[item.status] = (result[item.status] ?? 0) + 1; return result; }, {});
  const pressure = resourcePressure(workspaceId);
  return {
    schemaVersion: MISSION_RUNTIME_SCHEMA_VERSION, generatedAt: nowIso(), workspaceId, master,
    masters: listMasterMissions(workspaceId), objectives, milestones, backlog,
    next: master ? nextReadyBacklog(workspaceId, master.id) : null,
    active: backlog.filter((item) => item.status === 'running'),
    events: master ? listMasterEvents(workspaceId, master.id, 50) : [],
    budget: executionBudgetSnapshot(workspaceId), model: modelReadiness(),
    resource: { blocked: pressure.blocked, reasons: pressure.reasons }, counts,
    limitations: [
      'The runtime is a controller over the existing mission, task, lease and worker subsystems; it is not a distributed scheduler.',
      'A backlog item becomes a real os_mission and is executed by the existing orchestrator under the same permissions and approvals.',
      'Blocked, model-gated or budget-stopped items remain persisted and are retried when the constraint clears; progress is not discarded.',
      'A 24-hour claim requires actual 24-hour evidence; this snapshot does not make that claim.',
      'Cost figures are estimated guardrails, not billing-grade accounting.',
    ],
  };
}

export const DEFAULT_MASTER_MISSION_SPEC: MasterMissionSpec = {
  key: 'wora-personal-private-alpha',
  title: 'WORA Personal — Private Alpha',
  objective: 'Maintain and verify a durable, autonomous Private Alpha mission that researches, engineers, verifies and reports without repeated human prompts.',
  phase: 'durable runtime verification',
  budgetUsdMonth: 30,
  objectives: [
    {
      title: 'Verify durable autonomous continuation',
      description: 'Prove restart recovery, lease safety, automatic next-task selection and durable evidence on the real runtime.',
      priority: 120,
      milestones: [
        { title: 'Restart and lease recovery verified', acceptance: ['Interrupted work is reconciled without duplicate execution', 'Expired leases cannot commit stale results'] },
        { title: 'Automatic continuation verified', acceptance: ['A completed task selects the next unblocked task', 'A blocked task does not stop unrelated work'] },
      ],
      backlog: [
        { title: 'Summarize durable runtime evidence', objective: 'Summarize the current WORA durable mission runtime evidence, including restart recovery, lease safety and automatic continuation. State only verified facts and name unresolved blockers.', kind: 'verification', track: 'generic', priority: 120, milestoneIndex: 0 },
        { title: 'Summarize resource and financial controls', objective: 'Summarize the current WORA execution budget and resource controls. State the daily and monthly caps, what they block, and which parts are estimates rather than billing.', kind: 'verification', track: 'generic', priority: 115, milestoneIndex: 1 },
      ],
    },
    {
      title: 'Connect research and engineering findings',
      description: 'Turn verified findings into bounded research and engineering backlog items through the existing registries.',
      priority: 100,
      milestones: [
        { title: 'Research and engineering backlog linked', acceptance: ['A backlog item names its evidence and expected verification', 'No experiment is hardcoded into the scheduler'] },
      ],
      backlog: [
        { title: 'Summarize research-kernel and engineering integration', objective: 'Summarize how the durable mission runtime uses the extensible research-kernel registry, research lifecycle and engineering workflows. List what is implemented and what remains untested.', kind: 'research', track: 'generic', priority: 100, milestoneIndex: 0 },
      ],
    },
    {
      title: 'Private Alpha operations',
      description: 'Operate continuously only after a persistent host and owner-approved budget exist.',
      priority: 80,
      milestones: [
        { title: 'Persistent host authorized', acceptance: ['Owner authorizes a persistent isolated host', 'Backup and restore procedure is exercised'] },
      ],
      backlog: [
        { title: 'Persistent-host readiness review', objective: 'Review the persistent-host deployment requirements and list the exact owner decisions and configuration still required. Do not provision infrastructure.', kind: 'operations', track: 'generic', priority: 80, status: 'blocked', blockerReason: 'owner must authorize a persistent isolated host', milestoneIndex: 0 },
      ],
    },
  ],
};

export function seedDefaultMasterMission(workspaceId: string, actor: string): MasterMission {
  const existing = getOsDb().prepare('SELECT id FROM os_master_missions WHERE workspace_id = ? AND mission_key = ?').get(workspaceId, DEFAULT_MASTER_MISSION_SPEC.key) as { id?: string } | undefined;
  if (existing?.id) return getMasterMission(workspaceId, existing.id)!;
  return registerMasterMission(workspaceId, DEFAULT_MASTER_MISSION_SPEC, actor);
}
