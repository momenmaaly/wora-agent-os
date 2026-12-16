/**
 * The rule a block follows after its queue step, tested without a runner.
 *
 * The block's own loop asks blockQueueDecision() once and runs the fixture loop
 * only when the answer is 'run-fixtures', so the decision is where the two rules
 * that matter live: a failed drain never turns into a self-test, and a drain that
 * left work open keeps the block's budget on the queue.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  blockQueueDecision, blockStopReason, describeBudgetArithmetic, emptyBlockState, openBlock, recordQueueRun,
} = await import('./block-state.js');
type BlockQueueRun = import('./block-state.js').BlockQueueRun;

const run = (over: Partial<BlockQueueRun> = {}): BlockQueueRun => ({
  ok: true, executed: 0, items: [], drained: true, openAfter: 0, itemsBefore: 0,
  failure: null, budgetMs: 120_000, spentMs: 1_000, ...over,
});

test('a drain that failed stops the block from running a fixture', () => {
  const failed = run({ ok: false, failure: 'SQLite writer lease is held by another process' });
  assert.equal(blockQueueDecision(failed), 'queue-failed');
  assert.notEqual(blockQueueDecision(failed), 'run-fixtures');
});

test('a drain that left work open keeps the block budget on the queue', () => {
  assert.equal(blockQueueDecision(run({ executed: 3, openAfter: 2, drained: false })), 'queue-still-has-work');
});

test('an empty queue, a drained queue and a skipped queue step all fall back to the fixture loop', () => {
  assert.equal(blockQueueDecision(run({ itemsBefore: 0, executed: 0, drained: false })), 'run-fixtures');
  assert.equal(blockQueueDecision(run({ itemsBefore: 2, executed: 2, drained: true })), 'run-fixtures');
  assert.equal(blockQueueDecision(null), 'run-fixtures');
});

test('the queue result lands on the block that ran it and leaves the fixture counts alone', () => {
  const first = openBlock(emptyBlockState(), 1, '2026-12-10T00:00:00.000Z', 'abc1234');
  const second = openBlock(first, 2, '2026-12-10T06:00:00.000Z', 'abc1234');
  const recorded = recordQueueRun(second, run({ executed: 1, items: ['bkl_one'], openAfter: 0 }));
  assert.equal(recorded.blocks[0]?.queue ?? null, null, 'the earlier block does not inherit this block\'s drain');
  assert.deepEqual(recorded.blocks[1]?.queue?.items, ['bkl_one']);
  assert.equal(recorded.blocks[1]?.passed, 0);
  assert.equal(recorded.blocks[1]?.stalled, 0);
  assert.equal(recorded.blocks[1]?.degraded, 0);
});

test('the budget line names what the drain spent, its cap, and what is left', () => {
  const line = describeBudgetArithmetic({
    budgetMinutes: 330, startedAtMs: 0, nowMs: 60_000, queue: run({ spentMs: 60_000, executed: 2 }),
  });
  assert.match(line, /budget: 330 min/u);
  assert.match(line, /the drain used 1 min/u);
  assert.match(line, /its own cap 2 min/u);
  assert.match(line, /329 min left after 1 min/u);
  assert.match(line, /executed 2 item\(s\)/u);
});

test('a failed drain says in the budget line that no fixture runs', () => {
  const line = describeBudgetArithmetic({
    budgetMinutes: 330, startedAtMs: 0, nowMs: 2_000, queue: run({ ok: false, failure: 'no QUEUE_DRAIN line', spentMs: 2_000 }),
  });
  assert.match(line, /the drain failed: no QUEUE_DRAIN line/u);
  assert.match(line, /no fixture runs in this slot/u);
});

test('a skipped queue step says so instead of implying a drained queue', () => {
  const line = describeBudgetArithmetic({ budgetMinutes: 330, startedAtMs: 0, nowMs: 0, queue: null });
  assert.match(line, /the queue step was skipped/u);
});

test('the clock cannot invent a queue stop reason: the queue decides those, not the budget', () => {
  // A block with hours left and a defect to run must not stop, so a 'queue failed'
  // or 'queue still has work' reason can only come from the decision above.
  assert.equal(blockStopReason({
    missionsRun: 0, maxMissions: 24, startedAtMs: 0, budgetMinutes: 330, nowMs: 60_000, nextDefect: 'parse',
  }), null);
});

/**
 * A budget stop is a fact about the block, not about the item in front of it.
 *
 * Block 40 spent twelve ticks on "execution budget stop: daily mission limit reached
 * (24/24)" because that reason was not in the drain's list of reasons that stop it. Each
 * tick took the next ready item, was refused by the same limit, and the block went on to
 * report a spent budget. The string below is the one that block printed.
 */
test('a budget stop ends the drain instead of spending every tick on it', async () => {
  const { isPermanentBlockReason } = await import('./queue-block.js');
  assert.equal(
    isPermanentBlockReason('execution budget stop: daily mission limit reached (24/24)'),
    true,
    'the reason block 40 printed must stop the drain after one tick',
  );
  assert.equal(isPermanentBlockReason('execution budget stop: daily task-run limit reached (960)'), true);
  // The three that were already there still stop it.
  for (const reason of ['model_unavailable: no verified local model', 'resource: disk below the floor', 'chain: consecutive failure limit reached (10/10)']) {
    assert.equal(isPermanentBlockReason(reason), true, reason);
  }
  // A reason that is about one item still lets the drain try the next item.
  assert.equal(isPermanentBlockReason('repair_plan_refused: nothing in this plan can change source'), false);
  assert.equal(isPermanentBlockReason('backlog item was claimed by another worker'), false);
});
