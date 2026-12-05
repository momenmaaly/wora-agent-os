import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareCompatibleCounterfactuals, detectLinearMechanismShift, estimateRandomizedEffect,
  predictCounterfactual, type AssignmentEvidence, type TreatmentObservation,
} from './counterfactual-reasoning.js';

const verified: AssignmentEvidence = { status: 'verified-randomized-design', designId: 'fabricated-test-assignment' };
const assumptions = {
  consistency: true, noInterference: true, additiveConstantEffect: true,
  unitResidualInvariantAcrossTreatments: true, structuralRegimeMatched: true,
};
function randomized(slope: number, n = 99, offset = 3): TreatmentObservation[] {
  return Array.from({ length: n }, (_, index) => {
    const treatment = index % 3 - 1;
    const residual = (Math.floor(index / 3) % 11 - 5) / 10;
    return { treatment, outcome: offset + slope * treatment + residual };
  });
}

test('known additive SCM: RCT identifies the population slope, not the unobserved individual outcome', () => {
  const estimate = estimateRandomizedEffect(randomized(2), verified);
  assert.equal(estimate.status, 'identified-linear-effect');
  assert.ok(Math.abs(estimate.slope! - 2) < 1e-10);
  assert.equal(estimate.estimand, 'population-average-linear-effect');
  const withoutCrossWorldAssumptions = predictCounterfactual({
    estimate, factualTreatment: 1, factualOutcome: 7.25, alternativeTreatment: -1,
  });
  assert.equal(withoutCrossWorldAssumptions.status, 'not-identified');
  const modelConditioned = predictCounterfactual({
    estimate, factualTreatment: 1, factualOutcome: 7.25, alternativeTreatment: -1, assumptions,
  });
  assert.equal(modelConditioned.status, 'assumption-conditioned');
  assert.ok(Math.abs(modelConditioned.point! - 3.25) < 1e-10);
  assert.match(modelConditioned.uncertaintyScope, /excludes cross-world residual/u);
});

test('observationally compatible potential-outcome couplings share the ATE but disagree individually', () => {
  const equalPairing = [{ y0: 0, y1: 0 }, { y0: 1, y1: 1 }];
  const oppositePairing = [{ y0: 0, y1: 1 }, { y0: 1, y1: 0 }];
  const marginals = (world: typeof equalPairing) => [world.map((row) => row.y0).sort(), world.map((row) => row.y1).sort()];
  assert.deepEqual(marginals(equalPairing), marginals(oppositePairing));
  const averageEffect = (world: typeof equalPairing) => world.reduce((sum, row) => sum + row.y1 - row.y0, 0) / world.length;
  assert.equal(averageEffect(equalPairing), averageEffect(oppositePairing));
  const identifiedSet = compareCompatibleCounterfactuals([0, 1]);
  assert.equal(identifiedSet.status, 'non-identifiable');
  assert.equal(identifiedSet.value, null);
  assert.deepEqual(identifiedSet.range, [0, 1]);
});

test('observational-only evidence abstains; a falsely asserted randomization certificate is not data-detectable', () => {
  const confounded: TreatmentObservation[] = Array.from({ length: 201 }, (_, index) => {
    const u = (index - 100) / 25;
    const treatment = u + ((index % 7) - 3) / 100;
    return { treatment, outcome: 2 * treatment + 3 * u };
  });
  const noCertificate = estimateRandomizedEffect(confounded, { status: 'observational', reason: 'confounding possible' });
  assert.equal(noCertificate.status, 'not-identified');
  assert.equal(noCertificate.slope, null);
  // Adversarially misdeclaring this observational process as randomized yields a biased slope.
  const falseCertificate = estimateRandomizedEffect(confounded, verified);
  assert.ok(Math.abs(falseCertificate.slope! - 2) > 1);
  assert.ok(Math.abs(falseCertificate.slope! - 5) < 0.1);
});

test('dose-response misspecification is flagged and blocks assumption-conditioned extrapolation', () => {
  const quadratic: TreatmentObservation[] = Array.from({ length: 99 }, (_, index) => {
    const treatment = index % 3 - 1;
    return { treatment, outcome: treatment * treatment + ((Math.floor(index / 3) % 9) - 4) / 100 };
  });
  const estimate = estimateRandomizedEffect(quadratic, verified);
  assert.equal(estimate.status, 'randomized-response-linear-misspecified');
  assert.equal(estimate.modelAdequate, false);
  const prediction = predictCounterfactual({ estimate, factualTreatment: 0, factualOutcome: 0, alternativeTreatment: 1, assumptions });
  assert.equal(prediction.status, 'not-identified');
});

test('a structural change is detected; stable effects are not called shifted', () => {
  const shift = detectLinearMechanismShift(randomized(1), randomized(2), verified);
  assert.equal(shift.status, 'shift');
  assert.equal(shift.detected, true);
  const stable = detectLinearMechanismShift(randomized(1), randomized(1), verified);
  assert.equal(stable.status, 'stable');
  assert.equal(stable.detected, false);
});

test('missing variation and unknown assignment design do not identify effects', () => {
  const constant = Array.from({ length: 50 }, () => ({ treatment: 1, outcome: 3 }));
  assert.equal(estimateRandomizedEffect(constant, verified).reason, 'insufficient-variation');
  assert.equal(estimateRandomizedEffect(randomized(1), { status: 'unknown', reason: 'design unverified' }).identified, false);
  assert.equal(estimateRandomizedEffect(randomized(1), { status: 'verified-randomized-design', designId: '   ' }).identified, false);
  const noInterference = predictCounterfactual({
    estimate: estimateRandomizedEffect(randomized(1), verified), factualTreatment: 0, factualOutcome: 2, alternativeTreatment: 1,
    assumptions: { ...assumptions, noInterference: false },
  });
  assert.equal(noInterference.status, 'not-identified');
  const misspecified = detectLinearMechanismShift(
    Array.from({ length: 99 }, (_, index) => { const treatment = index % 3 - 1; return { treatment, outcome: treatment * treatment + index / 10000 }; }),
    randomized(1), verified,
  );
  assert.equal(misspecified.status, 'not-identified');
});
