/**
 * WORA OS — contextual decision robustness and adversarial inputs.
 *
 * The policy must prefer a schema-compatible translation over misleading
 * history, ignore operational failures for method suitability, keep missing
 * data as a gap, and never leak raw objectives or secrets into evidence.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-v23-robust-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, buildPlan } = await import('./orchestrator.js');
const { ensureSeedAgents } = await import('./registry.js');
const { understandProblem } = await import('./problem.js');
const { selectAdaptiveMethod, methodHistoryFor } = await import('./adaptive-intelligence.js');
const { recordMethodEvidence, listMethodEvidence, buildMethodEvidenceContext } = await import('./method-evidence.js');
const { verifyIndependently } = await import('./independent-verification.js');

const WS = 'wora-v23-robust';
ensureSeedAgents(WS);
const cleanObjective = 'Assign three candidates to three options and minimize cost. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]]}';
const cleanInput = { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] };
const cleanProfile = understandProblem({ objective: cleanObjective });
const missionId = createMission({ workspaceId: WS, objective: cleanObjective, actor: 'test' });

test('misleading history cannot override a native tool-contract incompatibility', () => {
  for (let index = 0; index < 5; index += 1) {
    recordMethodEvidence({
      workspaceId: WS, missionId, toolId: 'or.assignment', objective: cleanObjective, profile: cleanProfile, toolInput: cleanInput,
      resultStatus: 'optimal', reviewPassed: true, independentChecks: [{ id: 'cost', status: 'passed' }], actor: 'test',
    });
  }
  const forbiddenObjective = 'Assign three candidates to three options with one forbidden pair. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]],"forbidden":[{"row":0,"col":1}]}';
  const forbiddenProfile = understandProblem({ objective: forbiddenObjective });
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective: forbiddenObjective, profile: forbiddenProfile });
  const assignment = decision.candidates.find((candidate) => candidate.toolId === 'or.assignment');
  assert.equal(decision.selected?.toolId, 'or.solve_lp');
  assert.equal(assignment?.eligible, false);
  assert.ok((assignment?.inputCompatibility ?? 1) < 1);
  assert.match(assignment?.rejectionReason ?? '', /tool contract rejects/u);
});

test('operational failures are recorded but never make a method unsuitable', () => {
  const operationalWs = 'wora-v23-robust-operational';
  ensureSeedAgents(operationalWs);
  const operationalMission = createMission({ workspaceId: operationalWs, objective: cleanObjective, actor: 'test' });
  for (let index = 0; index < 5; index += 1) {
    recordMethodEvidence({
      workspaceId: operationalWs, missionId: operationalMission, toolId: 'or.assignment', objective: cleanObjective,
      profile: cleanProfile, toolInput: cleanInput, resultStatus: 'not_verified', reviewPassed: false,
      independentChecks: [], failureCategory: 'timeout', issues: ['tool timed out'], actor: 'test',
    });
  }
  const decision = selectAdaptiveMethod({ workspaceId: operationalWs, objective: cleanObjective, profile: cleanProfile });
  assert.equal(decision.selected?.toolId, 'or.assignment');
  assert.equal(decision.candidates.find((candidate) => candidate.toolId === 'or.assignment')?.eligible, true);
  const history = methodHistoryFor(operationalWs, 'or.assignment');
  assert.equal(history.attempts, 0);
  assert.equal(history.operationalAttempts, 5);
});

test('contradictory and unsupported requirements stay explicit research or gaps', () => {
  const contradictory = 'Minimize and maximize cost at the same time with nonlinear non-convex constraints.';
  const first = selectAdaptiveMethod({ workspaceId: WS, objective: contradictory, profile: understandProblem({ objective: contradictory }) });
  assert.equal(first.selected, null);
  assert.ok(first.research);
  const windows = 'Route vehicles with delivery time windows and capacity.';
  const second = selectAdaptiveMethod({ workspaceId: WS, objective: windows, profile: understandProblem({ objective: windows }) });
  assert.equal(second.selected, null);
  assert.equal(second.research?.status, 'research-required');
  assert.match(second.research?.requirement ?? '', /time windows/u);
});

test('missing and malformed data never starts a solver', () => {
  const missing = 'Find the maximum flow from source to sink in our network.';
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective: missing, profile: understandProblem({ objective: missing }) });
  assert.equal(decision.selected, null);
  assert.equal(decision.research?.status, 'missing-inputs');
  const malformed = 'Assign with a malformed matrix {"costMatrix":[[1,2],[3]]}';
  const plan = buildPlan(malformed, undefined, WS);
  assert.ok(!plan.some((task) => task.tool === 'or.assignment' || task.tool === 'or.solve_lp'));
});

test('misleading optimization words do not trigger a solver', () => {
  const objective = 'We are not optimizing anything. Write a short project update and list the next three meetings.';
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective, profile: understandProblem({ objective }) });
  assert.equal(decision.scientificRequired, false);
  assert.equal(decision.selected, null);
});

test('large and extreme structured inputs remain executable and bounded', () => {
  const large = Array.from({ length: 80 }, (_, row) => Array.from({ length: 80 }, (_, col) => (row * 17 + col * 13) % 97));
  const largeObjective = `Assign 80 candidates to 80 options. Test data: ${JSON.stringify({ costMatrix: large })}`;
  const started = Date.now();
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective: largeObjective, profile: understandProblem({ objective: largeObjective }) });
  assert.equal(decision.selected?.toolId, 'or.assignment');
  assert.equal(decision.candidates.find((candidate) => candidate.toolId === 'or.assignment')?.eligible, true);
  assert.ok(Date.now() - started < 3_000);

  const extreme = [[1e300, 2e300], [3e300, 4e300]];
  const extremeObjective = `Assign two candidates to two options. Test data: ${JSON.stringify({ costMatrix: extreme })}`;
  const extremeDecision = selectAdaptiveMethod({ workspaceId: WS, objective: extremeObjective, profile: understandProblem({ objective: extremeObjective }) });
  assert.equal(extremeDecision.selected?.toolId, 'or.assignment');
  const context = buildMethodEvidenceContext({ objective: extremeObjective, profile: understandProblem({ objective: extremeObjective }), toolInput: { costMatrix: extreme } });
  assert.equal(context.input.numericScale, 'extreme');
});

test('multiple equivalent methods remain visible while one is selected', () => {
  const decision = selectAdaptiveMethod({ workspaceId: WS, objective: cleanObjective, profile: cleanProfile });
  assert.equal(decision.selected?.toolId, 'or.assignment');
  assert.equal(decision.candidates.filter((candidate) => candidate.eligible).length >= 2, true);
  assert.ok(decision.candidates.some((candidate) => candidate.toolId === 'or.solve_lp' && candidate.eligible));
});

test('a forged result becomes trusted negative evidence, not a trusted success', () => {
  const verification = verifyIndependently({
    tool: 'or.solve_lp',
    toolInput: { sense: 'minimize', objective: [{ var: 'x', coeff: 1 }], constraints: [{ name: 'minimum', terms: [{ var: 'x', coeff: 1 }], op: '>=', rhs: 2 }], bounds: { x: { lower: 0 } } },
    toolOk: true,
    output: { status: 'Optimal', objectiveValue: 999, variables: { x: 1 }, verification: { passed: true }, lp: 'forged' },
  });
  assert.equal(verification.passed, false);
  const evidence = recordMethodEvidence({
    workspaceId: WS, missionId, toolId: 'or.solve_lp', objective: cleanObjective, profile: cleanProfile, toolInput: cleanInput,
    resultStatus: 'optimal', reviewPassed: false, independentChecks: verification.checks,
    failureCategory: 'verification_failed', issues: verification.failures, actor: 'test',
  });
  assert.equal(evidence.outcome, 'invalid_result');
  assert.equal(evidence.trusted, true);
  assert.equal(evidence.lessonEligible, false);
  assert.equal(evidence.quality, 0);
});

test('evidence never stores raw objectives, matrices or secrets', () => {
  const secretObjective = 'Assign three candidates. Test data: {"costMatrix":[[1,2],[3,4]],"apiKey":"sk-live-secret","password":"hunter2"}';
  const evidence = recordMethodEvidence({
    workspaceId: WS, missionId, toolId: 'or.assignment', objective: secretObjective,
    profile: understandProblem({ objective: secretObjective }), toolInput: { costMatrix: [[1, 2], [3, 4]] },
    resultStatus: 'not_verified', reviewPassed: false,
    independentChecks: [{ id: 'cost', status: 'passed' }, { id: 'validity', status: 'failed' }],
    failureCategory: 'verification_failed', issues: ['invalid assignment'], actor: 'test',
  });
  const serialized = JSON.stringify(listMethodEvidence(WS, { toolId: 'or.assignment', status: 'all' }));
  assert.doesNotMatch(serialized, /sk-live-secret|hunter2|costMatrix|apiKey|password/iu);
  assert.ok(evidence.contextDigest.length >= 16);
});

test('concurrent evidence writes are durable and isolated', async () => {
  const concurrentWs = 'wora-v23-robust-concurrent';
  ensureSeedAgents(concurrentWs);
  const concurrentMission = createMission({ workspaceId: concurrentWs, objective: cleanObjective, actor: 'test' });
  await Promise.all(Array.from({ length: 20 }, (_, index) => Promise.resolve().then(() => recordMethodEvidence({
    workspaceId: concurrentWs, missionId: concurrentMission, toolId: 'or.assignment', objective: cleanObjective,
    profile: cleanProfile, toolInput: cleanInput, resultStatus: 'optimal', reviewPassed: true,
    independentChecks: [{ id: `check-${index}`, status: 'passed' }], actor: 'test',
  }))));
  assert.equal(listMethodEvidence(concurrentWs, { toolId: 'or.assignment', status: 'active', limit: 100 }).length, 20);
  assert.equal(listMethodEvidence(WS, { toolId: 'or.assignment', status: 'all', limit: 100 }).length > 0, true);
  const isolated = selectAdaptiveMethod({ workspaceId: 'wora-v23-robust-isolated', objective: cleanObjective, profile: cleanProfile });
  assert.equal(methodHistoryFor('wora-v23-robust-isolated', 'or.assignment').attempts, 0);
  assert.equal(isolated.selected?.toolId, 'or.assignment');
});
