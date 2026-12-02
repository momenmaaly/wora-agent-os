/**
 * Durable research jobs.
 *
 * The self-improvement cycle evaluates a hypothesis by running a real benchmark — a few seconds
 * for the causal labs, minutes for the continual-learning one. Running that inside a worker tick
 * made the operational path as slow as the research it was hosting: a tick could block for tens
 * of seconds, and the same tick was also the only thing keeping recovery work moving.
 *
 * This module separates the two. A tick only *records the intention* to evaluate something, as a
 * row in `os_research_jobs`, and returns. Execution happens in a separate runner that claims one
 * job at a time under a lease. Because the intent is a row rather than a stack frame, it survives
 * a restart; because the claim is a lease rather than a boolean, a dead runner's work is
 * recoverable rather than lost.
 *
 * The guarantees this file is responsible for:
 *
 *   - one active job per candidate, enforced by a partial unique index, not by a check-then-insert
 *   - bounded concurrency, enforced inside the same transaction that claims
 *   - a bounded queue, so a stuck runner cannot grow the table without limit
 *   - lease expiry returns work to the queue, and exhausts into `failed` rather than looping
 *   - every state change is a conditional UPDATE on the current state, so two actors cannot both win
 *
 * It deliberately knows nothing about what a job *does*. The executor is injected by the caller,
 * which keeps this module free of imports from the evaluators (and therefore free of cycles).
 */

import { audit, getOsDb, newId, nowIso } from './db.js';

export type ResearchJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ResearchJob {
  id: string;
  workspaceId: string;
  candidateId: string | null;
  candidateKey: string;
  evaluator: string;
  priority: number;
  status: ResearchJobStatus;
  attempts: number;
  maxAttempts: number;
  availableAt: number;
  leaseOwner: string | null;
  leaseExpiresAt: number | null;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

/** Defaults are deliberately conservative: one job at a time unless a caller asks for more. */
export const RESEARCH_JOB_DEFAULTS = {
  /**
   * The lease is a crash detector, not a heartbeat contract. An evaluator is synchronous,
   * CPU-bound JavaScript: while it runs it blocks the event loop, so no timer inside this
   * process can renew anything. A short lease would therefore expire mid-evaluation and let a
   * second runner claim work that is still running. Fifteen minutes covers the longest evaluator
   * by a wide margin, and ownership is still revocable — by re-claiming, below.
   */
  leaseMs: 15 * 60_000,
  maxAttempts: 2,
  maxConcurrent: 1,
  maxQueued: 50,
  retryBackoffMs: 5_000,
  /**
   * How many jobs one candidate may ever accumulate.
   *
   * Per-job retries are bounded, but a candidate that fails its job every time would be
   * re-enqueued by the next tick under a new job id — an unbounded loop of expensive work that
   * looks like normal operation in the table. The cap is what makes "retry" finite in the only
   * unit that matters, the candidate. A candidate that hits it stays visible as pending with its
   * failures recorded; it is not silently accepted, rejected, or deleted.
   */
  maxJobsPerCandidate: 3,
} as const;

const parse = <T>(value: string | null | undefined, fallback: T): T => {
  if (value === null || value === undefined || value === '') return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
};

const rowToJob = (row: Record<string, unknown>): ResearchJob => ({
  id: String(row['id']),
  workspaceId: String(row['workspace_id']),
  candidateId: row['candidate_id'] === null ? null : String(row['candidate_id']),
  candidateKey: String(row['candidate_key']),
  evaluator: String(row['evaluator']),
  priority: Number(row['priority'] ?? 50),
  status: String(row['status']) as ResearchJobStatus,
  attempts: Number(row['attempts'] ?? 0),
  maxAttempts: Number(row['max_attempts'] ?? RESEARCH_JOB_DEFAULTS.maxAttempts),
  availableAt: Number(row['available_at'] ?? 0),
  leaseOwner: row['lease_owner'] === null ? null : String(row['lease_owner']),
  leaseExpiresAt: row['lease_expires_at'] === null ? null : Number(row['lease_expires_at']),
  payload: parse<Record<string, unknown>>(row['payload'] as string, {}),
  result: row['result'] === null ? null : parse<Record<string, unknown>>(row['result'] as string, {}),
  error: String(row['error'] ?? ''),
  createdAt: String(row['created_at']),
  updatedAt: String(row['updated_at']),
  startedAt: row['started_at'] === null ? null : String(row['started_at']),
  finishedAt: row['finished_at'] === null ? null : String(row['finished_at']),
  durationMs: row['duration_ms'] === null ? null : Number(row['duration_ms']),
});

export function getResearchJob(workspaceId: string, jobId: string): ResearchJob | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_jobs WHERE workspace_id = ? AND id = ?').get(workspaceId, jobId) as Record<string, unknown> | undefined;
  return row ? rowToJob(row) : null;
}

export function listResearchJobs(workspaceId: string, limit = 100): ResearchJob[] {
  const rows = getOsDb().prepare('SELECT * FROM os_research_jobs WHERE workspace_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(workspaceId, limit) as Array<Record<string, unknown>>;
  return rows.map(rowToJob);
}

/** Every job ever created for a candidate, in any state — the denominator for the loop cap. */
export function researchJobCountForCandidate(workspaceId: string, candidateKey: string): number {
  const row = getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_jobs WHERE workspace_id = ? AND candidate_key = ?')
    .get(workspaceId, candidateKey) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

export function activeResearchJobForCandidate(workspaceId: string, candidateKey: string): ResearchJob | null {
  const row = getOsDb().prepare("SELECT * FROM os_research_jobs WHERE workspace_id = ? AND candidate_key = ? AND status IN ('queued','running') ORDER BY created_at ASC LIMIT 1")
    .get(workspaceId, candidateKey) as Record<string, unknown> | undefined;
  return row ? rowToJob(row) : null;
}

/**
 * Record the intention to evaluate a candidate.
 *
 * Idempotent by construction: the partial unique index on active jobs means a second caller
 * either gets the existing job back or loses the race at the database, never both a duplicate.
 * The insert is attempted first and the existing row is read on conflict — checking before
 * inserting would leave a window where two ticks both see nothing and both insert.
 */
export function enqueueResearchJob(input: {
  workspaceId: string; candidateKey: string; candidateId?: string | null; evaluator: string;
  priority?: number; maxAttempts?: number; payload?: Record<string, unknown>; now?: number;
}): { job: ResearchJob | null; created: boolean; reason: string } {
  const db = getOsDb();
  const existing = findActiveByKey(input.workspaceId, input.candidateKey);
  if (existing) return { job: existing, created: false, reason: 'already-queued' };

  const queued = Number((db.prepare("SELECT COUNT(*) AS n FROM os_research_jobs WHERE workspace_id = ? AND status = 'queued'")
    .get(input.workspaceId) as { n?: number } | undefined)?.n ?? 0);
  if (queued >= RESEARCH_JOB_DEFAULTS.maxQueued) {
    return { job: null, created: false, reason: 'queue-full' };
  }

  const id = newId('rsj');
  const nowMs = input.now ?? Date.now();
  const stamp = nowIso();
  try {
    db.prepare(`INSERT INTO os_research_jobs
      (id, workspace_id, candidate_id, candidate_key, evaluator, priority, status, attempts, max_attempts,
       available_at, payload, error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, '', ?, ?)`)
      .run(id, input.workspaceId, input.candidateId ?? null, input.candidateKey, input.evaluator,
        input.priority ?? 50, input.maxAttempts ?? RESEARCH_JOB_DEFAULTS.maxAttempts, nowMs,
        JSON.stringify(input.payload ?? {}), stamp, stamp);
  } catch (error) {
    // the unique index fired: someone else enqueued this candidate between the read and the write
    const raced = findActiveByKey(input.workspaceId, input.candidateKey);
    if (raced) return { job: raced, created: false, reason: 'already-queued' };
    throw error;
  }
  audit(db, { workspaceId: input.workspaceId, actor: 'orchestrator', action: 'research.job.enqueue', subject: id, detail: { candidateKey: input.candidateKey, evaluator: input.evaluator } });
  return { job: getResearchJob(input.workspaceId, id), created: true, reason: 'enqueued' };
}

function findActiveByKey(workspaceId: string, candidateKey: string): ResearchJob | null {
  const row = getOsDb().prepare("SELECT * FROM os_research_jobs WHERE workspace_id = ? AND candidate_key = ? AND status IN ('queued','running') ORDER BY created_at ASC LIMIT 1")
    .get(workspaceId, candidateKey) as Record<string, unknown> | undefined;
  return row ? rowToJob(row) : null;
}

/**
 * Take one job, atomically.
 *
 * The concurrency check and the claim happen inside one `BEGIN IMMEDIATE` transaction, so two
 * runners cannot both observe "zero running" and both claim.
 */
export function claimResearchJob(input: {
  workspaceId?: string | null; owner: string; leaseMs?: number; maxConcurrent?: number; now?: number;
}): ResearchJob | null {
  const db = getOsDb();
  const now = input.now ?? Date.now();
  const leaseMs = input.leaseMs ?? RESEARCH_JOB_DEFAULTS.leaseMs;
  const maxConcurrent = Math.max(1, input.maxConcurrent ?? RESEARCH_JOB_DEFAULTS.maxConcurrent);
  db.exec('BEGIN IMMEDIATE');
  try {
    const runningSql = "SELECT COUNT(*) AS n FROM os_research_jobs WHERE status = 'running'" + (input.workspaceId ? ' AND workspace_id = ?' : '');
    const running = Number(((input.workspaceId
      ? db.prepare(runningSql).get(input.workspaceId)
      : db.prepare(runningSql).get()) as { n?: number } | undefined)?.n ?? 0);
    if (running >= maxConcurrent) { db.exec('COMMIT'); return null; }

    const queueSql = `SELECT * FROM os_research_jobs WHERE status = 'queued' AND available_at <= ?`
      + (input.workspaceId ? ' AND workspace_id = ?' : '')
      // rowid breaks the tie when two jobs share a millisecond: without it the dequeue order is
      // whatever SQLite happens to return, which made FIFO fail intermittently under load
      + ' ORDER BY priority DESC, created_at ASC, rowid ASC LIMIT 1';
    const row = (input.workspaceId
      ? db.prepare(queueSql).get(now, input.workspaceId)
      : db.prepare(queueSql).get(now)) as Record<string, unknown> | undefined;
    if (!row) { db.exec('COMMIT'); return null; }

    const stamp = nowIso();
    const updated = db.prepare(`UPDATE os_research_jobs
      SET status = 'running', lease_owner = ?, lease_expires_at = ?, attempts = attempts + 1,
          started_at = ?, updated_at = ?
      WHERE id = ? AND status = 'queued'`)
      .run(input.owner, now + leaseMs, stamp, stamp, String(row['id']));
    if (Number(updated.changes ?? 0) !== 1) { db.exec('COMMIT'); return null; }
    db.exec('COMMIT');
    return getResearchJob(String(row['workspace_id']), String(row['id']));
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* the transaction may already be closed */ }
    // a second runner holding the write lock is contention, not failure: report "nothing to take"
    // and let the loop come back, instead of tearing down the runner over SQLITE_BUSY
    if (/SQLITE_BUSY|database is locked/i.test(error instanceof Error ? error.message : String(error))) return null;
    throw error;
  }
}

/** Extend a lease. Returns false when the lease is already lost, so the runner can stop early. */
export function heartbeatResearchJob(input: { workspaceId: string; jobId: string; owner: string; leaseMs?: number; now?: number }): boolean {
  const now = input.now ?? Date.now();
  const result = getOsDb().prepare(`UPDATE os_research_jobs SET lease_expires_at = ?, updated_at = ?
    WHERE id = ? AND status = 'running' AND lease_owner = ?`)
    .run(now + (input.leaseMs ?? RESEARCH_JOB_DEFAULTS.leaseMs), nowIso(), input.jobId, input.owner);
  return Number(result.changes ?? 0) === 1;
}

/**
 * Finish a job.
 *
 * The fence is the attempt number, not the lease: a runner owns the job only while no one else
 * has re-claimed it, and re-claiming increments `attempts`. Using the lease instead would make a
 * long synchronous evaluation uncompletable — its lease expires while it runs, because the
 * process cannot service a timer — while still not protecting against a genuine stale runner.
 */
export function completeResearchJob(input: {
  workspaceId: string; jobId: string; owner: string; attempts: number; result: Record<string, unknown>; now?: number;
}): boolean {
  const now = input.now ?? Date.now();
  const row = getResearchJob(input.workspaceId, input.jobId);
  if (!row) return false;
  const started = row.startedAt ? Date.parse(row.startedAt) : now;
  const changed = getOsDb().prepare(`UPDATE os_research_jobs
    SET status = 'completed', result = ?, error = '', lease_owner = NULL, lease_expires_at = NULL,
        updated_at = ?, finished_at = ?, duration_ms = ?
    WHERE id = ? AND status = 'running' AND attempts = ?`)
    .run(JSON.stringify(input.result), nowIso(), nowIso(), Math.max(0, now - started), input.jobId, input.attempts);
  return Number(changed.changes ?? 0) === 1;
}

/**
 * Record a failure. A retryable failure with attempts left goes back to `queued` with a backoff;
 * otherwise the job is `failed` and the error is preserved, so the research is not silently lost.
 */
export function failResearchJob(input: {
  workspaceId: string; jobId: string; owner: string; attempts: number; error: string; retry?: boolean; now?: number;
}): ResearchJobStatus | null {
  const db = getOsDb();
  const now = input.now ?? Date.now();
  const row = getResearchJob(input.workspaceId, input.jobId);
  if (!row) return null;
  const message = input.error.slice(0, 2_000);
  const canRetry = input.retry !== false && row.attempts < row.maxAttempts;
  if (canRetry) {
    const backoff = RESEARCH_JOB_DEFAULTS.retryBackoffMs * Math.max(1, row.attempts);
    const changed = db.prepare(`UPDATE os_research_jobs
      SET status = 'queued', error = ?, available_at = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
      WHERE id = ? AND status = 'running' AND attempts = ?`)
      .run(message, now + backoff, nowIso(), input.jobId, input.attempts);
    if (Number(changed.changes ?? 0) !== 1) return null;
    return 'queued';
  }
  const changed = db.prepare(`UPDATE os_research_jobs
    SET status = 'failed', error = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, finished_at = ?
    WHERE id = ? AND status IN ('queued','running') AND attempts = ?`)
    .run(message, nowIso(), nowIso(), input.jobId, input.attempts);
  if (Number(changed.changes ?? 0) !== 1) return null;
  audit(db, { workspaceId: input.workspaceId, action: 'research.job.failed', actor: 'orchestrator', subject: input.jobId, detail: { error: message.slice(0, 500) } });
  return 'failed';
}

export function cancelResearchJob(input: { workspaceId: string; jobId: string; reason: string; now?: number }): boolean {
  const changed = getOsDb().prepare(`UPDATE os_research_jobs
    SET status = 'cancelled', error = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, finished_at = ?
    WHERE id = ? AND status IN ('queued','running')`)
    .run(input.reason.slice(0, 2_000), nowIso(), nowIso(), input.jobId);
  return Number(changed.changes ?? 0) === 1;
}

/**
 * Restart recovery.
 *
 * A job whose lease expired was claimed by a process that is no longer running — the row is the
 * only evidence it ever existed, which is exactly the point of persisting it. It goes back to the
 * queue while attempts remain, and to `failed` when they do not, so a job that keeps killing its
 * runner cannot loop forever.
 */
export function recoverExpiredResearchJobs(input: { workspaceId?: string | null; now?: number; leaseMs?: number } = {}): { requeued: number; failed: number } {
  const db = getOsDb();
  const now = input.now ?? Date.now();

  const runningSql = "SELECT * FROM os_research_jobs WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?"
    + (input.workspaceId ? ' AND workspace_id = ?' : '');
  const expired = (input.workspaceId
    ? db.prepare(runningSql).all(now, input.workspaceId)
    : db.prepare(runningSql).all(now)) as Array<Record<string, unknown>>;

  let requeued = 0, failed = 0;
  for (const raw of expired) {
    const job = rowToJob(raw);
    const exhausted = job.attempts >= job.maxAttempts;
    const changed = db.prepare(`UPDATE os_research_jobs
      SET status = ?, error = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, finished_at = ?
      WHERE id = ? AND status = 'running' AND lease_expires_at = ?`)
      .run(exhausted ? 'failed' : 'queued',
        exhausted ? 'lease expired with no attempts left' : 'lease expired; requeued for another attempt',
        nowIso(), exhausted ? nowIso() : null, job.id, job.leaseExpiresAt ?? 0);
    if (Number(changed.changes ?? 0) !== 1) continue; // another recoverer won the race
    if (exhausted) failed++; else requeued++;
  }
  if (requeued || failed) {
    audit(db, { workspaceId: input.workspaceId ?? '*', action: 'research.job.recover', actor: 'orchestrator', subject: 'expired-leases', detail: { requeued, failed } });
  }
  return { requeued, failed };
}

export interface ResearchExecution {
  status: 'completed' | 'failed';
  result?: Record<string, unknown>;
  error?: string;
  retry?: boolean;
}

/**
 * Run a job that has already been claimed, and record its outcome.
 *
 * Kept separate from claiming so that the *claim* can stay in one process while the *work* runs
 * in another. Ownership, fencing and completion rules do not change when the execution moves: the
 * attempt number is what fences a write, not the process that performs it.
 *
 * The heartbeat keeps the lease alive for work that legitimately yields to the event loop. For
 * synchronous work it cannot fire at all, which is why the fence is the attempt and the default
 * lease is long — see `RESEARCH_JOB_DEFAULTS`.
 */
export async function executeClaimedJob(job: ResearchJob, input: {
  owner: string; execute: (job: ResearchJob) => Promise<ResearchExecution>; leaseMs?: number;
}): Promise<ResearchJobStatus> {
  const leaseMs = input.leaseMs ?? RESEARCH_JOB_DEFAULTS.leaseMs;
  const beat = setInterval(() => {
    try { heartbeatResearchJob({ workspaceId: job.workspaceId, jobId: job.id, owner: input.owner, leaseMs }); } catch { /* the completion path will report a lost lease */ }
  }, Math.max(1_000, Math.floor(leaseMs / 3)));
  beat.unref?.();

  let execution: ResearchExecution;
  try {
    execution = await input.execute(job);
  } catch (error) {
    execution = { status: 'failed', error: error instanceof Error ? error.message : String(error), retry: true };
  } finally {
    clearInterval(beat);
  }

  if (execution.status === 'completed') {
    completeResearchJob({ workspaceId: job.workspaceId, jobId: job.id, owner: input.owner, attempts: job.attempts, result: execution.result ?? {} });
  } else {
    failResearchJob({ workspaceId: job.workspaceId, jobId: job.id, owner: input.owner, attempts: job.attempts, error: execution.error ?? 'research job failed', retry: execution.retry });
  }
  // report what the row actually says: a fenced-out runner learns it no longer owns the job
  return (getResearchJob(job.workspaceId, job.id) ?? job).status;
}

/** Claim one job and run it in this process. Used by tests and by the inline executor. */
export async function runOneResearchJob(input: {
  workspaceId?: string | null; owner: string; execute: (job: ResearchJob) => Promise<ResearchExecution>;
  leaseMs?: number; maxConcurrent?: number; now?: number;
}): Promise<{ job: ResearchJob; status: ResearchJobStatus } | null> {
  const job = claimResearchJob({ workspaceId: input.workspaceId ?? null, owner: input.owner, leaseMs: input.leaseMs, maxConcurrent: input.maxConcurrent, now: input.now });
  if (!job) return null;
  const status = await executeClaimedJob(job, { owner: input.owner, execute: input.execute, leaseMs: input.leaseMs });
  return { job: getResearchJob(job.workspaceId, job.id) ?? job, status };
}

/**
 * Drain jobs with a job count and a wall-clock budget.
 *
 * The budget is checked *between* jobs, so it bounds how much queued work a loop picks up — it
 * cannot pre-empt a job that is already running. That is deliberate: cancelling a half-finished
 * experiment would waste the work and could leave a candidate half-evaluated. Bounding a single
 * job is the evaluator's business, and bounding the tick is nobody's, because the tick no longer
 * runs evaluators at all.
 *
 * Returns how much it did rather than how long it ran, which is what a caller can assert on.
 */
export type ResearchJobRunner = (job: ResearchJob) => Promise<ResearchJobStatus>;

export async function drainResearchJobs(input: {
  workspaceId?: string | null; owner: string;
  /** run the job in this process */
  execute?: (job: ResearchJob) => Promise<ResearchExecution>;
  /** run an already-claimed job somewhere else (another process) and report what the row says */
  run?: ResearchJobRunner;
  maxJobs?: number; budgetMs?: number; leaseMs?: number; maxConcurrent?: number; now?: number;
}): Promise<{ ran: number; completed: number; failed: number; requeued: number; cancelled: number; stoppedBy: 'empty' | 'max-jobs' | 'budget' }> {
  const runner: ResearchJobRunner = input.run ?? (async (job) => {
    if (!input.execute) throw new Error('drainResearchJobs needs either execute or run');
    return executeClaimedJob(job, { owner: input.owner, execute: input.execute, leaseMs: input.leaseMs });
  });
  const started = Date.now();
  const maxJobs = input.maxJobs ?? 3;
  const budgetMs = input.budgetMs ?? 60_000;
  let ran = 0, completed = 0, failed = 0, requeued = 0, cancelled = 0;
  let stoppedBy: 'empty' | 'max-jobs' | 'budget' = 'empty';
  while (ran < maxJobs) {
    if (Date.now() - started >= budgetMs) { stoppedBy = 'budget'; break; }
    // claiming stays here, in one place, whatever process ends up doing the work
    const job = claimResearchJob({
      workspaceId: input.workspaceId ?? null, owner: input.owner, leaseMs: input.leaseMs,
      maxConcurrent: input.maxConcurrent, now: input.now,
    });
    if (!job) { stoppedBy = 'empty'; break; }
    const status = await runner(job);
    ran++;
    if (status === 'completed') completed++;
    else if (status === 'queued') requeued++;
    else if (status === 'cancelled') cancelled++;
    else failed++;
    if (ran >= maxJobs) { stoppedBy = 'max-jobs'; break; }
  }
  return { ran, completed, failed, requeued, cancelled, stoppedBy };
}

export function researchJobSnapshot(workspaceId: string, now = Date.now()): Record<string, unknown> {
  const rows = getOsDb().prepare('SELECT status, COUNT(*) AS n FROM os_research_jobs WHERE workspace_id = ? GROUP BY status').all(workspaceId) as Array<{ status: string; n: number }>;
  const counts: Record<string, number> = { queued: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
  for (const row of rows) counts[row.status] = Number(row.n);
  const expired = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_research_jobs WHERE workspace_id = ? AND status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?")
    .get(workspaceId, now) as { n?: number } | undefined;
  const recent = listResearchJobs(workspaceId, 10).map((job) => ({
    id: job.id, candidateKey: job.candidateKey, evaluator: job.evaluator, status: job.status,
    attempts: job.attempts, durationMs: job.durationMs, error: job.error.slice(0, 200),
  }));
  return { counts, expiredRunning: Number(expired?.n ?? 0), recent };
}
