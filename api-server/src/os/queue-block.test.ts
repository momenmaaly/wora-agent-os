/**
 * The mission queue is drained by a runner, not by a person.
 *
 * `drainQueue` is the whole claim: one call reads the backlog, executes what is
 * ready, and leaves the queue readable afterwards. The negative in this file is
 * the measurement: the same call with execution off claims the item and creates
 * its mission but never runs it, which is what the runtime tick alone does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-queue-block-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { readQueue, seedQueueItem, drainQueue, summarizeQueue } = await import('./queue-block.js');
const { registerMasterMission } = await import('./mission-runtime.js');
const { getMissionDetail } = await import('./orchestrator.js');

test('a queued item is executed by one drain, and the queue says so before and after', { timeout: 60_000 }, async () => {
  const ws = 'queue-block-drain';
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
  const before = readQueue(ws);
  assert.equal(before.items.length, 1);
  assert.equal(before.items[0]!.id, seeded.item.id);
  assert.equal(before.items[0]!.status, 'ready');
  assert.equal(before.items[0]!.missionId, null, 'nothing has claimed the item yet');
  assert.equal(before.missions.length, 0, 'no mission exists before the drain');

  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 4 });
  assert.equal(result.drained, true, `the drain must empty the queue: ${JSON.stringify(result.ticks)}`);
  assert.ok(result.ticks.some((tick) => tick.backlogId === seeded.item.id), `no tick claimed the item: ${JSON.stringify(result.ticks)}`);
  const after = result.after.items.find((item) => item.id === seeded.item.id)!;
  assert.equal(after.status, 'completed');
  assert.ok(after.missionId, 'the item must carry the mission that executed it');
  const mission = result.after.missions.find((entry) => entry.id === after.missionId)!;
  assert.ok(mission, 'the mission must be readable from the queue');
  assert.equal(mission.status, 'completed');
  assert.ok(['verified', 'partially_verified', 'unverified', 'degraded'].includes(mission.outcomeStatus), `unexpected outcome ${mission.outcomeStatus}`);
});

test('without execution the queue does not move, which is what the tick alone does', { timeout: 60_000 }, async () => {
  const ws = 'queue-block-no-execute';
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2, execute: false });
  assert.equal(result.drained, false, `nothing may complete without execution: ${JSON.stringify(result.ticks)}`);
  const item = result.after.items.find((entry) => entry.id === seeded.item.id)!;
  assert.notEqual(item.status, 'completed', 'the item must not be completed by a tick that does not execute');
  const mission = result.after.missions.find((entry) => entry.id === item.missionId);
  if (mission) assert.notEqual(mission.status, 'completed', 'a mission created without execution must not report completion');
});

test('an empty queue is reported rather than failing', async () => {
  const ws = 'queue-block-empty';
  const snapshot = readQueue(ws);
  assert.equal(snapshot.masterId, null);
  assert.deepEqual(snapshot.items, []);
  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 1 });
  assert.equal(result.drained, false);
  assert.equal(result.ticks.length, 0);
  assert.match(result.stoppedBecause, /nothing pending/iu);
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });

test('a drain stops on an item that cannot run in this block instead of spending every tick blocking another', async () => {
  // On 14 December three ticks turned three ready items into blocked ones and executed
  // nothing, while four ready items never got a tick. A reason the block cannot clear has
  // to stop the drain and be named, not be discovered by burning the cap.
  const ws = 'queue-block-starvation';
  const master = registerMasterMission(ws, {
    key: 'starvation', title: 'Starvation', objective: 'Show that blocked work does not eat the tick cap.',
    objectives: [{
      title: 'Model work', priority: 100, milestones: [],
      backlog: [
        { title: 'Needs a model 1', objective: 'Summarize one research question.', kind: 'research', track: 'generic', priority: 200, requiresModel: true },
        { title: 'Needs a model 2', objective: 'Summarize another research question.', kind: 'research', track: 'generic', priority: 190, requiresModel: true },
        { title: 'Needs a model 3', objective: 'Summarize a third research question.', kind: 'research', track: 'generic', priority: 180, requiresModel: true },
      ],
    }],
  }, 'test');
  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 3, budgetMs: 30_000, execute: true });
  assert.match(result.stoppedBecause, /cannot run in this block/u, result.stoppedBecause);
  assert.ok(result.blockedBy && /model_unavailable/u.test(result.blockedBy), `expected the model gate to be named, got ${result.blockedBy}`);
  assert.equal(result.ticks.length, 1, 'the first blocking tick ends the drain; the cap is not spent on the rest');
  const blocked = result.after.items.filter((item) => item.status === 'blocked');
  assert.equal(blocked.length, 1, 'only one item is turned blocked; the other two stay ready for the next block');
  assert.equal(result.after.items.filter((item) => item.status === 'ready').length, 2);
  const summary = summarizeQueue(result.after) as { items: Array<Record<string, unknown>> };
  assert.ok(summary.items.some((item) => typeof item['blockedBecause'] === 'string'), 'a blocked item carries its reason into the QUEUE_DRAIN line');
  assert.equal(master.id, result.after.masterId);
});

test('a drained mission records who wrote its plan, so the block summary can say it', { timeout: 60_000 }, async () => {
  // Block 30 could not answer the only question that mattered about it - were those plans
  // authored or did they fall back - because the answer lived in the sealed store. The
  // answer is in the plan version's own provenance, which the drain now prints and the
  // summary records.
  const ws = 'queue-block-provenance';
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });
  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2 });
  const item = result.after.items.find((entry) => entry.id === seeded.item.id)!;
  assert.ok(item.missionId, 'the item must carry the mission that executed it');
  const detail = getMissionDetail(ws, item.missionId!);
  const version = detail?.planVersions?.[detail.planVersions.length - 1];
  assert.ok(version, 'the plan version must be recorded');
  assert.equal(version.planner?.source, 'deterministic', 'no provider is configured here, so the plan fell back and the record must say so');
  // A plan with no model behind it is 'deterministic' whether the model was never asked
  // or was asked and failed; fallbackReason is what separates those two, and it is null
  // here because no provider was configured to ask.
  assert.equal(version.planner?.modelPlanAccepted, false, 'no model plan was accepted');
  assert.equal(version.planner?.provider ?? null, null, 'no provider was involved');
});

test('the block line can say how many items have spent their re-arms for good', async () => {
  // Block 52 left 38 of 60 open items at the re-arm cap: blocked, never asked again, and
  // nothing counted them as a set. The number is the point - if it rises, the cap is not a
  // cap - so it is counted here from the rows rather than inferred from a pass's own report.
  const { rearmCapCount, REARM_CAP } = await import('./queue-block.js');
  const { registerMasterMission, addBacklogItem } = await import('./mission-runtime.js');
  const { getOsDb } = await import('./db.js');
  const ws = 'queue-block-rearm-cap';
  const master = registerMasterMission(ws, {
    key: 'rearm-cap', title: 'Rearm cap', objective: 'Count the items that will never be asked again.',
    objectives: [{ title: 'Cap', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  const atCap = addBacklogItem(ws, master.id, { title: 'Spent its re-arms', objective: 'Summarize the parked note.', kind: 'verification', status: 'blocked', blockerReason: 'repair_plan_refused: parked' }, 'test');
  const spare = addBacklogItem(ws, master.id, { title: 'Still has one', objective: 'Summarize the other note.', kind: 'verification', status: 'blocked', blockerReason: 'repair_plan_refused: parked' }, 'test');
  addBacklogItem(ws, master.id, { title: 'Ready work', objective: 'Summarize the ready note.', kind: 'verification', status: 'ready' }, 'test');
  getOsDb().prepare('UPDATE os_master_mission_backlog SET rearm_count = ? WHERE id = ?').run(REARM_CAP, atCap.id);
  getOsDb().prepare('UPDATE os_master_mission_backlog SET rearm_count = ? WHERE id = ?').run(REARM_CAP - 1, spare.id);

  assert.equal(rearmCapCount(ws), 1, 'one blocked item is at the cap; the one with a re-arm left and the ready item are not');
});

test('the cap line says how many distinct defects are behind the items parked there', async () => {
  // 50 items at the cap is not a number until a reader knows whether it is 50 defects or six
  // filed many times. The distinct count comes from the findings the items were filed from; an
  // item with no finding behind it is counted separately rather than folded in as one defect.
  const { rearmCapSummary, REARM_CAP } = await import('./queue-block.js');
  const { registerMasterMission, addBacklogItem } = await import('./mission-runtime.js');
  const { recordHealthRun, linkBacklogItem, listFindings } = await import('./health-findings.js');
  const { getOsDb } = await import('./db.js');
  const ws = 'queue-block-cap-fingerprints';
  const master = registerMasterMission(ws, {
    key: 'cap-fingerprints', title: 'Cap fingerprints', objective: 'Break the parked set down by defect.',
    objectives: [{ title: 'Cap', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  recordHealthRun({ workspaceId: ws, commit: 'c1', reproduced: [
    { kind: 'test-assertion', file: 'src/os/a.test.ts', test: 'one', detail: 'x !== 1' },
    { kind: 'test-assertion', file: 'src/os/a.test.ts', test: 'two', detail: 'y !== 2' },
  ], flaky: [] });
  const findings = listFindings(ws, 'open');
  assert.equal(findings.length, 2);
  const first = addBacklogItem(ws, master.id, { title: 'A one', objective: 'Summarize a.', kind: 'engineering', status: 'blocked', blockerReason: 'repair_plan_refused: parked' }, 'test');
  const second = addBacklogItem(ws, master.id, { title: 'A one again', objective: 'Summarize a again.', kind: 'engineering', status: 'blocked', blockerReason: 'repair_plan_refused: parked' }, 'test');
  const orphan = addBacklogItem(ws, master.id, { title: 'No finding', objective: 'Summarize b.', kind: 'engineering', status: 'blocked', blockerReason: 'repair_plan_refused: parked' }, 'test');
  // A finding points at one item, so the interesting split is: one item that came from a
  // measured failure, and two that did not.
  linkBacklogItem(ws, findings[0]!.fingerprint, first.id);
  for (const id of [first.id, second.id, orphan.id]) {
    getOsDb().prepare('UPDATE os_master_mission_backlog SET rearm_count = ? WHERE id = ?').run(REARM_CAP, id);
  }
  const summary = rearmCapSummary(ws);
  assert.equal(summary.atCap, 3, 'three items are parked for good');
  assert.equal(summary.distinctFingerprints, 1, 'one measured defect is behind them');
  assert.equal(summary.withLinkedFinding, 1, 'one of the three still has its finding linked');
  assert.equal(summary.withoutLinkedFinding, 2, 'the two with no finding behind them are counted on their own, not as defects');
});
