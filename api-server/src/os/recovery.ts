/** Workspace-scoped recoverability report and explicit recovery operation. */
import { audit, getOsDb, nowIso } from './db.js';
import { markInterruptedMissions } from './orchestrator.js';
import { recoverExpiredTaskLeases } from './task-queue.js';
import { isIdempotentTool } from './tools.js';

export interface RecoveryReport {
  workspaceId: string;
  interruptedMissions: number;
  blockedTasks: number;
  activeLeases: number;
  expiredLeases: number;
  startedCheckpoints: number;
  pendingApprovals: number;
  resumable: boolean;
}

export function recoveryReport(workspaceId: string): RecoveryReport {
  const db = getOsDb();
  const one = (sql: string, ...params: Array<string | number>): number => Number((db.prepare(sql).get(...params) as { c?: number } | undefined)?.c ?? 0);
  const interruptedMissions = one("SELECT COUNT(*) AS c FROM os_missions WHERE workspace_id = ? AND status IN ('running', 'planning')", workspaceId);
  const blockedTasks = one("SELECT COUNT(*) AS c FROM os_tasks WHERE workspace_id = ? AND status = 'blocked'", workspaceId);
  const activeLeases = one('SELECT COUNT(*) AS c FROM os_task_leases WHERE workspace_id = ? AND expires_at > ?', workspaceId, Date.now());
  const expiredLeases = one('SELECT COUNT(*) AS c FROM os_task_leases WHERE workspace_id = ? AND expires_at <= ?', workspaceId, Date.now());
  const startedCheckpoints = one("SELECT COUNT(*) AS c FROM os_task_checkpoints WHERE workspace_id = ? AND status = 'started'", workspaceId);
  const pendingApprovals = one("SELECT COUNT(*) AS c FROM os_approvals WHERE workspace_id = ? AND status = 'pending'", workspaceId);
  return {
    workspaceId, interruptedMissions, blockedTasks, activeLeases, expiredLeases, startedCheckpoints, pendingApprovals,
    resumable: interruptedMissions > 0 || blockedTasks > 0 || expiredLeases > 0,
  };
}

export function recoverWorkspace(workspaceId: string): { before: RecoveryReport; after: RecoveryReport; recoveredLeases: number; recoveredMissions: number } {
  const before = recoveryReport(workspaceId);
  const recoveredLeases = recoverExpiredTaskLeases(workspaceId);
  const recoveredMissions = markInterruptedMissions(workspaceId);
  return { before, after: recoveryReport(workspaceId), recoveredLeases, recoveredMissions };
}

export interface BlockedTaskReview {
  id: string;
  missionId: string;
  objective: string;
  title: string;
  detail: string;
  tool: string | null;
  idempotent: boolean;
  checkpointStatus: string | null;
  pendingApprovals: number;
  updatedAt: string;
  requiresSideEffectConfirmation: boolean;
}

interface BlockedTaskRow {
  id: string; mission_id: string; objective: string; title: string; detail: string;
  tool: string | null; checkpoint_status: string | null; pending_approvals: number; updated_at: string;
}

const BLOCKED_TASK_QUERY = `SELECT t.id, t.mission_id, m.objective, t.title, t.detail, t.tool, t.updated_at,
  (SELECT c.status FROM os_task_checkpoints c WHERE c.task_id = t.id ORDER BY c.created_at DESC LIMIT 1) AS checkpoint_status,
  (SELECT COUNT(*) FROM os_approvals a WHERE a.task_id = t.id AND a.status = 'pending') AS pending_approvals
  FROM os_tasks t JOIN os_missions m ON m.id = t.mission_id
  WHERE t.workspace_id = ? AND t.status = 'blocked'`;

function blockedTaskReview(workspaceId: string, row: BlockedTaskRow): BlockedTaskReview {
  const idempotent = isIdempotentTool(row.tool, workspaceId);
  return {
    id: row.id, missionId: row.mission_id, objective: row.objective, title: row.title,
    detail: row.detail, tool: row.tool, idempotent,
    checkpointStatus: row.checkpoint_status, pendingApprovals: Number(row.pending_approvals),
    updatedAt: row.updated_at,
    requiresSideEffectConfirmation: row.checkpoint_status === 'started' && !idempotent,
  };
}

export function listBlockedTasks(workspaceId: string): BlockedTaskReview[] {
  const rows = getOsDb().prepare(`${BLOCKED_TASK_QUERY} ORDER BY t.updated_at ASC LIMIT 100`).all(workspaceId) as unknown as BlockedTaskRow[];
  return rows.map((row) => blockedTaskReview(workspaceId, row));
}

/**
 * Owner-initiated retry of a blocked task. A task whose last checkpoint is
 * `started` may have already performed a non-idempotent external action, so it
 * requires an explicit side-effect confirmation instead of being retried
 * automatically by recovery.
 */
export function retryBlockedTask(workspaceId: string, taskId: string, actor: string, options: { confirmSideEffects?: boolean } = {}): { task: BlockedTaskReview; status: 'planned' } {
  const row = getOsDb().prepare(`${BLOCKED_TASK_QUERY} AND t.id = ?`).get(workspaceId, taskId) as unknown as BlockedTaskRow | undefined;
  if (!row) throw new Error('Blocked task not found in this workspace');
  const task = blockedTaskReview(workspaceId, row);
  if (task.requiresSideEffectConfirmation && options.confirmSideEffects !== true) {
    throw new Error('This blocked task started a non-idempotent tool and may have external side effects; confirmSideEffects=true is required');
  }
  const db = getOsDb();
  const note = `Owner retry by ${actor} at ${nowIso()}${task.requiresSideEffectConfirmation ? ' after explicit side-effect confirmation' : ''}`;
  db.exec('BEGIN IMMEDIATE');
  try {
    const changed = db.prepare("UPDATE os_tasks SET status = 'planned', detail = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND status = 'blocked'")
      .run(`${row.detail.slice(0, 1000)}${row.detail ? '\n' : ''}${note}`, nowIso(), taskId, workspaceId);
    if (Number(changed.changes) !== 1) throw new Error('Task is no longer blocked');
    audit(db, { workspaceId, actor, action: 'recovery.task.retry', subject: taskId, detail: { missionId: row.mission_id, tool: row.tool, sideEffectConfirmation: task.requiresSideEffectConfirmation } });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { task, status: 'planned' };
}
