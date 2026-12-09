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

const { readQueue, seedQueueItem, drainQueue } = await import('./queue-block.js');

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
