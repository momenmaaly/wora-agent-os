/**
 * A repair mission starts by reproducing the defect, and a reproduced defect
 * exits non-zero. The executor read every non-zero exit as a task failure, so
 * the first task of every repair mission was unpassable and everything behind
 * it blocked. These tests pin the fix: a declared expected failure passes, an
 * undeclared one still fails, and a declaration that does not match the run
 * fails with the difference named.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-expected-failure-'));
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
// The fixture prints its own marker: asserting on the reporter's wording tied
// this test to whichever node the runner used, and node 24 prints a cross where
// node 22 prints "not ok".
const MARKER = 'EXPECTED-FAILURE-MATH';
writeFileSync(path.join(REPO, 'test', 'math.test.mjs'),
  `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.mjs';\ntest('add', () => {\n  console.log('${MARKER}');\n  assert.equal(add(2, 3), 5);\n});\n`);
execFileSync('git', ['init', '-q', '-b', 'fix/math-add'], { cwd: REPO });
execFileSync('git', ['add', '-A'], { cwd: REPO });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'fixture'], { cwd: REPO });

const patch = ['--- a/src/math.mjs', '+++ b/src/math.mjs', '@@ -1,3 +1,3 @@', ' export function add(a, b) {', '-  return a - b;', '+  return a + b;', ' }', ''].join('\n');
const COMMAND = 'node --test test/math.test.mjs';

test('a declaration is read from the input and rejects malformed values', async () => {
  const { readExpectedFailure } = await import('./expected-failure.js');
  assert.deepEqual(readExpectedFailure({ expect: { exitCode: 1, outputIncludes: 'not ok' } }), { exitCode: 1, outputIncludes: 'not ok' });
  assert.deepEqual(readExpectedFailure({ expect: { exitCode: 1 } }), { exitCode: 1 });
  assert.equal(readExpectedFailure({}), null, 'no declaration means a non-zero exit is still a failure');
  assert.equal(readExpectedFailure({ expect: { exitCode: -1 } }), null);
  assert.equal(readExpectedFailure({ expect: { exitCode: '1' } }), null);
  assert.equal(readExpectedFailure({ expect: { exitCode: 1, outputIncludes: '' } }), null);
});

test('a run is judged against its declaration, not just its exit code', async () => {
  const { assessExpectedFailure } = await import('./expected-failure.js');
  const failing = { exitCode: 1, stdout: 'not ok 1 - add\n', stderr: '' };
  assert.equal(assessExpectedFailure({ exitCode: 1, outputIncludes: 'not ok' }, failing).passed, true);
  assert.equal(assessExpectedFailure({ exitCode: 0 }, failing).passed, false, 'the wrong exit code fails');
  assert.equal(assessExpectedFailure({ exitCode: 1, outputIncludes: 'add() returns 5' }, failing).passed, false, 'a missing assertion fails');
  assert.equal(assessExpectedFailure({ exitCode: 1 }, { exitCode: null }).passed, false, 'a run with no exit code cannot satisfy a declaration');
});

test('a mission can reproduce a defect, and a declaration that does not match still fails', async () => {
  const { createMission, executeMission } = await import('./orchestrator.js');
  const { getOsDb } = await import('./db.js');

  const reproduce = (expect: Record<string, unknown>) => ({
    title: 'Reproduce the add() defect', objective: 'Run the failing test and record the failure.',
    specialization: 'software_engineer', tool: 'cloud.exec',
    toolInput: { command: COMMAND, cwd: 'fixture', expect },
    dependsOn: [], acceptance: ['test/math.test.mjs fails before the patch'], detail: 'Expected failure.',
  });

  const good = createMission({
    workspaceId: 'window', objective: 'Reproduce then repair the add() defect.', actor: 'window',
    plan: [reproduce({ exitCode: 1, outputIncludes: MARKER })] as never,
    planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as never,
  });
  await executeMission(good, 'window');
  const goodTask = getOsDb().prepare("SELECT status FROM os_tasks WHERE mission_id = ? AND order_index = 0").get(good) as { status: string };
  assert.equal(goodTask.status, 'completed', 'a declared expected failure completes the task');

  const bad = createMission({
    workspaceId: 'window', objective: 'Reproduce the add() defect with the wrong expectation.', actor: 'window',
    plan: [reproduce({ exitCode: 0 })] as never,
    planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as never,
  });
  await executeMission(bad, 'window');
  const badTask = getOsDb().prepare("SELECT status FROM os_tasks WHERE mission_id = ? AND order_index = 0").get(bad) as { status: string };
  assert.equal(badTask.status, 'failed', 'an expectation the run does not meet is still a failure');
  const verification = getOsDb().prepare("SELECT failure_reason FROM os_verifications WHERE mission_id = ? ORDER BY created_at DESC LIMIT 1").get(bad) as { failure_reason: string | null };
  assert.match(String(verification.failure_reason), /Expected exit code 0 but the command exited 1/u, 'and the reason names the difference');

  // The same plan, once the repair lands behind the reproduce step, must run
  // the whole way: this is the mission shape every repair takes.
  const whole = createMission({
    workspaceId: 'window', objective: 'Reproduce then repair the add() defect.', actor: 'window',
    plan: [reproduce({ exitCode: 1, outputIncludes: MARKER }), {
      title: 'Repair add()', objective: 'Make add(2,3) return 5.', specialization: 'software_engineer',
      tool: 'code.repair', toolInput: { repoPath: 'fixture', defect: 'add() subtracts instead of adding', patch, testPath: 'test/math.test.mjs' },
      dependsOn: [0], acceptance: ['test/math.test.mjs passes after the patch'], detail: 'Bounded one-line diff.',
    }] as never,
    planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as never,
  });
  await executeMission(whole, 'window');
  const rows = getOsDb().prepare("SELECT status FROM os_tasks WHERE mission_id = ? ORDER BY order_index").all(whole) as Array<{ status: string }>;
  assert.deepEqual(rows.map((row) => row.status), ['completed', 'completed'], 'reproduce and repair both complete');
  const mission = getOsDb().prepare('SELECT status, outcome_status FROM os_missions WHERE id = ?').get(whole) as { status: string; outcome_status: string };
  assert.equal(mission.status, 'completed', 'the mission completed');
  assert.equal(mission.outcome_status, 'verified', 'and reads verified, because the repair proof is present');
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
