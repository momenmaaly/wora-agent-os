// MissionQueue — dependency-aware task scheduler.
// Zero dependencies, Node 22+, ESM. Written for the ARENA capability assessment.
//
// NOTE: this revision intentionally contains TWO seeded defects (see BUGS.md).
// They are recorded here verbatim so the detection/fix cycle is reproducible.

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

// Names that are dangerous as object keys in any consumer that later does
// `obj[id] = ...`. We store records in a Map (safe by construction), but we
// still refuse these ids so downstream consumers cannot be poisoned.
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype']);

export class QueueInputError extends Error {
  constructor(message, code = 'EINVAL') {
    super(message);
    this.name = 'QueueInputError';
    this.code = code;
  }
}

const TERMINAL = new Set(['done', 'failed', 'blocked', 'cancelled']);

export class TaskQueue {
  #concurrency;
  #baseDelayMs;
  #maxDelayMs;
  #jitterRatio;
  #rng;
  #now;
  #maxQueueSize;

  #records = new Map(); // id -> record
  #active = 0;
  #peakActive = 0;
  #pendingTimers = 0;
  #seq = 0;
  #log = [];
  #started = false;
  #drainWaiters = [];

  constructor(opts = {}) {
    const {
      concurrency = 2,
      baseDelayMs = 5,
      maxDelayMs = 200,
      jitterRatio = 0.2,
      rng = Math.random,
      now = () => Date.now(),
      maxQueueSize = 1000,
    } = opts;

    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new QueueInputError('concurrency must be an integer >= 1', 'ECONCURRENCY');
    }
    if (!(baseDelayMs >= 0) || !(maxDelayMs >= baseDelayMs)) {
      throw new QueueInputError('require 0 <= baseDelayMs <= maxDelayMs', 'EDELAY');
    }
    if (!(jitterRatio >= 0 && jitterRatio <= 1)) {
      throw new QueueInputError('jitterRatio must be within [0,1]', 'EJITTER');
    }
    if (typeof rng !== 'function' || typeof now !== 'function') {
      throw new QueueInputError('rng and now must be functions', 'EINJECT');
    }
    if (!Number.isInteger(maxQueueSize) || maxQueueSize < 1) {
      throw new QueueInputError('maxQueueSize must be an integer >= 1', 'ESIZE');
    }

    this.#concurrency = concurrency;
    this.#baseDelayMs = baseDelayMs;
    this.#maxDelayMs = maxDelayMs;
    this.#jitterRatio = jitterRatio;
    this.#rng = rng;
    this.#now = now;
    this.#maxQueueSize = maxQueueSize;
  }

  // ---------------------------------------------------------------- public API

  add(task) {
    const rec = this.#validated(task);
    if (this.#records.size >= this.#maxQueueSize) {
      throw new QueueInputError(`queue is at capacity (${this.#maxQueueSize})`, 'EQUEUEFULL');
    }
    this.#records.set(rec.id, rec);
    this.#emit(rec.id, 'enqueued', { priority: rec.priority });
    // Forward references are allowed: a dependency may be added after its
    // dependant. Ordering constraints are enforced in start().
    if (this.#started) this.#pump();
    return this;
  }

  start() {
    if (this.#started) return this;
    this.#validateGraph();
    this.#started = true;
    this.#pump();
    return this;
  }

  cancel(id) {
    const rec = this.#records.get(id);
    if (!rec) throw new QueueInputError(`unknown task: ${id}`, 'ENOTASK');
    if (TERMINAL.has(rec.state)) return false;
    if (rec.state === 'running') {
      rec.abort?.abort();
      rec.cancelRequested = true;
      this.#emit(id, 'cancel_requested');
      return true;
    }
    rec.state = 'cancelled';
    this.#emit(id, 'cancelled');
    this.#blockDescendants(id, 'dependency_cancelled');
    this.#pump();
    return true;
  }

  status(id) {
    const rec = this.#records.get(id);
    return rec ? rec.state : null;
  }

  stats() {
    const byState = {};
    for (const rec of this.#records.values()) {
      byState[rec.state] = (byState[rec.state] || 0) + 1;
    }
    return {
      total: this.#records.size,
      active: this.#active,
      peakActive: this.#peakActive ?? 0,
      byState,
      auditEntries: this.#log.length,
    };
  }

  audit() {
    return this.#log.map((e) => ({ ...e }));
  }

  deadLetters() {
    return [...this.#records.values()]
      .filter((r) => r.state === 'failed' || r.state === 'blocked')
      .map((r) => ({ id: r.id, state: r.state, reason: r.reason ?? null, attempts: r.attempt }));
  }

  drain() {
    if (this.#isIdle()) return Promise.resolve(this.stats());
    return new Promise((resolve) => this.#drainWaiters.push(resolve));
  }

  // ---------------------------------------------------------------- internals

  #validated(task) {
    if (task === null || typeof task !== 'object' || Array.isArray(task)) {
      throw new QueueInputError('task must be a plain object');
    }
    const { id, run, deps = [], priority = 0, maxRetries = 0, timeoutMs } = task;
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
      throw new QueueInputError(`invalid task id: ${JSON.stringify(id)}`, 'EID');
    }
    if (RESERVED_IDS.has(id)) {
      throw new QueueInputError(`reserved task id: ${id}`, 'EIDRESERVED');
    }
    if (this.#records.has(id)) {
      throw new QueueInputError(`duplicate task id: ${id}`, 'EDUPLICATE');
    }
    if (typeof run !== 'function') {
      throw new QueueInputError(`task ${id} is missing a run() function`, 'ERUN');
    }
    if (!Array.isArray(deps) || deps.some((d) => typeof d !== 'string' || !ID_PATTERN.test(d))) {
      throw new QueueInputError(`task ${id} has malformed deps`, 'EDEPS');
    }
    if (deps.includes(id)) {
      throw new QueueInputError(`task ${id} depends on itself`, 'ESELF');
    }
    if (!Number.isFinite(priority)) throw new QueueInputError(`task ${id} has a non-finite priority`, 'EPRIO');
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 10) {
      throw new QueueInputError(`task ${id} maxRetries must be 0..10`, 'ERETRIES');
    }
    if (timeoutMs !== undefined && (!(timeoutMs > 0) || timeoutMs > 3_600_000)) {
      throw new QueueInputError(`task ${id} timeoutMs must be in (0, 3.6e6]`, 'ETIMEOUT');
    }
    return {
      id, run, deps: [...new Set(deps)], priority, maxRetries, timeoutMs,
      state: 'pending', attempt: 0, enqueuedSeq: this.#seq++, reason: null,
    };
  }

  #validateGraph() {
    for (const rec of this.#records.values()) {
      for (const dep of rec.deps) {
        if (!this.#records.has(dep)) {
          throw new QueueInputError(`task ${rec.id} depends on unknown task ${dep}`, 'EDEPUNKNOWN');
        }
      }
    }
    // Iterative DFS with colouring; detects cycles without recursion depth risk.
    const colour = new Map(); // 0 unvisited, 1 in-stack, 2 done
    for (const root of this.#records.keys()) {
      if (colour.get(root) === 2) continue;
      const stack = [[root, 0]];
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const [id, i] = frame;
        if (i === 0) {
          if (colour.get(id) === 1) {
            throw new QueueInputError(`dependency cycle detected at ${id}`, 'ECYCLE');
          }
          if (colour.get(id) === 2) { stack.pop(); continue; }
          colour.set(id, 1);
        }
        const deps = this.#records.get(id).deps;
        if (i < deps.length) {
          frame[1] = i + 1;
          const dep = deps[i];
          if (colour.get(dep) === 1) {
            throw new QueueInputError(`dependency cycle detected: ${id} -> ${dep}`, 'ECYCLE');
          }
          if (colour.get(dep) !== 2) stack.push([dep, 0]);
        } else {
          colour.set(id, 2);
          stack.pop();
        }
      }
    }
  }

  #ready() {
    let best = null;
    for (const rec of this.#records.values()) {
      if (rec.state !== 'pending') continue;
      const depsOk = rec.deps.every((d) => this.#records.get(d).state === 'done');
      if (!depsOk) continue;
      if (
        best === null ||
        rec.priority > best.priority ||
        (rec.priority === best.priority && rec.enqueuedSeq < best.enqueuedSeq)
      ) {
        best = rec;
      }
    }
    return best;
  }

  #pump() {
    if (!this.#started) return;
    while (this.#active < this.#concurrency) {
      const rec = this.#ready();
      if (!rec) break;
      this.#launch(rec);
    }
    this.#maybeFinish();
  }

  #launch(rec) {
    rec.state = 'running';
    rec.attempt += 1;
    rec.abort = new AbortController();
    rec.startedAt = this.#now();
    this.#active += 1;
    this.#peakActive = Math.max(this.#peakActive ?? 0, this.#active);
    this.#emit(rec.id, 'started', { attempt: rec.attempt, active: this.#active });

    const ctx = {
      id: rec.id,
      attempt: rec.attempt,
      signal: rec.abort.signal,
      log: (event, detail) => this.#emit(rec.id, String(event), detail ?? {}),
    };

    const runPromise = Promise.resolve()
      .then(() => rec.run(ctx))
      .then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error }),
      );

    let timer = null;
    const guarded = rec.timeoutMs
      ? Promise.race([
          runPromise,
          new Promise((resolve) => {
            timer = setTimeout(() => {
              rec.abort.abort();
              // FIXED (defect A): do NOT release the slot here. The slot is owned
              // by #settle(), which runs only after the handler has actually
              // returned, so a timed-out-but-still-running handler can never be
              // overlapped beyond the concurrency ceiling.
              resolve({ ok: false, timedOut: true, error: Object.assign(new Error('task timed out'), { code: 'ETIMEDOUT' }) });
            }, rec.timeoutMs);
          }),
        ])
      : runPromise;

    guarded.then((outcome) => {
      if (timer) clearTimeout(timer);
      if (outcome.timedOut) {
        // Report the timeout immediately, but reclaim the concurrency slot only
        // when the handler has actually returned. A handler that ignores its
        // abort signal is a zombie: letting a new task start while it still
        // runs would break the ceiling this queue exists to enforce.
        this.#emit(rec.id, 'attempt_timed_out', { attempt: rec.attempt, timeoutMs: rec.timeoutMs });
        runPromise.then(() => this.#settle(rec, outcome));
        return;
      }
      this.#settle(rec, outcome);
    });
  }

  #settle(rec, outcome) {
    this.#active = Math.max(0, this.#active - 1);
    const cancelled = outcome.ok === false && outcome.error?.code === 'EABORTED';

    if (outcome.ok) {
      rec.state = 'done';
      rec.result = outcome.value;
      this.#emit(rec.id, 'done', { attempt: rec.attempt });
      this.#pump();
      return;
    }

    if (rec.cancelRequested || cancelled) {
      rec.state = 'cancelled';
      this.#emit(rec.id, 'cancelled', { code: outcome.error?.code ?? null });
      this.#blockDescendants(rec.id, 'dependency_cancelled');
      this.#pump();
      return;
    }

    const code = outcome.error?.code ?? 'EFAIL';
    const message = String(outcome.error?.message ?? outcome.error);
    this.#emit(rec.id, 'attempt_failed', { attempt: rec.attempt, code, message });

    if (rec.attempt <= rec.maxRetries) {
      const delayMs = this.#backoff(rec.attempt);
      rec.state = 'retrying';
      this.#pendingTimers += 1;
      this.#emit(rec.id, 'retry_scheduled', { attempt: rec.attempt, delayMs });
      setTimeout(() => {
        this.#pendingTimers -= 1;
        if (rec.state !== 'retrying') return; // cancelled while waiting
        rec.state = 'pending';
        rec.enqueuedSeq = this.#seq++;
        this.#pump();
      }, delayMs);
      this.#pump();
      return;
    }

    rec.state = 'failed';
    rec.reason = code;
    this.#emit(rec.id, 'failed', { code, attempts: rec.attempt });
    // FIXED (defect B): a permanently failed task can never satisfy its
    // dependants, so they and their own dependants are blocked immediately.
    // Without this the queue can never become idle and drain() hangs forever.
    this.#blockDescendants(rec.id, 'dependency_failed');
    this.#pump();
  }

  #blockDescendants(failedId, reason) {
    for (const rec of this.#records.values()) {
      if (rec.state !== 'pending' && rec.state !== 'retrying') continue;
      if (!rec.deps.includes(failedId)) continue;
      rec.state = 'blocked';
      rec.reason = reason;
      this.#emit(rec.id, 'blocked', { because: failedId, reason });
      this.#blockDescendants(rec.id, reason);
    }
  }

  #backoff(attempt) {
    const raw = this.#baseDelayMs * 2 ** (attempt - 1);
    const jitter = 1 + this.#jitterRatio * this.#rng();
    return Math.min(this.#maxDelayMs, Math.round(raw * jitter));
  }

  #isIdle() {
    if (this.#active > 0 || this.#pendingTimers > 0) return false;
    for (const rec of this.#records.values()) {
      if (!TERMINAL.has(rec.state)) return false;
    }
    return true;
  }

  #maybeFinish() {
    if (!this.#isIdle() || this.#drainWaiters.length === 0) return;
    const waiters = this.#drainWaiters.splice(0);
    const snapshot = this.stats();
    for (const resolve of waiters) resolve(snapshot);
  }

  #emit(id, event, detail = {}) {
    this.#log.push({ seq: this.#log.length, ts: this.#now(), id, event, ...detail });
  }
}
