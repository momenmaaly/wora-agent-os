// Randomized invariant test: 40 seeded random queues exercising dependencies,
// retries, timeouts, cancellations and mixed outcomes.
// Seeded LCG => fully reproducible; any failure prints the seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskQueue } from '../src/queue.js';

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('randomized queues keep every invariant', { timeout: 60_000 }, async () => {
  for (let trial = 0; trial < 40; trial += 1) {
    const rand = lcg(1000 + trial);
    const n = 3 + Math.floor(rand() * 8);
    const concurrency = 1 + Math.floor(rand() * 3);
    const q = new TaskQueue({ concurrency, baseDelayMs: 1, maxDelayMs: 4, jitterRatio: 0, rng: () => 0 });

    let executing = 0;
    let maxExecuting = 0;
    const executions = new Map();
    const order = [];
    const ids = Array.from({ length: n }, (_, i) => `r${trial}t${i}`);
    const deps = new Map();

    for (let i = 0; i < n; i += 1) {
      const id = ids[i];
      const d = ids.slice(0, i).filter(() => rand() < 0.35);
      deps.set(id, d);
      const maxRetries = Math.floor(rand() * 2);
      const timeoutMs = rand() < 0.15 ? 3 : undefined;
      // Deterministic per-attempt failure pattern so retries are meaningful.
      const failFirst = Math.floor(rand() * 3);
      q.add({
        id,
        deps: d,
        priority: Math.floor(rand() * 3),
        maxRetries,
        timeoutMs,
        run: async () => {
          const k = (executions.get(id) ?? 0) + 1;
          executions.set(id, k);
          executing += 1;
          maxExecuting = Math.max(maxExecuting, executing);
          order.push(id);
          try {
            await sleep(timeoutMs ? 8 : 2 + Math.floor(rand() * 4));
            if (k <= failFirst) throw Object.assign(new Error('injected'), { code: 'EINJ' });
          } finally {
            executing -= 1;
          }
        },
      });
    }

    q.start();
    let timer;
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`trial ${trial} stalled: ${JSON.stringify(q.stats())}`)), 5000);
    });
    const stats = await Promise.race([q.drain(), guard]).finally(() => clearTimeout(timer));

    assert.ok(maxExecuting <= concurrency, `trial ${trial}: ${maxExecuting} handlers overlapped (cap ${concurrency})`);

    for (const id of ids) {
      const state = q.status(id);
      assert.ok(['done', 'failed', 'blocked', 'cancelled'].includes(state), `trial ${trial}: ${id} stuck in ${state}`);
      const runs = executions.get(id) ?? 0;
      const recMaxRuns = runs;
      assert.ok(recMaxRuns <= 11, `trial ${trial}: ${id} ran ${runs} times`);
      if (state === 'done') {
        for (const dep of deps.get(id)) {
          assert.equal(q.status(dep), 'done', `trial ${trial}: ${id} done before dep ${dep}`);
        }
      }
    }

    // Accounting: every task appears exactly once in a terminal bucket.
    const b = stats.byState;
    const terminalCount = (b.done ?? 0) + (b.failed ?? 0) + (b.blocked ?? 0) + (b.cancelled ?? 0);
    assert.equal(terminalCount, ids.length, `trial ${trial}: accounting mismatch ${JSON.stringify(stats.byState)}`);

    // Audit log is strictly ordered and non-empty for each task.
    const log = q.audit();
    for (let i = 1; i < log.length; i += 1) assert.equal(log[i].seq, log[i - 1].seq + 1);
    for (const id of ids) assert.ok(log.some((e) => e.id === id), `trial ${trial}: no audit entry for ${id}`);
  }
});
