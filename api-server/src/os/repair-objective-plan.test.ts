/**
 * A path is not an instruction, and a repair objective is refused unless its plan can
 * change source.
 *
 * Block 30 ran ten missions and none of them could repair anything: every health-filed
 * objective names the repository copy "repo/wora-agent-os", the deterministic planner's
 * agent-creation branch matched the word "agent" inside that path (and a stray "to" later
 * in the sentence), and so ten repair items were planned as "create a persistent agent".
 * These tests hold both halves of the fix: the reading, and the refusal.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-objective-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { buildPlan, createMission, asksToCreateAgent } = await import('./orchestrator.js');
const { objectiveFor } = await import('./health-findings.js');
const { seedQueueItem, drainQueue } = await import('./queue-block.js');
const { resetOsDbForTests, getOsDb } = await import('./db.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

/** The five files block 30 filed against, as the producer writes them. */
const FILED = [
  'src/os/degraded-plan.test.ts',
  'src/os/mission-runtime.test.ts',
  'src/os/phase7_1.test.ts',
  'src/os/process-recovery.test.ts',
  'src/os/queue-block.test.ts',
].map((file) => objectiveFor({ kind: 'test-assertion', file, fingerprint: 'deadbeefdeadbeef' }, 'repo/wora-agent-os'));

test('a repository path in an objective is not a request to create an agent', () => {
  for (const objective of FILED) {
    assert.equal(asksToCreateAgent(objective), false, `read as an agent request: ${objective.slice(0, 120)}`);
    const plan = buildPlan(objective, undefined, 'wora-preview', 'mission-runtime');
    assert.ok(
      !plan.some((task) => task.tool === 'agents.create'),
      `planned an agent for a repair objective: ${JSON.stringify(plan.map((task) => task.tool))}`,
    );
  }
});

test('an objective that does ask for an agent still gets one', () => {
  assert.equal(asksToCreateAgent('Create a persistent agent that triages support tickets.'), true);
  assert.equal(asksToCreateAgent('Add an agent named Sam to the registry.'), true);
  assert.equal(asksToCreateAgent('Set up an agent that watches the deploy log.'), true);
  const plan = buildPlan('Create a persistent agent that triages support tickets.', undefined, 'wora-preview', 'mission-runtime');
  assert.ok(plan.some((task) => task.tool === 'agents.create'), 'the agent journey still runs when it is asked for');
});

test('a repair objective whose plan cannot change source is refused where a plan becomes a mission', () => {
  // The deterministic plan for this objective is analysis, not a repair: no task in it can
  // change a file, so the mission must not be created at all.
  assert.throws(
    () => createMission({ workspaceId: 'refuse-create', objective: FILED[0]!, actor: 'test' }),
    (error: Error & { code?: string }) => error.code === 'repair_plan_refused' && /nothing in this plan can change source/u.test(error.message),
  );
});

test('the queue fails the item with the refusal, and no mission is created for it', { timeout: 60_000 }, async () => {
  const ws = 'refuse-queue';
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
  // The seeded item's objective is a repair of the queue fixture; make it the health
  // producer's own text so this runs the string block 30 ran.
  getOsDb().prepare('UPDATE os_master_mission_backlog SET objective = ? WHERE id = ?').run(FILED[0]!, seeded.item.id);
  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2 });
  const item = result.after.items.find((entry) => entry.id === seeded.item.id)!;
  assert.equal(item.status, 'failed', `expected the item failed with the refusal, got ${item.status}`);
  assert.match(String(item.blockerReason ?? ''), /repair_plan_refused/u);
  assert.match(String(item.blockerReason ?? ''), /nothing in this plan can change source/u);
  assert.equal(item.missionId, null, 'a refused plan must not become a mission');
  const missions = getOsDb().prepare('SELECT id FROM os_missions WHERE workspace_id = ?').all(ws) as Array<{ id: string }>;
  assert.deepEqual(missions, [], 'no mission may be created for a refused plan');
});
