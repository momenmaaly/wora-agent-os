import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Isolation has to be measured, not assumed.
 *
 * These tests run the *real* operational worker next to a *real* research evaluation and record
 * what the process could do meanwhile. The evaluation is the causal-feedback benchmark: genuine
 * CPU-bound work of roughly ten seconds, not a synthetic sleep, so the numbers mean something.
 *
 * A file-backed database is required, because a child process cannot share `:memory:` — the same
 * reason the executor falls back to inline mode for it.
 */

const dir = mkdtempSync(join(tmpdir(), 'wora-isolation-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = join(dir, 'os.db');
process.env['WORA_OS_WORKER_INTERVAL_MS'] = '100';

const { registerMasterMission } = await import('./mission-runtime.js');
const { FB_OBJECTIVE_TITLE } = await import('./causal-feedback-lab.js');
const si = await import('./self-improvement.js');
const { startWorker } = await import('./worker.js');
const rj = await import('./research-jobs.js');
const { childExecArgv, resolveResearchChildEntry, resolveResearchExecutionMode } = await import('./research-executor.js');
const { getOsDb } = await import('./db.js');

let seq = 0;
const workspace = (label: string): string => `iso-${label}-${++seq}-${process.pid}`;

function seed(workspaceId: string): string {
  registerMasterMission(workspaceId, {
    key: `iso-master-${workspaceId}`, title: 'Isolation fixture', status: 'active',
    objective: 'Measure whether a research evaluation can block the operational process.',
    objectives: [{ title: FB_OBJECTIVE_TITLE, description: 'Causal reasoning under feedback.', priority: 200 }],
  }, 'test');
  const candidate = si.seedCausalFeedbackResearch(workspaceId, 'test')!;
  return candidate.key;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Longest gap between successive 10 ms timer ticks: how long the event loop was unavailable. */
function gapProbe() {
  let last = Date.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 10);
  timer.unref?.();
  return {
    reset: () => { worst = 0; last = Date.now(); },
    /** let timers catch up first: a promise continuation beats a starved timer */
    value: async () => { await sleep(120); return worst; },
    stop: () => clearInterval(timer),
  };
}

const health = (workspaceId: string) => {
  const row = getOsDb().prepare('SELECT last_heartbeat_at, cycles FROM os_continuous_tests WHERE workspace_id = ?')
    .get(workspaceId) as { last_heartbeat_at?: string; cycles?: number } | undefined;
  return {
    heartbeatAgeMs: row?.last_heartbeat_at ? Date.now() - Date.parse(row.last_heartbeat_at) : null,
    cycles: row?.cycles ?? null,
  };
};

const candidateStatus = (workspaceId: string, key: string) =>
  si.listSelfImprovementCandidates(workspaceId).find((entry) => entry.key === key)?.status ?? null;

test('the child entry and the mode default are what the deployment path relies on', () => {
  assert.equal(resolveResearchExecutionMode({ explicit: 'inline' }), 'inline');
  assert.equal(resolveResearchExecutionMode({ explicit: 'process' }), 'process');
  // a memory database cannot be shared with a child, so inline is the only honest answer
  assert.equal(resolveResearchExecutionMode({ dbPath: ':memory:' }), 'inline');
  assert.equal(resolveResearchExecutionMode({ dbPath: '/tmp/x.db' }), 'process');
  assert.ok(resolveResearchChildEntry(), 'the child entry must resolve in this checkout');
  // the test runner's flags must not be passed on, or the child would run as a test file
  assert.deepEqual(childExecArgv(['--test', '--require', 'x.cjs', '--test-reporter=tap']), ['--require', 'x.cjs']);
});

test('a research evaluation does not take the operational thread', async () => {
  const workspaceId = workspace('process-mode');
  seed(workspaceId);
  const probe = gapProbe();
  const worker = startWorker({ workspaceId, intervalMs: 100, actor: 'os-worker' });
  await sleep(2_000);
  const before = health(workspaceId);
  // the worker seeds every lab, and the tick takes the highest-priority candidate; whatever runs
  // is the right thing to measure, so the assertions follow the job rather than the fixture
  const tick = await si.selfImprovementTick({ workspaceId, actor: 'test' });
  const ranKey = tick.candidateKey!;

  probe.reset();
  const started = Date.now();
  const drained = await si.drainSelfImprovementJobs({ workspaceId, actor: 'test', owner: 'iso', maxJobs: 1, budgetMs: 300_000, mode: 'process' });
  const burnMs = Date.now() - started;
  const gap = await probe.value();
  const after = health(workspaceId);
  probe.stop();
  worker.stop();
  await worker.done;

  assert.equal(drained.ran, 1);
  assert.equal(drained.completed, 1, JSON.stringify(drained));
  assert.ok(['accepted', 'rejected'].includes(candidateStatus(workspaceId, ranKey) ?? ''), 'the real evaluator produced a verdict');
  assert.ok(burnMs > 2_000, `the evaluation has to be expensive enough to prove anything: ${burnMs}ms`);

  // the load-bearing assertion: the loop stayed available for essentially the whole evaluation
  assert.ok(gap < 1_000, `event loop was blocked for ${gap}ms out of a ${burnMs}ms evaluation`);
  const cycles = (after.cycles ?? 0) - (before.cycles ?? 0);
  assert.ok(cycles >= 3, `the operational worker advanced only ${cycles} cycles during ${burnMs}ms`);
  assert.ok((after.heartbeatAgeMs ?? 1e9) < 2_000, `heartbeat went stale for ${after.heartbeatAgeMs}ms`);
});

test('running the same evaluation inline does block, which is why the default is a process', async () => {
  const workspaceId = workspace('inline-mode');
  seed(workspaceId);
  const probe = gapProbe();
  const worker = startWorker({ workspaceId, intervalMs: 100, actor: 'os-worker' });
  await sleep(2_000);
  const before = health(workspaceId);

  probe.reset();
  const started = Date.now();
  const drained = await si.drainSelfImprovementJobs({ workspaceId, actor: 'test', owner: 'iso-inline', maxJobs: 1, budgetMs: 300_000, mode: 'inline' });
  const burnMs = Date.now() - started;
  const gap = await probe.value();
  const after = health(workspaceId);
  probe.stop();
  worker.stop();
  await worker.done;

  assert.equal(drained.completed, 1);
  // this is the defect, recorded so nobody reintroduces it as an optimisation
  assert.ok(gap > burnMs * 0.5, `expected the loop to be blocked; gap ${gap}ms of ${burnMs}ms`);
  const cycles = (after.cycles ?? 0) - (before.cycles ?? 0);
  assert.ok(cycles < 3, `expected the worker to stall; it managed ${cycles} cycles`);
});

test('dispatching changes where the work runs, not what the work concludes', async () => {
  // no worker here, so the same candidate is chosen both times and the verdicts are comparable
  const verdicts: Array<string | null> = [];
  for (const mode of ['inline', 'process'] as const) {
    const workspaceId = workspace(`equivalence-${mode}`);
    const key = seed(workspaceId);
    await si.selfImprovementTick({ workspaceId, actor: 'test' });
    const drained = await si.drainSelfImprovementJobs({ workspaceId, actor: 'test', owner: `eq-${mode}`, maxJobs: 1, budgetMs: 300_000, mode });
    assert.equal(drained.completed, 1, `${mode}: ${JSON.stringify(drained)}`);
    verdicts.push(candidateStatus(workspaceId, key));
  }
  assert.equal(verdicts[0], verdicts[1], 'the isolated run must reach the same conclusion as the inline one');
  assert.equal(verdicts[0], 'accepted', 'and it is the verdict the lab reports for this evaluation');
});

test('aborting a dispatched job kills the child and returns the job to the queue', async () => {
  const workspaceId = workspace('abort');
  seed(workspaceId);
  const tick = await si.selfImprovementTick({ workspaceId, actor: 'test' });
  const job = rj.claimResearchJob({ workspaceId, owner: 'iso-abort' })!;
  assert.equal(job.id, tick.jobId);

  const { runResearchJobInChild } = await import('./research-executor.js');
  const controller = new AbortController();
  const started = Date.now();
  const pending = runResearchJobInChild(job, { actor: 'test', signal: controller.signal });
  await sleep(400); // let the child get into the evaluation
  controller.abort();
  const result = await pending;
  const elapsed = Date.now() - started;

  assert.equal(result.status, 'queued', 'an aborted job is retried, not lost');
  assert.ok(elapsed < 5_000, `abort took ${elapsed}ms; shutdown must not wait for the evaluation`);
  const row = rj.getResearchJob(workspaceId, job.id)!;
  assert.equal(row.status, 'queued');
  assert.match(row.error, /stopped mid-job|not started/);
  assert.equal(row.attempts, 1, 'the attempt is kept, so the retry is bounded');
});

test('a child that dies without finishing leaves a retryable job, not a lost one', async () => {
  const workspaceId = workspace('crash');
  seed(workspaceId);
  await si.selfImprovementTick({ workspaceId, actor: 'test' });
  const job = rj.claimResearchJob({ workspaceId, owner: 'iso-crash' })!;

  // a stub that exits immediately without touching the job, which is what a crash looks like
  const stub = join(dir, 'dying-child.mjs');
  writeFileSync(stub, 'process.exit(3);\n');
  const { runResearchJobInChild } = await import('./research-executor.js');
  const result = await runResearchJobInChild(job, { actor: 'test', entry: stub });
  assert.equal(result.status, 'queued', 'the parent records the failure and keeps the job');
  const row = rj.getResearchJob(workspaceId, job.id)!;
  assert.equal(row.attempts, 1);
  assert.match(row.error, /exited \(code 3\)/);
});

test.after(() => {
  try { getOsDb().close?.(); } catch { /* already closed */ }
  rmSync(dir, { recursive: true, force: true });
});
