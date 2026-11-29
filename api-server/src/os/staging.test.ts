import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-staging-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

test('a verified candidate reaches staging and a failed canary rolls back automatically', async () => {
  const { getOsDb, nowIso } = await import('./db.js');
  const { workspacePath } = await import('./workspace.js');
  const { promoteToStaging, rollbackStaging, listStagingPromotions } = await import('./staging.js');
  const WS = 'staging-test';
  const candidate = path.join(workspacePath(WS), 'candidate-repo');
  mkdirSync(candidate, { recursive: true });
  writeFileSync(path.join(candidate, 'CHANGED.txt'), 'verified candidate\n');
  const candidateJson = JSON.stringify({
    diff: '--- a/CHANGED.txt\n+++ b/CHANGED.txt\n', changedFiles: ['CHANGED.txt'], checks: [], candidatePath: 'candidate-repo', branch: 'wora/improvement-test',
    benchmark: { comparison: { spec: { script: 'bench.mjs', metric: 'metric', direction: 'increase', minDelta: 1 }, baseline: 1, candidate: 2, delta: 1, passed: true, evidence: 'baseline=1, candidate=2' } },
  });
  getOsDb().prepare(`INSERT INTO os_improvement_cycles (id, workspace_id, objective, hypothesis, status, branch, pr_url, baseline, candidate, evidence, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'verified-candidate', ?, NULL, '{}', ?, '{}', ?, ?)`)
    .run('imp_staging_test', WS, 'Test staging', 'A verified candidate is staged', 'wora/improvement-test', candidateJson, nowIso(), nowIso());

  const promoted = promoteToStaging({ workspaceId: WS, cycleId: 'imp_staging_test', actor: 'test' });
  assert.equal(promoted.status, 'promoted_staging');
  assert.ok(promoted.canaryChecks.every((check) => check.status === 'passed'));
  assert.ok(existsSync(path.join(workspacePath(WS), promoted.stagingPath, 'CHANGED.txt')));

  const rolled = rollbackStaging(WS, promoted.id, 'test', 'operator rollback proof');
  assert.equal(rolled.status, 'rolled_back');
  assert.equal(rolled.rollbackReason, 'operator rollback proof');
  assert.equal(existsSync(path.join(workspacePath(WS), promoted.stagingPath)), false);

  const failed = promoteToStaging({ workspaceId: WS, cycleId: 'imp_staging_test', actor: 'test', canary: () => ({ ok: false, checks: [{ id: 'health', status: 'failed', evidence: 'HTTP 503' }], reason: 'health probe failed' }) });
  assert.equal(failed.status, 'rolled_back');
  assert.match(failed.rollbackReason, /health probe/u);
  assert.equal(existsSync(path.join(workspacePath(WS), failed.stagingPath)), false);
  assert.equal(listStagingPromotions(WS).length, 2);
  rmSync(TMP, { recursive: true, force: true });
});
