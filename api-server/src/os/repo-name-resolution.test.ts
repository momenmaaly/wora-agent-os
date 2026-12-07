/**
 * A repository name the workspace can resolve itself is not a mission failure.
 *
 * The real model plan reproduced the defect and then asked code.repair to work
 * on "fixture-add-repo" in a workspace whose only repository is "fixture-add".
 * The mission failed on a name. When the workspace holds exactly one repository
 * and the requested one does not exist, the request is resolved to it; two
 * candidates means it is genuinely ambiguous and the error stands.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-repo-name-'));
const WS = path.join(TMP, 'ws');
const REPO = path.join(WS, 'window', 'fixture-add');
mkdirSync(REPO, { recursive: true });
Object.assign(process.env, {
  NODE_ENV: 'test', WORA_OS_DB: path.join(TMP, 'wora-os.db'), WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: 'window', WORA_WORKSPACE: WS, WORA_RESOURCE_MIN_FREE_DISK_MB: '0',
  WORA_CLOUD_PROVIDER: 'process', WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});
writeFileSync(path.join(REPO, 'package.json'), JSON.stringify({ name: 'fixture-add', type: 'module', private: true }, null, 2));
mkdirSync(path.join(REPO, 'src'), { recursive: true });
mkdirSync(path.join(REPO, 'test'), { recursive: true });
writeFileSync(path.join(REPO, 'src', 'add.mjs'), 'export function add(a, b) {\n  return a - b;\n}\n');
writeFileSync(path.join(REPO, 'test', 'add.test.mjs'),
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.mjs';\ntest('adds', () => { assert.equal(add(2, 3), 5); });\n");
execFileSync('git', ['init', '-q', '-b', 'fix/window'], { cwd: REPO });
execFileSync('git', ['add', '-A'], { cwd: REPO });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'fixture'], { cwd: REPO });

const patch = ['--- a/src/add.mjs', '+++ b/src/add.mjs', '@@ -1,3 +1,3 @@', ' export function add(a, b) {', '-  return a - b;', '+  return a + b;', ' }', ''].join('\n');

const plan = (repoPath: string) => [{
  title: 'Repair add()', objective: 'Make add(2,3) return 5.', specialization: 'software_engineer',
  tool: 'code.repair',
  toolInput: { repoPath, defect: 'add() subtracts instead of adding', patch, testPath: 'test/add.test.mjs' },
  dependsOn: [], acceptance: ['test/add.test.mjs passes after the patch'], detail: 'Bounded one-line diff.',
}];

test('a wrong repository name resolves to the only repository in the workspace', async () => {
  const { createMission, executeMission } = await import('./orchestrator.js');
  const { getOsDb } = await import('./db.js');
  const id = createMission({
    workspaceId: 'window', objective: 'Repair the defect in fixture-add/src/add.mjs.', actor: 'window',
    plan: plan('fixture-add-repo') as never,
    planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as never,
  });
  await executeMission(id, 'window');
  const task = getOsDb().prepare('SELECT status FROM os_tasks WHERE mission_id = ? AND order_index = 0').get(id) as { status: string };
  assert.equal(task.status, 'completed', 'the invented name resolved to the only repository');
  const mission = getOsDb().prepare('SELECT status, outcome_status FROM os_missions WHERE id = ?').get(id) as { status: string; outcome_status: string };
  assert.equal(mission.status, 'completed');
  assert.equal(mission.outcome_status, 'verified', 'and the repair still proves itself');
});

test('an ambiguous workspace keeps the original error', async () => {
  // A second repository makes the request genuinely ambiguous: nothing may be
  // guessed, so the failure has to stand.
  const other = path.join(WS, 'window', 'fixture-clamp');
  mkdirSync(path.join(other, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'fix/window'], { cwd: other });
  const { createMission, executeMission } = await import('./orchestrator.js');
  const { getOsDb } = await import('./db.js');
  const id = createMission({
    workspaceId: 'window', objective: 'Repair the defect in fixture-add/src/add.mjs.', actor: 'window',
    plan: plan('fixture-add-repo') as never,
    planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as never,
  });
  await executeMission(id, 'window');
  const task = getOsDb().prepare('SELECT status FROM os_tasks WHERE mission_id = ? AND order_index = 0').get(id) as { status: string };
  assert.equal(task.status, 'failed', 'two candidates means the request cannot be resolved');
  const run = getOsDb().prepare('SELECT issues FROM os_runs WHERE mission_id = ? ORDER BY started_at DESC LIMIT 1').get(id) as { issues: string };
  assert.match(run.issues, /not a directory|Invalid repository name/u, 'and the reason is the path it was given');
  const mission = getOsDb().prepare('SELECT outcome_status FROM os_missions WHERE id = ?').get(id) as { outcome_status: string };
  assert.notEqual(mission.outcome_status, 'verified', 'an unresolved name cannot read as a verified mission');
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
