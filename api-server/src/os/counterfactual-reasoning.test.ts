import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLinearMechanismShift, estimateRandomizedEffect, predictCounterfactual } from './counterfactual-reasoning.js';

function randomized(slope: number, n = 99, offset = 3): Array<{ treatment: number; outcome: number; randomized: boolean }> {
  return Array.from({ length: n }, (_, index) => {
    const treatment = index % 3 - 1;
    const stableResidual = (Math.floor(index / 3) % 11 - 5) / 10;
    return { treatment, outcome: offset + slope * treatment + stableResidual, randomized: true };
  });
}

test('randomized evidence identifies the additive effect and abducts an individual residual', () => {
  const estimate = estimateRandomizedEffect(randomized(2));
  assert.equal(estimate.identified, true);
  assert.ok(Math.abs(estimate.slope! - 2) < 1e-10);
  assert.ok(Math.abs(predictCounterfactual({ estimate, factualTreatment: 1, factualOutcome: 7.25, alternativeTreatment: -1 })! - 3.25) < 1e-10);
});

test('observational-only association is not accepted as causal identification', () => {
  const observations = randomized(2).map((row) => ({ ...row, randomized: false }));
  const estimate = estimateRandomizedEffect(observations);
  assert.equal(estimate.identified, false);
  assert.equal(estimate.reason, 'no-randomized-evidence');
  assert.equal(predictCounterfactual({ estimate, factualTreatment: 1, factualOutcome: 7, alternativeTreatment: 0 }), null);
});

test('audited structural change is detected before reusing a stale mechanism', () => {
  const shift = detectLinearMechanismShift(randomized(1), randomized(2));
  assert.equal(shift.detected, true);
  assert.equal(shift.reason, 'mechanism-shift');
  assert.ok(shift.difference! > 0.9);
});

test('stable randomized mechanism does not trigger a change alarm', () => {
  const shift = detectLinearMechanismShift(randomized(1), randomized(1));
  assert.equal(shift.detected, false);
  assert.equal(shift.reason, 'mechanism-stable');
});
