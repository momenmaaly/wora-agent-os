/**
 * WORA OS — a real mission through the wired checkout path.
 *
 * Not a unit test of the helper: this creates a mission, gives its task
 * code.repair with a repo name instead of a path, executes the mission, and
 * checks that a checkout was acquired, the repair ran against it, and the
 * checkout was released afterwards.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-checkout-mission-'));
const REMOTE = path.join(TMP, 'remote');
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['WORA_GIT_TOKEN'] = 'test-token';
process.env['WORA_GIT_REMOTE_BASE'] = `file://${REMOTE}`;
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { getOsDb } = await import('./db.js');
const { createAgent } = await import('./registry.js');
const { listCheckouts, mirrorAvailable } = await import('./repo-checkout.js');

const WS = 'wora-checkout-mission';
const REPO = 'momenmaaly/wora-agent-os';

const PATCH = `--- a/math.js
+++ b/math.js
@@ -1 +1 @@
-module.exports.add = (a, b) => a - b;
+module.exports.add = (a, b) => a + b;
`;

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function seedRemote(): void {
  const source = path.join(TMP, 'source');
  mkdirSync(path.join(source, 'test'), { recursive: true });
  git(['init', '--quiet'], source);
  git(['config', 'user.email', 'test@example.com'], source);
  git(['config', 'user.name', 'Test'], source);
  writeFileSync(path.join(source, 'math.js'), 'module.exports.add = (a, b) => a - b;\n');
  writeFileSync(path.join(source, 'test', 'add.test.js'), `const test = require('node:test');
const assert = require('node:assert');
const { add } = require('../math.js');
test('adds', () => { assert.equal(add(2, 3), 5); });
`);
  git(['add', '.'], source);
  git(['commit', '--quiet', '-m', 'base'], source);
  mkdirSync(path.join(REMOTE, 'momenmaaly'), { recursive: true });
  execFileSync('git', ['clone', '--quiet', '--bare', source, path.join(REMOTE, `${REPO}.git`)]);
}

function seedMission(): string {
  createAgent({
    workspaceId: WS,
    name: 'Checkout Fixture Engineer',
    role: 'Runs code.repair against a checkout',
    specialization: 'software_engineer',
    tools: ['code.repair'],
    permissions: ['workspace:write', 'workspace:read'],
    actor: 'test',
  });
  // The plan is passed at creation: a repair objective whose plan cannot change source is
  // refused where a plan becomes a mission, and this fixture used to install its code.repair
  // task after the fact.
  const missionId = createMission({
    workspaceId: WS, objective: 'Repair the add() defect in the checkout', actor: 'test',
    plan: [{
      title: 'Repair add()', objective: 'Repair the add() defect in the checkout', specialization: 'software_engineer',
      tool: 'code.repair',
      toolInput: { repo: REPO, defect: 'add() subtracts instead of adding', patch: PATCH, testPath: 'test/add.test.js' },
      dependsOn: [], acceptance: ['The targeted test passes after the patch'], detail: 'checkout fixture',
    }] as never,
  });
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
  const taskId = `tsk-chk-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?, 'software_engineer', 'planned', NULL, '[]', ?, 'code.repair', ?, 'checkout fixture', ?, ?)`)
    .run(
      taskId, missionId, WS,
      'Repair add()', 'Repair the add() defect in the checkout',
      JSON.stringify(['The targeted test passes after the patch']),
      JSON.stringify({ repo: REPO, missionId, defect: 'add() subtracts instead of adding', patch: PATCH, testPath: 'test/add.test.js' }),
      ts, ts,
    );
  return missionId;
}

test('a mission that names a repo gets a checkout, repairs in it, and releases it', async () => {
  seedRemote();
  const missionId = seedMission();
  await executeMission(missionId, 'test');

  const detail = getMissionDetail(WS, missionId)!;
  const task = detail.tasks[0]!;
  assert.equal(task.status, 'completed', `task did not complete: ${String(task.detail).slice(0, 300)}`);

  assert.equal(mirrorAvailable(WS, REPO), true, 'the host mirror was created for the checkout');
  const checkouts = listCheckouts(WS);
  assert.equal(checkouts.length, 1, 'exactly one checkout was recorded');
  assert.equal(checkouts[0]!.kind, 'primary');
  assert.equal(checkouts[0]!.status, 'idle', 'the checkout was released, not left busy');
  assert.equal(checkouts[0]!.missionId, '', 'the lease was handed back');

  const run = getOsDb().prepare('SELECT evidence FROM os_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT 1').get(task.id) as { evidence: string } | undefined;
  assert.ok(run, 'the task recorded a run');
  assert.match(run!.evidence, /repair|rep_/u, 'the run evidence names the repair');
});
