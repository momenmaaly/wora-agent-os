/**
 * WORA OS — approvals that lead somewhere.
 *
 * An approval is only half a gate. Until this module existed a decision was
 * written to `os_approvals` and nothing read it back: a mission parked at
 * `awaiting_approval` stayed there whether the owner approved it, denied it, or
 * never answered. The two approvals raised on 9 December sat dead for a day
 * behind missions that could not move, and approving them would not have moved
 * them either.
 *
 * `reconcileApprovals` reads each parked mission's approval and moves the
 * system:
 *
 *   approved, inside its window   the mission runs again
 *   denied                        the item is blocked, the mission fails
 *   expired, first time           one fresh request is raised, and one only
 *   expired, second time          the item is blocked and nothing more is raised
 *   no approval row at all        the item is blocked, because the park is a lie
 *
 * An approval that says `approved` but whose window has closed is not a
 * decision: `consumeApproval` would refuse it at the tool boundary, so resuming
 * on it would only park the mission again one step later. It is treated as
 * expired and said so.
 *
 * Every outcome records an event. A resume that happened has to be evidence in
 * the record, not something inferred later from another row changing.
 */
import { getOsDb, audit, newId, nowIso } from './db.js';
import { listMissionApprovals, renewApproval, type ApprovalRecord } from './governance.js';
import { announcedApprovalIds } from './approval-attention.js';
import { currentCommit } from './execution-budget.js';

/** Where the one permitted renewal per approval is recorded, per workspace. */
const RENEWAL_KEY = 'approval.renewal';

export type ReconcileOutcome = 'resumed' | 'blocked' | 'renewed' | 'waiting';

export interface ReconciledApproval {
  missionId: string;
  approvalId: string | null;
  backlogId: string | null;
  outcome: ReconcileOutcome;
  reason: string;
  /** The fresh approval raised by a renewal, when there was one. */
  renewedApprovalId?: string;
  /**
   * True when the row expired before any notice reached the owner.
   *
   * `waiting` covers two different facts: he was asked and has not answered, and he was never
   * asked at all. A caller that adds them together reports one number for two situations, which
   * is how two items from 9 December sat parked for eight days with nothing saying why.
   */
  unannounced?: boolean;
}

interface RenewalState {
  /** Original approval id to the renewal it produced. */
  renewed: Record<string, string>;
}

function readRenewals(workspaceId: string): RenewalState {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?').get(workspaceId, RENEWAL_KEY) as { value?: string } | undefined;
  if (!row?.value) return { renewed: {} };
  try {
    const parsed = JSON.parse(row.value) as { renewed?: unknown };
    if (!parsed.renewed || typeof parsed.renewed !== 'object') return { renewed: {} };
    const renewed: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.renewed as Record<string, unknown>)) {
      if (typeof value === 'string' && value) renewed[key] = value;
    }
    return { renewed };
  } catch {
    return { renewed: {} };
  }
}

function writeRenewals(workspaceId: string, state: RenewalState): void {
  const entries = Object.entries(state.renewed).slice(-200);
  getOsDb().prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(workspaceId, RENEWAL_KEY, JSON.stringify({ renewed: Object.fromEntries(entries) }), nowIso());
}

/**
 * Record what the reconcile did. Written here rather than through
 * `recordMasterEvent` so this module does not import the mission runtime that
 * calls it, which would be a cycle.
 */
function recordEvent(masterId: string | null, workspaceId: string, event: string, detail: Record<string, unknown>, backlogId: string | null): void {
  if (!masterId) return;
  getOsDb().prepare('INSERT INTO os_master_mission_events (id, master_id, workspace_id, backlog_id, event, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId('mre'), masterId, workspaceId, backlogId, event.slice(0, 120), JSON.stringify(detail).slice(0, 20_000), nowIso());
}

function blockItem(input: {
  workspaceId: string; item: { id: string; masterId: string | null } | null; missionId: string; reason: string; event: string; approvalId: string | null; actor: string;
}): void {
  const db = getOsDb();
  const now = nowIso();
  if (input.item) {
    db.prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status IN ('pending','ready','running')")
      .run(input.reason.slice(0, 500), now, input.workspaceId, input.item.id);
  }
  db.prepare("UPDATE os_missions SET status = 'failed', commit_sha = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'awaiting_approval'")
    .run(currentCommit(), now, input.workspaceId, input.missionId);
  recordEvent(input.item?.masterId ?? null, input.workspaceId, input.event, { missionId: input.missionId, approvalId: input.approvalId, reason: input.reason }, input.item?.id ?? null);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor, action: input.event, subject: input.missionId, detail: { approvalId: input.approvalId, backlogId: input.item?.id ?? null, reason: input.reason } });
}

/**
 * The one record the unannounced branch was missing.
 *
 * Written once per approval. Reconcile runs on every drain tick, so an event per tick would bury
 * the record it exists to leave; the check is on the events table, keyed by the approval id,
 * rather than on a second store that could drift from it. When the mission has no master item
 * there is no events row to write, so the audit row alone carries it - and the same dedupe
 * applies to that.
 */
function recordUnannouncedExpiry(input: {
  workspaceId: string; missionId: string; approvalId: string; masterId: string | null;
  backlogId: string | null; expiresAt: string | null; actor: string; reason: string;
}): void {
  const db = getOsDb();
  const already = input.masterId
    ? db.prepare("SELECT 1 FROM os_master_mission_events WHERE workspace_id = ? AND event = 'approval.expired_unannounced' AND detail LIKE ? LIMIT 1")
      .get(input.workspaceId, `%${input.approvalId}%`)
    : db.prepare("SELECT 1 FROM os_audit WHERE workspace_id = ? AND action = 'approval.expired_unannounced' AND subject = ? AND detail LIKE ? LIMIT 1")
      .get(input.workspaceId, input.missionId, `%${input.approvalId}%`);
  if (already) return;
  recordEvent(input.masterId, input.workspaceId, 'approval.expired_unannounced', {
    missionId: input.missionId, approvalId: input.approvalId, backlogId: input.backlogId,
    expiresAt: input.expiresAt, reason: input.reason,
  }, input.backlogId);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor, action: 'approval.expired_unannounced', subject: input.missionId, detail: { approvalId: input.approvalId, backlogId: input.backlogId, expiresAt: input.expiresAt, reason: input.reason } });
}

/**
 * Missions parked on an approval that expired before it was ever announced.
 *
 * Read-only, and separate from the reconcile result on purpose: reconcile only sees missions in
 * `awaiting_approval` that the tick happens to walk, and this answers the question a reader asks
 * of the block line - how much work is sitting in the one state nothing else counts.
 */
export function parkedOnUnannouncedExpiry(workspaceId: string): Array<{ missionId: string; approvalId: string; backlogId: string | null; expiresAt: string | null; itemStatus: string | null }> {
  const rows = getOsDb().prepare(`SELECT m.id AS mission_id, a.id AS approval_id, b.id AS backlog_id, a.expires_at, b.status AS item_status
      FROM os_missions m
      JOIN os_approvals a ON a.mission_id = m.id AND a.workspace_id = m.workspace_id
      LEFT JOIN os_master_mission_backlog b ON b.mission_id = m.id AND b.workspace_id = m.workspace_id
     WHERE m.workspace_id = ? AND m.status = 'awaiting_approval'
       AND (a.status = 'expired' OR (a.expires_at IS NOT NULL AND trim(a.expires_at) <> '' AND julianday(a.expires_at) <= julianday('now')))
     ORDER BY a.expires_at ASC`).all(workspaceId) as Array<{ mission_id: string; approval_id: string; backlog_id?: string | null; expires_at?: string | null; item_status?: string | null }>;
  return rows.map((row) => ({
    missionId: String(row.mission_id), approvalId: String(row.approval_id),
    backlogId: row.backlog_id ?? null, expiresAt: row.expires_at ?? null, itemStatus: row.item_status ?? null,
  }));
}

/**
 * Move every mission parked on an approval to the state its approval says.
 * Idempotent: a second run over the same store changes nothing, because a
 * resumed mission is no longer parked and a blocked item is no longer running.
 */
export function reconcileApprovals(input: { workspaceId: string; actor?: string; now?: Date }): ReconciledApproval[] {
  const db = getOsDb();
  const actor = input.actor ?? 'system:approval-reconcile';
  const now = input.now ?? new Date();
  const parked = db.prepare("SELECT id FROM os_missions WHERE workspace_id = ? AND status = 'awaiting_approval' ORDER BY updated_at ASC")
    .all(input.workspaceId) as Array<{ id: string }>;
  const results: ReconciledApproval[] = [];

  for (const mission of parked) {
    const itemRow = db.prepare('SELECT id, master_id FROM os_master_mission_backlog WHERE workspace_id = ? AND mission_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(input.workspaceId, mission.id) as { id: string; master_id: string } | undefined;
    const item = itemRow ? { id: itemRow.id, masterId: itemRow.master_id } : null;
    const approval: ApprovalRecord | null = listMissionApprovals(input.workspaceId, mission.id)[0] ?? null;

    if (!approval) {
      const reason = 'the mission is waiting on an approval that does not exist';
      blockItem({ workspaceId: input.workspaceId, item, missionId: mission.id, reason, event: 'approval.missing', approvalId: null, actor });
      results.push({ missionId: mission.id, approvalId: null, backlogId: item?.id ?? null, outcome: 'blocked', reason });
      continue;
    }

    const closed = approval.expiresAt ? Date.parse(approval.expiresAt) <= now.getTime() : true;

    if (approval.status === 'approved' && !closed) {
      db.prepare("UPDATE os_missions SET status = 'running', updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'awaiting_approval'")
        .run(nowIso(), input.workspaceId, mission.id);
      recordEvent(item?.masterId ?? null, input.workspaceId, 'approval.resumed', { missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null }, item?.id ?? null);
      audit(db, { workspaceId: input.workspaceId, actor, action: 'approval.resumed', subject: mission.id, detail: { approvalId: approval.id, backlogId: item?.id ?? null } });
      results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'resumed', reason: 'approved inside its window' });
      continue;
    }

    if (approval.status === 'approved' && closed) {
      const reason = 'the approval was approved after its window closed, so the action was never authorised';
      blockItem({ workspaceId: input.workspaceId, item, missionId: mission.id, reason, event: 'approval.approved_too_late', approvalId: approval.id, actor });
      results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'blocked', reason });
      continue;
    }

    if (approval.status === 'denied') {
      const note = (approval.decisionNote || '').trim();
      const reason = note ? `denied by the owner: ${note}` : 'denied by the owner';
      blockItem({ workspaceId: input.workspaceId, item, missionId: mission.id, reason, event: 'approval.denied', approvalId: approval.id, actor });
      results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'blocked', reason });
      continue;
    }

    if (approval.status === 'expired' || closed) {
      const renewals = readRenewals(input.workspaceId);
      /* Only a request he was actually told about is re-asked. A row that expired
         before any notice reached him is not revived: raising a fresh request for
         something he never saw would put a question in front of him that he has
         no way to understand, and it would do it silently. The two approvals from
         9 December are exactly this case, and they stay as they are. */
      if (!announcedApprovalIds(input.workspaceId).includes(approval.id)) {
        const reason = 'expired before any notice reached the owner, so it is reported and left alone rather than re-asked';
        /* The row is retired and this branch changes no status - it is the one case where the
           system looked at the mission on every tick and recorded nothing, so the mission read as
           parked for no reason. Record it once, with the fact and not a verdict: whether the notice
           never went or he simply did not answer is not something this branch can know. Written
           once per approval, because reconcile runs on every drain tick and an event per tick
           would bury the record it exists to leave. */
        recordUnannouncedExpiry({ workspaceId: input.workspaceId, missionId: mission.id, approvalId: approval.id, masterId: item?.masterId ?? null, backlogId: item?.id ?? null, expiresAt: approval.expiresAt, actor, reason });
        results.push({
          missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'waiting',
          reason, unannounced: true,
        });
        continue;
      }
      // Either this row was already renewed, or this row is itself the renewal:
      // both mean the owner has had two chances and will not be asked a third time.
      const alreadyRenewed = renewals.renewed[approval.id] ?? (Object.values(renewals.renewed).includes(approval.id) ? approval.id : undefined);
      if (alreadyRenewed) {
        const reason = 'the request expired unanswered twice, so it will not be asked again';
        blockItem({ workspaceId: input.workspaceId, item, missionId: mission.id, reason, event: 'approval.expired_twice', approvalId: approval.id, actor });
        results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'blocked', reason });
        continue;
      }
      // One renewal, and only from a row the sweep has retired: renewApproval
      // refuses anything that is not expired, so a live row is never re-asked.
      if (approval.status === 'expired') {
        const renewed = renewApproval(input.workspaceId, approval.id, actor);
        renewals.renewed[approval.id] = renewed.id;
        writeRenewals(input.workspaceId, renewals);
        recordEvent(item?.masterId ?? null, input.workspaceId, 'approval.renewed', { missionId: mission.id, approvalId: approval.id, renewedApprovalId: renewed.id, expiresAt: renewed.expiresAt }, item?.id ?? null);
        results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'renewed', reason: 'expired unanswered, one fresh request raised', renewedApprovalId: renewed.id });
        continue;
      }
      // Pending but past its window: the sweep has not run yet. Nothing to do
      // here, and nothing resumed on a window that has closed.
      results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'waiting', reason: 'the request has passed its window and has not been retired yet' });
      continue;
    }

    results.push({ missionId: mission.id, approvalId: approval.id, backlogId: item?.id ?? null, outcome: 'waiting', reason: 'the owner has not answered yet' });
  }

  return results;
}
