/**
 * The record may not contradict the evidence.
 *
 * On 16 December the same contradiction was produced twice by two different writers: a task
 * completed with evidence, the mission reported "completed", and the run row for that work
 * said "Result rejected: lease was lost before commit". The first fix guarded the one caller
 * that was known; the second writer walked straight past it, because a guard in each caller is
 * a rule every future caller has to remember.
 *
 * So the rule lives here instead, at the single place a run row's status is written. A writer
 * that tries to record a failure over a completed task is refused, and the refusal names the
 * contradiction in the row's issues rather than replacing its result. A caller that wants to
 * produce the contradiction has to route around this function, which is a thing a reviewer can
 * see in a diff.
 */
import { getOsDb, nowIso } from './db.js';

/** Every status a run row can hold. 'running' is written only when the row is created. */
export type RunStatus = 'completed' | 'failed' | 'retrying' | 'cancelled' | 'interrupted';

export interface RunOutcomeWrite {
  runId: string;
  status: RunStatus;
  summary: string;
  evidence?: unknown;
  issues?: string[];
}

export interface RecordResult { written: boolean; contradiction?: string }

/** Statuses that assert the work did not happen. They may not land on completed work. */
const DENIAL_STATUSES = new Set<RunStatus>(['failed', 'interrupted']);

function describeContradiction(runId: string, taskId: string, taskStatus: string, status: RunStatus, summary: string): string {
  return `the record may not contradict the evidence: task ${taskId} is ${taskStatus} and this write would record run ${runId} as ${status} ("${summary.slice(0, 160)}")`;
}

/**
 * Write a run's outcome. The one place a run row's status changes.
 *
 * Refuses a failure or an interruption over a task that already completed, and over a run that
 * already completed. The refusal is recorded, not swallowed: the reason is appended to the
 * row's issues so the row carries both statements and a reader can see who claimed what.
 */
export function recordRunOutcome(write: RunOutcomeWrite): RecordResult {
  const db = getOsDb();
  const row = db.prepare(
    `SELECT r.task_id AS taskId, r.status AS runStatus, t.status AS taskStatus
       FROM os_runs r LEFT JOIN os_tasks t ON t.id = r.task_id WHERE r.id = ?`,
  ).get(write.runId) as { taskId: string; runStatus: string; taskStatus: string | null } | undefined;
  if (!row) return { written: false, contradiction: `run ${write.runId} does not exist` };
  const taskStatus = String(row.taskStatus ?? 'unknown');
  const deniesWork = DENIAL_STATUSES.has(write.status);
  // A cancelled run is an outcome too: a late writer must not turn it into a failure any more
  // than it may turn a completed one into a failure.
  const settled = new Set(['completed', 'cancelled']);
  if (deniesWork && (settled.has(taskStatus) || settled.has(row.runStatus))) {
    const contradiction = describeContradiction(write.runId, String(row.taskId), taskStatus, write.status, write.summary);
    db.prepare('UPDATE os_runs SET issues = ? WHERE id = ?')
      .run(JSON.stringify([...(write.issues ?? []), contradiction]), write.runId);
    return { written: false, contradiction };
  }
  db.prepare('UPDATE os_runs SET status = ?, finished_at = ?, summary = ?, evidence = ?, issues = ? WHERE id = ?')
    .run(write.status, nowIso(), write.summary, JSON.stringify(write.evidence ?? null).slice(0, 60_000), JSON.stringify(write.issues ?? []), write.runId);
  return { written: true };
}

/**
 * Write a task's status, with the same rule from the other side.
 *
 * A completed task cannot be moved back to failed or blocked by a late writer. The stale
 * commit path already carried this condition in its WHERE; this makes it the only way to move
 * a task, so the next writer inherits it instead of having to rediscover it.
 */
export function recordTaskStatus(input: { taskId: string; status: 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled'; detail?: string }): RecordResult {
  const db = getOsDb();
  const row = db.prepare('SELECT status FROM os_tasks WHERE id = ?').get(input.taskId) as { status: string } | undefined;
  if (!row) return { written: false, contradiction: `task ${input.taskId} does not exist` };
  const current = String(row.status);
  if ((current === 'completed' || current === 'cancelled') && (input.status === 'failed' || input.status === 'blocked' || input.status === 'running')) {
    return {
      written: false,
      contradiction: `the record may not contradict the evidence: task ${input.taskId} is ${current} and this write would move it to ${input.status}`,
    };
  }
  if (input.detail === undefined) {
    db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run(input.status, nowIso(), input.taskId);
  } else {
    db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?').run(input.status, input.detail, nowIso(), input.taskId);
  }
  return { written: true };
}
