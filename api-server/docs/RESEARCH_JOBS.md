# Durable research jobs

Status: implemented, verified locally. No capability was removed or weakened.

## The defect this replaces

`selfImprovementTick` used to *evaluate* its candidate inline: seed the mission, run the
benchmark, score it, record the verdict, then return. Because `worker.ts` awaited the tick inside
its poll loop, the operational path inherited the cost of the research it was hosting.

Measured on the same machine, same code path, before the change:

| candidate | one tick |
| --- | --- |
| causal feedback | 3,916 ms |
| continual learning | **430,233 ms** (7 min 10 s) |

The continual module seeds several mechanisms and tracks them across a non-stationary stream, so a
single tick could consume an entire CI job's budget. That is exactly what happened: `api (22)` ran
14m2s and `api (24)` 15m7s with **zero assertion failures** — the jobs did not fail, they never
finished. A timeout would have hidden the defect by discarding the research; skipping the slow
candidate would have deleted a validated capability. Neither is a fix.

## The design

Two loops, one table between them.

```
tick  ──enqueue──▶  os_research_jobs  ──claim──▶  research runner
(fast, bounded)     (durable intent)             (slow, bounded per job)
```

The tick no longer decides anything about *when* work runs. It records the intention as a row and
returns. Execution happens in a separate loop that claims one job at a time.

* **Durable.** The intent is a row, not a stack frame. A restart loses nothing: the row is still
  there, and `recoverExpiredResearchJobs` returns work whose owner stopped running.
* **Bounded tick.** The tick is now a handful of SQLite statements, independent of how long the
  evaluator takes. Verified: feedback 3,916 ms → **1 ms**; continual 430,233 ms → **2 ms**.
* **Bounded queue.** `maxQueued` (50) refuses new work when the queue is saturated rather than
  growing the table forever.
* **Duplicate prevention.** A partial unique index on active jobs makes a second enqueue for the
  same candidate return the existing job. Check-then-insert would leave a window where two ticks
  both see nothing; the insert is attempted and the existing row is read on conflict.
* **Bounded concurrency.** The running-count check and the claim happen inside one
  `BEGIN IMMEDIATE` transaction, so two runners cannot both observe "zero running" and both claim.
* **Recoverable failure.** A retryable failure returns the job to `queued` with a backoff; when
  attempts are exhausted the job becomes `failed` **with the error preserved**. Nothing is
  silently dropped.
* **Cancellation.** `cancelled` is terminal and distinct from `failed`. A runner that finishes an
  experiment after the job was cancelled cannot write its result: completion is fenced.

## Two races that were found by testing, not by reading

1. **Same-millisecond dequeue.** `ORDER BY priority DESC, created_at ASC` is not deterministic
   when two jobs are created in the same millisecond; the dequeue order varied under load. Fixed
   with `rowid ASC`, covered by a regression test that forces the tie instead of hoping for one.

2. **A lease is the wrong fence for a synchronous evaluator.** Evaluators are CPU-bound
   JavaScript. While one runs it owns the event loop, so *no timer in the process can fire* — the
   heartbeat that was supposed to keep the lease alive cannot run. A short lease expires in the
   middle of a healthy evaluation, a second runner claims the same job, and the first runner's
   completion is then rejected: the work is done twice and the result is thrown away.

   The fence is now the **attempt number**, not the lease. A claim increments `attempts`; a write
   must match the attempt it claimed with. Ownership is thus revoked by *re-claiming*, which is
   the event that actually means something, and a long evaluation can still record its result.
   The default lease is 15 minutes: it is a crash detector, not a heartbeat contract, and it is
   deliberately longer than any evaluator.

3. **Two clocks, one job.** A tick may reason at a logical time — the labs advance the clock by
   hours to cross a cooldown — while the queue and its leases live on the wall clock. Conflating
   them caused two silent failures at once: a job scheduled against a simulated "+2 h" was
   unclaimable for two real hours, and a runner claiming the candidate at real time found it "not
   yet due" and retried forever. The split is explicit now: `available_at` and leases are wall
   clock, the candidate's due time travels in `payload.dueAt`, and the runner claims at
   `max(now, dueAt)`. Recovery reads leases on the wall clock for the same reason.

   This is also why `drainResearchJobs` checks its time budget *between* jobs: pre-empting a
   running experiment wastes it and can leave a candidate half-evaluated. Bounding a single job
   is the evaluator's business; bounding the tick is nobody's, because the tick runs no
   evaluators.

## What the research still does

Every evaluator, tool, catalog entry, science method and evidence file from missions 1–5 is
untouched. `executeResearchJob` runs the same `evaluate` and the same `finalizeSelfImprovement`
(cycle artefact, knowledge record, audit entry, research follow-up) that ran inline before. The
candidate still reaches `accepted`/`rejected` by the same scoring; only *who* invokes it changed.

## Who drains the queue

Three ways in, one queue:

* **The worker process, by default.** `npm run worker:os` starts the operational loop *and* a
  research loop with its own cadence (`WORA_OS_RESEARCH_INTERVAL_MS`, default 30 s). Without this
  the queue would have no consumer and the research would quietly stop happening in production —
  the capability surviving in tests but not in deployment.
* **A dedicated process**, when a deployment would rather keep them apart:
  `npm run research:worker -- --workspace <id> --interval 30000 --max-jobs 2 [--once]`.
* **On demand**, owner/admin only: `POST /self-improvement/research/run` with optional
  `{maxJobs, budgetMs}` runs one bounded batch and returns the queue snapshot.

`WORA_OS_RESEARCH_INTERVAL_MS=0` disables the in-process loop. Test fixtures that spawn the
worker for mission/job lifecycles get it disabled automatically, so no benchmark starts behind
their assertions.

The operational tick is still the thing that decides *what* is worth researching; it is simply no
longer the thing that does the research.

## Tests

`src/os/research-jobs.test.ts` — 22 tests: bounded tick, durability and evidence, dedupe and the
enqueue race, slot freeing, lease expiry and backoff, attempt exhaustion, completed jobs not
requeued, stale-owner fencing, evaluator throw, cancellation mid-run, separate cancelled count,
queue cap, priority order with rowid tie-break, budget and job cap, already-evaluated skip,
snapshot, crash recovery, same-millisecond FIFO, and a cap on how many jobs one candidate may
accumulate (otherwise a candidate that fails every time is re-enqueued forever under a new id).

The four causal lab suites now drive the queue explicitly: tick asserts a queued job, the drain
runs it, then the candidate status is asserted. The assertions themselves are unchanged.
