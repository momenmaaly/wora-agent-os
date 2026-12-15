/**
 * A fixed cause puts its items back in the queue, once.
 *
 * The 30-second exec wall did not just fail the two assertion items it hit - it deleted them
 * from the queue's view. OPEN_STATUSES is pending/ready/running, so a `failed` item is not
 * open, the drain walks past it, and the next block ran research items at priority 90 while
 * the work the fix was for sat in `failed`. The drain now re-arms exactly the items whose
 * blocker names a command timeout this build handles, and nothing else, with REARM_CAP = 1
 * so a re-arm cannot become the loop it is meant to prevent.
 *
 * The drain-level test is the one that matters: it fails when the call is removed from
 * drainQueue, which is the same honesty check the timeout fix had.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-rearm-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb } = await import('./db.js');
const { registerMasterMission, getActiveMasterMission, addBacklogItem } = await import('./mission-runtime.js');
const { drainQueue, rearmTimeoutFailures, REARM_CAP } = await import('./queue-block.js');

const WS = 'rearm-ws';
registerMasterMission(WS, { key: 'rearm', title: 'Rearm', objective: 'Rearm timeout failures', objectives: [{ title: 'Work', priority: 100, milestones: [], backlog: [] }] }, 'test');
const master = getActiveMasterMission(WS)!;

function failedItem(title: string, blocker: string, rearmCount = 0): string {
  const item = addBacklogItem(WS, master.id, { title, objective: `Repair ${title}`, kind: 'engineering', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 2 }, 'test');
  getOsDb().prepare("UPDATE os_master_mission_backlog SET status = 'failed', blocker_reason = ?, rearm_count = ?, attempts = 1 WHERE id = ?").run(blocker, rearmCount, item.id);
  return item.id;
}
const statusOf = (id: string): { status: string; rearm_count: number } =>
  getOsDb().prepare('SELECT status, rearm_count FROM os_master_mission_backlog WHERE id = ?').get(id) as { status: string; rearm_count: number };

const TIMEOUT = 'mission_failed: task-tsk_1-execution: status=failed; Expected exit code 1 but the command reported no exit code: the command timed out after 30016 ms and was killed';
const OTHER = 'mission_failed: the patch did not apply: hunk 1 rejected';

test('a failed item whose blocker names the command timeout is re-armed, and one for another reason is not', () => {
  const timedOut = failedItem('timeout item', TIMEOUT);
  const other = failedItem('other item', OTHER);
  const report = rearmTimeoutFailures(WS, 'test');
  assert.deepEqual(report.rearmed.map((row) => row.id), [timedOut], 'only the timeout blocker is re-armed');
  assert.equal(report.timeoutShaped, 1, 'one candidate carried a timeout-shaped blocker');
  assert.ok(report.candidates >= 2, 'the report counts every failed engineering item, so a zero can be read');
  assert.ok(report.unmatched.some((text) => text.includes('the patch did not apply')), 'the blocker that did not match is kept, so the pattern can be checked against the real text');
  assert.equal(statusOf(timedOut).status, 'ready');
  assert.equal(statusOf(timedOut).rearm_count, 1);
  assert.equal(statusOf(other).status, 'failed', 'a cause that was never fixed stays failed');
  assert.equal(statusOf(other).rearm_count, 0);
});

test('the cap holds: an item that has been re-armed once is not re-armed again', () => {
  const again = failedItem('timeout item again', TIMEOUT, REARM_CAP);
  const report = rearmTimeoutFailures(WS, 'test');
  assert.equal(report.rearmed.some((row) => row.id === again), false, 'one re-arm, ever');
  assert.ok(report.atCap.some((row) => row.id === again), 'a match refused by the cap is reported as atCap, not as nothing');
  assert.equal(statusOf(again).status, 'failed');
  assert.equal(REARM_CAP, 1, 'the cap is one, stated here so a change to it is visible');
});

test('the drain re-arms before it reads the queue', async () => {
  const late = failedItem('timeout item in the drain', TIMEOUT);
  const result = await drainQueue({ workspaceId: WS, actor: 'test', maxTicks: 1, budgetMs: 5_000, execute: false });
  assert.equal(statusOf(late).status !== 'failed', true, 'a fixed cause must not stay invisible to the drain');
  assert.ok(result.before.items.some((item) => item.id === late && item.status !== 'failed'), 'the snapshot the drain works from already has it back');
});
