/**
 * A rearm must not re-serve the plan that was just refused.
 *
 * The loop: the rearm made a refused item ready again but left its prescribed plan attached,
 * mission-runtime takes the deterministic route when an item already carries a plan, and the
 * guard refuses that plan for the same reason - so six items were refused twice in one block and
 * would have been refused every block after. The rearm clears the plan for repair objectives,
 * and the refusal now says the item carried a prescribed plan, so the fact is visible.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-rearm-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
const { rearmPlanRefusals } = await import('./queue-block.js');
const { getOsDb, resetOsDbForTests } = await import('./db.js');

const PLAN = JSON.stringify([{ title: 'Observe', objective: 'run the test', specialization: 'software_engineer', tool: 'text.extract_summary', toolInput: {}, dependsOn: [], acceptance: ['it runs'], detail: 'observe' }]);

function master(): void {
  getOsDb().prepare("INSERT OR IGNORE INTO os_master_missions (id, workspace_id, mission_key, title, objective, created_at, updated_at) VALUES ('mmn_test','ws','k','Queue','Objective','2026-12-16T00:00:00Z','2026-12-16T00:00:00Z')").run();
}

function item(id: string, objective: string, evidence: Record<string, unknown>): void {
  master();
  getOsDb().prepare(`INSERT INTO os_master_mission_backlog (id, workspace_id, master_id, title, objective, kind, status, priority, requires_model, attempts, max_attempts, rearm_count, blocker_reason, evidence, created_at, updated_at)
    VALUES (?, 'ws', 'mmn_test', 't', ?, 'engineering', 'blocked', 100, 1, 1, 3, 0, 'repair_plan_refused: nothing can change source', ?, '2026-12-16T00:00:00Z', '2026-12-16T00:00:00Z')`)
    .run(id, objective, JSON.stringify(evidence));
}

function evidenceOf(id: string): Record<string, unknown> {
  const row = getOsDb().prepare('SELECT evidence, status FROM os_master_mission_backlog WHERE id = ?').get(id) as { evidence: string; status: string };
  return JSON.parse(row.evidence) as Record<string, unknown>;
}

test('a rearmed repair item loses the plan that was refused, and keeps its refusal count', () => {
  try {
    item('bkl_repair', 'Make the failing check in src/os/x.test.ts pass; repair the defect', { plan: JSON.parse(PLAN), planRefusals: 2 });
    item('bkl_other', 'Summarise the last week of activity', { plan: JSON.parse(PLAN) });
    rearmPlanRefusals('ws', 'test');
    const repair = evidenceOf('bkl_repair');
    assert.equal('plan' in repair, false, 'the refused plan is not re-served');
    assert.equal(repair['planRefusals'], 2, 'the count survives the rearm, so the bound still bites');
    const other = evidenceOf('bkl_other');
    assert.ok(Array.isArray(other['plan']), 'a non-repair item keeps the plan it is meant to run');
  } finally { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); }
});
