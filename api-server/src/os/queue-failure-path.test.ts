import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-queue-failure-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb } = await import('./db.js');
const {
  registerMasterMission, addBacklogItem, listBacklog, missionRuntimeTick,
} = await import('./mission-runtime.js');

process.on('exit', () => rmSync(TMP, { recursive: true, force: true }));

const PLAN = [{
  title: 'Fetch the source',
  objective: 'Read a source that is not reachable.',
  specialization: 'research' as const,
  tool: 'web.fetch_read',
  /* A port outside the approved set: the tool refuses on every attempt, so the
     failure is the tool's and not the network's. */
  toolInput: { url: 'http://example.com:8080/source' },
  dependsOn: [] as string[],
  acceptance: [] as string[],
  detail: 'refused by the port allowlist',
}];

function seedPrescribedItem(ws: string): string {
  const master = registerMasterMission(ws, {
    key: 'failure-path', title: 'Failure path', objective: 'Prove the queue failure path.',
    objectives: [{
      title: 'Objective', priority: 100,
      milestones: [{ title: 'Milestone', acceptance: ['Evidence recorded'] }],
      backlog: [],
    }],
  } as never, 'test');
  const item = addBacklogItem(ws, master.id, {
    title: 'Prescribed fetch that cannot run',
    objective: 'Read a source that is not reachable.',
    kind: 'verification', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 2,
  } as never, 'test');
  getOsDb().prepare('UPDATE os_master_mission_backlog SET evidence = ? WHERE id = ?')
    .run(JSON.stringify({ plan: PLAN }), item.id);
  return item.id;
}

test('a prescribed plan survives mission creation in the item evidence', async () => {
  const ws = 'queue-failure-preserved';
  const itemId = seedPrescribedItem(ws);
  await missionRuntimeTick({ workspaceId: ws, execute: true });
  const row = getOsDb().prepare('SELECT evidence FROM os_master_mission_backlog WHERE id = ?')
    .get(itemId) as { evidence: string };
  const evidence = JSON.parse(row.evidence) as { plan?: unknown[] };
  assert.ok(Array.isArray(evidence.plan) && evidence.plan.length === 1, `plan missing from evidence: ${row.evidence.slice(0, 200)}`);
});

test('a prescribed plan that cannot run ends the item failed, not retried into another plan', async () => {
  const ws = 'queue-failure-prescribed';
  const itemId = seedPrescribedItem(ws);
  /* One tick creates and runs the mission, the next reconciles it, the same two
     steps a drain takes. */
  await missionRuntimeTick({ workspaceId: ws, execute: true });
  await missionRuntimeTick({ workspaceId: ws, execute: true });
  const master = getOsDb().prepare('SELECT master_id FROM os_master_mission_backlog WHERE id = ?').get(itemId) as { master_id: string };
  const item = listBacklog(ws, master.master_id).find((candidate) => candidate.id === itemId)!;
  assert.equal(item.status, 'failed', `blocker: ${item.blockerReason}`);
  assert.match(item.blockerReason, /prescribed_plan_failed/);
  assert.equal(item.attempts, 1, 'a binding plan is not retried at the queue level');
  const missions = getOsDb().prepare("SELECT count(*) AS n FROM os_missions WHERE correlation_id = ?")
    .get(`mission-runtime:${master.master_id}:${itemId}`) as { n: number };
  assert.equal(Number(missions.n), 1, 'no second mission may be created for a binding plan');
});

test('an item waiting on an owner approval is not executed again by a later tick', async () => {
  const ws = 'queue-failure-parked';
  const itemId = seedPrescribedItem(ws);
  /* Create the mission without running it, then put it where the gate leaves a
     mission: awaiting approval, its task blocked on the approval id. */
  await missionRuntimeTick({ workspaceId: ws, execute: false });
  const row = getOsDb().prepare('SELECT mission_id FROM os_master_mission_backlog WHERE id = ?').get(itemId) as { mission_id: string };
  getOsDb().prepare("UPDATE os_missions SET status = 'awaiting_approval' WHERE id = ?").run(row.mission_id);
  getOsDb().prepare("UPDATE os_tasks SET status = 'blocked', detail = 'awaiting_approval:apr_test' WHERE mission_id = ?").run(row.mission_id);
  /* The approval row is required: the gate writes it before it parks the task, so
     a park with no row is a state production cannot reach. Without it the
     reconcile treats the park as a lie and blocks the item, which is correct and
     is not what this test is about. */
  const stamp = new Date().toISOString();
  getOsDb().prepare(`INSERT INTO os_approvals (id, workspace_id, mission_id, tool_id, action_summary, status, payload_digest, created_at, expires_at, requested_by)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`)
    .run('apr_test', ws, row.mission_id, 'code.push', 'push a patch', 'digest-x', stamp, new Date(Date.now() + 24 * 60 * 60_000).toISOString(), 'agent-x');
  const runsBefore = (getOsDb().prepare('SELECT count(*) AS n FROM os_runs WHERE mission_id = ?').get(row.mission_id) as { n: number }).n;
  const tick = await missionRuntimeTick({ workspaceId: ws, execute: true });
  assert.equal(tick.action, 'none', `a parked item was acted on: ${tick.action} ${tick.reason}`);
  assert.match(String(tick.reason), /owner approval/);
  const runsAfter = (getOsDb().prepare('SELECT count(*) AS n FROM os_runs WHERE mission_id = ?').get(row.mission_id) as { n: number }).n;
  assert.equal(runsAfter, runsBefore, 'a parked mission must not run again');
  const mission = getOsDb().prepare('SELECT status FROM os_missions WHERE id = ?').get(row.mission_id) as { status: string };
  assert.equal(mission.status, 'awaiting_approval', 'the parked mission keeps its status until a decision');
});
