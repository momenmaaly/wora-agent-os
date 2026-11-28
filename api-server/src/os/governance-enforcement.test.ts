/**
 * WORA OS — governance enforcement tests.
 *
 * These are adversarial: they attempt replay, payload substitution, scope
 * widening, expiry abuse, budget abuse and direct high-risk tool execution.
 * The expected behavior is always a closed door, never a silent fallback.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-governance-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, getMissionDetail } = await import('./orchestrator.js');
const {
  createApproval, decideApproval, consumeApproval, actionScope, payloadDigest,
  getActionBudget, setActionBudget, requiresHumanApproval, getAutonomyPolicy, setAutonomyPolicy, getApproval, isApprovalExpired,
} = await import('./governance.js');
const { runTool } = await import('./tools.js');
const { getOsDb } = await import('./db.js');
const { MIGRATIONS } = await import('./migrations.js');

const WS = 'wora-governance-test';

before(() => {
  setAutonomyPolicy(WS, 'balanced', 'test');
});

function taskFixture() {
  const missionId = createMission({ workspaceId: WS, objective: 'Inspect my computer and identify potential problems', actor: 'test' });
  const detail = getMissionDetail(WS, missionId)!;
  return { missionId, taskId: detail.tasks[0]!.id };
}

test('approvals are bound to action class, payload digest, scope and expiry', () => {
  const { missionId, taskId } = taskFixture();
  const payload = { command: 'node', args: ['--test', 'test/app.test.mjs'] };
  const scope = actionScope(missionId, taskId, 'host.exec');
  const approval = createApproval({
    workspaceId: WS, missionId, taskId, toolId: 'host.exec', actionSummary: 'Run tests',
    risk: 'high', toolInput: payload, requestedBy: 'agent',
  });
  assert.equal(approval.actionClass, 'C');
  assert.equal(approval.scope, scope);
  assert.equal(approval.payloadDigest, payloadDigest(payload));
  assert.ok(approval.expiresAt && Date.parse(approval.expiresAt) > Date.now());
  assert.equal(approval.amountUsd, null);
});

test('payload substitution, scope widening and cross-task replay are rejected', () => {
  const { missionId, taskId } = taskFixture();
  const payload = { command: 'node', args: ['--test', 'test/app.test.mjs'] };
  const scope = actionScope(missionId, taskId, 'host.exec');
  const approval = createApproval({ workspaceId: WS, missionId, taskId, toolId: 'host.exec', actionSummary: 'Run tests', risk: 'high', toolInput: payload, requestedBy: 'agent' });
  decideApproval(WS, approval.id, 'approved', 'reviewed', 'reviewer');
  assert.throws(() => consumeApproval(WS, approval.id, {
    payload: { command: 'node', args: ['--test', 'other.test.mjs'] }, scope, actionClass: 'C', actor: 'agent', missionId, taskId,
  }), /payload digest/);
  assert.throws(() => consumeApproval(WS, approval.id, {
    payload, scope: actionScope(missionId, 'another-task', 'host.exec'), actionClass: 'C', actor: 'agent', missionId, taskId,
  }), /scope/);
  assert.throws(() => consumeApproval(WS, approval.id, {
    payload, scope, actionClass: 'B', actor: 'agent', missionId, taskId,
  }), /action class/);
  assert.throws(() => consumeApproval(WS, approval.id, {
    payload, scope, actionClass: 'C', actor: 'agent', missionId: 'another-mission', taskId,
  }), /mission/);
});

test('an approval is single-use and cannot be replayed', () => {
  const { missionId, taskId } = taskFixture();
  const payload = { command: 'node', args: ['--test', 'test/app.test.mjs'] };
  const scope = actionScope(missionId, taskId, 'host.exec');
  const approval = createApproval({ workspaceId: WS, missionId, taskId, toolId: 'host.exec', actionSummary: 'Run tests', risk: 'high', toolInput: payload, requestedBy: 'agent' });
  decideApproval(WS, approval.id, 'approved', 'reviewed', 'reviewer');
  const consumed = consumeApproval(WS, approval.id, { payload, scope, actionClass: 'C', actor: 'agent', missionId, taskId });
  assert.ok(consumed.consumedAt);
  assert.throws(() => consumeApproval(WS, approval.id, { payload, scope, actionClass: 'C', actor: 'agent', missionId, taskId }), /already consumed/);
});


test('legacy pending approvals with a missing expiry are invalidated and fail closed', () => {
  const { missionId, taskId } = taskFixture();
  const payload = { command: 'node', args: ['--test', 'test/app.test.mjs'] };
  const approval = createApproval({
    workspaceId: WS, missionId, taskId, toolId: 'host.exec', actionSummary: 'Legacy approval',
    risk: 'high', toolInput: payload, requestedBy: 'agent',
  });
  const db = getOsDb();
  db.exec('DROP TRIGGER IF EXISTS os_approvals_pending_expiry_required');
  db.exec('DROP TRIGGER IF EXISTS os_approvals_pending_expiry_update_required');
  try {
    db.prepare('UPDATE os_approvals SET expires_at = NULL WHERE id = ?').run(approval.id);
    assert.equal(isApprovalExpired(null), true, 'missing expiry must be treated as expired');
    assert.equal(isApprovalExpired(undefined), true);
    assert.equal(isApprovalExpired('not-a-date'), true);
    assert.throws(() => decideApproval(WS, approval.id, 'approved', 'late', 'reviewer'), /expired/);
    MIGRATIONS.find((migration) => migration.version === 15)!.up(db, () => {});
    const invalidated = getApproval(WS, approval.id)!;
    assert.equal(invalidated.status, 'expired');
    assert.match(invalidated.decisionNote, /legacy approval had no usable expiry/);
    assert.equal(invalidated.decidedBy, 'system:approval-expiry-migration');
    assert.ok(!db.prepare("SELECT 1 FROM os_approvals WHERE id = ? AND status = 'pending'").get(approval.id));
    assert.throws(() => db.prepare(`INSERT INTO os_approvals
      (id, workspace_id, action_summary, status, expires_at, created_at)
      VALUES (?, ?, 'no expiry', 'pending', NULL, ?)`)
      .run('apr_missing_expiry', WS, new Date().toISOString()), /pending approval requires a valid future expires_at/);
    assert.throws(() => db.prepare(`INSERT INTO os_approvals
      (id, workspace_id, action_summary, status, expires_at, created_at)
      VALUES (?, ?, 'bad expiry', 'pending', 'not-a-date', ?)`)
      .run('apr_malformed_expiry', WS, new Date().toISOString()), /pending approval requires a valid future expires_at/);
    assert.throws(() => db.prepare(`INSERT INTO os_approvals
      (id, workspace_id, action_summary, status, expires_at, created_at)
      VALUES (?, ?, 'past expiry', 'pending', ?, ?)`)
      .run('apr_past_expiry', WS, '2020-01-01T00:00:00.000Z', new Date().toISOString()), /pending approval requires a valid future expires_at/);
  } finally {
    // The migration is idempotent and restores the database-edge guard.
    MIGRATIONS.find((migration) => migration.version === 15)!.up(db, () => {});
  }
});

test('expired approvals cannot be decided or consumed', () => {
  const { missionId, taskId } = taskFixture();
  const payload = { command: 'node', args: ['--test', 'test/app.test.mjs'] };
  const scope = actionScope(missionId, taskId, 'host.exec');
  const approval = createApproval({ workspaceId: WS, missionId, taskId, toolId: 'host.exec', actionSummary: 'Run tests', risk: 'high', toolInput: payload, requestedBy: 'agent' });
  const db = getOsDb();
  // The database guard rejects writing a past expiry to a pending row, so
  // simulate the legacy state directly and restore the guard afterwards.
  db.exec('DROP TRIGGER IF EXISTS os_approvals_pending_expiry_required');
  db.exec('DROP TRIGGER IF EXISTS os_approvals_pending_expiry_update_required');
  try {
    db.prepare('UPDATE os_approvals SET expires_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', approval.id);
    assert.throws(() => decideApproval(WS, approval.id, 'approved', 'late', 'reviewer'), /expired/);
    db.prepare("UPDATE os_approvals SET status = 'approved' WHERE id = ?").run(approval.id);
    assert.throws(() => consumeApproval(WS, approval.id, { payload, scope, actionClass: 'C', actor: 'agent', missionId, taskId }), /expired/);
  } finally {
    MIGRATIONS.find((migration) => migration.version === 15)!.up(db, () => {});
  }
});

test('budgets fail closed by default and can be raised explicitly', () => {
  const { missionId, taskId } = taskFixture();
  assert.equal(getActionBudget(WS).maxAmountUsd, 0);
  assert.throws(() => createApproval({
    workspaceId: WS, missionId, taskId, toolId: 'test.action', actionSummary: 'Spend', risk: 'high',
    toolDescription: 'Test action', toolInput: { target: 'test', amountUsd: 5 }, requestedBy: 'agent',
  }), /action budget/);

  setActionBudget(WS, { maxAmountUsd: 100, maxApprovalsPerMission: 1 }, 'admin');
  const allowed = createApproval({
    workspaceId: WS, missionId, taskId, toolId: 'test.action', actionSummary: 'Spend 50', risk: 'high',
    toolDescription: 'Test action', toolInput: { target: 'test', amountUsd: 50 }, requestedBy: 'agent',
  });
  assert.equal(allowed.amountUsd, 50);
  assert.throws(() => createApproval({
    workspaceId: WS, missionId, taskId, toolId: 'test.action', actionSummary: 'Spend 101', risk: 'high',
    toolDescription: 'Test action', toolInput: { target: 'test', amountUsd: 101 }, requestedBy: 'agent',
  }), /action budget/);
  assert.throws(() => createApproval({
    workspaceId: WS, missionId, taskId, toolId: 'test.action', actionSummary: 'Second approval', risk: 'high',
    toolDescription: 'Test action', toolInput: { target: 'test' }, requestedBy: 'agent',
  }), /approval budget/);
});

test('autopilot cannot bypass a financial action', () => {
  setAutonomyPolicy(WS, 'autopilot', 'test');
  assert.equal(getAutonomyPolicy(WS), 'autopilot');
  assert.equal(requiresHumanApproval(WS, 'high'), false);
  assert.equal(requiresHumanApproval(WS, 'high', { action: 'Run tests', reversible: false, spendsMoney: false }), false);
  assert.equal(requiresHumanApproval(WS, 'medium'), false);
  assert.equal(requiresHumanApproval(WS, 'medium', { action: 'Pay', spendsMoney: true }), true);
  assert.equal(requiresHumanApproval(WS, 'high', { action: 'Buy license', spendsMoney: true, amountUsd: 10 }), true);
  setAutonomyPolicy(WS, 'balanced', 'test');
});

test('the tool boundary rejects direct financial execution without a valid approval', async () => {
  const { missionId, taskId } = taskFixture();
  const result = await runTool('cloud.exec', { command: 'pay invoice 42' }, {
    workspaceId: WS, actor: 'test', permissions: new Set(['runtime:execute']), missionId, taskId,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'APPROVAL_REQUIRED');
});

test('a class C action is refused at the tool boundary even when the tool itself is low risk', async () => {
  const { missionId, taskId } = taskFixture();
  const result = await runTool('meta.understand_problem', { objective: 'Inspect my computer and identify potential problems' }, {
    workspaceId: WS, actor: 'test', permissions: new Set(), missionId, taskId, actionClass: 'C',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'APPROVAL_REQUIRED');
});

test('canonical digests ignore key order and reject a caller-supplied mismatch', () => {
  assert.equal(payloadDigest({ b: 2, a: { d: 4, c: 3 } }), payloadDigest({ a: { c: 3, d: 4 }, b: 2 }));
  assert.notEqual(payloadDigest({ a: 1 }), payloadDigest({ a: 2 }));
  assert.throws(() => createApproval({
    workspaceId: WS, actionSummary: 'Mismatch', risk: 'high', toolDescription: 'Test action', toolInput: { target: 'test', a: 1 }, payloadDigest: payloadDigest({ target: 'test', a: 2 }), requestedBy: 'agent',
  }), /payload digest/);
});

test('a decision is single-use and a lowered budget blocks an already-approved amount', () => {
  setActionBudget(WS, { maxAmountUsd: 100, maxApprovalsPerMission: 5 }, 'admin');
  const approval = createApproval({
    workspaceId: WS, actionSummary: 'Spend 50', risk: 'high', toolDescription: 'Test action', toolInput: { target: 'test', amountUsd: 50 }, requestedBy: 'agent',
  });
  decideApproval(WS, approval.id, 'approved', 'ok', 'reviewer');
  assert.throws(() => decideApproval(WS, approval.id, 'denied', 'late', 'reviewer'), /already decided/);
  setActionBudget(WS, { maxAmountUsd: 0 }, 'admin');
  assert.throws(() => consumeApproval(WS, approval.id, {
    payload: { target: 'test', amountUsd: 50 }, scope: approval.scope, actionClass: 'C', actor: 'agent',
  }), /current workspace action budget/);
  assert.equal(getApproval(WS, approval.id)!.consumedAt, null);
  setActionBudget(WS, { maxAmountUsd: 100 }, 'admin');
});

test('a valid approval reaches the tool boundary, but a substituted payload does not', async () => {
  const { missionId, taskId } = taskFixture();
  setActionBudget(WS, { maxApprovalsPerMission: 5 }, 'admin');
  const payload = { command: 'pay invoice 42', target: 'auto' };
  const scope = actionScope(missionId, taskId, 'cloud.exec');
  const approval = createApproval({ workspaceId: WS, missionId, taskId, toolId: 'cloud.exec', actionSummary: 'Pay invoice', toolDescription: 'Run a financial command in the cloud computer', risk: 'high', toolInput: payload, requestedBy: 'agent' });
  decideApproval(WS, approval.id, 'approved', 'reviewed', 'reviewer');
  const allowed = await runTool('cloud.exec', payload, {
    workspaceId: WS, actor: 'agent', permissions: new Set(['runtime:execute']), missionId, taskId,
    approvedAction: { approvalId: approval.id, payloadDigest: approval.payloadDigest, scope: approval.scope },
  });
  assert.notEqual(allowed.code, 'APPROVAL_REQUIRED');
  assert.ok(getApproval(WS, approval.id)!.consumedAt, 'the tool boundary must consume the approval');

  const replay = await runTool('cloud.exec', payload, {
    workspaceId: WS, actor: 'agent', permissions: new Set(['runtime:execute']), missionId, taskId,
    approvedAction: { approvalId: approval.id, payloadDigest: approval.payloadDigest, scope: approval.scope },
  });
  assert.equal(replay.code, 'APPROVAL_REQUIRED');

  const second = createApproval({ workspaceId: WS, missionId, taskId, toolId: 'cloud.exec', actionSummary: 'Pay invoice again', toolDescription: 'Run a financial command in the cloud computer', risk: 'high', toolInput: payload, requestedBy: 'agent' });
  decideApproval(WS, second.id, 'approved', 'reviewed', 'reviewer');
  const substituted = await runTool('cloud.exec', { command: 'pay invoice 99', target: 'auto' }, {
    workspaceId: WS, actor: 'agent', permissions: new Set(['runtime:execute']), missionId, taskId,
    approvedAction: { approvalId: second.id, payloadDigest: second.payloadDigest, scope: second.scope },
  });
  assert.equal(substituted.code, 'APPROVAL_REQUIRED');
  assert.equal(getApproval(WS, second.id)!.consumedAt, null);
});
