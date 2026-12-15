/**
 * Why an item failed survives the next attempt at it.
 *
 * Block 37 failed an item at the 30-second exec wall, retried it inside the same block, and
 * the retry's reason replaced the timeout in blocker_reason. The cause was destroyed by the
 * next attempt at the thing, which is why an afternoon went into chasing a failure the record
 * had already erased. The history is appended and capped; blocker_reason stays the latest for
 * every reader that exists today.
 *
 * The shape tested is the one that happened: a timeout failure, then a retry that fails for a
 * different reason, both readable afterwards.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-failure-history-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb } = await import('./db.js');
const { registerMasterMission, getActiveMasterMission, addBacklogItem, appendFailureHistory, backlogFailureHistory, listBacklog, FAILURE_HISTORY_CAP } = await import('./mission-runtime.js');

const WS = 'history-ws';
registerMasterMission(WS, { key: 'history-key', title: 'History', objective: 'Keep every failure', objectives: [{ title: 'Work', priority: 100, milestones: [], backlog: [] }] }, 'test');
const master = getActiveMasterMission(WS)!;
const item = addBacklogItem(WS, master.id, { title: 'timeout item', objective: 'Repair the timeout item', kind: 'engineering', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 2 }, 'test');
const blockerOf = (): string => (getOsDb().prepare('SELECT blocker_reason FROM os_master_mission_backlog WHERE id = ?').get(item.id) as { blocker_reason: string }).blocker_reason;

test('a timeout failure and a later failure for another reason are both readable', () => {
  const timeout = 'mission_failed: Expected exit code 1 but the command reported no exit code: the command timed out after 30016 ms and was killed';
  const refusal = 'repair_plan_refused: this objective is a repair, and nothing in this plan can change source';
  appendFailureHistory(getOsDb(), item.id, timeout, 1);
  getOsDb().prepare("UPDATE os_master_mission_backlog SET blocker_reason = ?, attempts = 2 WHERE id = ?").run(timeout, item.id);
  appendFailureHistory(getOsDb(), item.id, refusal, 2);
  getOsDb().prepare('UPDATE os_master_mission_backlog SET blocker_reason = ? WHERE id = ?').run(refusal, item.id);

  const history = backlogFailureHistory(item.id);
  assert.equal(history.length, 2, 'both failures are kept, not just the latest');
  assert.match(history[0]!.blocker, /timed out after 30016 ms/u, 'the timeout is still there after the retry');
  assert.equal(history[0]!.attempt, 1);
  assert.match(history[1]!.blocker, /repair_plan_refused/u);
  assert.equal(history[1]!.attempt, 2);
  assert.match(blockerOf(), /repair_plan_refused/u, 'the current blocker stays the latest, for every reader that exists today');
  // A history nobody can read is the same as no history, so it is on the item itself.
  const viewed = listBacklog(WS, master.id).find((row) => row.id === item.id);
  assert.equal(viewed?.failureHistory.length, 2, 'the item a page or an API reads carries both failures');
  assert.match(viewed!.failureHistory[0]!.blocker, /timed out after 30016 ms/u);
});

test('the history is capped, keeping the most recent failures', () => {
  for (let attempt = 3; attempt <= FAILURE_HISTORY_CAP + 4; attempt += 1) appendFailureHistory(getOsDb(), item.id, `failure ${attempt}`, attempt);
  const history = backlogFailureHistory(item.id);
  assert.equal(history.length, FAILURE_HISTORY_CAP, 'the cap holds');
  assert.equal(history.at(-1)!.attempt, FAILURE_HISTORY_CAP + 4, 'the newest entry is kept');
  assert.ok(history.some((entry) => /repair_plan_refused/u.test(entry.blocker)) === false, 'the oldest entries are the ones dropped');
});
