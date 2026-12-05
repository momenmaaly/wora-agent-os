import test from 'node:test';
import assert from 'node:assert/strict';
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
import {
  REP_CRITERIA, REP_DEV_SEEDS, REP_FAMILIES, REP_SEEDS, REP_SUPPORTED_FAMILIES,
  REP_UNSUPPORTED_FAMILIES, REP_NONLINEAR_THRESHOLD, REP_NONLINEAR_VALIDATION_THRESHOLD,
  REP_EXTREME_KURTOSIS_THRESHOLD, REP_OBSERVED_BASIS_ALPHA, REP_TRAIN_FRACTION, __internals, generateRepInstance,
  recoverRepresentation, runRepresentationEvaluation,
} from './causal-representation-lab.js';
import { mulberry32 } from './causal-lab.js';

function maxAbsDiff(a: number[][], b: number[][]): number {
  return Math.max(...a.flatMap((row, i) => row.map((value, j) => Math.abs(value - b[i]![j]!))));
}

test('paired-test probability uses Student t degrees of freedom, not a normal approximation', () => {
  assert.ok(Math.abs(__internals.studentTwoSided(2.2281388519649385, 10) - 0.05) < 1e-9);
  assert.equal(__internals.studentTwoSided(0, 11), 1);
});

test('Mission 6 keeps development and evaluation seeds disjoint and criteria fixed', () => {
  assert.equal(REP_SEEDS.length, REP_CRITERIA.minSeeds);
  assert.equal(new Set(REP_SEEDS).size, REP_SEEDS.length);
  assert.equal(new Set(REP_DEV_SEEDS).size, REP_DEV_SEEDS.length);
  assert.ok(REP_DEV_SEEDS.every((seed) => !REP_SEEDS.includes(seed)));
  assert.deepEqual(REP_FAMILIES, [...REP_SUPPORTED_FAMILIES, ...REP_UNSUPPORTED_FAMILIES]);
  assert.equal(REP_CRITERIA.identityMaxAbsShdDiff, 0.25);
  assert.equal(REP_CRITERIA.identityMinExactCountSeeds, 10);
  assert.equal(REP_CRITERIA.alpha, 0.05);
});

test('development calibration is deterministic and all implementation thresholds stay explicit', () => {
  assert.ok(REP_NONLINEAR_THRESHOLD > 0 && REP_NONLINEAR_THRESHOLD < 1);
  assert.ok(REP_NONLINEAR_VALIDATION_THRESHOLD > 0 && REP_NONLINEAR_VALIDATION_THRESHOLD < 1);
  assert.ok(REP_OBSERVED_BASIS_ALPHA > 0 && REP_OBSERVED_BASIS_ALPHA < 1);
  assert.ok(REP_EXTREME_KURTOSIS_THRESHOLD > 0);
  assert.ok(REP_TRAIN_FRACTION > 0.2 && REP_TRAIN_FRACTION < 0.8);
  const instance = generateRepInstance(REP_DEV_SEEDS[0]!, 'nonlinear-mix');
  const first = __internals.maxLevelResidualDependence(instance.observedSeries);
  const second = __internals.maxLevelResidualDependence(instance.observedSeries);
  assert.equal(first, second);
  assert.ok(Number.isFinite(first));
});

test('the observed-basis independence gate is deterministic on a development seed', () => {
  const instance = generateRepInstance(REP_DEV_SEEDS[0]!, 'identity-control');
  const split = Math.floor(instance.observedSeries.length * REP_TRAIN_FRACTION);
  const validationFit = __internals.fitVar(instance.observedSeries.slice(split));
  assert.ok(validationFit);
  const first = __internals.independenceGate(validationFit.residuals, mulberry32(instance.seed * 53 + 17), 199, REP_OBSERVED_BASIS_ALPHA);
  const second = __internals.independenceGate(validationFit.residuals, mulberry32(instance.seed * 53 + 17), 199, REP_OBSERVED_BASIS_ALPHA);
  assert.deepEqual(first, second);
});

test('identity observations preserve an already-independent observed basis', () => {
  const first = generateRepInstance(3001, 'identity-control');
  const second = generateRepInstance(3001, 'identity-control');
  assert.equal(maxAbsDiff(first.observedSeries, second.observedSeries), 0);
  const recoveredA = recoverRepresentation(first.observedSeries, 3001);
  const recoveredB = recoverRepresentation(second.observedSeries, 3001);
  assert.equal(recoveredA.supported, true);
  assert.equal(recoveredA.kind, 'observed');
  assert.equal(recoveredA.k, first.latent);
  assert.ok(recoveredA.latentSeries && recoveredB.latentSeries);
  assert.equal(maxAbsDiff(recoveredA.latentSeries!, first.observedSeries), 0);
  assert.equal(maxAbsDiff(recoveredA.latentSeries!, recoveredB.latentSeries!), 0);
});

test('dimension is inferred from innovation rank, with duplicate-channel rank loss refused', () => {
  const tall = generateRepInstance(REP_DEV_SEEDS[0]!, 'tall-mix');
  const tallRecovery = recoverRepresentation(tall.observedSeries, tall.seed);
  assert.equal(tall.observed, 7);
  assert.equal(tallRecovery.k, 5);
  const deficient = generateRepInstance(REP_DEV_SEEDS[0]!, 'rank-deficient');
  const deficientRecovery = recoverRepresentation(deficient.observedSeries, deficient.seed);
  assert.equal(deficientRecovery.k, 4);
  assert.equal(deficientRecovery.supported, false);
  assert.match(deficientRecovery.reason, /duplicate observed channels/iu);
});

test('development-calibrated extreme-tail guard rejects a nonlinear observation that evades the variance screen', () => {
  const instance = generateRepInstance(7193, 'nonlinear-mix');
  const recovered = recoverRepresentation(instance.observedSeries, instance.seed);
  assert.equal(recovered.supported, false);
  assert.match(recovered.reason, /kurtosis|nonlinear|independence/iu);
});

test('custom seed/family subsets can never be reported as accepted Mission 6 evidence', () => {
  const result = runRepresentationEvaluation({ workspaceId: 'rep-subset-test', seeds: [REP_SEEDS[0]!], families: ['identity-control'] });
  assert.equal(result.accepted, false);
  assert.equal(result.checks.find((check) => check.id === 'seeds')?.status, 'failed');
  assert.equal(result.checks.find((check) => check.id === 'pre-registered-design')?.status, 'failed');
});
