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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const { retryBacklogItem } = await import('./mission-runtime.js');
const { createServer } = await import('node:http');
const { ensureSeedAgents } = await import('./registry.js');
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

test('the queue blocks the item with the refusal, and no mission is created for it', { timeout: 60_000 }, async () => {
  const ws = 'refuse-queue';
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
  // The seeded item's objective is a repair of the queue fixture; make it the health
  // producer's own text so this runs the string block 30 ran.
  getOsDb().prepare('UPDATE os_master_mission_backlog SET objective = ? WHERE id = ?').run(FILED[0]!, seeded.item.id);
  // Three ticks against one item: a refused plan is a planning failure, not an item
  // failure, so the item is blocked rather than failed - and blocked is not in
  // OPEN_STATUSES, so the second and third ticks must not touch it at all.
  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 3 });
  const item = result.after.items.find((entry) => entry.id === seeded.item.id)!;
  assert.equal(item.status, 'blocked', `expected the item blocked with the refusal, got ${item.status}`);
  assert.match(String(item.blockerReason ?? ''), /repair_plan_refused/u);
  assert.match(String(item.blockerReason ?? ''), /nothing in this plan can change source/u);
  assert.match(String(item.blockerReason ?? ''), /refusal 1 of 3/u, 'the refusal count is on the item');
  assert.equal(item.attempts, 1, 'the claim counts the attempt once, and a second tick must not touch the item');
  assert.equal(item.missionId, null, 'a refused plan must not become a mission');
  const missions = getOsDb().prepare('SELECT id FROM os_missions WHERE workspace_id = ?').all(ws) as Array<{ id: string }>;
  assert.deepEqual(missions, [], 'no mission may be created for a refused plan');
  const refusedTicks = result.ticks.filter((tick) => tick.backlogId === seeded.item.id);
  assert.equal(refusedTicks.length, 1, `the item must be refused once per block, not once per tick: ${JSON.stringify(result.ticks.map((tick) => [tick.tick, tick.action, tick.backlogId]))}`);
});

test('a plan refused three times becomes a defect with an owner and stops being offered', { timeout: 90_000 }, async () => {
  const ws = 'refuse-cap';
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
  getOsDb().prepare('UPDATE os_master_mission_backlog SET objective = ? WHERE id = ?').run(FILED[0]!, seeded.item.id);
  const itemOf = () => {
    const row = getOsDb().prepare('SELECT status, blocker_reason, attempts, evidence FROM os_master_mission_backlog WHERE id = ?').get(seeded.item.id) as { status: string; blocker_reason: string; attempts: number; evidence: string };
    return row;
  };
  for (let refusal = 1; refusal <= 3; refusal += 1) {
    await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 1 });
    const row = itemOf();
    const count = Number((JSON.parse(row.evidence || '{}') as { planRefusals?: number }).planRefusals ?? 0);
    assert.equal(count, refusal, `refusal ${refusal} must be counted on the item`);
    if (refusal < 3) {
      assert.equal(row.status, 'blocked', `after refusal ${refusal} the item is blocked and re-plannable by an owner`);
      assert.match(row.blocker_reason, new RegExp(`refusal ${refusal} of 3`, 'u'));
      retryBacklogItem(ws, seeded.item.id, 'test');
      assert.equal(itemOf().status, 'ready', 'only a deliberate retry returns it to the queue');
    }
  }
  const final = itemOf();
  assert.equal(final.status, 'failed', 'the third refusal takes it out of the re-plannable set');
  assert.match(final.blocker_reason, /refused 3 times, the cap; it is out of the re-plannable set and needs an owner/u);
  const defects = getOsDb().prepare("SELECT detail FROM os_master_mission_events WHERE workspace_id = ? AND event = 'backlog.defect'").all(ws) as Array<{ detail: string }>;
  assert.equal(defects.length, 1, 'the defect is filed once, by name, rather than left silent');
  assert.match(defects[0]!.detail, /repair_plan_refused/u);
  await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 1 });
  assert.equal(itemOf().attempts, 3, 'a defect is not offered again, so no fourth attempt is spent on it');
});

test('a queued repair item is planned by the model, names its file, and the record says both', { timeout: 90_000 }, async () => {
  // The deterministic planner cannot repair, so repairs take the model route - and only
  // repairs: a non-repair item must not cost a call.
  let calls = 0;
  let sawSourcePathInstruction = false;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      calls += 1;
      /* Only the planner's prompt is being measured. Once the repair has a file to work on,
         code.repair asks the model for the corrected file too, and those calls carry the
         drawer's prompt, not the planner's - reading the last call measured the wrong one. */
      if (body.includes('WORA mission planner')) sawSourcePathInstruction = body.includes('sourcePath');
      const plan = {
        tasks: [{
          title: 'Repair the failing check', objective: 'Make the check pass.', specialization: 'software_engineer',
          tool: 'code.repair',
          toolInput: { repoPath: 'repo/wora-agent-os', defect: 'the check fails', patch: '--- a/src/os/degraded-plan.ts\n+++ b/src/os/degraded-plan.ts', testPath: 'src/os/degraded-plan.test.ts', sourcePath: 'src/os/degraded-plan.ts' },
          dependsOn: [], acceptance: ['the check passes'], detail: 'Bounded repair.',
        }],
        assumptions: [], risks: [],
      };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }], usage: { prompt_tokens: 100, completion_tokens: 100 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  const saved = { ...process.env };
  process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
  process.env['WORA_PLANNER_BASE_URL'] = `http://127.0.0.1:${port}/v1`;
  process.env['WORA_PLANNER_MODEL'] = 'stub';
  process.env['WORA_PLANNER_API_KEY'] = 'test-key';
  try {
    const ws = 'repair-routed';
    ensureSeedAgents(ws);
    /* The plan names src/os/degraded-plan.ts, and since 16 December a plan that names a file
       which is not in the mission's repository copy is refused before the mission exists. The
       fixture therefore has to hold the copy the plan talks about - the assertion below is
       unchanged: the plan is accepted, a mission exists, and the record carries the sourcePath. */
    const copy = path.join(process.env['WORA_WORKSPACE']!, ws, 'repo', 'wora-agent-os', 'src', 'os');
    mkdirSync(copy, { recursive: true });
    writeFileSync(path.join(copy, 'degraded-plan.ts'), 'export {};\n');
    const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
    // The health producer files an engineering item with no track; the seeded fixture is a
    // 'generic' item, and a generic track is planned deterministically by design.
    getOsDb().prepare("UPDATE os_master_mission_backlog SET objective = ?, kind = 'engineering', track = NULL WHERE id = ?").run(FILED[0]!, seeded.item.id);
    const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2 });
    // At least one planning call: a mission that fails can re-plan, and re-planning is also
    // the model's. What matters is that the repair took the model route at all.
    assert.ok(calls >= 1, `the repair item must be planned by the model, calls=${calls}`);
    assert.equal(sawSourcePathInstruction, true, 'the planner prompt asks for sourcePath');
    const item = result.after.items.find((entry) => entry.id === seeded.item.id)!;
    assert.ok(item.missionId, `the item must have a mission: ${item.blockerReason ?? ''}`);
    const { getMissionDetail } = await import('./orchestrator.js');
    const detail = getMissionDetail(ws, item.missionId!)!;
    const version = detail.planVersions[detail.planVersions.length - 1];
    assert.equal(version?.planner?.source, 'model', 'the plan came from the model');
    const repairTask = detail.tasks.find((task) => task.tool === 'code.repair');
    assert.ok(repairTask, 'the plan is a repair');
    assert.equal((repairTask!.toolInput as Record<string, unknown>)['sourcePath'], 'src/os/degraded-plan.ts', 'and it names the file the candidate will be shown');

    // A non-repair item stays deterministic and costs nothing.
    const other = seedQueueItem({ workspaceId: ws, actor: 'test' });
    getOsDb().prepare('UPDATE os_master_mission_backlog SET objective = ? WHERE id = ?').run('Summarize the queue fixture for a human reader.', other.item.id);
    const before = calls;
    const second = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2 });
    assert.equal(calls, before, 'a non-repair item must not spend a planning call');
    const plain = second.after.items.find((entry) => entry.id === other.item.id)!;
    const plainDetail = plain.missionId ? getMissionDetail(ws, plain.missionId) : null;
    const plainVersion = plainDetail?.planVersions[plainDetail.planVersions.length - 1];
    assert.equal(plainVersion?.planner?.source, 'deterministic', 'and its plan is the deterministic one');
  } finally {
    for (const key of ['WORA_PLANNER_PROVIDER', 'WORA_PLANNER_BASE_URL', 'WORA_PLANNER_MODEL', 'WORA_PLANNER_API_KEY']) delete process.env[key];
    Object.assign(process.env, saved);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
