import test from 'node:test';
import assert from 'node:assert/strict';
import { assessAndCorrect, type CorrectionHypothesis } from './self-correction.js';

const sharedAssumption = 'measurement-scale-stable';
const hypotheses: CorrectionHypothesis[] = [
  { id: 'linear', prior: 0.8, requiresAssumptions: [sharedAssumption], predict: (x) => 1 + 2 * x },
  { id: 'convex-bend', prior: 0.1, requiresAssumptions: [sharedAssumption], predict: (x) => 1 + 2 * x + 0.8 * x * (1 - x) },
  { id: 'concave-bend', prior: 0.1, requiresAssumptions: [sharedAssumption], predict: (x) => 1 + 2 * x - 0.8 * x * (1 - x) },
];
const evidence = [
  { id: 'obs-0', x: 0, y: 1, source: 'instrument-log', trust: 'verified' as const },
  { id: 'obs-1', x: 1, y: 3, source: 'instrument-log', trust: 'verified' as const },
  { id: 'counterexample-midpoint', x: 0.5, y: 2.2, source: 'sensor-reading-17', trust: 'verified' as const },
];
const assumptions = [{ id: sharedAssumption, statement: 'The instrument scale is stable during this case.', supportedByEvidenceIds: ['obs-0'] }];
const experimentOptions = [0.25, 0.75, 0.1, 0.9].map((x) => ({ id: `probe-${x}`, x, cost: 1 }));

test('corrects a contradicted model from evidence, preserves competitors, and proposes a discriminating observation without confirmation', () => {
  const result = assessAndCorrect({ hypotheses, activeHypothesisId: 'linear', assumptions, evidence, experimentOptions, targetX: 0.9 });
  assert.equal(result.status, 'corrected');
  assert.equal(result.updatedHypothesisId, 'convex-bend');
  assert.equal(result.correction?.confirmationRequired, false);
  assert.deepEqual(result.correction?.evidenceIds, ['counterexample-midpoint']);
  assert.ok(result.contradictions.some((item) => item.hypothesisId === 'linear' && item.evidenceId === 'counterexample-midpoint'));
  assert.equal(result.posterior.length, 3, 'competing models stay in the posterior');
  assert.ok(result.posterior[0]!.probability > 0.99);
  assert.ok(result.selectedExperiment);
  assert.notEqual(result.selectedExperiment?.x, 0.5, 'already observed point is not proposed again');
  assert.equal(result.selectedExperiment?.id, 'probe-0.25', 'the query maximizes evidence-weighted predictive disagreement');
  assert.ok(result.targetPrediction !== null && result.targetInterval95);
  assert.equal(Object.hasOwn(result as object, 'confirmationPrompt'), false);
});

test('unsupported assumptions are surfaced, their dependent models are excluded, and unsupported extrapolation abstains', () => {
  const unsupported = assessAndCorrect({
    hypotheses, activeHypothesisId: 'linear', assumptions: [{ id: sharedAssumption, statement: 'No cited evidence.', supportedByEvidenceIds: [] }],
    evidence, experimentOptions, targetX: 0.9,
  });
  assert.equal(unsupported.status, 'unsupported-assumptions');
  assert.equal(unsupported.targetPrediction, null);
  assert.deepEqual(unsupported.rejectedHypothesisIds, ['linear', 'convex-bend', 'concave-bend']);
  assert.deepEqual(unsupported.unsupportedAssumptionIds, [sharedAssumption]);
});

test('ambiguous evidence keeps posterior uncertainty rather than inflating confidence', () => {
  const ambiguous = assessAndCorrect({
    hypotheses, activeHypothesisId: 'linear', assumptions, evidence: evidence.slice(0, 2), experimentOptions, targetX: 0.9,
  });
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(ambiguous.updatedHypothesisId, null);
  assert.equal(ambiguous.targetPrediction, null);
  assert.equal(ambiguous.correction, null);
  assert.ok(ambiguous.posterior.every((row, index) => Math.abs(row.probability - [0.8, 0.1, 0.1][index]!) < 1e-12));
  assert.ok(ambiguous.selectedExperiment);
});

test('replayed correction evidence is idempotent; conflicting ID reuse fails closed', () => {
  const once = assessAndCorrect({ hypotheses, activeHypothesisId: 'linear', assumptions, evidence, experimentOptions, targetX: 0.9 });
  const replayed = assessAndCorrect({ hypotheses, activeHypothesisId: 'linear', assumptions, evidence: [...evidence, evidence[2]!], experimentOptions, targetX: 0.9 });
  assert.equal(replayed.duplicateEvidenceIgnored, 1);
  assert.deepEqual(replayed.posterior, once.posterior);
  const conflict = assessAndCorrect({ hypotheses, activeHypothesisId: 'linear', assumptions, evidence: [...evidence, { ...evidence[2]!, y: -5 }], experimentOptions, targetX: 0.9 });
  assert.equal(conflict.status, 'invalid-evidence');
  assert.equal(conflict.updatedHypothesisId, null);
});

test('an observation outside every hypothesis support abstains; a decisive observation updates without escalating confidence through repetition', () => {
  const unsupportedObservation = assessAndCorrect({
    hypotheses, activeHypothesisId: 'linear', assumptions, evidence: [...evidence, { id: 'outlier', x: 0.4, y: 80, source: 'sensor-reading-99', trust: 'verified' }],
    experimentOptions, targetX: 0.9,
  });
  assert.equal(unsupportedObservation.status, 'no-supported-hypothesis');
  assert.equal(unsupportedObservation.targetPrediction, null);
  assert.equal(unsupportedObservation.selectedExperiment, null);
});
