import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverLinearInvariant, inferMissingState } from './invariant-discovery.js';

test('discovers a unique weighted invariant from a minimal full-rank transition span', () => {
  const weights = [1, 2, 3, 1, 2];
  const deltas = weights.slice(0, -1).map((weight, index) => {
    const delta = Array.from({ length: weights.length }, () => 0);
    delta[index] = weights[index + 1]!;
    delta[index + 1] = -weight;
    return delta;
  });
  const result = discoverLinearInvariant(deltas);
  assert.equal(result.reason, 'unique-linear-invariant');
  assert.deepEqual(result.weights, weights);
  assert.equal(result.rank, 4);
  assert.equal(result.nullity, 1);
});

test('abstains when observed transitions leave multiple invariants possible', () => {
  const result = discoverLinearInvariant([[2, -1, 0, 0], [0, 3, -2, 0]]);
  assert.equal(result.weights, null);
  assert.equal(result.reason, 'non-unique');
  assert.equal(result.nullity, 2);
});

test('uses the discovered invariant for a hidden component, not persistence', () => {
  const result = inferMissingState({
    weights: [1, 2, 3], before: [10, 10, 10], afterVisible: [null, 8, 11], hiddenIndex: 0,
  });
  assert.equal(result, 11);
});

test('rejects inconsistent dimensions and a zero-weight hidden component', () => {
  assert.equal(discoverLinearInvariant([[1, 2], [3]]).reason, 'invalid-dimensions');
  assert.equal(inferMissingState({ weights: [1, 0], before: [1, 2], afterVisible: [null, 3], hiddenIndex: 1 }), null);
});
