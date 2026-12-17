/**
 * One number that was two histories, and a counter that could not say what it counted.
 *
 * Two findings from block 56, both about a measurement rather than a behaviour:
 *
 *   - 66 items sat at the re-arm cap and 53 of them had no linked health finding. They could not be
 *     accounted for because `recordHealthRun` deleted a finding's `backlog_id` when the finding
 *     closed, so an item whose measurement was taken and then closed looked exactly like an item
 *     nobody had ever measured. Migration 34 keeps the link and records when it closed.
 *   - The daily mission cap is one counter across every kind of work, and the block could not say
 *     what the 48 were spent on. A summary mission and a repair mission each cost one of the 48,
 *     and the split was printed nowhere.
 *
 * These tests hold the split and the composition in place. The cap itself is unchanged: whether a
 * summary should cost one of 48 is the owner's question, and this only makes it measurable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-rearm-split-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb } = await import('./db.js');
const { recordHealthRun, linkBacklogItem, listFindings } = await import('./health-findings.js');
const { rearmCapSummary, REARM_CAP } = await import('./queue-block.js');
const { executionBudgetSnapshot } = await import('./execution-budget.js');

const NOW = '2026-12-17T05:00:00.000Z';

function master(workspaceId: string, id: string): void {
  getOsDb().prepare(`INSERT INTO os_master_missions (id, workspace_id, mission_key, title, objective, version, status, phase, budget_usd_month, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 'queue', 'keep work moving', 1, 'active', '', 30, 'owner', ?, ?)`)
    .run(id, workspaceId, `key-${id}`, NOW, NOW);
}

/** An item that has already spent its one re-arm: attempted, failed, re-armed, failed again. */
function cappedItem(workspaceId: string, masterId: string, id: string): void {
  getOsDb().prepare(`INSERT INTO os_master_mission_backlog
    (id, master_id, workspace_id, title, objective, status, priority, rearm_count, attempts, blocker_reason, created_at, updated_at)
    VALUES (?, ?, ?, 'an item', 'objective', 'blocked', 100, ?, 2, 'the command timed out after 30016 ms and was killed', ?, ?)`)
    .run(id, masterId, workspaceId, REARM_CAP, NOW, NOW);
}

const failure = { kind: 'test-assertion' as const, file: 'src/os/example.test.ts', test: 'a failing test', detail: 'expected 1, got 2' };

test('an item whose measurement was taken and then closed is countable apart from one never measured', async () => {
  const ws = 'rearm-split';
  master(ws, 'mmn_split');
  cappedItem(ws, 'mmn_split', 'bkl_measured_then_closed');
  cappedItem(ws, 'mmn_split', 'bkl_never_measured');

  recordHealthRun({ workspaceId: ws, commit: 'commit-a', reproduced: [failure], flaky: [], now: '2026-12-17T01:00:00.000Z' });
  const opened = listFindings(ws).find((row) => row.state === 'open');
  assert.ok(opened, 'the failure was filed as an open finding');
  linkBacklogItem(ws, opened!.fingerprint, 'bkl_measured_then_closed');
  recordHealthRun({ workspaceId: ws, commit: 'commit-b', reproduced: [], flaky: [], now: '2026-12-17T02:00:00.000Z' });

  const closed = listFindings(ws).find((row) => row.fingerprint === opened!.fingerprint);
  assert.equal(closed?.state, 'closed', 'the finding closed when it stopped reproducing');
  assert.equal(closed?.backlogId, 'bkl_measured_then_closed',
    'the link survives the close; that is what makes the two histories separable');

  const summary = rearmCapSummary(ws);
  assert.equal(summary.atCap, 2, 'both items have spent their re-arms');
  assert.equal(summary.withLinkedFinding, 0, 'neither has a current measurement');
  assert.equal(summary.measuredThenClosed, 1, 'one was measured and the measurement closed');
  assert.equal(summary.neverMeasured, 1, 'one was never measured at all');
  assert.equal(summary.withoutLinkedFinding, 2, 'and the single bucket it used to be still adds up');
});

test('a closed finding cannot answer its item a second time, and a returning defect does not inherit it', async () => {
  const ws = 'rearm-reopen';
  master(ws, 'mmn_reopen');
  cappedItem(ws, 'mmn_reopen', 'bkl_answered');

  recordHealthRun({ workspaceId: ws, commit: 'commit-a', reproduced: [failure], flaky: [], now: '2026-12-17T01:00:00.000Z' });
  const fingerprint = listFindings(ws).find((row) => row.state === 'open')!.fingerprint;
  linkBacklogItem(ws, fingerprint, 'bkl_answered');
  recordHealthRun({ workspaceId: ws, commit: 'commit-b', reproduced: [], flaky: [], now: '2026-12-17T02:00:00.000Z' });

  // The same predicate `openItemFor` and `proposalsFor` use: only an open finding may hand back an item.
  const reusable = getOsDb().prepare(
    "SELECT COUNT(*) AS n FROM os_health_findings WHERE workspace_id = ? AND fingerprint = ? AND backlog_id IS NOT NULL AND state = 'open'",
  ).get(ws, fingerprint) as { n?: number };
  assert.equal(Number(reusable.n ?? 0), 0, 'a closed finding does not hand back its answered item');

  recordHealthRun({ workspaceId: ws, commit: 'commit-c', reproduced: [failure], flaky: [], now: '2026-12-17T03:00:00.000Z' });
  const reopened = listFindings(ws).find((row) => row.fingerprint === fingerprint);
  assert.equal(reopened?.state, 'open', 'the defect came back, so the finding reopened');
  assert.equal(reopened?.backlogId, null, 'and it did not inherit the item that already answered it');
});

test('the daily mission counter carries its own composition by tool', async () => {
  const ws = 'counter-composition';
  const db = getOsDb();
  const mission = (id: string, tool: string): void => {
    db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, created_at, updated_at)
      VALUES (?, ?, 'objective', 'completed', 'autonomy', ?, ?)`).run(id, ws, NOW, NOW);
    db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, tool, tool_input, created_at, updated_at)
      VALUES (?, ?, ?, 0, 't', 'o', 'research', 'completed', ?, '{}', ?, ?)`).run(`tsk_${id}`, id, ws, tool, NOW, NOW);
  };
  mission('msn_summary_a', 'text.extract_summary');
  mission('msn_summary_b', 'text.extract_summary');
  mission('msn_repair', 'code.repair');
  // A mission created by a person is not part of the autonomous counter at all.
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, created_at, updated_at)
    VALUES ('msn_owner', ?, 'objective', 'completed', 'owner', ?, ?)`).run(ws, NOW, NOW);

  const snapshot = executionBudgetSnapshot(ws);
  assert.equal(snapshot.usage.missionsToday, 3, 'one counter, across every kind of work, owner missions excluded');
  assert.deepEqual(snapshot.usage.missionsTodayByTool, { 'text.extract_summary': 2, 'code.repair': 1 },
    'and the same counter now says what it counted');
  assert.equal(snapshot.limits.maxMissionsPerDay, 48, 'the cap itself is unchanged: this only makes it measurable');
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
