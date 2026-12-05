import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const temp = mkdtempSync(join(tmpdir(), 'wora-research-durability-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_OS_DB'] = join(temp, 'research.sqlite');
const { getOsDb, resetOsDbForTests } = await import('./db.js');
const { enqueueResearchJob, claimResearchJob, getResearchJob } = await import('./research-jobs.js');
const { runResearchJobInChild, childExecArgv } = await import('./research-executor.js');
const si = await import('./self-improvement.js');
const workspace = (tag: string) => `durability-${tag}-${randomUUID()}`;
const fixtureChild = fileURLToPath(new URL('../scripts/research-job-durability-child.ts', import.meta.url));
const crashChild = fileURLToPath(new URL('../scripts/research-job-durability-crash.ts', import.meta.url));
const inspectorChild = fileURLToPath(new URL('../scripts/research-job-durability-inspect.ts', import.meta.url));

function subprocess(entry: string, args: string[]) {
  const child = spawnSync(process.execPath, [...childExecArgv(), entry, ...args], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, WORA_OS_ROLE: 'worker' }, encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 0, `child failed (${child.status}): ${child.stderr}`);
  return JSON.parse(child.stdout.trim()) as Record<string, any>;
}
const args = (workspaceId: string, jobId: string, recover = false) => ['--workspace', workspaceId, '--job', jobId, ...(recover ? ['--recover', 'true'] : [])];
const candidateSource = [{ title: 'Durability fixture', url: 'https://example.org/research-durability', claim: 'A local integration fixture exercises persistent job state without running the scientific evaluator.' }];

after(() => {
  try { resetOsDbForTests(); } catch { /* best effort after child processes have exited */ }
  rmSync(temp, { recursive: true, force: true });
});

test('SQLite-backed process durability: both candidate types complete and failed leases exhaust bounded retries', async () => {
  const candidateTypes = [
    { kind: 'representation', evaluator: 'causal-representation-architecture' as const, seed: () => si.seedCausalRepresentationResearch(workspace('rep-success'), 'durability-test') },
    { kind: 'lag-order', evaluator: 'causal-lag-order-architecture' as const, seed: () => si.seedCausalLagOrderResearch(workspace('lag-success'), 'durability-test') },
  ];

  for (const item of candidateTypes) {
    const registered = item.seed();
    assert.ok(registered, `${item.kind} candidate registered`);
    assert.equal(registered.evaluator, item.evaluator);
    const enqueued = enqueueResearchJob({
      workspaceId: registered.workspaceId, candidateKey: registered.key, candidateId: registered.id,
      evaluator: registered.evaluator, payload: { durabilityFixture: true },
    });
    assert.equal(enqueued.created, true);
    assert.equal(enqueued.job?.status, 'queued');
    const claimed = claimResearchJob({ workspaceId: registered.workspaceId, owner: `parent-${item.kind}`, leaseMs: 30_000 });
    assert.ok(claimed);
    assert.equal(claimed.id, enqueued.job!.id);

    // This is a real child process and shared file-backed SQLite DB. The test-only evaluator
    // persists acceptance/evidence via executeResearchJob, but deliberately never runs Mission 6/7.
    const execution = await runResearchJobInChild(claimed, { entry: fixtureChild, actor: 'durability-test', timeoutMs: 30_000 });
    assert.equal(execution.usedProcess, true);
    assert.equal(execution.status, 'completed');

    // A second, fresh process opens SQLite, runs recovery, and validates job + candidate evidence.
    const persisted = subprocess(inspectorChild, args(registered.workspaceId, claimed.id, true));
    assert.deepEqual(persisted.recovery, { requeued: 0, failed: 0 });
    assert.equal(persisted.job.status, 'completed');
    assert.equal(persisted.job.attempts, 1);
    assert.equal(persisted.job.result.verification, 'passed');
    assert.equal(persisted.job.result.candidateStatus, 'accepted');
    assert.equal(persisted.candidate.status, 'accepted');
    assert.equal(persisted.candidate.evaluator, item.evaluator);
    assert.equal(persisted.candidate.result.evidence.durability.kind, item.kind);
    assert.equal(persisted.candidate.result.evidence.durability.candidateId, registered.id);
    assert.equal(persisted.candidate.result.verification.status, 'passed');
    assert.match(persisted.candidate.result.evidence.durability.proofToken, new RegExp(claimed.id));
    assert.match(persisted.candidate.result.limitations[0], /Test-only durable execution fixture/);
  }

  for (const item of candidateTypes) {
    const workspaceId = workspace(`${item.kind}-failure`);
    const failedCandidate = si.registerSelfImprovementCandidate(workspaceId, {
      key: `durability.${item.kind}.failure`, question: `Does ${item.kind} failure recover across process exits?`,
      hypothesis: 'A dead process leaves a bounded retryable job whose error and attempt count remain durable.',
      evaluator: item.evaluator, sources: candidateSource, priority: 10,
    }, 'durability-test');
    const created = enqueueResearchJob({ workspaceId, candidateKey: failedCandidate.key, candidateId: failedCandidate.id, evaluator: failedCandidate.evaluator, maxAttempts: 2 });
    assert.equal(created.created, true);

    for (const expectedAttempt of [1, 2]) {
      // Child claims the job and then exits abruptly without completing or recording a failure.
      subprocess(crashChild, args(workspaceId, created.job!.id));
      const stillRunning = getResearchJob(workspaceId, created.job!.id)!;
      assert.equal(stillRunning.status, 'running');
      assert.equal(stillRunning.attempts, expectedAttempt);

      // Fresh recovery process detects the expired SQLite lease. The second crash exhausts retries.
      const recovered = subprocess(inspectorChild, args(workspaceId, created.job!.id, true));
      assert.equal(recovered.job.attempts, expectedAttempt);
      if (expectedAttempt === 1) {
        assert.deepEqual(recovered.recovery, { requeued: 1, failed: 0 });
        assert.equal(recovered.job.status, 'queued');
        assert.match(recovered.job.error, /lease expired; requeued/);
      } else {
        assert.deepEqual(recovered.recovery, { requeued: 0, failed: 1 });
        assert.equal(recovered.job.status, 'failed');
        assert.equal(recovered.job.error, 'lease expired with no attempts left');
        assert.equal(recovered.job.result, null);
        assert.equal(recovered.candidate.id, failedCandidate.id);
        assert.equal(recovered.candidate.status, 'pending');
        assert.equal(recovered.candidate.result, null);
      }
    }
  }

  assert.equal((getOsDb().prepare('PRAGMA journal_mode').get() as { journal_mode?: string }).journal_mode, 'wal');
});
