import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const {
  enqueueResearchJob, claimResearchJob, heartbeatResearchJob, completeResearchJob, failResearchJob,
  cancelResearchJob, recoverExpiredResearchJobs, runOneResearchJob, drainResearchJobs,
  getResearchJob, listResearchJobs, researchJobSnapshot, activeResearchJobForCandidate,
  RESEARCH_JOB_DEFAULTS,
} = await import('./research-jobs.js');
const { getOsDb } = await import('./db.js');
const { seedCausalFeedbackResearch, selfImprovementTick, drainSelfImprovementJobs, listSelfImprovementCandidates, executeResearchJob } = await import('./self-improvement.js');

let seq = 0;
const workspace = (label: string): string => `ws-rj-${label}-${++seq}`;
/**
 * Job availability and leases are wall-clock, so a test that invents small timestamps is testing
 * a queue that has not been created yet. Every offset below is relative to a real baseline.
 */
/** computed per call, so an offset is always later than the enqueue that preceded it */
const at = (ms: number): number => Date.now() + 1_000 + ms;

const enqueue = (workspaceId: string, key: string, extra: Record<string, unknown> = {}) =>
  enqueueResearchJob({ workspaceId, candidateKey: key, evaluator: 'causal-feedback-architecture', ...extra });

test('the tick records a job and returns without evaluating', async () => {
  const workspaceId = workspace('bounded');
  const seeded = seedCausalFeedbackResearch(workspaceId, 'test');
  assert.equal(seeded?.status, 'pending');
  const started = Date.now();
  const tick = await selfImprovementTick({ workspaceId, actor: 'test' });
  const elapsed = Date.now() - started;
  assert.equal(tick.acted, true);
  assert.equal(tick.jobStatus, 'queued');
  assert.ok(tick.jobId);
  // the feedback benchmark takes seconds; a tick that ran it could not finish this fast
  assert.ok(elapsed < 500, `tick took ${elapsed}ms, which means it did work`);
  const candidate = listSelfImprovementCandidates(workspaceId).find((entry) => entry.key === seeded!.key)!;
  assert.equal(candidate.status, 'pending', 'the candidate is untouched until a runner claims it');
  assert.equal(candidate.result, null);
  const job = getResearchJob(workspaceId, tick.jobId!)!;
  assert.equal(job.status, 'queued');
  assert.equal(job.evaluator, 'causal-feedback-architecture');
  // the tick's logical clock travels with the job: a runner on the wall clock must not find the
  // candidate "not yet due" and retry a job that was legitimately scheduled for later
  assert.equal(typeof job.payload['dueAt'], 'number');
});

test('a queued job runs outside the tick and preserves the result and evidence', async () => {
  const workspaceId = workspace('durable');
  seedCausalFeedbackResearch(workspaceId, 'test');
  await selfImprovementTick({ workspaceId, actor: 'test' });
  const drained = await drainSelfImprovementJobs({ workspaceId, actor: 'test', maxJobs: 1 });
  assert.equal(drained.ran, 1);
  assert.equal(drained.completed, 1);
  const [job] = listResearchJobs(workspaceId);
  assert.equal(job!.status, 'completed');
  assert.equal(job!.attempts, 1);
  assert.ok(job!.result);
  assert.ok(Number(job!.durationMs) >= 0);
  assert.ok(job!.finishedAt);
  const candidate = listSelfImprovementCandidates(workspaceId).find((entry) => entry.key === job!.candidateKey)!;
  assert.ok(['accepted', 'rejected'].includes(candidate.status));
  assert.ok((candidate.result?.checks ?? []).length >= 10, 'the full pre-registered checks survive the queue');
});

test('enqueueing the same candidate twice produces one job, even when raced', async () => {
  const workspaceId = workspace('dedupe');
  const first = enqueue(workspaceId, 'causality.feedback-effects');
  assert.equal(first.created, true);
  const second = enqueue(workspaceId, 'causality.feedback-effects');
  assert.equal(second.created, false);
  assert.equal(second.reason, 'already-queued');
  assert.equal(second.job!.id, first.job!.id);

  const raced = await Promise.all([
    Promise.resolve().then(() => enqueue(workspaceId, 'causality.other')),
    Promise.resolve().then(() => enqueue(workspaceId, 'causality.other')),
  ]);
  assert.equal(raced.filter((entry) => entry.created).length, 1, 'exactly one of the two inserted');
  assert.equal(raced[0]!.job!.id, raced[1]!.job!.id);
  assert.equal(activeResearchJobForCandidate(workspaceId, 'causality.other')!.id, raced[0]!.job!.id);
});

test('a completed job frees the candidate for a new enqueue', async () => {
  const workspaceId = workspace('reopen');
  const first = enqueue(workspaceId, 'k');
  claimResearchJob({ workspaceId, owner: 'a' });
  completeResearchJob({ workspaceId, jobId: first.job!.id, owner: 'a', attempts: 1, result: { ok: true } });
  const again = enqueue(workspaceId, 'k');
  assert.equal(again.created, true);
  assert.notEqual(again.job!.id, first.job!.id);
});

test('two jobs created in the same millisecond still dequeue in a defined order', () => {
  const workspaceId = workspace('tiebreak');
  const first = enqueue(workspaceId, 'first');
  const second = enqueue(workspaceId, 'second');
  // force the tie instead of hoping two inserts land in one millisecond — otherwise this test
  // fails on a busy machine for a reason that has nothing to do with the ordering it checks
  const stamp = '2026-01-01T00:00:00.000Z';
  getOsDb().prepare('UPDATE os_research_jobs SET created_at = ? WHERE workspace_id = ?').run(stamp, workspaceId);
  assert.equal(getResearchJob(workspaceId, first.job!.id)!.createdAt, getResearchJob(workspaceId, second.job!.id)!.createdAt);
  const order: string[] = [];
  for (let index = 0; index < 2; index++) {
    const job = claimResearchJob({ workspaceId, owner: 'runner', maxConcurrent: 5 });
    order.push(job!.candidateKey);
    completeResearchJob({ workspaceId, jobId: job!.id, owner: 'runner', attempts: job!.attempts, result: {} });
  }
  assert.deepEqual(order, ['first', 'second']);
});

test('concurrency is limited inside the claim, not by convention', async () => {
  const workspaceId = workspace('concurrency');
  enqueue(workspaceId, 'a');
  enqueue(workspaceId, 'b');
  const one = claimResearchJob({ workspaceId, owner: 'runner-1', maxConcurrent: 1 });
  assert.ok(one);
  const two = claimResearchJob({ workspaceId, owner: 'runner-2', maxConcurrent: 1 });
  assert.equal(two, null, 'a second runner cannot exceed the limit');
  completeResearchJob({ workspaceId, jobId: one!.id, owner: 'runner-1', attempts: one!.attempts, result: {} });
  const three = claimResearchJob({ workspaceId, owner: 'runner-2', maxConcurrent: 1 });
  assert.ok(three, 'the slot frees when the job finishes');
  assert.equal(three!.candidateKey, 'b', `jobs: ${JSON.stringify(listResearchJobs(workspaceId).map((job) => [job.candidateKey, job.status, job.leaseOwner, job.attempts]))}`);
});

test('a lease that expires returns the job to the queue, and exhaustion fails it', async () => {
  const workspaceId = workspace('restart');
  const created = enqueue(workspaceId, 'restartable', { maxAttempts: 2 });
  const claimed = claimResearchJob({ workspaceId, owner: 'dead-runner', leaseMs: 1_000, now: at(0) });
  assert.equal(claimed!.status, 'running');
  // the runner died: nothing renews the lease
  const recovery = recoverExpiredResearchJobs({ workspaceId, now: at(5_000) });
  assert.deepEqual(recovery, { requeued: 1, failed: 0 });
  const requeued = getResearchJob(workspaceId, created.job!.id)!;
  assert.equal(requeued.status, 'queued');
  assert.match(requeued.error, /lease expired/);
  assert.equal(requeued.leaseOwner, null, 'the dead owner is cleared so it cannot complete the job later');

  const second = claimResearchJob({ workspaceId, owner: 'runner-2', leaseMs: 1_000, now: at(6_000) });
  assert.equal(second!.attempts, 2);
  const exhausted = recoverExpiredResearchJobs({ workspaceId, now: at(60_000) });
  assert.deepEqual(exhausted, { requeued: 0, failed: 1 }, 'a job that keeps losing its runner stops');
  assert.equal(getResearchJob(workspaceId, created.job!.id)!.status, 'failed');
});

test('a recovery pass cannot resurrect a job someone else already finished', async () => {
  const workspaceId = workspace('recover-race');
  const created = enqueue(workspaceId, 'raced');
  claimResearchJob({ workspaceId, owner: 'runner', leaseMs: 1_000, now: at(0) });
  completeResearchJob({ workspaceId, jobId: created.job!.id, owner: 'runner', attempts: 1, result: {}, now: at(2_000) });
  const recovery = recoverExpiredResearchJobs({ workspaceId, now: at(999_999) });
  assert.deepEqual(recovery, { requeued: 0, failed: 0 });
  assert.equal(getResearchJob(workspaceId, created.job!.id)!.status, 'completed', 'a completed job is not requeued');
});

test('a stale owner cannot complete a job that was reclaimed', async () => {
  const workspaceId = workspace('fencing');
  const created = enqueue(workspaceId, 'fenced');
  claimResearchJob({ workspaceId, owner: 'runner-1', leaseMs: 1_000, now: at(0) });
  recoverExpiredResearchJobs({ workspaceId, now: at(5_000) });
  claimResearchJob({ workspaceId, owner: 'runner-2', leaseMs: 10_000, now: at(6_000) });
  const staleWrite = completeResearchJob({ workspaceId, jobId: created.job!.id, owner: 'runner-1', attempts: 1, result: { wrong: true } });
  assert.equal(staleWrite, false, 'the lease owner is part of the condition');
  assert.equal(heartbeatResearchJob({ workspaceId, jobId: created.job!.id, owner: 'runner-1' }), false);
  assert.equal(getResearchJob(workspaceId, created.job!.id)!.status, 'running');
  assert.equal(completeResearchJob({ workspaceId, jobId: created.job!.id, owner: 'runner-2', attempts: 2, result: { right: true } }), true);
});

test('a failure is retried with a backoff and then recorded as a failure', async () => {
  const workspaceId = workspace('retry');
  const created = enqueue(workspaceId, 'flaky', { maxAttempts: 2 });
  const t0 = at(0); // sample once: `at()` reads the wall clock, so two calls are not the same instant
  const first = claimResearchJob({ workspaceId, owner: 'r1', now: t0 });
  const state = failResearchJob({ workspaceId, jobId: created.job!.id, owner: 'r1', attempts: 1, error: 'evaluator exploded', now: t0 });
  assert.equal(state, 'queued', 'the first failure is retryable');
  assert.equal(getResearchJob(workspaceId, created.job!.id)!.availableAt, t0 + RESEARCH_JOB_DEFAULTS.retryBackoffMs);
  assert.match(getResearchJob(workspaceId, created.job!.id)!.error, /evaluator exploded/);
  assert.equal(claimResearchJob({ workspaceId, owner: 'r2', now: at(1_100) }), null, 'the backoff is respected');

  const second = claimResearchJob({ workspaceId, owner: 'r2', now: at(10_000) });
  assert.equal(second!.id, first!.id);
  assert.equal(second!.attempts, 2);
  const finalState = failResearchJob({ workspaceId, jobId: created.job!.id, owner: 'r2', attempts: 2, error: 'exploded again', now: at(10_000) });
  assert.equal(finalState, 'failed');
  const job = getResearchJob(workspaceId, created.job!.id)!;
  assert.equal(job.status, 'failed');
  assert.match(job.error, /exploded again/, 'the error is preserved, not swallowed');
});

test('an evaluator that throws is recorded as a failed job, not lost work', async () => {
  const workspaceId = workspace('throw');
  enqueue(workspaceId, 'throws');
  const outcome = await runOneResearchJob({
    workspaceId, owner: 'runner',
    execute: async () => { throw new Error('boom'); },
  });
  assert.ok(outcome);
  assert.equal(outcome!.status, 'queued', 'retryable by default');
  assert.match(getResearchJob(workspaceId, outcome!.job.id)!.error, /boom/);
});

test('cancelling a queued job stops it being claimed, and a cancelled job stays cancelled', async () => {
  const workspaceId = workspace('cancel');
  const created = enqueue(workspaceId, 'cancelled');
  assert.equal(cancelResearchJob({ workspaceId, jobId: created.job!.id, reason: 'no longer wanted' }), true);
  assert.equal(claimResearchJob({ workspaceId, owner: 'runner' }), null);
  const job = getResearchJob(workspaceId, created.job!.id)!;
  assert.equal(job.status, 'cancelled');
  assert.equal(job.error, 'no longer wanted');
  assert.equal(cancelResearchJob({ workspaceId, jobId: created.job!.id, reason: 'again' }), false, 'a cancelled job is terminal');
});

test('the queue is bounded rather than unbounded', () => {
  const workspaceId = workspace('bounded-queue');
  for (let index = 0; index < RESEARCH_JOB_DEFAULTS.maxQueued; index++) {
    assert.equal(enqueue(workspaceId, `key-${index}`).created, true);
  }
  const overflow = enqueue(workspaceId, 'one-too-many');
  assert.equal(overflow.created, false);
  assert.equal(overflow.reason, 'queue-full');
});

test('jobs run in priority order, highest first', () => {
  const workspaceId = workspace('priority');
  enqueue(workspaceId, 'low', { priority: 10 });
  enqueue(workspaceId, 'high', { priority: 900 });
  enqueue(workspaceId, 'mid', { priority: 100 });
  const order: string[] = [];
  for (let index = 0; index < 3; index++) {
    const job = claimResearchJob({ workspaceId, owner: 'runner', maxConcurrent: 5 });
    order.push(job!.candidateKey);
    completeResearchJob({ workspaceId, jobId: job!.id, owner: 'runner', attempts: job!.attempts, result: {} });
  }
  assert.deepEqual(order, ['high', 'mid', 'low']);
});

test('the drain respects its budget and job cap', async () => {
  const workspaceId = workspace('budget');
  for (const key of ['a', 'b', 'c']) enqueue(workspaceId, key);
  const capped = await drainResearchJobs({
    workspaceId, owner: 'runner', maxJobs: 2,
    execute: async () => ({ status: 'completed' as const, result: {} }),
  });
  assert.equal(capped.ran, 2);
  assert.equal(capped.stoppedBy, 'max-jobs');
  const budgeted = await drainResearchJobs({
    workspaceId, owner: 'runner', maxJobs: 10, budgetMs: 0,
    execute: async () => ({ status: 'completed' as const, result: {} }),
  });
  assert.equal(budgeted.ran, 0);
  assert.equal(budgeted.stoppedBy, 'budget');
});

test('an already-evaluated candidate is skipped rather than evaluated twice', async () => {
  const workspaceId = workspace('skip');
  const seeded = seedCausalFeedbackResearch(workspaceId, 'test');
  await selfImprovementTick({ workspaceId, actor: 'test' });
  await drainSelfImprovementJobs({ workspaceId, actor: 'test', maxJobs: 1 });
  const finished = listSelfImprovementCandidates(workspaceId).find((entry) => entry.key === seeded!.key)!;
  assert.ok(['accepted', 'rejected'].includes(finished.status));

  // a job that names a candidate already answered must not re-run the benchmark
  const stale = enqueue(workspaceId, finished.key, { candidateId: finished.id });
  const outcome = await executeResearchJob(stale.job!, 'test');
  assert.equal(outcome.status, 'completed');
  assert.equal((outcome.result as { skipped?: boolean }).skipped, true);
});

test('the snapshot reports every state and the expired running jobs', async () => {
  const workspaceId = workspace('snapshot');
  enqueue(workspaceId, 'q1');
  const claimed = enqueue(workspaceId, 'q2');
  claimResearchJob({ workspaceId, owner: 'runner', leaseMs: 1, now: at(0) });
  const snapshot = researchJobSnapshot(workspaceId, at(50_000)) as { counts: Record<string, number>; expiredRunning: number; recent: unknown[] };
  assert.equal(snapshot.counts['queued'], 1);
  assert.equal(snapshot.counts['running'], 1);
  assert.equal(snapshot.expiredRunning, 1, 'the snapshot surfaces work whose runner has gone');
  assert.equal(snapshot.recent.length, 2);
  assert.ok(claimed.job);
});

test('nothing is lost when the runner dies mid-job: the queue is the record', async () => {
  const workspaceId = workspace('crash');
  const created = enqueue(workspaceId, 'crashy');
  // simulate a runner that claimed the job and then vanished, without completing anything
  claimResearchJob({ workspaceId, owner: 'doomed', leaseMs: 1_000, now: at(0) });
  const before = listResearchJobs(workspaceId);
  assert.equal(before.length, 1, 'the job survives the process that created it');
  assert.equal(before[0]!.status, 'running');

  // a fresh process starts, recovers, and completes the work
  recoverExpiredResearchJobs({ workspaceId, now: at(10_000) });
  const outcome = await runOneResearchJob({
    workspaceId, owner: 'fresh', now: at(20_000),
    execute: async (job) => ({ status: 'completed' as const, result: { ranBy: 'fresh', candidateKey: job.candidateKey } }),
  });
  assert.equal(outcome!.status, 'completed');
  const job = getResearchJob(workspaceId, created.job!.id)!;
  assert.equal(job.status, 'completed');
  assert.equal(job.attempts, 2);
  assert.equal((job.result as { ranBy?: string }).ranBy, 'fresh');
});

test('a job cancelled mid-run is reported as cancelled, not resurrected by the runner', async () => {
  const workspaceId = workspace('cancel-midrun');
  const created = enqueue(workspaceId, 'cancelled-while-running');
  const outcome = await runOneResearchJob({
    workspaceId, owner: 'runner',
    execute: async (job) => {
      // cancellation arrives while the experiment is in flight — the runner must not win
      cancelResearchJob({ workspaceId, jobId: job.id, reason: 'operator cancelled' });
      return { status: 'completed', result: { shouldNeverLand: true } };
    },
  });
  assert.equal(outcome!.status, 'cancelled');
  const job = getResearchJob(workspaceId, created.job!.id)!;
  assert.equal(job.status, 'cancelled', 'the terminal state stays cancelled');
  assert.equal(job.result, null, 'a cancelled job keeps no result, so nothing downstream trusts it');
  assert.match(job.error, /operator cancelled/);
});

test('drain separates cancelled jobs from failed ones', async () => {
  const workspaceId = workspace('drain-cancelled');
  enqueue(workspaceId, 'one');
  enqueue(workspaceId, 'two');
  const drained = await drainResearchJobs({
    workspaceId, owner: 'runner', maxJobs: 5,
    execute: async (job) => {
      if (job.candidateKey === 'two') cancelResearchJob({ workspaceId, jobId: job.id, reason: 'stop' });
      return { status: 'completed', result: {} };
    },
  });
  assert.equal(drained.ran, 2);
  assert.equal(drained.completed, 1);
  assert.equal(drained.cancelled, 1);
  assert.equal(drained.failed, 0, 'a cancellation is a decision, not a failure');
});

test('a stale attempt cannot fail a job another attempt now owns', async () => {
  const workspaceId = workspace('stale-fail');
  const created = enqueue(workspaceId, 'slow', { maxAttempts: 3 });
  const first = claimResearchJob({ workspaceId, owner: 'runner-1', leaseMs: 1_000, now: at(0) })!;
  assert.equal(first.attempts, 1);
  // the lease expires and a second runner picks the work up
  recoverExpiredResearchJobs({ workspaceId, now: at(5_000) });
  const second = claimResearchJob({ workspaceId, owner: 'runner-2', now: at(5_000) })!;
  assert.equal(second.attempts, 2);
  // runner-1 comes back from its long synchronous experiment and tries to record a failure
  const stale = failResearchJob({ workspaceId, jobId: created.job!.id, owner: 'runner-1', attempts: 1, error: 'stale failure', retry: false, now: at(6_000) });
  assert.equal(stale, null, 'the attempt fence rejects the write');
  const job = getResearchJob(workspaceId, created.job!.id)!;
  assert.equal(job.status, 'running', 'runner-2 still owns the job');
  assert.equal(job.attempts, 2);
  // recovery records why it took the job back — evidence is kept, it is just not the stale write
  assert.match(job.error, /lease expired/);
  assert.doesNotMatch(job.error, /stale failure/);
});

test('a candidate whose jobs keep failing is not re-enqueued forever', async () => {
  const workspaceId = workspace('no-loop');
  seedCausalFeedbackResearch(workspaceId, 'test');
  const round = async () => {
    await selfImprovementTick({ workspaceId, actor: 'test' });
    // every attempt dies before it can produce evidence
    await drainResearchJobs({
      workspaceId, owner: 'runner', maxJobs: 5,
      // retry:false so each round ends terminally; otherwise the backoff, not the cap, is what
      // stops the loop, and this test would pass for the wrong reason
      execute: async () => ({ status: 'failed', error: 'evaluator unavailable', retry: false }),
    });
  };
  for (let index = 0; index < RESEARCH_JOB_DEFAULTS.maxJobsPerCandidate * 2; index++) await round();
  const settled = listResearchJobs(workspaceId).length;
  for (let index = 0; index < 4; index++) await round();
  assert.equal(listResearchJobs(workspaceId).length, settled, 'more rounds stop creating jobs');

  const perCandidate = new Map<string, number>();
  for (const job of listResearchJobs(workspaceId)) perCandidate.set(job.candidateKey, (perCandidate.get(job.candidateKey) ?? 0) + 1);
  assert.ok(perCandidate.size > 0);
  for (const [key, count] of perCandidate) {
    assert.ok(count <= RESEARCH_JOB_DEFAULTS.maxJobsPerCandidate, `${key} accumulated ${count} jobs`);
  }
  const failed = listResearchJobs(workspaceId).filter((job) => job.status === 'failed');
  assert.ok(failed.length > 0, 'the failures are recorded');
  assert.ok(failed.every((job) => /evaluator unavailable/.test(job.error)), 'with their errors');
  const pending = listSelfImprovementCandidates(workspaceId).filter((entry) => entry.status === 'pending');
  assert.ok(pending.length > 0, 'the candidates are neither accepted nor silently dropped');
});
