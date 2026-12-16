/**
 * The machine proposes its own next question, and writes down what it expects before it runs.
 *
 * Two halves, and the second is the one that decides whether any of it is real. A proposal is
 * only worth making if the machine's prediction can come back wrong: a verdict that can only
 * say 'held' is a column that decorates the page. So these tests hold the loop to four things -
 * it stays quiet when the queue has work, it proposes from what it measured, its prediction is
 * written before the first task and cannot change after, and the verdict can say 'disagreed'
 * with both values still on the row.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-invention-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { drainQueue, readQueue, seedQueueItem } = await import('./queue-block.js');
const { registerMasterMission, addBacklogItem, getActiveMasterMission } = await import('./mission-runtime.js');
const { recordHealthRun, linkBacklogItem, listFindings } = await import('./health-findings.js');
const { compareCandidates, chooseCandidate, proposeFromHealth, PROPOSAL_CAP } = await import('./propose-from-health.js');
const { recordExpectation, readExpectation, verdictFor, expectationForHealthItem } = await import('./expectation.js');
const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { getOsDb } = await import('./db.js');

const finding = (file: string, name: string, detail = 'expected true, got false') => ({ kind: 'test-assertion' as const, file, test: name, detail });

function masterFor(workspaceId: string, key: string): string {
  const existing = getActiveMasterMission(workspaceId);
  if (existing) return existing.id;
  return registerMasterMission(workspaceId, {
    key, title: 'Invention loop', objective: 'Propose the next question and record what it expects.',
    objectives: [{ title: 'Invention', priority: 100, milestones: [], backlog: [] }],
  }, 'test').id;
}

test('the ranking puts a proven finding above one seen once, and a shared file above a lone one', () => {
  const base = { fingerprint: 'a', file: 'src/os/a.test.ts', test: 't', kind: 'test-assertion', lastSeenAt: '2026-12-16T00:00:00Z' };
  const proven = { ...base, fingerprint: 'proven', proven: true, unblocks: 0, untried: true };
  const once = { ...base, fingerprint: 'once', proven: false, unblocks: 0, untried: true };
  assert.equal(chooseCandidate([once, proven])?.fingerprint, 'proven', 'proven beats unproven');
  const lonely = { ...base, fingerprint: 'lonely', proven: true, unblocks: 0, untried: true };
  const unblocks = { ...base, fingerprint: 'unblocks', proven: true, unblocks: 3, untried: true };
  assert.equal(chooseCandidate([lonely, unblocks])?.fingerprint, 'unblocks', 'a fix that closes more than one finding comes first');
  const tried = { ...base, fingerprint: 'tried', proven: true, unblocks: 0, untried: false };
  const untried = { ...base, fingerprint: 'untried', proven: true, unblocks: 0, untried: true };
  assert.equal(chooseCandidate([tried, untried])?.fingerprint, 'untried', 'a fingerprint that has never been proposed comes first');
  assert.equal(compareCandidates(proven, once) > 0, true);
});

test('the loop is quiet when the queue has a ready item, and the queued item is what runs', { timeout: 90_000 }, async () => {
  const ws = 'invention-quiet';
  const masterId = masterFor(ws, 'invention-quiet');
  // A measured failure the machine could propose from, sitting behind real queued work.
  recordHealthRun({ workspaceId: ws, commit: 'deadbeef', reproduced: [finding('src/os/proposal-target.test.ts', 'a queued item wins')], flaky: [] });
  const seeded = seedQueueItem({ workspaceId: ws, actor: 'test' });

  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2 });

  assert.equal(result.proposed, null, 'no proposal may be made while the queue has a ready item');
  const proposedItems = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_master_mission_backlog WHERE workspace_id = ? AND requested_by = 'agent'").get(ws) as { n: number };
  assert.equal(Number(proposedItems.n), 0, 'the machine proposed nothing, so no item may claim it did');
  assert.ok(result.ticks.some((tick) => tick.backlogId === seeded.item.id), `the queued item must be the one served: ${JSON.stringify(result.ticks)}`);
  assert.equal(listFindings(ws, 'open').length, 1, 'the finding is still open and still available to a later block');
  assert.ok(masterId);
});

test('an empty queue proposes the newest proven finding, and the proposal is an ordinary item', { timeout: 90_000 }, async () => {
  const ws = 'invention-propose';
  const masterId = masterFor(ws, 'invention-propose');
  recordHealthRun({ workspaceId: ws, commit: 'c1', reproduced: [finding('src/os/old.test.ts', 'old failure')], flaky: [] });
  recordHealthRun({ workspaceId: ws, commit: 'c2', reproduced: [finding('src/os/new.test.ts', 'new failure')], flaky: [] });

  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 1 });

  assert.ok(result.proposed?.proposed, `nothing was proposed: ${result.proposed?.reason}`);
  const itemId = result.proposed!.itemId!;
  const row = getOsDb().prepare('SELECT id, requested_by, kind, requires_model, objective FROM os_master_mission_backlog WHERE id = ?').get(itemId) as Record<string, unknown>;
  assert.equal(row['requested_by'], 'agent', 'the record must say the machine asked for this work');
  assert.equal(row['requires_model'], 1, 'a repair of a measured failure needs a model, like every health-filed item');
  assert.match(String(row['objective']), /new\.test\.ts/u, 'the objective names the file that failed');
  assert.match(String(row['objective']), /Do not name a path you have not seen/u, 'and it does not hand the planner an invented source path');
  // It is an ordinary item: the same queue, the same mission path, nothing special.
  assert.ok(result.after.items.some((item) => item.id === itemId), 'the proposal is in the queue like any other item');
  assert.ok(masterId);
});

test('the machine does not re-propose its own open work', { timeout: 90_000 }, async () => {
  const ws = 'invention-norepeat';
  const masterId = masterFor(ws, 'invention-norepeat');
  recordHealthRun({ workspaceId: ws, commit: 'c1', reproduced: [finding('src/os/open.test.ts', 'still open')], flaky: [] });
  const [open] = listFindings(ws, 'open');
  const item = addBacklogItem(ws, masterId, { title: 'Already queued', objective: 'Summarize the queued note.', kind: 'verification', status: 'ready', requiresModel: false }, 'test');
  linkBacklogItem(ws, open!.fingerprint, item.id);

  const outcome = proposeFromHealth({ workspaceId: ws, masterId, actor: 'test' });

  assert.equal(outcome.proposed, false, 'an open item for the same fingerprint means there is nothing to propose');
  assert.match(outcome.reason, /already open in the queue/u);
});

test('the expectation is written before the first task runs and the database refuses every later write', { timeout: 60_000 }, async () => {
  const ws = 'invention-expectation';
  const masterId = masterFor(ws, 'invention-expectation');
  const missionId = createMission({ workspaceId: ws, objective: 'Summarize the note in the workspace.', requestedBy: 'test' });
  const expectation = expectationForHealthItem({
    workspaceId: ws,
    item: { id: 'bkl_test', objective: 'x', attempts: 0, maxAttempts: 2 },
    finding: { file: 'src/os/target.test.ts', test: 'the target passes', fingerprint: 'fp1', kind: 'test-assertion', state: 'open' },
  });
  assert.equal(recordExpectation(missionId, expectation), true);
  const written = readExpectation(missionId)!;
  assert.equal(written.expectedOutcome, 'verified');
  assert.ok(written.expectationAt, 'the row says when it was written');
  assert.match(String(written.expectation), /the target passes/u, 'the expectation names the observable that decides it');

  // The second write is refused by the guard, and the row it would have changed is unchanged.
  assert.throws(() => recordExpectation(missionId, { ...expectation, expectedOutcome: 'failed' }), /cannot change|left planning/u);
  assert.equal(readExpectation(missionId)!.expectedOutcome, 'verified');

  // And it is the database, not a code path, that makes it immutable: a raw UPDATE is refused.
  assert.throws(
    () => getOsDb().prepare("UPDATE os_missions SET expected_outcome = 'failed' WHERE id = ?").run(missionId),
    /cannot change/u,
  );
  assert.equal(readExpectation(missionId)!.expectedOutcome, 'verified');
  assert.ok(masterId);
});

test('a mission that fails the check it predicted comes back disagreed, with both values kept', { timeout: 120_000 }, async () => {
  const ws = 'invention-disagreed';
  const masterId = masterFor(ws, 'invention-disagreed');
  recordHealthRun({ workspaceId: ws, commit: 'c1', reproduced: [finding('src/os/predicted.test.ts', 'the predicted check')], flaky: [] });
  const [open] = listFindings(ws, 'open');
  // A recovery item is the shape that reaches finalize without a source-changing plan, so the
  // record marks the mission failed - the outcome the prediction is checked against.
  const item = addBacklogItem(ws, masterId, {
    title: 'Recover the predicted check',
    objective: 'Diagnose why this task failed and propose a different, verifiable approach: make the failing test-assertion check in src/os/predicted.test.ts pass.',
    kind: 'recovery', requiresModel: false, status: 'ready',
  }, 'test');
  linkBacklogItem(ws, open!.fingerprint, item.id);

  const result = await drainQueue({ workspaceId: ws, actor: 'test', maxTicks: 2 });
  const after = result.after.items.find((entry) => entry.id === item.id)!;
  assert.ok(after.missionId, `no mission was created: ${JSON.stringify(result.ticks)}`);
  const row = readExpectation(after.missionId!)!;
  const detail = getMissionDetail(ws, after.missionId!)!;

  assert.equal(row.expectedOutcome, 'verified', 'the prediction was written before the mission ran');
  assert.equal(row.verdict, 'disagreed', `the prediction must be able to be wrong: ${JSON.stringify(row)}`);
  assert.equal(row.outcomeStatus, 'degraded', 'and the outcome that refuted it is still on the row');
  assert.equal(detail.expectation?.verdict, 'disagreed', 'a reader sees the verdict beside the outcome');
  assert.equal(detail.expectation?.expectedOutcome, 'verified', 'with the value it expected, not just the verdict');
  // The comparison itself, on its three values.
  assert.equal(verdictFor('verified', 'verified'), 'held');
  assert.equal(verdictFor('verified', 'degraded'), 'disagreed');
  assert.equal(verdictFor('verified', 'unverified'), 'unknown', 'nobody checked is not a disagreement');
  assert.equal(verdictFor(null, 'failed'), 'unknown', 'no prediction means nothing to disagree with');
  assert.ok(PROPOSAL_CAP >= 1);
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
