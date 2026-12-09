/**
 * The evidence record for one mission, and the check that it is complete enough
 * for a stranger to audit.
 *
 * Stage 4 is one mission end to end with a record that joins what was attempted,
 * what ran, what came out and where the artifact is, by id. The record is written
 * by the runtime and then read back from the store the runner actually stored, so a
 * record that only exists in the process that made it does not count.
 *
 * `partially_verified` is not allowed to carry the meaning by itself: the record has
 * to say which part was not verified, or the record is incomplete and the run fails.
 */
import { createHash } from 'node:crypto';
import { getOsDb } from './db.js';
import { getMissionOutcome } from './outcome-verification.js';

export interface EvidenceTask { id: string; title: string; status: string; tool: string | null }
export interface EvidenceRun { id: string; taskId: string; status: string }
export interface EvidenceArtifact { id: string; name: string; kind: string; sha256: string; bytes: number }
export interface EvidenceVerification { id: string; result: string }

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
  /** What came out, and where. */
  artifact: EvidenceArtifact | null;
  verifications: EvidenceVerification[];
  generatedAt: string;
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

export function buildEvidenceRecord(workspaceId: string, missionId: string): MissionAuditRecord | null {
  const db = getOsDb();
  const mission = db.prepare('SELECT id, objective, status, artifact_id, outcome_status FROM os_missions WHERE workspace_id = ? AND id = ?')
    .get(workspaceId, missionId) as { id?: string; objective?: string; status?: string; artifact_id?: string | null; outcome_status?: string | null } | undefined;
  if (!mission?.id) return null;
  const backlog = db.prepare('SELECT id, master_id FROM os_master_mission_backlog WHERE workspace_id = ? AND mission_id = ? LIMIT 1')
    .get(workspaceId, missionId) as { id?: string; master_id?: string | null } | undefined;
  const outcome = getMissionOutcome(workspaceId, missionId);
  const gap = new Set<string>();
  for (const reason of outcome?.reasons ?? []) if (reason.trim()) gap.add(reason.trim());
  for (const check of outcome?.checks ?? []) {
    if (check.status === 'not_run') gap.add(`${check.id}: ${check.description}`);
  }
  const tasks = db.prepare('SELECT id, title, status, tool FROM os_tasks WHERE mission_id = ? ORDER BY order_index')
    .all(missionId) as Array<{ id: string; title: string; status: string; tool: string | null }>;
  const runs = db.prepare('SELECT id, task_id, status FROM os_runs WHERE mission_id = ? ORDER BY started_at')
    .all(missionId) as Array<{ id: string; task_id: string; status: string }>;
  const artifact = db.prepare('SELECT id, name, kind, content FROM os_artifacts WHERE mission_id = ? ORDER BY created_at LIMIT 1')
    .get(missionId) as { id?: string; name?: string; kind?: string; content?: string } | undefined;
  const verifications = db.prepare('SELECT id, result FROM os_verifications WHERE mission_id = ? ORDER BY id')
    .all(missionId) as Array<{ id: string; result: string }>;
  const content = String(artifact?.content ?? '');
  return {
    version: 1,
    workspaceId,
    missionId,
    backlogId: backlog?.id ?? null,
    masterId: backlog?.master_id ?? null,
    objective: String(mission.objective ?? ''),
    missionStatus: String(mission.status ?? 'unknown'),
    outcomeStatus: String(mission.outcome_status ?? 'unverified'),
    outcomeGap: [...gap],
    tasks: tasks.map((task) => ({ id: task.id, title: task.title, status: task.status, tool: task.tool })),
    runs: runs.map((run) => ({ id: run.id, taskId: run.task_id, status: run.status })),
    artifact: artifact?.id
      ? { id: artifact.id, name: String(artifact.name ?? ''), kind: String(artifact.kind ?? ''), sha256: digest(content), bytes: Buffer.byteLength(content) }
      : null,
    verifications: verifications.map((verification) => ({ id: verification.id, result: String(verification.result ?? '') })),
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
  if (!record.runs.length) problems.push('the record does not say what ran: no runs');
  if (!record.artifact) problems.push('the record does not say what came out: no artifact');
  if (record.outcomeStatus === 'partially_verified' && record.outcomeGap.length === 0) {
    problems.push('the outcome is partially_verified and the record does not say what part was not verified');
  }
  return problems;
}
