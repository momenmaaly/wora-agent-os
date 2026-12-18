/**
 * A recovery item that requires a model takes the model route.
 *
 * "Diagnose why this task failed and propose a different, verifiable approach" is model work: a
 * deterministic planner can only summarise the failure evidence, which is not the proposal the
 * item exists to produce. Recovery used to be excluded from the model route by kind, so a
 * model-required recovery item was planned deterministically and then failed by finalisation for a
 * plan the drain never asked for - ten of twelve new missions on 18 December.
 *
 * The referee is `model-required-plan-truth.test.ts`, unchanged: a model-required item must never
 * reach a completed outcome on a deterministic plan. These tests only establish that the route is
 * now the model's, and that with no model configured the item is blocked rather than run.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-recovery-route-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['NODE_ENV'] = 'test';

const { getOsDb } = await import('./db.js');
const { registerMasterMission, missionRuntimeTick } = await import('./mission-runtime.js');
type BacklogKind = import('./mission-runtime.js').BacklogKind;

const db = getOsDb();
after(() => { rmSync(TMP, { recursive: true, force: true }); });

const RECOVERY = 'Diagnose why this task failed and propose a different, verifiable approach: Research: language_roundtrip (rbl_0ee03a364e564907). '
  + 'Failure evidence: 1 task completed with no artifact.';

const PLANNER_ENV = ['WORA_PLANNER_PROVIDER', 'WORA_PLANNER_BASE_URL', 'WORA_PLANNER_MODEL', 'WORA_PLANNER_API_KEY'];

function clearPlannerEnv(): void {
  for (const key of PLANNER_ENV) delete process.env[key];
}

function master(workspaceId: string, key: string, kind: BacklogKind, requiresModel: boolean) {
  return registerMasterMission(workspaceId, {
    key, title: key, objective: `Recovery route demonstration for ${key}.`,
    objectives: [{ title: 'One', milestones: [{ title: 'All' }], backlog: [{ title: key, objective: RECOVERY, kind, priority: 10, requiresModel }] }],
  }, 'test');
}

const itemRow = (workspaceId: string) => db.prepare(
  'SELECT id, status, requires_model, blocker_reason, mission_id FROM os_master_mission_backlog WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1',
).get(workspaceId) as { id: string; status: string; requires_model: number; blocker_reason?: string; mission_id?: string } | undefined;

const planFor = (missionId: string) => db.prepare(
  'SELECT planner FROM os_plan_versions WHERE mission_id = ? ORDER BY version DESC LIMIT 1',
).get(missionId) as { planner?: string } | undefined;

/** A plan the model could plausibly return for a diagnosis: run the check, then write the findings. */
const MODEL_PLAN = JSON.stringify({
  tasks: [
    {
      title: 'Run the failing check', objective: 'Run the failing test to see the failure directly.',
      specialization: 'software_engineer', tool: 'cloud.exec',
      toolInput: { command: 'node --test test/example.test.mjs' }, dependsOn: [], acceptance: ['the failure is printed'],
    },
    {
      title: 'Write the diagnosis', objective: 'Record what the run showed and the approach it implies.',
      specialization: 'software_engineer', tool: 'cloud.write_file',
      toolInput: { path: 'diagnosis.md', content: 'the failure and the different approach it implies' },
      dependsOn: [0], acceptance: ['the diagnosis names the failing check and the new approach'],
    },
  ],
  assumptions: [], risks: [],
});

test('a model-required recovery item reaches the model route', async () => {
  const ws = 'recovery-model';
  let hits = 0;
  const server: Server = createServer((req, res) => {
    hits += 1;
    req.on('data', () => { /* drain */ });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: MODEL_PLAN } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  const lines: string[] = [];
  const realLog = console.log.bind(console);
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); realLog(...args); };
  try {
    process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
    process.env['WORA_PLANNER_BASE_URL'] = `http://127.0.0.1:${port}/v1`;
    process.env['WORA_PLANNER_MODEL'] = 'gpt-4o-mini';
    master(ws, 'recovery-model', 'recovery', true);
    const tick = await missionRuntimeTick({ workspaceId: ws, execute: false });
    assert.equal(tick.action, 'created', `expected a created mission, got ${tick.action}: ${tick.reason}`);
    assert.ok(hits > 0, 'the model was asked: a model-required recovery item is model work');

    const item = itemRow(ws);
    assert.equal(item?.requires_model, 1, 'the mark stays: the route intends the model');
    const plan = planFor(item!.mission_id!);
    assert.equal(JSON.parse(String(plan?.planner)).source, 'model', 'the mission was planned by the model, not the deterministic builder');

    const route = lines.find((line) => line.startsWith('ROUTE '));
    assert.ok(route, 'the route line is printed');
    assert.equal(JSON.parse(route!.slice(6)).reason, 'recovery_model_route', 'the line names the recovery model route rather than calling it a repair');
  } finally {
    console.log = realLog;
    clearPlannerEnv();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a model-required recovery item with no model available is blocked, not run deterministically', async () => {
  const ws = 'recovery-no-model';
  clearPlannerEnv();
  master(ws, 'recovery-no-model', 'recovery', true);
  const tick = await missionRuntimeTick({ workspaceId: ws, execute: false });
  assert.equal(tick.action, 'blocked', `expected blocked, got ${tick.action}: ${tick.reason}`);
  const item = itemRow(ws);
  assert.equal(item?.status, 'blocked');
  assert.match(String(item?.blocker_reason ?? ''), /model_unavailable/u, 'the record names the missing model');
  assert.equal(item?.requires_model, 1, 'the mark is untouched: nothing ran and nothing was cleared');
  assert.equal(item?.mission_id ?? null, null, 'no mission is created for work that cannot be planned');
});

test('a recovery item that does not require a model keeps the deterministic route', async () => {
  const ws = 'recovery-plain';
  clearPlannerEnv();
  master(ws, 'recovery-plain', 'recovery', false);
  const tick = await missionRuntimeTick({ workspaceId: ws, execute: false });
  assert.equal(tick.action, 'created', `expected a created mission, got ${tick.action}: ${tick.reason}`);
  const item = itemRow(ws);
  const plan = planFor(item!.mission_id!);
  assert.equal(JSON.parse(String(plan?.planner)).source, 'deterministic', 'the old exclusion still holds where it was meant to');
});
