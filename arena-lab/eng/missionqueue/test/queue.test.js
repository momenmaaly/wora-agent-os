// Automated test suite for MissionQueue.
// Runner: node --test (built-in, zero dependencies).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskQueue, QueueInputError } from '../src/queue.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fail fast (with state detail) instead of hanging when the scheduler stalls. */
function drainOrFail(q, ms = 1500) {
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`scheduler stalled: not idle within ${ms}ms; states=${JSON.stringify(q.stats().byState)}`)),
      ms,
    );
  });
  return Promise.race([q.drain(), guard]).finally(() => clearTimeout(timer));
}


/** Runs a queue and tracks how many handlers were physically executing at once. */
function instrumentedQueue(opts) {
  const q = new TaskQueue(opts);
  const probe = { executing: 0, maxExecuting: 0 };
  return { q, probe };
}

function makeTask(q, probe, id, extra = {}) {
  return {
    id,
    run: async (ctx) => {
      probe.executing += 1;
      probe.maxExecuting = Math.max(probe.maxExecuting, probe.executing);
      try {
        await (extra.body ? extra.body(ctx) : sleep(1));
      } finally {
        probe.executing -= 1;
      }
    },
    ...extra.task,
  };
}

test('respects the concurrency ceiling under normal load', { timeout: 2000 }, async () => {
  const { q, probe } = instrumentedQueue({ concurrency: 2 });
  for (let i = 0; i < 6; i += 1) q.add(makeTask(q, probe, `t${i}`, { body: () => sleep(10) }));
  q.start();
  const stats = await drainOrFail(q);
  assert.equal(stats.byState.done, 6);
  assert.ok(probe.maxExecuting <= 2, `handlers overlapped: ${probe.maxExecuting} > 2`);
});

test('respects the concurrency ceiling when tasks time out', { timeout: 2000 }, async () => {
  const { q, probe } = instrumentedQueue({ concurrency: 1 });
  // First task exceeds its timeout; the scheduler must NOT start a second task
  // while the timed-out handler is still physically running.
  q.add(makeTask(q, probe, 'slow', {
    body: () => sleep(80),
    task: { timeoutMs: 10, maxRetries: 0 },
  }));
  q.add(makeTask(q, probe, 'later', { body: () => sleep(5) }));
  q.start();
  await drainOrFail(q);
  assert.equal(probe.maxExecuting, 1, `concurrency ceiling broken: ${probe.maxExecuting} handlers ran at once`);
});

test('dependency order is respected', { timeout: 2000 }, async () => {
  const order = [];
  const q = new TaskQueue({ concurrency: 4 });
  const rec = (id, deps) => ({ id, deps, run: async () => { order.push(id); await sleep(1); } });
  q.add(rec('c', ['b'])).add(rec('b', ['a'])).add(rec('a', []));
  q.start();
  await drainOrFail(q);
  assert.deepEqual(order, ['a', 'b', 'c']);
});

test('priority wins, then FIFO for equal priority', { timeout: 2000 }, async () => {
  const order = [];
  const q = new TaskQueue({ concurrency: 1 });
  const rec = (id, priority) => ({ id, priority, run: async () => { order.push(id); await sleep(1); } });
  q.add(rec('low1', 0)).add(rec('high', 5)).add(rec('low2', 0)).add(rec('mid', 3));
  q.start();
  await drainOrFail(q);
  assert.deepEqual([...order], ['high', 'mid', 'low1', 'low2']);
});

test('failed dependency blocks descendants instead of running them', { timeout: 2000 }, async () => {
  let childRan = false;
  const q = new TaskQueue({ concurrency: 2 });
  q.add({ id: 'parent', maxRetries: 0, run: async () => { throw new Error('boom'); } });
  q.add({ id: 'child', deps: ['parent'], run: async () => { childRan = true; } });
  q.add({ id: 'grandchild', deps: ['child'], run: async () => { childRan = true; } });
  q.start();
  const stats = await drainOrFail(q);
  assert.equal(q.status('parent'), 'failed');
  assert.equal(q.status('child'), 'blocked', `expected child to be blocked, got ${q.status('child')}`);
  assert.equal(q.status('grandchild'), 'blocked');
  assert.equal(childRan, false, 'a blocked descendant executed');
  assert.equal(stats.byState.blocked, 2);
  const dl = q.deadLetters().map((d) => d.id).sort();
  assert.deepEqual(dl, ['child', 'grandchild', 'parent']);
});

test('retries with deterministic exponential backoff, then succeeds', { timeout: 2000 }, async () => {
  let calls = 0;
  const q = new TaskQueue({ baseDelayMs: 4, maxDelayMs: 1000, jitterRatio: 0.2, rng: () => 0 });
  q.add({
    id: 'flaky',
    maxRetries: 2,
    run: async () => {
      calls += 1;
      if (calls < 3) throw new Error(`attempt ${calls}`);
      return 'ok';
    },
  });
  q.start();
  await drainOrFail(q);
  assert.equal(calls, 3);
  assert.equal(q.status('flaky'), 'done');
  const delays = q.audit().filter((e) => e.event === 'retry_scheduled').map((e) => e.delayMs);
  assert.deepEqual(delays, [4, 8], `unexpected backoff schedule: ${JSON.stringify(delays)}`);
});

test('exhausted retries produce a dead letter', { timeout: 2000 }, async () => {
  const q = new TaskQueue({ baseDelayMs: 1, maxDelayMs: 4, jitterRatio: 0 });
  q.add({ id: 'doomed', maxRetries: 2, run: async () => { throw Object.assign(new Error('nope'), { code: 'EBOOM' }); } });
  q.start();
  await drainOrFail(q);
  assert.equal(q.status('doomed'), 'failed');
  const dl = q.deadLetters();
  assert.equal(dl.length, 1);
  assert.equal(dl[0].attempts, 3);
  assert.equal(dl[0].reason, 'EBOOM');
});

test('timeouts abort the handler and are reported as ETIMEDOUT', { timeout: 2000 }, async () => {
  const q = new TaskQueue({ concurrency: 2 });
  let sawSignal = false;
  q.add({
    id: 'hang',
    timeoutMs: 20,
    maxRetries: 0,
    run: async (ctx) => {
      ctx.signal.addEventListener('abort', () => { sawSignal = true; });
      await sleep(200);
    },
  });
  q.start();
  await drainOrFail(q);
  assert.equal(q.status('hang'), 'failed');
  const failure = q.audit().find((e) => e.event === 'attempt_failed' && e.id === 'hang');
  assert.equal(failure.code, 'ETIMEDOUT');
  assert.equal(sawSignal, true, 'handler never observed the abort signal');
});

test('rejects dependency cycles', () => {
  const q = new TaskQueue();
  q.add({ id: 'a', deps: ['b'], run: async () => {} });
  q.add({ id: 'b', deps: ['a'], run: async () => {} });
  assert.throws(() => q.start(), (err) => err instanceof QueueInputError && err.code === 'ECYCLE');
});

test('rejects unknown dependencies, duplicates, self-deps and bad values', () => {
  const q = new TaskQueue();
  q.add({ id: 'a', deps: ['ghost'], run: async () => {} });
  assert.throws(() => q.start(), (e) => e.code === 'EDEPUNKNOWN');

  const q2 = new TaskQueue();
  q2.add({ id: 'dup', run: async () => {} });
  assert.throws(() => q2.add({ id: 'dup', run: async () => {} }), (e) => e.code === 'EDUPLICATE');

  const q3 = new TaskQueue();
  assert.throws(() => q3.add({ id: 'self', deps: ['self'], run: async () => {} }), (e) => e.code === 'ESELF');
  assert.throws(() => q3.add({ id: 'x', run: async () => {}, maxRetries: 99 }), (e) => e.code === 'ERETRIES');
  assert.throws(() => q3.add({ id: 'y', run: 'not-a-function' }), (e) => e.code === 'ERUN');
  assert.throws(() => new TaskQueue({ concurrency: 0 }), (e) => e.code === 'ECONCURRENCY');
});

test('rejects hostile ids and cannot poison prototypes', () => {
  const q = new TaskQueue();
  const hostile = ['', 'a'.repeat(65), '-lead', 'has space', 'x'.repeat(64) + 'y', 42, null, undefined, {}];
  for (const id of hostile) {
    assert.throws(() => q.add({ id, run: async () => {} }), (e) => e instanceof QueueInputError, `accepted ${String(id)}`);
  }
  for (const id of ['__proto__', 'constructor', 'prototype']) {
    // `__proto__` happens to fail the character-class check first, so accept
    // either guard: what matters is that the id can never become a record key.
    assert.throws(() => q.add({ id, run: async () => {} }), (e) => ['EID', 'EIDRESERVED'].includes(e.code));
  }
  // A Map-backed store plus the reserved-name block means no global pollution.
  assert.equal({}.polluted, undefined);
  assert.equal(typeof {}.toString, 'function');
});

test('id validation is linear-time (no catastrophic backtracking)', () => {
  const q = new TaskQueue();
  const adversary = 'a'.repeat(63) + '!';
  const t0 = performance.now();
  for (let i = 0; i < 200; i += 1) {
    try { q.add({ id: adversary, run: async () => {} }); } catch { /* expected */ }
  }
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 200, `id validation too slow: ${elapsed.toFixed(1)}ms for 200 rejections`);
});

test('cancellation: pending tasks never run, running tasks observe abort', { timeout: 2000 }, async () => {
  const started = [];
  const q = new TaskQueue({ concurrency: 1 });
  q.add({
    id: 'blocker',
    run: async () => { await sleep(30); },
  });
  q.add({ id: 'pending-victim', run: async () => { started.push('pending-victim'); } });
  q.add({
    id: 'running-victim',
    run: async (ctx) => {
      started.push('running-victim');
      await new Promise((_, reject) => {
        ctx.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'EABORTED' })));
      });
    },
  });
  q.start();
  await sleep(5);
  q.cancel('pending-victim');
  await sleep(5);
  q.cancel('running-victim');
  await drainOrFail(q);
  assert.ok(!started.includes('pending-victim'), 'cancelled pending task executed');
  assert.equal(q.status('pending-victim'), 'cancelled');
  assert.equal(q.status('running-victim'), 'cancelled');
});

test('capacity is enforced', () => {
  const q = new TaskQueue({ maxQueueSize: 2 });
  q.add({ id: 'a', run: async () => {} });
  q.add({ id: 'b', run: async () => {} });
  assert.throws(() => q.add({ id: 'c', run: async () => {} }), (e) => e.code === 'EQUEUEFULL');
});

test('audit log is monotonic and accounts for every task', { timeout: 2000 }, async () => {
  const q = new TaskQueue({ concurrency: 2 });
  for (let i = 0; i < 5; i += 1) q.add({ id: `t${i}`, run: async () => { await sleep(2); } });
  q.add({ id: 'bad', run: async () => { throw new Error('x'); } });
  q.start();
  const stats = await drainOrFail(q);
  const log = q.audit();
  for (let i = 1; i < log.length; i += 1) assert.equal(log[i].seq, log[i - 1].seq + 1);
  const terminal = new Set(['done', 'failed', 'blocked', 'cancelled']);
  for (const id of ['t0', 't1', 't2', 't3', 't4', 'bad']) {
    assert.ok(log.some((e) => e.id === id && terminal.has(e.event)), `no terminal event for ${id}`);
  }
  assert.equal(stats.total, 6);
  assert.equal(stats.byState.done, 5);
  assert.equal(stats.byState.failed, 1);
});
