/**
 * A refused plan is not a verdict about the defect.
 *
 * On 16 December 26 items sat blocked with "repair_plan_refused: ... it plans
 * text.extract_summary" and rearmTimeoutFailures never matched them, so the tree's own failing
 * tests were filed and then parked for good. These tests hold the two bounds: an item is
 * re-armed once, and an item that is at its re-arm cap stays where it is.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-rearm-plans-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { rearmPlanRefusals, REARM_CAP } = await import('./queue-block.js');
const { getOsDb } = await import('./db.js');
const { registerMasterMission, getActiveMasterMission, addBacklogItem } = await import('./mission-runtime.js');

const WS = 'rearm-plans-ws';
registerMasterMission(WS, { key: 'rearm-key', title: 'Rearm', objective: 'Keep the queue moving', objectives: [{ title: 'Work', priority: 100, milestones: [], backlog: [] }] }, 'test');
const master = getActiveMasterMission(WS)!;
const REFUSAL = 'repair_plan_refused: this objective is a repair, and nothing in this plan can change source: it plans text.extract_summary (refusal 1 of 3)';
const item = addBacklogItem(WS, master.id, { title: 'a failing test', objective: 'Repair the failing test', kind: 'engineering', priority: 100, requiresModel: true, status: 'ready', maxAttempts: 2 }, 'test');
const park = (): void => { getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ? WHERE id = ?").run(REFUSAL, item.id); };
const row = (): { status: string; blocker_reason: string | null; rearm_count: number } => getOsDb().prepare('SELECT status, blocker_reason, rearm_count FROM os_master_mission_backlog WHERE id = ?').get(item.id) as never;

test('an item parked by a refused repair plan is put back in the queue', () => {
  park();
  const report = rearmPlanRefusals(WS, 'test');
  assert.equal(report.candidates, 1);
  assert.equal(report.rearmed.length, 1, 'the refusal is matched, so the item is asked again');
  const after = row();
  assert.equal(after.status, 'ready');
  assert.equal(after.blocker_reason, '', 'a re-armed item carries no blocker text');
  assert.equal(after.rearm_count, 1);
});

test('the re-arm cap holds: an item already re-armed is not re-armed again', () => {
  park();
  const report = rearmPlanRefusals(WS, 'test');
  assert.equal(report.rearmed.length, 0, `the cap is ${REARM_CAP}, so the second refusal stays put`);
  assert.equal(report.atCap.length, 1);
  assert.equal(row().status, 'blocked');
});

test('an item blocked for another reason is not touched', () => {
  const other = addBacklogItem(WS, master.id, { title: 'another', objective: 'Do something else', kind: 'engineering', priority: 99, requiresModel: false, status: 'ready', maxAttempts: 2 }, 'test');
  getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'blocked', blocker_reason = ? WHERE id = ?").run('mission_failed: the command timed out after 30016 ms and was killed', other.id);
  const before = getOsDb().prepare('SELECT status FROM os_master_mission_backlog WHERE id = ?').get(other.id) as { status: string };
  rearmPlanRefusals(WS, 'test');
  const after = getOsDb().prepare('SELECT status FROM os_master_mission_backlog WHERE id = ?').get(other.id) as { status: string };
  assert.equal(before.status, 'blocked');
  assert.equal(after.status, 'blocked', 'a timeout is not a refused plan');
});
