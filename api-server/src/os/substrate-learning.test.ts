import test from 'node:test';
import assert from 'node:assert/strict';
import { SubstrateStore } from './substrate.js';
import {
  induceBilinearSchema, predictComposed, predictSchema,
  readStoredSchema, storeInducedSchema, type RelationshipExample,
} from './substrate-learning.js';

test('induction recovers an unknown relationship and transfers out of range', () => {
  const truth = { a: -2, b: 1, c: 3, d: -4 };
  const examples: RelationshipExample[] = [];
  for (let x = -3; x <= 3; x += 1) {
    for (let z = -3; z <= 3; z += 2) {
      examples.push({ x, z, y: predictSchema(truth, x, z) });
    }
  }
  const result = induceBilinearSchema(examples);
  assert.deepEqual(result.schema, truth);
  assert.equal(result.exactFitCount, 1);
  assert.equal(result.evaluations, result.candidatesConsidered * examples.length);
  assert.equal(predictSchema(result.schema, 17, -12), predictSchema(truth, 17, -12));
  assert.equal(predictComposed(result.schema, 2, -1, 5), predictComposed(truth, 2, -1, 5));
});

test('shuffled outcomes do not yield an exact schema; stored schema round-trips', () => {
  const truth = { a: 1, b: -1, c: 2, d: 3 };
  const examples: RelationshipExample[] = [];
  for (let x = -4; x <= 4; x += 1) {
    for (let z = -4; z <= 4; z += 3) examples.push({ x, z, y: predictSchema(truth, x, z) });
  }
  const shuffled = examples.map((ex, i) => ({ ...ex, y: examples[(i + 7) % examples.length]?.y ?? ex.y }));
  assert.equal(induceBilinearSchema(shuffled).exactFitCount, 0);
  const store = new SubstrateStore();
  storeInducedSchema(store, 'schema:test', induceBilinearSchema(examples), 'test-experience');
  assert.deepEqual(readStoredSchema(store, 'schema:test'), truth);
  assert.equal(readStoredSchema(store, 'schema:missing'), null);
  assert.throws(() => induceBilinearSchema([]), /at least one/);
});
