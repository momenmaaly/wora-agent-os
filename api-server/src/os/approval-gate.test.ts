/**
 * WORA OS — the approval gate for high-risk, non-financial actions.
 *
 * The gate used to be money-only: `requiresHumanApproval` returns true for
 * financial commitments, so a tool marked `risk: 'high'` that does not spend
 * money ran with no approval at all. These tests hold the door closed using a
 * synthetic high-risk tool registered here, so they keep proving the gate fires
 * regardless of how any shipped tool happens to be classified.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-approval-gate-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';

const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { listApprovals, decideApproval, payloadDigest } = await import('./governance.js');
const { getOsDb } = await import('./db.js');
const { createAgent } = await import('./registry.js');
const { registerPluginToolProvider, runTool } = await import('./tools.js');

const WS = 'wora-approval-gate';
const TOOL_ID = 'fixture.risky_write';
const FIXTURE_INPUT = { target: 'src/example.ts', note: 'write something that cannot be undone' };

/* A high-risk tool that spends no money: the exact case the gate missed. */
let executions = 0;
registerPluginToolProvider(
  () => [{
    id: TOOL_ID,
    name: 'Fixture high-risk write',
    description: 'Synthetic high-risk, non-financial tool used only by the approval gate tests.',
    inputSchema: { type: 'object', properties: { target: { type: 'string' }, note: { type: 'string' } }, required: ['target', 'note'], additionalProperties: false },
    permissions: ['workspace:write'],
    risk: 'high',
    timeoutMs: 5_000,
    idempotent: false,
    pluginId: 'approval-gate-fixture',
  }],
  async (_workspaceId: string, _toolId: string) => { executions += 1; return { ok: true }; },
);

before(() => {
  createAgent({
    workspaceId: WS,
    name: 'Gate Fixture Engineer',
    role: 'Runs the fixture tool for the approval gate tests',
    specialization: 'software_engineer',
    tools: [TOOL_ID],
    permissions: ['workspace:write'],
    actor: 'test',
  });
});

function seedMission(): string {
  const missionId = createMission({ workspaceId: WS, objective: 'Apply the approved fixture change to the workspace', actor: 'test' });
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
  const taskId = `tsk-gate-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?, 'software_engineer', 'planned', NULL, '[]', ?, ?, ?, 'gate fixture', ?, ?)`)
    .run(
      taskId, missionId, WS,
      'Apply the fixture change', 'Apply the approved fixture change to the workspace',
      JSON.stringify(['The fixture tool runs']), TOOL_ID, JSON.stringify(FIXTURE_INPUT), ts, ts,
    );
  return missionId;
}

test('a high-risk non-financial task stops at awaiting_approval instead of running', async () => {
  const before = executions;
  const missionId = seedMission();
  await executeMission(missionId, 'test');

  const waiting = getMissionDetail(WS, missionId)!;
  const task = waiting.tasks[0]!;
  assert.equal(task.status, 'blocked');
  assert.match(String(task.detail), /^awaiting_approval:apr/u);
  assert.equal(executions, before, 'the tool must not run before approval');

  const approval = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === missionId);
  assert.ok(approval, 'a pending approval must exist for the high-risk task');
  assert.equal(approval!.toolId, TOOL_ID);
  assert.equal(approval!.risk, 'high');
  assert.equal(approval!.actionClass, 'C');
  assert.equal(approval!.payloadDigest, payloadDigest(FIXTURE_INPUT), 'the approval must be bound to the exact payload');
});

test('an approved high-risk action unlocks the tool once and refuses a replay', async () => {
  const before = executions;
  const missionId = seedMission();
  await executeMission(missionId, 'test');
  const approval = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === missionId);
  assert.ok(approval);
  const taskId = getMissionDetail(WS, missionId)!.tasks[0]!.id;

  decideApproval(WS, approval!.id, 'approved', 'approved by the approval-gate test', 'admin');

  const ctx = {
    workspaceId: WS, actor: 'Gate Fixture Engineer',
    permissions: new Set(['workspace:write']), toolAllowlist: new Set([TOOL_ID]),
    missionId, taskId, actionClass: 'C' as const, requiresApproval: true,
    approvedAction: { approvalId: approval!.id, payloadDigest: approval!.payloadDigest, scope: approval!.scope },
  };
  const first = await runTool(TOOL_ID, FIXTURE_INPUT, ctx);
  assert.equal(first.ok, true, String(first.error));
  assert.equal(executions, before + 1, 'the tool must run exactly once after approval');

  const consumed = listApprovals(WS, { status: 'all', limit: 20 }).find((entry) => entry.id === approval!.id);
  assert.ok(consumed?.consumedAt, 'the approval must be consumed exactly at execution');

  const replay = await runTool(TOOL_ID, FIXTURE_INPUT, ctx);
  assert.equal(replay.ok, false, 'a consumed approval must not authorize a second run');
  assert.equal((replay as { code?: string }).code, 'APPROVAL_REQUIRED');
  assert.equal(executions, before + 1, 'the replay must not reach the tool');
});

test('denying the high-risk task fails it without running the tool', async () => {
  const before = executions;
  const missionId = seedMission();
  await executeMission(missionId, 'test');
  const approval = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === missionId);
  assert.ok(approval);

  decideApproval(WS, approval!.id, 'denied', 'denied by the approval-gate test', 'admin');
  await executeMission(missionId, 'test');

  const detail = getMissionDetail(WS, missionId)!;
  assert.equal(detail.tasks[0]!.status, 'failed');
  assert.equal(executions, before, 'the tool must not run after a denial');
});

process.on('exit', () => rmSync(TMP, { recursive: true, force: true }));
