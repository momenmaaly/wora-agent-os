import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditEnvironmentApplicability, discoverSharedMechanism, fitEnvironmentMechanism, MECHANISM_GRAMMAR,
  predictWithMechanism, type MechanismEnvironment, type MechanismSample,
} from './reusable-mechanism-discovery.js';

function samples(id: string, split: 'training' | 'validation' | 'calibration' | 'audit', a: number, b: number, c: number, shape: 'shared' | 'square' | 'sine' | 'cube' | 'cosine-square' | 'sine-absolute' | 'cosine-absolute' = 'shared'): MechanismSample[] {
  const n = split === 'training' || split === 'calibration' ? 48 : 20;
  const offset = split === 'training' || split === 'calibration' ? 0 : 0.031;
  return Array.from({ length: n }, (_, index) => {
    const x = -2 + 4 * ((index + offset) / (n - 1));
    const g = shape === 'shared' ? Math.sin(x * x) : shape === 'square' ? x * x : shape === 'sine' ? Math.sin(x) : shape === 'cosine-square' ? Math.cos(x * x) : shape === 'sine-absolute' ? Math.sin(Math.abs(x)) : shape === 'cosine-absolute' ? Math.cos(Math.abs(x)) : x * x * x;
    const noise = 0.002 * Math.sin((index + id.length * 7) * 1.7);
    return { x, y: a + b * x + c * g + noise };
  });
}

const sources: MechanismEnvironment[] = [
  { id: 'env-alpha', training: samples('alpha', 'training', 1.5, -0.7, 1.2), validation: samples('alpha', 'validation', 1.5, -0.7, 1.2) },
  { id: 'env-beta', training: samples('beta', 'training', -2, 1.1, 0.65), validation: samples('beta', 'validation', -2, 1.1, 0.65) },
  { id: 'env-gamma', training: samples('gamma', 'training', 0.2, 0.3, -1.4), validation: samples('gamma', 'validation', 0.2, 0.3, -1.4) },
];

test('derives a shared composed mechanism across environments, separates local effects, and transfers to a held-out environment', () => {
  const found = discoverSharedMechanism(sources);
  assert.equal(found.status, 'discovered-bounded');
  assert.equal(found.mechanism, 'sine-of-square');
  assert.equal(found.composed, true);
  assert.equal(found.support, 3);
  assert.ok(found.validationNormalizedRmse! < 0.02);
  assert.ok(found.linearBaselineNormalizedRmse! > found.validationNormalizedRmse! * 10);

  // New environment ID and different local parameters: calibrate them from its own observations.
  const target = auditEnvironmentApplicability({
    mechanism: MECHANISM_GRAMMAR.find((candidate) => candidate.id === found.mechanism)!,
    calibration: samples('unseen-delta', 'calibration', 4, -1.7, 2.1),
    audit: samples('unseen-delta', 'audit', 4, -1.7, 2.1),
  });
  assert.equal(target.status, 'applicable');
  assert.ok(target.normalizedAuditRmse! < 0.02);
  assert.ok(target.fit);
  const prediction = predictWithMechanism(0.73, target.fit!, MECHANISM_GRAMMAR.find((candidate) => candidate.id === found.mechanism)!);
  assert.ok(Math.abs(prediction - (4 - 1.7 * 0.73 + 2.1 * Math.sin(0.73 ** 2))) < 0.02);
});

test('abstains when environments do not share one supported mechanism or evidence is insufficient', () => {
  const incompatible: MechanismEnvironment[] = [
    { id: 'square-env', training: samples('s', 'training', 0, 0.5, 1, 'square'), validation: samples('s', 'validation', 0, 0.5, 1, 'square') },
    { id: 'sine-env', training: samples('i', 'training', 1, -0.2, 1, 'sine'), validation: samples('i', 'validation', 1, -0.2, 1, 'sine') },
    { id: 'cube-env', training: samples('c', 'training', -1, 0.4, 0.3, 'cube'), validation: samples('c', 'validation', -1, 0.4, 0.3, 'cube') },
  ];
  assert.equal(discoverSharedMechanism(incompatible).status, 'abstain');
  assert.equal(discoverSharedMechanism(sources.slice(0, 2)).status, 'abstain');
  const insufficient = auditEnvironmentApplicability({
    mechanism: MECHANISM_GRAMMAR[0]!, calibration: samples('tiny', 'training', 0, 0, 1).slice(0, 6), audit: samples('tiny', 'audit', 0, 0, 1),
  });
  assert.equal(insufficient.status, 'not-identified');
  assert.equal(fitEnvironmentMechanism(samples('rank', 'training', 0, 0, 1).map((row) => ({ x: 1, y: row.y })), MECHANISM_GRAMMAR[0]!), null);
});

test('selects a held-out composed grammar mechanism from observations, not seed identity', () => {
  const newFamily: MechanismEnvironment[] = [
    { id: 'cos-source-a', training: samples('a', 'training', 0.4, -0.8, 1.1, 'cosine-square'), validation: samples('a', 'validation', 0.4, -0.8, 1.1, 'cosine-square') },
    { id: 'cos-source-b', training: samples('b', 'training', -1.2, 0.6, 0.7, 'cosine-square'), validation: samples('b', 'validation', -1.2, 0.6, 0.7, 'cosine-square') },
    { id: 'cos-source-c', training: samples('c', 'training', 2, 0.2, -1.3, 'cosine-square'), validation: samples('c', 'validation', 2, 0.2, -1.3, 'cosine-square') },
  ];
  const found = discoverSharedMechanism(newFamily);
  assert.equal(found.status, 'discovered-bounded');
  assert.equal(found.mechanism, 'cosine-of-square');
  assert.equal(found.composed, true);
  const thirdComposition = newFamily.map((environment, index) => ({
    ...environment,
    id: `abs-source-${index}`,
    training: samples(String(index), 'training', index - 1, 0.4 * index, 0.8 + index * 0.2, 'sine-absolute'),
    validation: samples(String(index), 'validation', index - 1, 0.4 * index, 0.8 + index * 0.2, 'sine-absolute'),
  }));
  assert.equal(discoverSharedMechanism(thirdComposition).mechanism, 'sine-of-absolute');
});

test('blocks a stale shared mechanism when a held-out environment audit reveals drift', () => {
  const candidate = MECHANISM_GRAMMAR.find((item) => item.id === 'sine-of-square')!;
  const calibration = samples('drift', 'calibration', 0.4, 0.8, 1.3);
  const audit = calibration.map((row) => ({ x: row.x, y: 0.4 + 0.8 * row.x + 1.3 * Math.cos(row.x * row.x) + 0.002 * Math.sin(row.x * 2) }));
  const result = auditEnvironmentApplicability({ mechanism: candidate, calibration, audit });
  assert.equal(result.status, 'drift-or-mismatch');
  assert.equal(result.fit, null);
});
