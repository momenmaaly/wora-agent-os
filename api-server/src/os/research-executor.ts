/**
 * Where a research job actually runs.
 *
 * The queue made ticks fast, and that was not enough. An evaluator is synchronous, CPU-bound
 * JavaScript: while it runs it owns the thread, and Node has one. A separate *loop* inside the
 * same process is not a separate thread, so a twelve-second benchmark blocks twelve seconds of
 * everything else in that process — the next operational tick, the worker heartbeat, mission
 * execution, and any shutdown signal waiting on a poll boundary. Measured on this machine, the
 * gap during one feedback evaluation was 12,231 ms against a 59 ms idle baseline, with one worker
 * cycle completed where roughly a hundred and twenty were due.
 *
 * So the work moves out of the process. The *queue* stays in the operational process, because
 * claiming, leases, fencing, deduplication and concurrency limits are cheap SQL and belong with
 * the thing that decides what runs. Only the CPU-heavy part is dispatched to a child process,
 * which has its own thread, its own heap, and can be killed.
 *
 * Why a process rather than a worker thread: a thread would still share the address space and the
 * process's fate — an out-of-memory evaluation or a native crash takes the worker with it — and it
 * would need its own SQLite connection anyway. A child is the boundary that can actually be
 * enforced.
 *
 * What does not change: the job is claimed by the parent, the child completes it under the same
 * attempt fence, a child that dies leaves the row `running` until recovery, and the concurrency
 * limit is still enforced inside the parent's claim transaction.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { failResearchJob, getResearchJob, RESEARCH_JOB_DEFAULTS, type ResearchJob, type ResearchJobStatus } from './research-jobs.js';

export type ResearchExecutionMode = 'process' | 'inline';

/**
 * Inline is only honest when the database cannot be shared with a child.
 *
 * `:memory:` is per-connection, so a child would see an empty database and silently do nothing.
 * That is the test case, not the deployment case, and it is why the fallback is explicit rather
 * than silent: the runner reports which mode it used.
 */
export function resolveResearchExecutionMode(input: { explicit?: string; dbPath?: string } = {}): ResearchExecutionMode {
  const explicit = input.explicit ?? process.env['WORA_OS_RESEARCH_EXECUTION'];
  if (explicit === 'inline' || explicit === 'process') return explicit;
  const dbPath = input.dbPath ?? process.env['WORA_OS_DB'];
  if (!dbPath || dbPath === ':memory:') return 'inline';
  return 'process';
}

/**
 * Flags the child can safely inherit: the loaders that let it read TypeScript, and nothing else.
 *
 * `process.execArgv` is inherited wholesale in spirit, but under a test runner it also contains
 * `--test`-family flags, and passing those on would make the child try to run as a test file
 * instead of doing the job it was spawned for.
 */
export function childExecArgv(argv: string[] = process.execArgv): string[] {
  const kept: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]!;
    if (flag === '--test' || flag.startsWith('--test-') || flag === '--watch' || flag.startsWith('--experimental-test')) continue;
    if (flag === '--require' || flag === '--import' || flag === '--loader' || flag === '--experimental-loader') {
      const value = argv[index + 1];
      if (value && !value.startsWith('-')) { kept.push(flag, value); index++; }
      continue;
    }
    if (flag.startsWith('--require=') || flag.startsWith('--import=') || flag.startsWith('--loader=')) { kept.push(flag); continue; }
  }
  return kept;
}

/** Find the child entry in both layouts: bundled `dist/` and source `src/`. */
export function resolveResearchChildEntry(): string | null {
  const override = process.env['WORA_OS_RESEARCH_CHILD_ENTRY'];
  if (override && existsSync(override)) return override;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, 'research-job-child.mjs'),          // bundled: dist/index.mjs -> dist/research-job-child.mjs
    join(here, '..', 'scripts', 'research-job-child.ts'), // source: src/os -> src/scripts
    join(here, '..', '..', 'dist', 'research-job-child.mjs'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export interface IsolatedRunResult {
  status: ResearchJobStatus;
  usedProcess: boolean;
  exitCode: number | null;
  durationMs: number;
  note: string;
}

/**
 * Run one already-claimed job in a child process and report what the row says afterwards.
 *
 * A child that exits without finishing the job is a crash, not a result: the parent records the
 * failure with the attempt number it claimed under, so the job is retried with a backoff instead
 * of waiting out the full lease. If another runner has since re-claimed the job, that write is
 * fenced out and the row keeps its new owner.
 */
export async function runResearchJobInChild(job: ResearchJob, input: {
  actor?: string; timeoutMs?: number; entry?: string | null; signal?: AbortSignal;
} = {}): Promise<IsolatedRunResult> {
  const entry = input.entry ?? resolveResearchChildEntry();
  const started = Date.now();
  if (!entry) {
    return { status: job.status, usedProcess: false, exitCode: null, durationMs: 0, note: 'no child entry available' };
  }
  if (input.signal?.aborted) {
    // stopping before the work starts must not strand the job: put it back with its attempts
    const status = failResearchJob({
      workspaceId: job.workspaceId, jobId: job.id, owner: job.leaseOwner ?? 'research-child',
      attempts: job.attempts, error: 'research job not started: runner was stopping', retry: true,
    }) ?? 'failed';
    return { status, usedProcess: false, exitCode: null, durationMs: 0, note: 'aborted before start' };
  }
  const timeoutMs = input.timeoutMs ?? RESEARCH_JOB_DEFAULTS.leaseMs;
  const args = [
    entry,
    '--workspace', job.workspaceId,
    '--job', job.id,
    '--attempts', String(job.attempts),
    '--owner', job.leaseOwner ?? `research-child-${process.pid}`,
    '--actor', input.actor ?? 'research-worker',
  ];

  const child = spawn(process.execPath, [...childExecArgv(), ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    // A second writer must identify as a worker: the API's advisory singleton lease exists to
    // keep two *API* replicas apart, and a worker is a supported second write client (`db.ts`).
    env: { ...process.env, WORA_OS_ROLE: 'worker' },
    detached: false,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 8_000) stderr += chunk.toString('utf8'); });

  let timedOut = false;
  // A shutdown must not wait for an experiment. Killing the child leaves the row `running` and the
  // explicit failure below puts it back in the queue, so nothing is lost and nothing blocks exit.
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  };
  input.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }, timeoutMs);
  timer.unref?.();

  const exitCode = await new Promise<number | null>((resolve) => {
    // 'close' so the captured stdout is complete before the row is written.
    child.once('close', (code) => resolve(code));
    child.once('error', () => resolve(null));
  });
  clearTimeout(timer);
  input.signal?.removeEventListener('abort', onAbort);

  const durationMs = Date.now() - started;
  const row = getResearchJob(job.workspaceId, job.id);

  if (row && row.status !== 'running') {
    // the child finished the job (or a fenced write told it not to); the row is the answer
    return { status: row.status, usedProcess: true, exitCode, durationMs, note: timedOut ? 'child killed after recording the outcome' : 'recorded by child' };
  }

  const reason = aborted
    ? 'research child killed: runner stopped mid-job; job requeued for another attempt'
    : timedOut
      ? `research child exceeded ${timeoutMs}ms and was killed`
      : `research child exited (code ${exitCode}) without completing the job${stderr ? `: ${stderr.trim().slice(-400)}` : ''}`;
  const status = failResearchJob({
    workspaceId: job.workspaceId, jobId: job.id, owner: job.leaseOwner ?? 'research-child',
    attempts: job.attempts, error: reason, retry: true,
  }) ?? 'failed';
  return { status, usedProcess: true, exitCode, durationMs, note: reason };
}

/**
 * A runner for `drainResearchJobs`.
 *
 * Exported as a small closure so callers do not have to know whether the work is dispatched or
 * run here; the queue's own guarantees are identical either way.
 */
export function processResearchRunner(input: {
  actor?: string; timeoutMs?: number; signal?: AbortSignal;
  onRun?: (result: IsolatedRunResult) => void;
} = {}) {
  return async (job: ResearchJob): Promise<ResearchJobStatus> => {
    const result = await runResearchJobInChild(job, { actor: input.actor, timeoutMs: input.timeoutMs, signal: input.signal });
    input.onRun?.(result);
    return result.status;
  };
}
