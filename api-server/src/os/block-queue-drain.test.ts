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

/**
 * Two readings of one limit that disagree are a fault, not a condition.
 *
 * Block 40 printed the budget as allowed with 0 of 24 missions used, then had every drain
 * tick refused at 24/24. The block called that a spent budget and moved on. These are the
 * three cases that has to be told apart: a disagreement, an agreement that the budget is
 * spent, and a refusal that is about an item rather than the limit.
 */
test('a budget the block read as allowed and the drain was refused by is a disagreement', async () => {
  const { budgetDisagreement } = await import('./queue-block.js');
  const refused = [{ action: 'blocked', reason: 'execution budget stop: daily mission limit reached (24/24)' }];
  const fault = budgetDisagreement({ allowed: true, missionsToday: 0, stopReason: null }, refused);
  assert.ok(fault, 'the two readings disagree and the block must stop on it');
  assert.match(fault!, /0 mission\(s\) today/u);
  assert.match(fault!, /24\/24/u);

  // Both readings saying the budget is spent is the budget working, not a fault.
  assert.equal(budgetDisagreement({ allowed: false, missionsToday: 24, stopReason: 'daily mission limit reached (24/24)' }, refused), null);
  // A refusal about one item is not a budget refusal at all.
  assert.equal(budgetDisagreement({ allowed: true, missionsToday: 0, stopReason: null }, [{ action: 'blocked', reason: 'repair_plan_refused: nothing in this plan can change source' }]), null);
  // A drain that executed work never disagreed about anything.
  assert.equal(budgetDisagreement({ allowed: true, missionsToday: 0, stopReason: null }, [{ action: 'executed', reason: 'executed "x"' }]), null);
});

test('a refusal the drain reached by its own work is the cap working, not a disagreement', async () => {
  const { budgetDisagreement } = await import('./queue-block.js');
  // Block 43: the block read 15 missions used, the drain executed 9, and the tenth tick was
  // refused at 24/24. 15 plus 9 is the cap, so nothing contradicted anything.
  const ticks = [
    ...Array.from({ length: 9 }, (_, index) => ({ action: 'executed', reason: `executed "research ${index}"` })),
    { action: 'blocked', reason: 'execution budget stop: daily mission limit reached (24/24)' },
  ];
  assert.equal(budgetDisagreement({ allowed: true, missionsToday: 15, stopReason: null }, ticks), null);
  // One mission short of the cap, the refusal still contradicts the reading.
  assert.ok(budgetDisagreement({ allowed: true, missionsToday: 14, stopReason: null }, ticks), 'the same ticks from a reading of 14 do not reach the cap, so the refusal is a fault');
});
