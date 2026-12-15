/**
 * The drain's budget is derived from the block's deadline, and the reserve is a reserve.
 *
 * The old cap was two minutes inside a 330-minute block. Block 49551230789 spent 141592 ms
 * of its 120000 ms budget on two missions that failed fast, used 2 of 12 ticks, and stopped
 * for budget with 30 items open. The budget is checked only at the top of a tick, so a
 * mission that has started always runs to its end - which is why the reserve holds back one
 * mission's worst case on top of the health run and the checkpoint.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { drainBudgetFor, MISSION_WORST_CASE_MS } = await import('./drain-budget.js');

const HEALTH = 2_700_000;
const CHECKPOINT = 300_000;

test('a fresh block gives the drain its remaining time less the reserve', () => {
  const budget = drainBudgetFor({ blockMinutes: 330, startedAtMs: 0, nowMs: 0, healthBudgetMs: HEALTH, checkpointMs: CHECKPOINT });
  assert.equal(budget.floored, false);
  assert.equal(budget.reserveMs, HEALTH + CHECKPOINT + MISSION_WORST_CASE_MS, 'health, the checkpoint and one mission are held back');
  assert.equal(budget.budgetMs, 330 * 60_000 - budget.reserveMs);
  assert.ok(budget.budgetMs > 15 * 60_000, `the drain gets minutes, not two of them: ${budget.budgetMs}`);
});

test('a drain near the block deadline gets one mission and leaves the reserve intact', () => {
  // Five minutes left in the block: less than the reserve, so the drain must not be given
  // nothing - the block would then report an empty drain while work was waiting.
  const budget = drainBudgetFor({ blockMinutes: 330, startedAtMs: 0, nowMs: 330 * 60_000 - 5 * 60_000, healthBudgetMs: HEALTH, checkpointMs: CHECKPOINT });
  assert.equal(budget.floored, true);
  assert.equal(budget.budgetMs, MISSION_WORST_CASE_MS, 'the drain gets exactly one mission');
  assert.match(budget.reason, /one mission's worst case/u);
  // With five minutes left and a six-minute mission, the floor deliberately gives the drain
  // more than the block has: the choice is one mission that may push past the deadline, or an
  // empty drain reported while work waits. The floor is one mission, so a second tick cannot
  // start, and the block's health run and checkpoint follow it.
  assert.ok(budget.budgetMs <= MISSION_WORST_CASE_MS, 'the floor is one mission, never more');
  assert.equal(budget.reserveMs, HEALTH + CHECKPOINT + MISSION_WORST_CASE_MS, 'the reserve is still the reason it is one mission and not the rest');
});

test('with the reserve removed the drain swallows the whole remaining block', () => {
  // This is the failure mode the reserve exists to prevent, stated as a value: no reserve,
  // and the queue is handed every second the block has left.
  const nowMs = 100 * 60_000;
  const without = drainBudgetFor({ blockMinutes: 330, startedAtMs: 0, nowMs, healthBudgetMs: 0, checkpointMs: 0, missionWorstCaseMs: 1 });
  assert.equal(without.reserveMs, 1);
  assert.equal(without.budgetMs, 330 * 60_000 - nowMs - 1, 'nothing is held back: the drain may spend the rest of the block');
  const withReserve = drainBudgetFor({ blockMinutes: 330, startedAtMs: 0, nowMs, healthBudgetMs: HEALTH, checkpointMs: CHECKPOINT });
  assert.ok(withReserve.budgetMs < without.budgetMs, 'the reserve is what keeps the block able to finish');
  assert.ok(without.budgetMs - withReserve.budgetMs >= HEALTH + CHECKPOINT, 'the difference is the health run and the checkpoint');
});
