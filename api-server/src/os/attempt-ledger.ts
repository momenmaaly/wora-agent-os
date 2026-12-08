/**
 * The attempt ledger: every attempt, what was wrong with the work, and what
 * happened to it, kept in the OS database so it outlives the block.
 *
 * The key is the defect type, not the file or the repo, so a mission on one
 * repository can read how a mission on another repository already failed at the
 * same kind of problem. The raw failure reason is stored on every record next to
 * the classified type, so a type that turns out to be wrong can be reclassified
 * from what was actually said.
 *
 * This is not `os_runs` under another name. `os_runs` answers "what happened in
 * this run"; this answers "what has already been tried against this kind of
 * defect, in other missions and other blocks", which is the question a re-plan
 * has to ask before it spends another attempt. `os_runs` is deleted with its
 * task; the ledger has no such foreign key, because a failure is worth reading
 * after the mission that produced it is gone.
 */
import { newId, nowIso, type OsDatabase } from './db.js';
import { classifyDefect, unknownClusters, type DefectSignals, type DefectType } from './defect-type.js';

export type AttemptVerdict = 'converged' | 'stalled' | 'degraded' | 'failed' | 'rejected';

export interface AttemptRecord {
  mission: string;
  attempt: number;
  /** Null when the attempt was refused before it ran: a verdict, not a defect. */
  defectType: DefectType | null;
  /** What the tool actually said, kept verbatim so the type can be re-derived. */
  rawFailureReason: string | null;
  /** The patch this attempt tried, when it got as far as having one. */
  diff: string | null;
  verdict: AttemptVerdict;
  /** Which gate refused it, for a rejection. */
  gateCode?: string | null;
  /** Which block (or run) the attempt happened in. */
  block: string;
  /** Facts on the record, not part of the key. */
  workspaceId?: string;
  repo?: string;
  tool?: string;
  stage?: string;
  provider?: string;
  model?: string;
  at: string;
}

export interface NewAttempt {
  workspaceId: string;
  missionId: string;
  taskId?: string | null;
  block?: string | null;
  attempt: number;
  tool?: string | null;
  defectType?: DefectType | null;
  rawFailureReason?: string | null;
  diff?: string | null;
  verdict: AttemptVerdict;
  gateCode?: string | null;
  provider?: string | null;
  model?: string | null;
  repo?: string | null;
  stage?: string | null;
  signals?: DefectSignals;
  at?: string;
}

const BRIEF_REASON_CHARS = 240;
const BRIEF_DIFF_CHARS = 400;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * Writes one attempt. The type is derived here rather than by the caller, so
 * every writer classifies the same way and a rejected attempt can never carry a
 * defect type: a gate refusal is not a defect in the code.
 */
export function recordAttempt(db: OsDatabase, input: NewAttempt): AttemptRecord {
  const rawFailureReason = (input.rawFailureReason ?? input.signals?.failureReason ?? '').trim() || null;
  const rejected = input.verdict === 'rejected';
  const defectType = rejected
    ? null
    : input.defectType ?? classifyDefect({ failureReason: rawFailureReason, verdict: input.verdict });
  const at = input.at ?? nowIso();
  const block = (input.block ?? '').trim();
  const tool = (input.tool ?? '').trim();
  // One row per attempt of a task, keyed by the task as well as the mission: two
  // repair tasks in one mission each have their own attempt 1, and collapsing them
  // would lose the second task's history. Decided inside a transaction, because a
  // redelivered event or a write retried after a timeout must not add a row: a redelivered
  // event or a write retried after a timeout must not turn one attempt into two
  // rows of history. When the row is already there it is returned as stored,
  // rather than a second row being written beside it.
  // Only opened when the caller is not already inside one: a write made as part
  // of a wider transaction is committed or rolled back with it, not on its own.
  const ownTransaction = db.isTransaction !== true;
  if (ownTransaction) db.exec('BEGIN IMMEDIATE');
  let stored: AttemptRow | undefined;
  try {
    stored = db.prepare(
      `SELECT mission_id, attempt, defect_type, raw_failure_reason, diff, verdict, gate_code, block, workspace_id, repo, tool, stage, provider, model, at
         FROM os_attempts WHERE workspace_id = ? AND mission_id = ? AND task_id IS ? AND attempt = ? AND tool = ?`,
    ).get(input.workspaceId, input.missionId, input.taskId ?? null, input.attempt, tool) as unknown as AttemptRow | undefined;
    if (!stored) {
      db.prepare(
        `INSERT INTO os_attempts (id, workspace_id, mission_id, task_id, block, attempt, tool, defect_type, raw_failure_reason, diff, verdict, gate_code, provider, model, repo, stage, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        newId('att'), input.workspaceId, input.missionId, input.taskId ?? null, block, input.attempt,
        tool, defectType, rawFailureReason, input.diff ?? null, input.verdict,
        input.gateCode ?? null, input.provider ?? null, input.model ?? null, input.repo ?? null,
        input.stage ?? null, at,
      );
    }
    if (ownTransaction) db.exec('COMMIT');
  } catch (error) {
    if (ownTransaction) {
      try { db.exec('ROLLBACK'); } catch { /* the transaction is already gone */ }
    }
    throw error;
  }
  if (stored) return rowToRecord(stored);
  return {
    mission: input.missionId, attempt: input.attempt, defectType, rawFailureReason,
    diff: input.diff ?? null, verdict: input.verdict, gateCode: input.gateCode ?? null, block,
    workspaceId: input.workspaceId, repo: input.repo ?? undefined, tool: tool || undefined,
    stage: input.stage ?? undefined, provider: input.provider ?? undefined, model: input.model ?? undefined, at,
  };
}

interface AttemptRow {
  mission_id: string;
  attempt: number;
  defect_type: string | null;
  raw_failure_reason: string | null;
  diff: string | null;
  verdict: string;
  gate_code: string | null;
  block: string;
  workspace_id: string;
  repo: string | null;
  tool: string | null;
  stage: string | null;
  provider: string | null;
  model: string | null;
  at: string;
}

function rowToRecord(row: AttemptRow): AttemptRecord {
  return {
    mission: row.mission_id, attempt: Number(row.attempt),
    defectType: (row.defect_type as DefectType | null) ?? null,
    rawFailureReason: row.raw_failure_reason, diff: row.diff,
    verdict: row.verdict as AttemptVerdict, gateCode: row.gate_code, block: row.block,
    workspaceId: row.workspace_id, repo: row.repo ?? undefined, tool: row.tool ?? undefined,
    stage: row.stage ?? undefined, provider: row.provider ?? undefined, model: row.model ?? undefined,
    at: row.at,
  };
}

/** Prior attempts of one defect type, newest first, across missions and blocks. */
export function priorAttemptsOfType(
  db: OsDatabase,
  defectType: DefectType,
  options: { workspaceId: string; excludeMission?: string; limit?: number } = { workspaceId: '' },
): AttemptRecord[] {
  if (!options.workspaceId) return [];
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 50);
  const rows = db.prepare(
    `SELECT mission_id, attempt, defect_type, raw_failure_reason, diff, verdict, gate_code, block, workspace_id, repo, tool, stage, provider, model, at
       FROM os_attempts
      WHERE workspace_id = ? AND defect_type = ? AND mission_id <> ?
      ORDER BY at DESC LIMIT ?`,
  ).all(options.workspaceId, defectType, options.excludeMission ?? '', limit) as unknown as AttemptRow[];
  return rows.map(rowToRecord);
}

export function attemptsForMission(db: OsDatabase, missionId: string, limit = 50): AttemptRecord[] {
  const rows = db.prepare(
    `SELECT mission_id, attempt, defect_type, raw_failure_reason, diff, verdict, gate_code, block, workspace_id, repo, tool, stage, provider, model, at
       FROM os_attempts WHERE mission_id = ? ORDER BY at ASC, attempt ASC LIMIT ?`,
  ).all(missionId, Math.min(Math.max(limit, 1), 500)) as unknown as AttemptRow[];
  return rows.map(rowToRecord);
}

/**
 * The newest attempts in a workspace, whatever kind they were. Used only when a
 * failure matched no defect type: the vocabulary going quiet must not turn the
 * ledger off, or the one failure nobody has seen before is the one the re-plan
 * never hears about.
 */
export function recentAttempts(
  db: OsDatabase,
  options: { workspaceId: string; excludeMission?: string; limit?: number } = { workspaceId: '' },
): AttemptRecord[] {
  if (!options.workspaceId) return [];
  const limit = Math.min(Math.max(options.limit ?? 3, 1), 50);
  const rows = db.prepare(
    `SELECT mission_id, attempt, defect_type, raw_failure_reason, diff, verdict, gate_code, block, workspace_id, repo, tool, stage, provider, model, at
       FROM os_attempts
      WHERE workspace_id = ? AND mission_id <> ? AND defect_type IS NOT NULL
      ORDER BY at DESC LIMIT ?`,
  ).all(options.workspaceId, options.excludeMission ?? '', limit) as unknown as AttemptRow[];
  return rows.map(rowToRecord);
}

/** One line per record: what was tried before, and how it ended. */
export function attemptBrief(records: AttemptRecord[]): string[] {
  return records.map((record) => {
    const where = record.block ? `block ${record.block}` : 'an earlier block';
    const head = `[${record.defectType ?? 'rejected'}] ${where} (${record.mission}) attempt ${record.attempt} ${record.verdict}: ${clip(record.rawFailureReason ?? 'no reason recorded', BRIEF_REASON_CHARS)}`;
    return record.diff ? `${head}\n  patch that failed: ${clip(record.diff, BRIEF_DIFF_CHARS)}` : head;
  });
}

/**
 * What the re-plan is handed before it writes another patch: the same kind of
 * failure as this one, from other missions, with the patch that already lost.
 * Classifies the current failure first, so the reader looks for the same kind of
 * problem rather than the same wording.
 */
/**
 * Said plainly, in the brief itself, when the failure matched no type: the
 * re-plan has to know these records were not selected for being the same kind of
 * problem, only for being the most recent ones.
 */
export const UNMATCHED_FAILURE_NOTE =
  '[no defect type matched this failure] the most recent attempts in this workspace follow, in case one of them is the same problem';

export function priorAttemptBrief(
  db: OsDatabase,
  input: { workspaceId: string; failureReason: string; verdict?: string; excludeMission?: string; limit?: number },
): string[] {
  const defectType = classifyDefect({ failureReason: input.failureReason, verdict: input.verdict ?? 'failed' });
  const limit = input.limit ?? 3;
  const sameType = attemptBrief(priorAttemptsOfType(db, defectType, {
    workspaceId: input.workspaceId, excludeMission: input.excludeMission, limit,
  }));
  if (sameType.length > 0) return sameType;
  // A recognised type with nothing recorded under it has no history to hand over.
  if (defectType !== 'unknown') return [];
  // An unrecognised failure reads the newest attempts instead of nothing. The
  // wording that matches no rule is exactly the case where a second attempt most
  // needs to know what the first one already tried.
  const recent = attemptBrief(recentAttempts(db, {
    workspaceId: input.workspaceId, excludeMission: input.excludeMission, limit,
  }));
  return recent.length > 0 ? [UNMATCHED_FAILURE_NOTE, ...recent] : [];
}

export function ledgerSummary(records: AttemptRecord[]): { byType: Record<string, { attempts: number; passed: number; failed: number }>; rejected: number; unknown: number } {
  const byType: Record<string, { attempts: number; passed: number; failed: number }> = {};
  let rejected = 0;
  for (const record of records) {
    if (record.defectType === null) { rejected += 1; continue; }
    const row = byType[record.defectType] ?? { attempts: 0, passed: 0, failed: 0 };
    row.attempts += 1;
    if (record.verdict === 'converged') row.passed += 1;
    else row.failed += 1;
    byType[record.defectType] = row;
  }
  return { byType, rejected, unknown: byType['unknown']?.attempts ?? 0 };
}

export { unknownClusters };
