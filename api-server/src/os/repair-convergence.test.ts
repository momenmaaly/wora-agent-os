/**
 * A repository repair has to be able to reach `verified`.
 *
 * Two things stood in the way and both are asserted here, because either one
 * failing silently turns every repair mission into a permanent zero:
 *   - software_engineer must be granted code.repair, or the plan is rejected
 *     before it runs;
 *   - a repair leaves its evidence in the diff (the source is untouched by
 *     design), so the mission needs that diff recorded as a non-report artifact
 *     or convergence reports "no runnable artifact" forever.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-conv-'));
const WS = path.join(TMP, 'ws');
const REPO = path.join(WS, 'window', 'fixture');
mkdirSync(REPO, { recursive: true });
Object.assign(process.env, {
  NODE_ENV: 'test', WORA_OS_DB: path.join(TMP, 'wora-os.db'), WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: 'window', WORA_WORKSPACE: WS, WORA_RESOURCE_MIN_FREE_DISK_MB: '0',
  WORA_CLOUD_PROVIDER: 'process', WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});
writeFileSync(path.join(REPO, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module', private: true }, null, 2));
mkdirSync(path.join(REPO, 'src'), { recursive: true });
mkdirSync(path.join(REPO, 'test'), { recursive: true });
writeFileSync(path.join(REPO, 'src', 'math.mjs'), 'export function add(a, b) {\n  return a - b;\n}\n');
writeFileSync(path.join(REPO, 'test', 'math.test.mjs'),
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.mjs';\ntest('add', () => { assert.equal(add(2, 3), 5); });\n");
execFileSync('git', ['init', '-q', '-b', 'fix/math-add'], { cwd: REPO });
execFileSync('git', ['add', '-A'], { cwd: REPO });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'fixture'], { cwd: REPO });

const patch = ['--- a/src/math.mjs', '+++ b/src/math.mjs', '@@ -1,3 +1,3 @@', ' export function add(a, b) {', '-  return a - b;', '+  return a + b;', ' }', ''].join('\n');

test('software_engineer is granted code.repair', async () => {
  const { SPECIALIZATIONS } = await import('./specializations.js');
  const engineer = SPECIALIZATIONS.find((spec) => spec.id === 'software_engineer');
  assert.ok(engineer, 'software_engineer specialization exists');
  assert.ok(engineer.tools.includes('code.repair'), 'software_engineer can run code.repair');
  assert.ok(engineer.permissions.includes('workspace:write'), 'software_engineer holds the permission code.repair needs');
});

test('a repair mission records its diff as an artifact and reads verified', async () => {
  const { createMission, executeMission } = await import('./orchestrator.js');
  const { assessConvergence } = await import('./convergence.js');
  const { getOsDb } = await import('./db.js');
  const missionId = createMission({
    workspaceId: 'window',
    objective: 'Repair the defect in fixture/src/math.mjs: add(2,3) returns -1. The failing test is test/math.test.mjs.',
    actor: 'window',
    plan: [{
      title: 'Repair add()', objective: 'Make add(2,3) return 5.', specialization: 'software_engineer',
      tool: 'code.repair', toolInput: { repoPath: 'fixture', defect: 'add() subtracts instead of adding', patch, testPath: 'test/math.test.mjs' },
      dependsOn: [], acceptance: ['test/math.test.mjs passes after the patch'], detail: 'Bounded one-line diff.',
    }] as never,
    planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as never,
  });
  await executeMission(missionId, 'window');

  const mission = getOsDb().prepare('SELECT status, outcome_status FROM os_missions WHERE id = ?').get(missionId) as { status: string; outcome_status: string };
  assert.equal(mission.status, 'completed', 'the mission completed');
  assert.equal(mission.outcome_status, 'verified', 'a repaired defect with a reproduced failure reads verified');

  const artifacts = getOsDb().prepare('SELECT kind FROM os_artifacts WHERE mission_id = ?').all(missionId) as Array<{ kind: string }>;
  assert.ok(artifacts.some((row) => row.kind === 'patch'), 'the repaired diff is recorded as a non-report artifact');

  const assessment = assessConvergence('window', missionId);
  const proof = assessment.proof;
  assert.ok(proof, 'the repair proof is present');
  assert.ok('before' in proof && proof.before === 'failed', 'the check failed before the patch');
  assert.ok('after' in proof && proof.after === 'passed', 'and passed after it');

  // Remove the diff artifact and the same mission must stop counting: that is the
  // assertion that would fail if the artifact row were dropped again.
  getOsDb().prepare("DELETE FROM os_artifacts WHERE mission_id = ? AND kind = 'patch'").run(missionId);
  const without = assessConvergence('window', missionId);
  assert.equal(without.converged, false, 'without the diff artifact the mission has not converged');
  assert.ok(without.reasons.some((reason) => reason.includes('no runnable artifact')), 'and the reason names the missing artifact');
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
