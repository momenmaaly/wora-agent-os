/**
 * WORA OS — contextual, persistent method learning.
 *
 * These tests measure a real policy change caused by trusted method evidence.
 * The policy is deterministic and evidence-weighted; it is not machine
 * learning. A single outcome can lower a score but cannot remove a method.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-v23-learning-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission } = await import('./orchestrator.js');
const { ensureSeedAgents } = await import('./registry.js');
const { understandProblem } = await import('./problem.js');
const { selectAdaptiveMethod, methodHistoryFor } = await import('./adaptive-intelligence.js');
const { recordMethodEvidence, listMethodEvidence, revokeMethodEvidence, supersedeMethodEvidence } = await import('./method-evidence.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'wora-v23-learning';
ensureSeedAgents(WS);
const objective = 'Assign three candidates to three options and minimize cost. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]]}';
const toolInput = { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] };
const profile = understandProblem({ objective });
const missionId = createMission({ workspaceId: WS, objective, actor: 'alice' });

function recordFailure(workspaceId: string, failureCategory = 'verification_failed'): string {
  const evidence = recordMethodEvidence({
    workspaceId, missionId, toolId: 'or.assignment', objective, profile, toolInput,
    resultStatus: 'not_verified', reviewPassed: false,
    independentChecks: [{ id: 'cost-recompute', status: 'passed' }, { id: 'assignment-validity', status: 'failed' }],
    failureCategory, issues: ['invalid assignment: duplicate column'], durationMs: 12,
    actor: 'alice',
  });
  return evidence.id;
}

test('a single trusted failure lowers confidence but neither eliminates nor dominates a suitable method', () => {
  const before = selectAdaptiveMethod({ workspaceId: WS, objective, profile });
  assert.equal(before.selected?.toolId, 'or.assignment');
  const beforeAssignment = before.candidates.find((candidate) => candidate.toolId === 'or.assignment')!;
  assert.equal(beforeAssignment.eligible, true);

  recordFailure(WS);
  const after = selectAdaptiveMethod({ workspaceId: WS, objective, profile });
  const assignment = after.candidates.find((candidate) => candidate.toolId === 'or.assignment')!;
  assert.equal(after.selected?.toolId, 'or.assignment', 'one exact-context failure must not flip the decision');
  assert.equal(assignment.eligible, true, 'one failure must not eliminate the method');
  assert.ok(assignment.historyFit < 0.5);
  assert.ok(assignment.evidenceConfidence > 0);
  assert.ok(assignment.score < beforeAssignment.score);
  assert.match(assignment.reasons.join(' '), /1 verified and 1 method-relevant failure|smoothed success/u);
});

test('repeated verified failures in the exact context shift selection without eliminating the method', () => {
  recordFailure(WS);
  recordFailure(WS);
  recordFailure(WS);
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective, profile });
  assert.equal(decision.selected?.toolId, 'or.solve_lp');
  const assignment = decision.candidates.find((candidate) => candidate.toolId === 'or.assignment')!;
  assert.equal(assignment.eligible, true, 'the method remains eligible after repeated failures');
  assert.equal(assignment.history.matchingFailed, 4);
  assert.equal(assignment.history.matchingVerified, 0);
  assert.ok(assignment.history.evidenceConfidence > 0.25);
  assert.match(assignment.reasons.join(' '), /smoothed success/u);
});

test('history is scoped to the workspace and to the matching problem context', () => {
  const otherWs = 'wora-v23-learning-isolated';
  ensureSeedAgents(otherWs);
  const isolated = selectAdaptiveMethod({ workspaceId: otherWs, objective, profile });
  assert.equal(isolated.selected?.toolId, 'or.assignment');
  assert.equal(methodHistoryFor(otherWs, 'or.assignment').attempts, 0);

  const otherObjective = `Route two capacity-limited vehicles to four customers. Test data: ${JSON.stringify({
    depots: [{ id: 'd', x: 0, y: 0 }],
    customers: [{ id: 'a', x: 1, y: 1, demand: 2 }, { id: 'b', x: 2, y: 2, demand: 2 }],
    vehicles: [{ id: 'v', capacity: 4 }],
  })}`;
  const otherProfile = understandProblem({ objective: otherObjective });
  const otherDecision = selectAdaptiveMethod({ workspaceId: WS, objective: otherObjective, profile: otherProfile });
  assert.equal(otherDecision.selected?.toolId, 'routing.vrp');
  const assignment = otherDecision.candidates.find((candidate) => candidate.toolId === 'or.assignment');
  if (assignment) assert.equal(assignment.history.matchingAttempts, 0);
});

test('operational and untrusted failures are excluded from method suitability', () => {
  const operationalWs = 'wora-v23-learning-operational';
  ensureSeedAgents(operationalWs);
  const operationalMission = createMission({ workspaceId: operationalWs, objective, actor: 'bob' });
  const before = methodHistoryFor(operationalWs, 'or.assignment');
  recordMethodEvidence({
    workspaceId: operationalWs, missionId: operationalMission, toolId: 'or.assignment', objective, profile, toolInput,
    resultStatus: 'not_verified', reviewPassed: false, independentChecks: [],
    failureCategory: 'timeout', issues: ['tool timed out'], actor: 'bob',
  });
  recordMethodEvidence({
    workspaceId: operationalWs, missionId: operationalMission, toolId: 'or.assignment', objective, profile, toolInput,
    resultStatus: 'not_verified', reviewPassed: false, independentChecks: [{ id: 'x', status: 'failed' }],
    failureCategory: 'verification_failed', issues: ['invalid assignment'], actor: 'bob',
  });
  const after = methodHistoryFor(operationalWs, 'or.assignment');
  assert.equal(after.attempts, before.attempts);
  assert.equal(after.operationalAttempts, 1);
  assert.equal(after.untrustedAttempts, 1);
  assert.match(after.explanation.join(' '), /excluded/u);
});

test('revocation removes evidence influence and supersession keeps the historical record', () => {
  const ids = listMethodEvidence(WS, { toolId: 'or.assignment', status: 'active', limit: 20 }).map((entry) => entry.id);
  assert.ok(ids.length >= 4);
  for (const id of ids) revokeMethodEvidence(WS, id, 'admin', 'incorrect fixture');
  const afterRevocation = selectAdaptiveMethod({ workspaceId: WS, objective, profile });
  assert.equal(afterRevocation.selected?.toolId, 'or.assignment');
  assert.equal(methodHistoryFor(WS, 'or.assignment').attempts, 0);

  const replacement = recordMethodEvidence({
    workspaceId: WS, missionId, toolId: 'or.assignment', objective, profile, toolInput,
    resultStatus: 'optimal', reviewPassed: true, independentChecks: [{ id: 'cost-recompute', status: 'passed' }],
    failureCategory: null, issues: [], actor: 'admin',
  });
  const old = recordMethodEvidence({
    workspaceId: WS, missionId, toolId: 'or.assignment', objective, profile, toolInput,
    resultStatus: 'not_verified', reviewPassed: false,
    independentChecks: [{ id: 'cost-recompute', status: 'passed' }, { id: 'assignment-validity', status: 'failed' }],
    failureCategory: 'verification_failed', issues: ['old failure'], actor: 'admin',
  });
  supersedeMethodEvidence(WS, old.id, replacement.id, 'admin', 'corrected by a later verified result');
  const superseded = listMethodEvidence(WS, { toolId: 'or.assignment', status: 'superseded', limit: 10 });
  assert.ok(superseded.some((entry) => entry.id === old.id && entry.supersededBy === replacement.id));
  const history = methodHistoryFor(WS, 'or.assignment');
  assert.equal(history.verified, 1);
  assert.equal(history.failed, 0);
});

test('trusted evidence survives an API-process database restart', () => {
  resetOsDbForTests();
  const history = methodHistoryFor(WS, 'or.assignment');
  assert.equal(history.verified, 1);
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective, profile });
  assert.equal(decision.selected?.toolId, 'or.assignment');
  assert.ok(decision.candidates.find((candidate) => candidate.toolId === 'or.assignment')!.evidenceConfidence > 0);
});
