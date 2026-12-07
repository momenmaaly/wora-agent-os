/**
 * The attempt ledger: every attempt, what was wrong with the work, and what
 * happened to it.
 *
 * The key is the defect type, not the file or the repo, so a mission on one
 * repository can read how a mission on another repository already failed at the
 * same kind of problem. The raw failure reason is stored on every record next to
 * the classified type, so a type that turns out to be wrong can be reclassified
 * from what was actually said.
 */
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
  stage?: string;
  provider?: string;
  at: string;
}

export function recordAttempt(input: Omit<AttemptRecord, 'defectType' | 'rawFailureReason'> & { defectType?: DefectType | null; rawFailureReason?: string | null; signals?: DefectSignals }): AttemptRecord {
  const { signals, ...rest } = input;
  const rawFailureReason = input.rawFailureReason ?? signals?.failureReason ?? null;
  const rejected = input.verdict === 'rejected';
  const defectType = rejected
    ? null
    : input.defectType ?? classifyDefect(signals ?? { failureReason: rawFailureReason, verdict: input.verdict });
  return { ...rest, rawFailureReason, defectType };
}

/** Prior attempts of the same defect type, newest first, across blocks and repos. */
export function priorAttemptsOfType(records: AttemptRecord[], defectType: DefectType, options: { excludeMission?: string; limit?: number } = {}): AttemptRecord[] {
  const matches = records
    .filter((record) => record.defectType === defectType)
    .filter((record) => (options.excludeMission ? record.mission !== options.excludeMission : true))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return options.limit ? matches.slice(0, options.limit) : matches;
}

/** What the planner is handed before it plans: the failures worth reading. */
export function failureBrief(records: AttemptRecord[], defectType: DefectType, options: { excludeMission?: string; limit?: number } = {}): string[] {
  return priorAttemptsOfType(records, defectType, options).map((record) =>
    `[${record.defectType}] ${record.block} attempt ${record.attempt} ${record.verdict}: ${record.rawFailureReason ?? 'no reason recorded'}`);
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
