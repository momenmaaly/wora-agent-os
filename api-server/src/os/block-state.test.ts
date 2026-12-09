/**
 * The block state is what survives a dead runner, so the rules that decide what
 * it says are tested here rather than trusted: a defect runs once, the three
 * counts stay three numbers, and an unreadable verdict never becomes a pass.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blockStopReason, blockTimeExhausted, closeBlock, countVerdicts, describeBlockDone, emptyBlockState, nextDefect, normaliseVerdict,
  openBlock, parseBlockState, recordMission, type BlockMissionRow,
} from './block-state.js';

const row = (over: Partial<BlockMissionRow> = {}): Omit<BlockMissionRow, 'defect'> => ({
  missionId: 'm1', verdict: 'passed', status: 'verified', reason: 'proof recorded', at: '2026-12-07T00:00:00.000Z', ...over,
});

test('a defect that already ran is never chosen again', () => {
  const defects = ['add', 'clamp', 'slug'];
  let state = openBlock(emptyBlockState(), 1, 'now', 'abc1234');
  assert.equal(nextDefect(state, defects), 'add');
  state = recordMission(state, 'add', row());
  assert.equal(nextDefect(state, defects), 'clamp');
  // A second block continues where the first stopped instead of restarting.
  state = openBlock(state, 2, 'later', 'abc1234');
  assert.equal(nextDefect(state, defects), 'clamp');
  state = recordMission(state, 'clamp', row({ missionId: 'm2' }));
  state = recordMission(state, 'slug', row({ missionId: 'm3' }));
  assert.equal(nextDefect(state, defects), null);
});

test('recording the same defect twice does not double-count it', () => {
  let state = openBlock(emptyBlockState(), 1, 'now', 'abc1234');
  state = recordMission(state, 'add', row());
  const after = recordMission(state, 'add', row({ missionId: 'again' }));
  assert.equal(after, state, 'a repeat must be a no-op');
  const block = after.blocks[0]!;
  assert.deepEqual({ passed: block.passed, stalled: block.stalled, degraded: block.degraded }, { passed: 1, stalled: 0, degraded: 0 });
  assert.equal(block.missions.length, 1);
});

test('the three counts stay three numbers, and degraded is never a pass', () => {
  const rows: BlockMissionRow[] = [
    { defect: 'a', ...row() },
    { defect: 'b', ...row({ verdict: 'stalled', status: 'failed' }) },
    { defect: 'c', ...row({ verdict: 'degraded', status: 'verified' }) },
    { defect: 'd', ...row({ verdict: 'something-new' as unknown as BlockMissionRow['verdict'], status: 'verified' }) },
  ];
  assert.deepEqual(countVerdicts(rows), { passed: 1, stalled: 2, degraded: 1 });
  assert.equal(normaliseVerdict('something-new'), 'stalled');
  assert.equal(normaliseVerdict(undefined), 'stalled');
});

test('a block record carries its own counts when it closes', () => {
  let state = openBlock(emptyBlockState(), 3, 'start', 'deadbee');
  state = recordMission(state, 'add', row());
  state = recordMission(state, 'clamp', row({ verdict: 'degraded' }));
  state = closeBlock(state, 'end');
  const block = state.blocks[0]!;
  assert.equal(block.finishedAt, 'end');
  assert.deepEqual({ passed: block.passed, stalled: block.stalled, degraded: block.degraded }, { passed: 1, stalled: 0, degraded: 1 });
});

test('a corrupt or empty state file degrades to a fresh block instead of throwing', () => {
  assert.deepEqual(parseBlockState(null), emptyBlockState());
  assert.deepEqual(parseBlockState('{"half":'), emptyBlockState());
  assert.deepEqual(parseBlockState('null'), emptyBlockState());
  const parsed = parseBlockState(JSON.stringify({
    schema: 1, done: { add: { verdict: 'weird', block: 2, missionId: 'm' } }, blocks: [], checkpoints: 4, checkpointFailures: 1,
  }));
  assert.equal(parsed.done['add']!.verdict, 'stalled', 'an unreadable stored verdict must not read as passed');
  assert.equal(parsed.checkpoints, 4);
});

test('a block stops at its budget rather than at the runner job cap', () => {
  const start = 1_000_000;
  assert.equal(blockTimeExhausted(start, 330, start + 329 * 60_000), false);
  assert.equal(blockTimeExhausted(start, 330, start + 330 * 60_000), true);
  assert.equal(blockTimeExhausted(start, 0, start + 60_000), true, 'a zero budget still means one minute');
});

test('a block starts with a clean checkpoint-failure count, not yesterday\'s', () => {
  const carried = { ...emptyBlockState(), checkpointFailures: 3 };
  const state = openBlock(carried, 4, 'now', 'abc1234');
  assert.equal(state.checkpointFailures, 0, 'yesterday\'s failed checkpoint must not make today report itself broken');
  assert.equal(state.blocks.length, 1);
});

test('a degraded defect is retried once every defect has run, a proven one is not', () => {
  const defects = ['add', 'clamp'];
  let state = openBlock(emptyBlockState(), 1, 'now', 'abc1234');
  state = recordMission(state, 'add', row());
  state = recordMission(state, 'clamp', row({ verdict: 'degraded' }));
  assert.equal(nextDefect(state, defects), 'clamp', 'a soak with six failures must still have work to do');
  // The retry happens in the next block and is counted there.
  state = openBlock(state, 2, 'later', 'abc1234');
  state = recordMission(state, 'clamp', row({ missionId: 'm2' }));
  assert.equal(state.blocks[1]!.passed, 1);
  assert.equal(state.done['clamp']!.verdict, 'passed');
  assert.equal(nextDefect(state, defects), null, 'once every defect has passed there is nothing left');
});

test('a proven defect is never recorded a second time', () => {
  let state = openBlock(emptyBlockState(), 1, 'now', 'abc1234');
  state = recordMission(state, 'add', row());
  const after = recordMission(state, 'add', row({ verdict: 'degraded' }));
  assert.equal(after.done['add']!.verdict, 'passed', 'a pass is not overwritten by a later failure');
  assert.equal(after.blocks[0]!.missions.length, 1);
});

test('the time budget, not the mission count, stops a block', () => {
  const startedAtMs = Date.parse('2026-12-08T00:00:00Z');
  const at = (minutes: number) => startedAtMs + minutes * 60_000;
  const stop = (over: Partial<Parameters<typeof blockStopReason>[0]>) => blockStopReason({
    missionsRun: 3, maxMissions: 24, startedAtMs, budgetMinutes: 330, nowMs: at(120), nextDefect: 'parse', ...over,
  });

  // Inside the budget the block keeps going, however many missions it has run.
  assert.equal(stop({}), null);
  // The clock ends it, with the pool still open and the guard nowhere near.
  assert.equal(stop({ nowMs: at(331) }), 'budget spent');
  // The clock wins when both would stop it: the reason must name the time, not a count.
  assert.equal(stop({ nowMs: at(400), maxMissions: 2 }), 'budget spent');
  // The mission count is still a guard when it is set small.
  assert.equal(stop({ maxMissions: 2 }), 'mission cap reached');
  // Nothing left to run ends the block honestly, before either limit.
  assert.equal(stop({ nextDefect: null }), 'every defect has run or passed');
});

test('the restored-state lines separate passed defects from ones that will be retried', () => {
  let state = openBlock(emptyBlockState(), 1, 'now', 'abc1234');
  state = recordMission(state, 'add', row());
  state = recordMission(state, 'slug', row({ missionId: 'm2', verdict: 'degraded' }));
  state = recordMission(state, 'parse', row({ missionId: 'm3', verdict: 'stalled' }));
  const [done, retry] = describeBlockDone(state);
  // "already done" now means passed, and only passed: a degraded defect is not done
  assert.equal(done, 'already done: add');
  assert.equal(retry, 'ran but did not pass, retried once every defect has run: slug (degraded), parse (stalled)');
  // and what it says is what nextDefect does: slug is chosen again, add is not
  assert.equal(nextDefect(state, ['add', 'slug', 'parse']), 'slug');
  assert.deepEqual(describeBlockDone(emptyBlockState()), [
    'already done: none',
    'ran but did not pass, retried once every defect has run: none',
  ]);
});
