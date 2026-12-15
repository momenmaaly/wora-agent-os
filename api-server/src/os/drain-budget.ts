/**
 * How much of the block's time the queue drain may spend.
 *
 * It was two minutes, capped, inside a block of 330: `min(120_000, max(30_000,
 * BUDGET_MINUTES * 0.02))`. That is the same class of defect as a 30-second command
 * timeout - a number nobody could see, guarding work that had outgrown it. Block
 * 49551230789 reported budgetMs 120000, spentMs 141592, executed 2, max ticks 12 and
 * stoppedBecause "budget of 120000 ms spent" with 30 items still open, in a block with five
 * and a half hours left in it. The number is derived now, from the block's own deadline,
 * and the reserve is named rather than subtracted silently.
 *
 * The budget is only checked at the top of a tick, so a mission that is already running
 * runs to its end whatever the budget says. That is why the reserve includes one mission's
 * worst case: the drain has to be able to start a mission and still leave the block able to
 * finish its health run and its checkpoint afterwards.
 */

/**
 * One mission's worst case: three exec-class tasks at the command limit
 * (CLOUD_EXEC_DEFAULT_TIMEOUT_MS, 120 s each). A plan in this repository is a reproduce
 * step, a repair and an artifact check, and every one of them can spend its whole limit
 * without being wrong - block 49551230789 died exactly that way, at 30 s per command.
 */
export const MISSION_WORST_CASE_MS = 3 * 120_000;

export interface DrainBudgetInput {
  blockMinutes: number;
  startedAtMs: number;
  nowMs: number;
  healthBudgetMs: number;
  checkpointMs: number;
  missionWorstCaseMs?: number;
}

export interface DrainBudget {
  /** What the drain is given, never less than one mission's worst case. */
  budgetMs: number;
  /** The block's time left when this was computed. */
  remainingMs: number;
  /** Health, the checkpoint and one mission, held back from the drain. */
  reserveMs: number;
  /** True when the arithmetic came out under one mission and the floor was applied. */
  floored: boolean;
  reason: string;
}

export function drainBudgetFor(input: DrainBudgetInput): DrainBudget {
  const missionWorstCaseMs = Math.max(1, input.missionWorstCaseMs ?? MISSION_WORST_CASE_MS);
  const remainingMs = Math.max(0, Math.round(input.blockMinutes * 60_000) - Math.max(0, input.nowMs - input.startedAtMs));
  const reserveMs = Math.max(0, input.healthBudgetMs) + Math.max(0, input.checkpointMs) + missionWorstCaseMs;
  const available = remainingMs - reserveMs;
  if (available < missionWorstCaseMs) {
    return {
      budgetMs: missionWorstCaseMs, remainingMs, reserveMs, floored: true,
      reason: `the block has ${Math.round(remainingMs / 1000)} s left and the reserve is ${Math.round(reserveMs / 1000)} s, so the drain gets one mission's worst case (${Math.round(missionWorstCaseMs / 1000)} s) and the block keeps its health run and its checkpoint`,
    };
  }
  return {
    budgetMs: available, remainingMs, reserveMs, floored: false,
    reason: `${Math.round(remainingMs / 1000)} s left in the block, less a reserve of ${Math.round(reserveMs / 1000)} s (health ${Math.round(input.healthBudgetMs / 1000)} s, checkpoint ${Math.round(input.checkpointMs / 1000)} s, one mission ${Math.round(missionWorstCaseMs / 1000)} s)`,
  };
}
