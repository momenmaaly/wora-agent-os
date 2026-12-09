/**
 * The evidence record for one mission, and the check that it is complete enough
 * for a stranger to audit.
 *
 * Stage 4 is one mission end to end with a record that joins what was attempted,
 * what ran, what came out and where the artifact is, by id. Stage 5 adds the two
 * paths where nothing came out: a mission that failed after its retries, and a
 * mission that stopped at the approval gate. Both have to read as what they are.
 *
 * The rules that keep a failure from looking like a success:
 * - a mission that claims it produced something must name an artifact, and the
 *   artifact's bytes must match the sha256 in the record;
 * - a failed mission must carry a non-empty reason, because "failed" is never
 *   the state that excuses a missing record;
 * - a mission waiting at the gate must name the approval it is waiting for;
 * - `partially_verified` is not allowed to carry the meaning by itself: the
 *   record has to say which part was not verified.
 */
import { createHash } from 'node:crypto';
import { getOsDb } from './db.js';
import { getMissionOutcome } from './outcome-verification.js';

export interface EvidenceTask { id: string; title: string; status: string; tool: string | null }
export interface EvidenceRun { id: string; taskId: string; status: string; attempt: number }
export interface EvidenceArtifact { id: string; name: string; kind: string; sha256: string; bytes: number }
export interface EvidenceVerification { id: string; result: string }

/** Why a mission stopped without producing anything. */
export interface EvidenceFailure {
  reason: string;
  attempts: number;
  maxAttempts: number;
  lastRunId: string | null;
  lastRunStatus: string | null;
  failedTaskId: string | null;
}

/** The approval a mission is waiting on, so the record says what it was waiting for. */
export interface EvidenceApproval {
  id: string;
  status: string;
  toolId: string | null;
  actionClass: string;
  payloadDigest: string;
  taskId: string | null;
}

/** The agent the gate stopped, and the capability it held, so a reader sees the action was authorized. */
export interface EvidenceAuthorization {
  agentId: string;
  agentName: string;
  tools: string[];
  permissions: string[];
}

/** One mission the queue item went through, so a reader sees every attempt. */
export interface EvidenceAttempt {
  missionId: string;
  tools: string[];
  status: string;
  reason: string;
  /** True when this attempt ran a different plan than the item's first attempt. */
  differedFromFirst: boolean;
  /** How many times this mission ran its plan, so the list and failure.attempts agree. */
  attempts: number;
}

export interface MissionAuditRecord {
  version: 1;
  workspaceId: string;
  missionId: string;
  backlogId: string | null;
  masterId: string | null;
  /** What was attempted. */
  objective: string;
  missionStatus: string;
  outcomeStatus: string;
  /** What part was not verified. Empty only when the outcome claims full verification. */
  outcomeGap: string[];
  /** What ran. */
  tasks: EvidenceTask[];
  runs: EvidenceRun[];
  /** What came out, and where. Null when the mission produced nothing. */
  artifact: EvidenceArtifact | null;
  verifications: EvidenceVerification[];
  /** Present when the mission failed. */
  failure: EvidenceFailure | null;
  /** Present when the mission stopped at the approval gate. */
  approval: EvidenceApproval | null;
  /** The agent that held the capability, named next to the approval. */
  authorization: EvidenceAuthorization | null;
  /** Every mission this queue item went through, in order. */
  attempts: EvidenceAttempt[];
  generatedAt: string;
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');
const text = (value: unknown): string => String(value ?? '').trim();
/** A run stores its issues as JSON; the record has to read as a sentence, not an array literal. */
const readableFailure = (value: unknown): string => {
  const raw = text(value);
  if (!raw.startsWith('[')) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((entry) => String(entry)).filter(Boolean).join('; ');
  } catch { /* keep the raw text */ }
  return raw;
};

export function buildEvidenceRecord(workspaceId: string, missionId: string): MissionAuditRecord | null {
  const db = getOsDb();
  const mission = db.prepare('SELECT id, objective, status, artifact_id, outcome_status FROM os_missions WHERE workspace_id = ? AND id = ?')
    .get(workspaceId, missionId) as { id?: string; objective?: string; status?: string; artifact_id?: string | null; outcome_status?: string | null } | undefined;
  if (!mission?.id) return null;
  const backlog = db.prepare('SELECT id, master_id, status, attempts, max_attempts, blocker_reason FROM os_master_mission_backlog WHERE workspace_id = ? AND mission_id = ? LIMIT 1')
    .get(workspaceId, missionId) as { id?: string; master_id?: string | null; status?: string; attempts?: number; max_attempts?: number; blocker_reason?: string | null } | undefined;
  const outcome = getMissionOutcome(workspaceId, missionId);
  const gap = new Set<string>();
  for (const reason of outcome?.reasons ?? []) if (reason.trim()) gap.add(reason.trim());
  for (const check of outcome?.checks ?? []) {
    if (check.status === 'not_run') gap.add(`${check.id}: ${check.description}`);
  }
  const tasks = db.prepare('SELECT id, title, status, tool FROM os_tasks WHERE mission_id = ? ORDER BY order_index')
    .all(missionId) as Array<{ id: string; title: string; status: string; tool: string | null }>;
  const runs = db.prepare('SELECT id, task_id, status, attempt FROM os_runs WHERE mission_id = ? ORDER BY started_at')
    .all(missionId) as Array<{ id: string; task_id: string; status: string; attempt: number | null }>;
  const artifact = db.prepare('SELECT id, name, kind, content FROM os_artifacts WHERE mission_id = ? ORDER BY created_at LIMIT 1')
    .get(missionId) as { id?: string; name?: string; kind?: string; content?: string } | undefined;
  const verifications = db.prepare('SELECT id, result FROM os_verifications WHERE mission_id = ? ORDER BY id')
    .all(missionId) as Array<{ id: string; result: string }>;

  /* Why it stopped, read from the store: the failed task's own detail first, then
     the last run's issues, then the queue item's blocker. */
  const failedTask = db.prepare("SELECT id, detail FROM os_tasks WHERE mission_id = ? AND status = 'failed' ORDER BY order_index DESC LIMIT 1")
    .get(missionId) as { id?: string; detail?: string | null } | undefined;
  const lastRun = db.prepare('SELECT id, status, summary, issues FROM os_runs WHERE mission_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(missionId) as { id?: string; status?: string; summary?: string | null; issues?: string | null } | undefined;
  /* The run's own issues are the failure; the task detail can be the plan's text. */
  const failureReason = readableFailure(lastRun?.issues) || readableFailure(lastRun?.summary) || readableFailure(failedTask?.detail) || readableFailure(backlog?.blocker_reason);
  const taskRuns = runs.filter((run) => run.task_id === failedTask?.id);
  const attemptCount = taskRuns.length ? Math.max(...taskRuns.map((run) => Number(run.attempt ?? 1))) : Number(backlog?.attempts ?? 0);
  const failure: EvidenceFailure | null = String(mission.status) === 'failed'
    ? {
      reason: failureReason,
      attempts: Number.isFinite(attemptCount) ? attemptCount : 0,
      maxAttempts: Number(backlog?.max_attempts ?? 0) > 0 ? Number(backlog?.max_attempts) : attemptCount,
      lastRunId: lastRun?.id ?? null,
      lastRunStatus: lastRun?.status ?? null,
      failedTaskId: failedTask?.id ?? null,
    }
    : null;

  const approvalRow = db.prepare('SELECT id, status, tool_id, action_class, payload_digest, task_id FROM os_approvals WHERE mission_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(missionId) as { id?: string; status?: string; tool_id?: string | null; action_class?: string; payload_digest?: string; task_id?: string | null } | undefined;
  const approval: EvidenceApproval | null = approvalRow?.id
    ? { id: approvalRow.id, status: text(approvalRow.status), toolId: approvalRow.tool_id ?? null, actionClass: text(approvalRow.action_class), payloadDigest: text(approvalRow.payload_digest), taskId: approvalRow.task_id ?? null }
    : null;

  const agentRow = approvalRow?.task_id
    ? db.prepare('SELECT a.id, a.name, a.tools, a.permissions FROM os_tasks t JOIN os_agents a ON a.id = t.agent_id WHERE t.id = ?')
      .get(approvalRow.task_id) as { id?: string; name?: string; tools?: string | null; permissions?: string | null } | undefined
    : undefined;
  const parseList = (raw: string | null | undefined): string[] => {
    try { const parsed: unknown = JSON.parse(String(raw ?? '[]')); return Array.isArray(parsed) ? parsed.map(String) : []; } catch { return []; }
  };
  const authorization: EvidenceAuthorization | null = agentRow?.id
    ? { agentId: agentRow.id, agentName: text(agentRow.name), tools: parseList(agentRow.tools), permissions: parseList(agentRow.permissions) }
    : null;

  /* Every mission this queue item went through, so a reader sees that a later
     attempt ran a different plan rather than having to infer it. */
  const attemptRows = backlog?.master_id && backlog?.id
    ? db.prepare('SELECT id, status, summary FROM os_missions WHERE correlation_id = ? ORDER BY created_at')
      .all(`mission-runtime:${backlog.master_id}:${backlog.id}`) as Array<{ id: string; status: string; summary: string | null }>
    : [];
  const toolsOf = (id: string): string[] => (db.prepare('SELECT tool FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(id) as Array<{ tool: string | null }>)
    .map((row) => text(row.tool)).filter(Boolean);
  const firstTools = attemptRows.length ? toolsOf(attemptRows[0]!.id) : [];
  const attemptCountOf = (id: string): number => {
    const row = db.prepare('SELECT MAX(attempt) AS a FROM os_runs WHERE mission_id = ?').get(id) as { a?: number | null } | undefined;
    return Math.max(1, Number(row?.a ?? 1));
  };
  const attempts: EvidenceAttempt[] = attemptRows.map((row) => {
    const tools = toolsOf(row.id);
    return { missionId: row.id, tools, status: text(row.status), reason: readableFailure(row.summary), differedFromFirst: tools.join(',') !== firstTools.join(','), attempts: attemptCountOf(row.id) };
  });

  const content = String(artifact?.content ?? '');
  return {
    version: 1,
    workspaceId,
    missionId,
    backlogId: backlog?.id ?? null,
    masterId: backlog?.master_id ?? null,
    objective: text(mission.objective),
    missionStatus: text(mission.status) || 'unknown',
    outcomeStatus: text(mission.outcome_status) || 'unverified',
    outcomeGap: [...gap],
    tasks: tasks.map((task) => ({ id: task.id, title: task.title, status: task.status, tool: task.tool })),
    runs: runs.map((run) => ({ id: run.id, taskId: run.task_id, status: run.status, attempt: Number(run.attempt ?? 1) })),
    artifact: artifact?.id
      ? { id: artifact.id, name: text(artifact.name), kind: text(artifact.kind), sha256: digest(content), bytes: Buffer.byteLength(content) }
      : null,
    verifications: verifications.map((verification) => ({ id: verification.id, result: text(verification.result) })),
    failure,
    approval,
    authorization,
    attempts,
    generatedAt: new Date().toISOString(),
  };
}

/** Every problem that would stop a stranger auditing this record. Empty means complete. */
export function assertEvidenceRecord(record: MissionAuditRecord | null): string[] {
  if (!record) return ['no evidence record could be built for this mission'];
  const problems: string[] = [];
  if (!record.objective.trim()) problems.push('the record does not say what was attempted: objective is empty');
  if (!record.backlogId) problems.push('the record is not joined to the queue: no backlog item');
  if (!record.tasks.length) problems.push('the record does not say what ran: no tasks');
  const status = record.missionStatus;
  /* A mission stopped at the gate has no runs by design: the approval block is
     the evidence there, and requiring a run would make the honest record fail. */
  if (!record.runs.length && status !== 'awaiting_approval') problems.push('the record does not say what ran: no runs');

  const claimsOutput = status === 'completed' || status === 'partial';
  if (claimsOutput && !record.artifact) {
    problems.push(`the mission is ${status} and the record does not say what came out: no artifact`);
  }
  if (status === 'failed') {
    if (!record.failure) problems.push('the mission failed and the record carries no failure block');
    else if (!record.failure.reason.trim()) problems.push('the mission failed and the record does not say why: the failure reason is empty');
    else if (record.failure.attempts < 1) problems.push('the mission failed and the record does not say how many attempts it took');
    /* The list and the failure have to agree: a reader who sees one attempt in the
       list next to "2 of 2" in the failure will trust neither number. */
    const failure = record.failure;
    if (failure) {
      const listedAttempts = record.attempts.reduce((sum, attempt) => sum + attempt.attempts, 0);
      if (record.attempts.length && listedAttempts !== failure.attempts) {
        problems.push(`the attempt list adds up to ${listedAttempts} attempts but the failure says ${failure.attempts}`);
      }
    }
  }
  if (status === 'awaiting_approval' && !record.approval) {
    problems.push('the mission is awaiting_approval and the record does not name the approval it is waiting for');
  }
  /* An item that took more than one attempt must say what each attempt ran, and
     when the successful attempt was a different plan the record has to say so. */
  if (record.attempts.length > 1) {
    for (const attempt of record.attempts) {
      if (!attempt.tools.length) problems.push(`attempt ${attempt.missionId} does not say what ran`);
      if (!attempt.status.trim()) problems.push(`attempt ${attempt.missionId} does not say how it ended`);
    }
    const completedAttempt = record.attempts.find((attempt) => attempt.status === 'completed');
    const firstTools = record.attempts[0]?.tools.join(',') ?? '';
    if (completedAttempt && completedAttempt.tools.join(',') !== firstTools && completedAttempt.differedFromFirst !== true) {
      problems.push('the item succeeded on a different plan than its first attempt and the record does not say so');
    }
  }
  if (record.outcomeStatus === 'partially_verified' && record.outcomeGap.length === 0) {
    problems.push('the outcome is partially_verified and the record does not say what part was not verified');
  }
  return problems;
}
