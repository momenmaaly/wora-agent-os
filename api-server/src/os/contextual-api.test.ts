/**
 * WORA OS — contextual evidence and decision-quality API contracts.
 *
 * These tests exercise the real router, workspace scoping, RBAC and the
 * evidence ledger. They do not mock the database or the benchmark.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-v23-api-'));
const SECRET = 'v23-test-session-secret';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['AUTH_SECRET'] = SECRET;
process.env['ADMIN_API_KEY'] = 'v23-admin-key';
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const express = (await import('express')).default;
const { createOsRouter } = await import('./router.js');
const { issueSessionToken } = await import('../lib/session.js');
const { setWorkspaceRole } = await import('./roles.js');
const { ensureSeedAgents } = await import('./registry.js');
const { createMission } = await import('./orchestrator.js');
const { understandProblem } = await import('./problem.js');
const { recordMethodEvidence, listMethodEvidence } = await import('./method-evidence.js');

const MEMBER_WS = 'wora-member-user';
ensureSeedAgents(MEMBER_WS);
setWorkspaceRole(MEMBER_WS, 'member-user', 'member', 'test');
setWorkspaceRole(MEMBER_WS, 'admin', 'owner', 'test');
const memberToken = issueSessionToken('member-user', SECRET, 10);
const memberHeaders = { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' };
const adminHeaders = { Authorization: 'Bearer v23-admin-key', 'x-workspace': MEMBER_WS, 'Content-Type': 'application/json' };

const objective = 'Assign three candidates to three options and minimize cost. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]]}';
const profile = understandProblem({ objective });
const missionId = createMission({ workspaceId: MEMBER_WS, objective, actor: 'member-user' });
const failure = recordMethodEvidence({
  workspaceId: MEMBER_WS, missionId, toolId: 'or.assignment', objective, profile,
  toolInput: { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] },
  resultStatus: 'not_verified', reviewPassed: false,
  independentChecks: [{ id: 'cost', status: 'passed' }, { id: 'validity', status: 'failed' }],
  failureCategory: 'verification_failed', issues: ['invalid assignment'], actor: 'member-user',
});
const replacement = recordMethodEvidence({
  workspaceId: MEMBER_WS, missionId, toolId: 'or.assignment', objective, profile,
  toolInput: { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] },
  resultStatus: 'optimal', reviewPassed: true,
  independentChecks: [{ id: 'cost', status: 'passed' }], actor: 'member-user',
});

let server: Server;
let baseUrl = '';
before(async () => {
  const app = express();
  app.use('/api/os', createOsRouter({ production: false }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/os`;
});
after(() => { server?.close(); rmSync(TMP, { recursive: true, force: true }); });

test('workspace members can read their contextual evidence and it never exposes raw objective text', async () => {
  const response = await fetch(`${baseUrl}/method-evidence?toolId=or.assignment&status=active`, { headers: memberHeaders });
  assert.equal(response.status, 200);
  const rows = await response.json() as Array<Record<string, unknown>>;
  assert.ok(rows.some((row) => row['id'] === failure.id));
  assert.ok(rows.every((row) => row['workspaceId'] === MEMBER_WS));
  const serialized = JSON.stringify(rows);
  assert.doesNotMatch(serialized, /costMatrix|Test data|api[_-]?key|secret|password/iu);
  assert.match(serialized, /contextDigest/u);
});

test('revocation and supersession are admin-only and audited', async () => {
  const memberRevoke = await fetch(`${baseUrl}/method-evidence/${failure.id}/revoke`, {
    method: 'POST', headers: memberHeaders, body: JSON.stringify({ reason: 'member cannot revoke' }),
  });
  assert.equal(memberRevoke.status, 403);

  const adminRevoke = await fetch(`${baseUrl}/method-evidence/${failure.id}/revoke`, {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ reason: 'incorrect evidence' }),
  });
  assert.equal(adminRevoke.status, 200);
  const revoked = await adminRevoke.json() as Record<string, unknown>;
  assert.equal(revoked['status'], 'revoked');
  assert.equal(revoked['revokedBy'], 'admin');

  const active = listMethodEvidence(MEMBER_WS, { toolId: 'or.assignment', status: 'active' });
  assert.ok(active.every((entry) => entry.id !== failure.id));

  const supersede = await fetch(`${baseUrl}/method-evidence/${replacement.id}/supersede`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ supersededBy: failure.id, reason: 'wrong replacement' }),
  });
  assert.equal(supersede.status, 400, 'a revoked replacement cannot be used to supersede active evidence');
});

test('decision-quality benchmark runs the real catalog and reports its limitations', async () => {
  const response = await fetch(`${baseUrl}/benchmarks/decision-quality`, { method: 'POST', headers: memberHeaders, body: '{}' });
  assert.equal(response.status, 200);
  const report = await response.json() as Record<string, unknown>;
  assert.equal(report['suiteVersion'], 'wora-decision-quality-v1');
  const policies = report['policies'] as Record<string, Record<string, unknown>>;
  assert.ok(policies['adaptive']);
  assert.ok(policies['fixed']);
  assert.ok(policies['first-compatible']);
  assert.ok(Number(policies['adaptive']['cases']) >= 10);
  assert.ok(Number(policies['adaptive']['executionAttempts']) > 0);
  assert.ok(Array.isArray(report['limitations']) && (report['limitations'] as string[]).length > 0);
  assert.ok(report['comparison']);
});
