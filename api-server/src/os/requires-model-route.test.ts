/**
 * The model-required mark and the route are one decision.
 *
 * On 17 and 18 December ten of twelve new missions in a block were marked model-required, planned
 * deterministically because their objective is not a repair, and then failed by finalisation for
 * exactly that - every task completed, the record refusing it, a mission slot spent. The rule is
 * right; the drain was claiming it would ask the model when it would not.
 *
 * These tests pin both halves: the mark is cleared where the route is deterministic, and it is NOT
 * cleared where the route intended the model and the provider failed - which is the case the owner
 * has not decided, so it stays exactly as it is today until he does.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-requires-model-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['NODE_ENV'] = 'test';

const { getOsDb } = await import('./db.js');
const { registerMasterMission, missionRuntimeTick } = await import('./mission-runtime.js');

const db = getOsDb();
after(() => { rmSync(TMP, { recursive: true, force: true }); });

const SUMMARISE = 'Summarize the engineering change log for the release and list its open questions.';
const REPAIR = 'Make one failing check pass in the repository copy at repo/wora-agent-os, and change no test file. '
  + 'Repair the module the failing check exercises.';

function master(workspaceId: string, key: string, objective: string, requiresModel: boolean) {
  return registerMasterMission(workspaceId, {
    key, title: key, objective: `Requires-model route demonstration for ${key}.`,
    objectives: [{ title: 'One', milestones: [{ title: 'All' }], backlog: [{ title: key, objective, kind: 'engineering', priority: 10, requiresModel }] }],
  }, 'test');
}

const itemRow = (workspaceId: string) => db.prepare(
  'SELECT id, status, requires_model, blocker_reason, mission_id FROM os_master_mission_backlog WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1',
).get(workspaceId) as { id: string; status: string; requires_model: number; blocker_reason?: string; mission_id?: string } | undefined;

const events = (workspaceId: string) => db.prepare(
  'SELECT event, detail FROM os_master_mission_events WHERE workspace_id = ? ORDER BY created_at',
).all(workspaceId) as Array<{ event: string; detail: string }>;

const planFor = (missionId: string) => db.prepare(
  'SELECT planner FROM os_plan_versions WHERE mission_id = ? ORDER BY version DESC LIMIT 1',
).get(missionId) as { planner?: string } | undefined;

test('an item marked model-required whose route is deterministic has the mark cleared, with the reason recorded', async () => {
  const ws = 'rm-route-cleared';
  /* A planner is configured, which is what production has: the model-availability gate at the top
     of the drain passes, and the route is then deterministic because the objective is not a repair.
     The endpoint is never called on this path. */
  process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
  process.env['WORA_PLANNER_BASE_URL'] = 'http://127.0.0.1:9/v1';
  process.env['WORA_PLANNER_MODEL'] = 'gpt-4o-mini';

  master(ws, 'cleared', SUMMARISE, true);
  const tick = await missionRuntimeTick({ workspaceId: ws, execute: false });
  assert.equal(tick.action, 'created', `expected a created mission, got ${tick.action}: ${tick.reason}`);

  const item = itemRow(ws);
  assert.equal(item?.requires_model, 0,
    'the mark is cleared, because the route never intended to ask the model and the record must not claim it did');
  assert.ok(item?.mission_id, 'the mission still exists: the item is planned and recorded, not skipped');

  const cleared = events(ws).filter((event) => event.event === 'runtime.requires_model_cleared');
  assert.equal(cleared.length, 1, 'the clearing is recorded as an event, not done silently');
  const payload = JSON.parse(cleared[0]!.detail) as { reason?: string; route?: string; backlogId?: string };
  assert.equal(payload.reason, 'not_a_repair_objective');
  assert.equal(payload.route, 'deterministic');
  assert.equal(payload.backlogId, item?.id);

  const plan = planFor(item!.mission_id!);
  assert.equal(JSON.parse(String(plan?.planner)).source, 'deterministic', 'the mission really was planned without the model');
});

test('an item whose route intended the model keeps its mark when the provider fails', async () => {
  const ws = 'rm-route-provider-failed';
  /* The provider answers 500, so the route intends the model and the model does not answer. This is
     the undecided case: the mark stays, and the mission is recorded exactly as it is today. */
  let hits = 0;
  const server: Server = createServer((req, res) => {
    hits += 1;
    req.on('data', () => { /* drain */ });
    req.on('end', () => { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":{"message":"upstream unavailable"}}'); });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  process.env['WORA_PLANNER_BASE_URL'] = `http://127.0.0.1:${port}/v1`;
  process.env['WORA_PLANNER_RETRY_ATTEMPTS'] = '1';

  try {
    master(ws, 'provider-failed', REPAIR, true);
    const tick = await missionRuntimeTick({ workspaceId: ws, execute: false });
    assert.ok(hits > 0, 'the model was actually asked: the route intended it');

    const item = itemRow(ws);
    assert.equal(item?.requires_model, 1,
      'the mark stays: the route intended the model, so the item is still model-required and the record keeps saying so');
    /* Today the deterministic fallback for a repair is refused by the plan guard, so the item is
       blocked with the provider failure named. Whatever finalisation does with it next, the mark is
       not the drain's to clear on this path. */
    assert.equal(item?.status, 'blocked');
    assert.match(String(item?.blocker_reason ?? ''), /provider_error/u, 'the record names the provider failure rather than hiding it');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env['WORA_PLANNER_RETRY_ATTEMPTS'];
  }
});
