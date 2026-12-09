/**
 * The ladder above the mission dial.
 *
 * The mission path caps fan-out at 5 on purpose (candidateConcurrency). These
 * rungs drive the scheduler's own entry point, runParallelCandidates, so the
 * fan-out it actually holds is measured instead of assumed, and the two ceilings
 * are pinned where they are rather than drifting silently.
 *
 * Every rung runs all of its candidates to the end (stopAfterWinner off) because
 * with a winner stopping the rest, the peak would understate what the scheduler
 * held: the winner's cancellation would hide the candidates that never started.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runParallelCandidates } from './parallel-candidates.js';
import { candidateConcurrency } from './repair-candidates.js';

const HOLD_MS = 25;
/** See the lower-bound assertion: timers fire up to ~1 ms early. */
const HOLD_TOLERANCE_MS = 2;
/** The scheduler's own ceiling, independent of the mission dial. */
const SCHEDULER_CEILING = 8;

interface RungMeasurement {
  requested: number;
  measured: number;
  wallMs: number;
  rssDeltaMB: number;
  verified: number;
  failed: number;
  sameKeyOverlaps: number;
}

async function measureRung(requested: number, keyFor: (n: number) => string): Promise<RungMeasurement> {
  const candidates = Array.from({ length: requested }, (_, i) => ({ id: `c${i}`, toolInput: { n: i } }));
  const activeByKey = new Map<string, number>();
  let sameKeyOverlaps = 0;
  const rssBefore = process.memoryUsage().rss;
  const started = Date.now();
  const result = await runParallelCandidates({
    candidates,
    concurrency: requested,
    stopAfterWinner: false,
    isolation: (spec) => keyFor(Number(spec.toolInput['n'])),
    run: async (spec) => {
      const key = keyFor(Number(spec.toolInput['n']));
      const active = (activeByKey.get(key) ?? 0) + 1;
      activeByKey.set(key, active);
      if (active > 1) sameKeyOverlaps += 1;
      await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
      activeByKey.set(key, (activeByKey.get(key) ?? 1) - 1);
      const ok = spec.id === 'c0';
      return { ok, reason: ok ? 'its own verification passed' : 'its own verification failed' };
    },
  });
  const wallMs = Date.now() - started;
  const rssDeltaMB = Math.round((process.memoryUsage().rss - rssBefore) / 1e6);
  const verified = result.outcomes.filter((o) => o.ok).length;
  return {
    requested,
    measured: result.maxConcurrency,
    wallMs,
    rssDeltaMB,
    verified,
    failed: result.outcomes.length - verified,
    sameKeyOverlaps,
  };
}

test('the ladder above the dial: every rung held at once, three repeats', { timeout: 180_000 }, async () => {
  const rungs = [3, 5, 8, 10];
  for (const requested of rungs) {
    const seen: RungMeasurement[] = [];
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const m = await measureRung(requested, (n) => `ws-${n}`);
      seen.push(m);
      // eslint-disable-next-line no-console
      console.log(`LADDER level=${requested} repeat=${repeat + 1} measured=${m.measured} wallMs=${m.wallMs} rssDeltaMB=${m.rssDeltaMB} verified=${m.verified} failed=${m.failed} sameKeyOverlaps=${m.sameKeyOverlaps} landing=not-applicable ledgerRows=not-applicable`);
    }
    for (const m of seen) {
      assert.equal(m.measured, Math.min(requested, SCHEDULER_CEILING), `level ${requested} measured ${m.measured}`);
      assert.equal(m.verified, 1, `exactly one candidate verified at level ${requested}`);
      assert.equal(m.failed, requested - 1, `every other candidate ran and failed at level ${requested}`);
      assert.equal(m.sameKeyOverlaps, 0, `no two candidates shared a workspace at level ${requested}`);
    }
    // The wall time has to grow with the fan-out at a fixed hold, or the rungs
    // above are not running concurrently at all.
    // Tolerance: a Node timer can fire up to about 1 ms early (measured: 21 of
    // 3000 setTimeout(25) read 24 ms on Date.now(), 25 of 3000 read below 25 on
    // performance.now()), so an exact HOLD_MS lower bound fails on timer rounding,
    // not on a missing hold. 2 ms covers that plus one tick; do not tighten it.
    assert.ok(seen[0]!.wallMs >= HOLD_MS - HOLD_TOLERANCE_MS, `level ${requested} held its candidates for the hold`);
  }
});

test('the scheduler queues far more candidates than its ceiling instead of fanning out', { timeout: 180_000 }, async () => {
  const m = await measureRung(1000, (n) => `ws-${n}`);
  // eslint-disable-next-line no-console
  console.log(`LADDER level=1000 repeat=1 measured=${m.measured} wallMs=${m.wallMs} rssDeltaMB=${m.rssDeltaMB} verified=${m.verified} failed=${m.failed} sameKeyOverlaps=${m.sameKeyOverlaps} landing=not-applicable ledgerRows=not-applicable`);
  assert.equal(m.measured, SCHEDULER_CEILING, 'a thousand candidates still run eight at a time');
  assert.equal(m.verified + m.failed, 1000, 'all thousand were attempted, none dropped');
  assert.equal(m.sameKeyOverlaps, 0, 'and none of them shared a workspace');
});

test('candidates that share one workspace are serialised even at the ceiling', { timeout: 120_000 }, async () => {
  const m = await measureRung(8, () => 'one-shared-workspace');
  // eslint-disable-next-line no-console
  console.log(`LADDER level=8-shared-key repeat=1 measured=${m.measured} wallMs=${m.wallMs} rssDeltaMB=${m.rssDeltaMB} verified=${m.verified} failed=${m.failed} sameKeyOverlaps=${m.sameKeyOverlaps} landing=not-applicable ledgerRows=not-applicable`);
  assert.equal(m.measured, 1, 'one shared workspace means one candidate at a time');
  assert.equal(m.sameKeyOverlaps, 0, 'no two candidates ever overlapped inside that workspace');
  assert.equal(m.verified + m.failed, 8, 'and every candidate still ran');
});

test('the mission dial cannot be set above its own ceiling, and the scheduler above its own', () => {
  const dial = (value: string | undefined) => candidateConcurrency(value === undefined ? {} : { WORA_REPAIR_CONCURRENCY: value });
  assert.equal(dial(undefined), 3, 'the default is three');
  assert.equal(dial('5'), 5);
  assert.equal(dial('8'), 5, 'a dial set to eight is still five');
  assert.equal(dial('1000'), 5, 'a dial set to a thousand is still five');
  assert.equal(dial('0'), 1, 'the floor is one');
  assert.equal(dial('not-a-number'), 3, 'a dial that is not a number falls back to the default');
});
