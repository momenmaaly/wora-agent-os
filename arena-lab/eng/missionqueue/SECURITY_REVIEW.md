# Security & correctness review — MissionQueue

Scope: `arena-lab/eng/missionqueue/src/queue.js` (zero dependencies). Reviewed *after*
the defects in `BUGS.md` were fixed. Findings are labelled by confidence; none are
claimed as externally validated (no third-party audit was possible here).

## Threat model

The queue is an in-process scheduler. Its inputs are task descriptors supplied by
the same application that runs the queue; its outputs are an audit log and dead
letters. The realistic risks are therefore **denial of service against the host
process**, **state-machine corruption**, and **poisoning of downstream consumers**
that index maps by task id — not remote exploitation.

## Findings

### F1 — Slot conservation under timeouts (fixed, was a real DoS)
A handler that ignores its abort signal is a *zombie*. The first implementation
double-released the concurrency slot on timeout, so a stream of timing-out tasks
could drive `#active` to 0 while arbitrarily many handlers still ran, defeating the
ceiling. Fix: the slot is reclaimed only when the handler promise settles.
Residual risk: **a handler that never returns at all still holds its slot forever**
(`sleep(Infinity)`, a deadlock, a blocking syscall in a native addon). The queue
cannot preempt it. Mitigation: run untrusted work in a worker/process with a hard
kill, and keep `maxQueueSize` low. This is a genuine, documented limitation, not a
bug I intend to paper over.

### F2 — Unbounded audit growth (accepted, bounded by design)
`#log` grows monotonically, one entry per state transition plus one per retry. With
`maxQueueSize = 1000` and `maxRetries = 10`, worst-case entries per queue life are
~O(12·n), so memory is bounded by configuration, not by runtime. There is **no
rotation**: a long-lived queue object must be replaced or its log exported. Acceptable
for a job-run scheduler; not acceptable for a process-lifetime singleton.

### F3 — Id handling and prototype pollution (mitigated, defence in depth)
* Records live in a `Map`, so `__proto__` could never become an own property.
* Ids must match `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$` — a leading-underscore form
  like `__proto__` is rejected by the character class before the reserved-name
  check even runs.
* `constructor`, `prototype`, `__proto__` are additionally refused by name, so a
  consumer that later does `registry[id] = task` inherits the protection.
* Test 11 asserts `{}.polluted === undefined` and `typeof {}.toString === 'function'`
  after the hostile-input loop.
* The regex has no nested quantifiers, so it is linear-time; test 12 performs 200
  adversarial rejections in < 200 ms (observed single-digit ms).

### F4 — Backoff is capped but retries are not rate-limited (accepted)
`maxDelayMs` caps a single delay; `maxRetries` caps attempts per task. A task that
fails instantly with `maxRetries = 0` and a `baseDelayMs` of 0 can be re-added by the
caller in a tight loop, which is a caller-side hot loop. The queue does not impose
global admission control beyond `maxQueueSize`. Documented rather than fixed: adding
a token bucket would change the API contract, and the capability assessment did not
require it.

### F5 — Error messages can leak internals (low)
`QueueInputError` messages include the offending id (`invalid task id: "..."`) and
`deadLetters()` exposes the error `code`. `reason` stores the **code only**, never
the message, so an internal stack trace is not propagated into the dead-letter
record. If ids are ever derived from user input, log them as hashes.

### F6 — Cancellation is cooperative (by design)
`cancel()` on a running task aborts an `AbortController`; a handler that never
checks `ctx.signal` cannot be stopped, and its eventual result is discarded while
its side effects are **not** rolled back. Callers must treat cancellation as a hint,
not a guarantee. This is the single most likely source of production surprises in
this design.

## Correctness properties verified

* Concurrency ceiling holds under normal load, timeouts and randomized mixes
  (tests 1, 2, and 40 seeded randomized queues in `property.test.js`).
* Dependency order is honoured; cycles, unknown deps and self-deps are rejected
  before any task runs (`start()` validates the whole graph).
* A permanently failed task blocks its transitive descendants and the queue still
  reaches idle (the exact failure mode of seeded defect B).
* Every task ends in exactly one terminal state; the audit log sequence is gapless
  (test 15).
* Backoff is exactly `min(maxDelay, base·2^(attempt−1)·(1+jitter·rng()))`, verified
  against an injected `rng` (`[4, 8]` for base 4 — test 6).

## Not done (stated plainly)

* No fuzzing of the *graph* beyond 40 random instances; no model checking.
* No profiling under load beyond ad-hoc timing; no memory-leak soak test.
* No multi-process or distributed coordination — this is single-event-loop only.
