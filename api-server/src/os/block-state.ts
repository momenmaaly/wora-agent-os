/**
 * The state a checkpointed block carries across runner deaths.
 *
 * A block is one scheduled slice of the day. The runner that executes it can be
 * killed at any moment (the six-hour job cap, a cancelled run, a spot eviction),
 * so everything the next block needs has to be on disk and out of the runner
 * before that happens. This module is the part that decides what that state
 * means: which defects already ran, what the three counts are, and whether the
 * block still has time. It is pure so the rules can be tested without a runner.
 */
export type BlockVerdict = 'passed' | 'stalled' | 'degraded';

export interface BlockMissionRow {
  defect: string;
  missionId: string;
  verdict: BlockVerdict;
  status: string;
  reason: string;
  at: string;
}

export interface BlockRecord {
  block: number;
  startedAt: string;
  finishedAt: string | null;
  commit: string;
  passed: number;
  stalled: number;
  degraded: number;
  missions: BlockMissionRow[];
}

export interface BlockState {
  schema: 1;
  /** Defects that already ran, in the block that ran them. A defect runs once. */
  done: Record<string, { verdict: BlockVerdict; block: number; missionId: string }>;
  blocks: BlockRecord[];
  checkpoints: number;
  checkpointFailures: number;
  /** Where the DB came from when this block started: a release asset, an artifact, or nothing. */
  restoredFrom: string | null;
}

export function emptyBlockState(): BlockState {
  return { schema: 1, done: {}, blocks: [], checkpoints: 0, checkpointFailures: 0, restoredFrom: null };
}

/** A truncated or half-written state file must not stop the block from running. */
export function parseBlockState(text: string | null | undefined): BlockState {
  if (!text) return emptyBlockState();
  try {
    const raw = JSON.parse(text) as Partial<BlockState>;
    if (!raw || typeof raw !== 'object') return emptyBlockState();
    const done: BlockState['done'] = {};
    for (const [key, value] of Object.entries(raw.done ?? {})) {
      const entry = value as { verdict?: string; block?: number; missionId?: string } | null;
      if (!entry) continue;
      const verdict = normaliseVerdict(entry.verdict);
      done[key] = { verdict, block: Number(entry.block) || 0, missionId: String(entry.missionId ?? '') };
    }
    return {
      schema: 1,
      done,
      blocks: Array.isArray(raw.blocks) ? raw.blocks as BlockRecord[] : [],
      checkpoints: Number(raw.checkpoints) || 0,
      checkpointFailures: Number(raw.checkpointFailures) || 0,
      restoredFrom: typeof raw.restoredFrom === 'string' ? raw.restoredFrom : null,
    };
  } catch {
    return emptyBlockState();
  }
}

/**
 * Anything that is not one of the three known verdicts is counted as stalled,
 * never as passed: an unrecognised reading of a mission must not inflate the
 * number a human trusts.
 */
export function normaliseVerdict(verdict: unknown): BlockVerdict {
  return verdict === 'passed' || verdict === 'degraded' ? verdict : 'stalled';
}

/**
 * The defect the next mission should take: one that has never run, and once all
 * of them have run, one whose last run did not pass. A proven defect is spent;
 * a degraded or stalled one is worth another attempt, otherwise a soak that
 * hits six failures would have nothing left to do and would sit idle.
 */
export function nextDefect(state: BlockState, defectIds: readonly string[]): string | null {
  for (const id of defectIds) {
    if (!Object.prototype.hasOwnProperty.call(state.done, id)) return id;
  }
  for (const id of defectIds) {
    if (state.done[id]?.verdict !== 'passed') return id;
  }
  return null;
}

/**
 * What the state remembers, as two lines that do not confuse "has a verdict" with
 * "is finished". "already done" lists only defects whose last run passed: those
 * are spent and never run again. A defect that is degraded or stalled is not
 * done; it is retried once every defect has run, and is listed on its own line,
 * so a correct retry no longer reads as a repeated run of finished work.
 */
export function describeBlockDone(state: BlockState): string[] {
  const passed: string[] = [];
  const retry: string[] = [];
  for (const [defect, entry] of Object.entries(state.done)) {
    if (entry.verdict === 'passed') passed.push(defect);
    else retry.push(`${defect} (${entry.verdict})`);
  }
  return [
    `already done: ${passed.join(', ') || 'none'}`,
    `ran but did not pass, retried once every defect has run: ${retry.join(', ') || 'none'}`,
  ];
}

/** Records a mission against its defect. A defect is never counted twice. */
export function recordMission(state: BlockState, defect: string, row: Omit<BlockMissionRow, 'defect'>): BlockState {
  // A proven defect is never run again; a degraded or stalled one is retried in
  // a later block, and that retry is counted where it happened.
  if (state.done[defect]?.verdict === 'passed') return state;
  const full: BlockMissionRow = { defect, ...row, verdict: normaliseVerdict(row.verdict) };
  const blocks = [...state.blocks];
  const current = blocks[blocks.length - 1];
  if (current) {
    const missions = [...current.missions, full];
    blocks[blocks.length - 1] = { ...current, missions, ...countVerdicts(missions) };
  }
  return {
    ...state,
    done: { ...state.done, [defect]: { verdict: full.verdict, block: current?.block ?? 0, missionId: full.missionId } },
    blocks,
  };
}

/**
 * Three counts, never folded into one another. Every row lands in exactly one
 * bucket, and a verdict nobody recognises lands in stalled: the counts a human
 * reads must add up to the missions that ran.
 */
export function countVerdicts(rows: readonly BlockMissionRow[]): { passed: number; stalled: number; degraded: number } {
  const counts = { passed: 0, stalled: 0, degraded: 0 };
  for (const row of rows) counts[normaliseVerdict(row.verdict)] += 1;
  return counts;
}

export function openBlock(state: BlockState, block: number, startedAt: string, commit: string): BlockState {
  const record: BlockRecord = { block, startedAt, finishedAt: null, commit, passed: 0, stalled: 0, degraded: 0, missions: [] };
  // The failure count is per block: a checkpoint that failed yesterday says
  // nothing about whether today's work is safe, and a count that never resets
  // would make every later block report itself broken.
  return { ...state, blocks: [...state.blocks, record], checkpointFailures: 0 };
}

export function closeBlock(state: BlockState, finishedAt: string): BlockState {
  const blocks = [...state.blocks];
  const current = blocks[blocks.length - 1];
  if (!current) return state;
  blocks[blocks.length - 1] = { ...current, finishedAt, ...countVerdicts(current.missions) };
  return { ...state, blocks };
}

/** A block stops at its own time budget, before the runner's job cap can kill it. */
export type BlockStopReason = 'budget spent' | 'mission cap reached' | 'every defect has run or passed';

/**
 * Why a block should stop before its next mission, or null to keep going.
 *
 * The time budget is checked first, because a block's job is to use the hours it
 * was given and the mission count is only a guard against a runaway loop. Checking
 * the count first is what made every block exit after two missions and turn a
 * five-and-a-half-hour budget into forty-five seconds.
 */
export function blockStopReason(input: {
  missionsRun: number; maxMissions: number; startedAtMs: number; budgetMinutes: number; nowMs: number; nextDefect: string | null;
}): BlockStopReason | null {
  if (blockTimeExhausted(input.startedAtMs, input.budgetMinutes, input.nowMs)) return 'budget spent';
  if (input.missionsRun >= Math.max(1, input.maxMissions)) return 'mission cap reached';
  if (!input.nextDefect) return 'every defect has run or passed';
  return null;
}

export function blockTimeExhausted(startedAtMs: number, budgetMinutes: number, nowMs: number): boolean {
  const budget = Math.max(1, budgetMinutes);
  return nowMs - startedAtMs >= budget * 60_000;
}
