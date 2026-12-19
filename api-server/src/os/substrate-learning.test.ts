import test from 'node:test';
import assert from 'node:assert/strict';
import { SubstrateStore } from './substrate.js';
import type { InducedProgram, RelationshipExample } from './substrate-learning.js';
import {
  induceBilinearSchema, induceProgram, predictComposed,
  predictProgram, predictProgramAggregated, predictProgramComposed,
  predictSchema, readStoredProgram, readStoredSchema,
  storeInducedProgram, storeInducedSchema,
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
  const shuffled = examples.map((ex, i) => ({ ...ex, y: examples[(i + 7) % examples.length]!.y }));
  assert.equal(induceBilinearSchema(shuffled).exactFitCount, 0);
  const store = new SubstrateStore();
  storeInducedSchema(store, 'schema:test', induceBilinearSchema(examples), 'test-experience');
  assert.deepEqual(readStoredSchema(store, 'schema:test'), truth);
  assert.equal(readStoredSchema(store, 'schema:missing'), null);
  assert.throws(() => induceBilinearSchema([]), /at least one/);
});


test('grammar induction selects the form itself across families', () => {
  const truths: InducedProgram[] = [
    { family: 'bilinear', params: [-2, 1, 3, -4] },
    { family: 'modular', params: [3, -2, 1, 11, 2] },
    { family: 'gated', params: [2, -1, 1, -3] },
    { family: 'quadratic', params: [1, -2, 2, -1, 4] },
  ];
  for (const truth of truths) {
    const examples: RelationshipExample[] = [];
    for (let x = -6; x <= 6; x += 2) {
      for (let z = -6; z <= 6; z += 2) {
        examples.push({ x, z, y: predictProgram(truth, x, z) });
      }
    }
    const result = induceProgram(examples);
    assert.equal(result.program.family, truth.family);
    assert.equal(result.totalAbsError, 0);
    assert.equal(result.distinctExactSignatures, 1);
    assert.equal(result.candidatesConsidered, 45969);
    assert.equal(predictProgram(result.program, 17, -12), predictProgram(truth, 17, -12));
    assert.equal(
      predictProgramComposed(result.program, 2, -1, 5),
      predictProgramComposed(truth, 2, -1, 5),
    );
    assert.equal(
      predictProgramAggregated(result.program, 2, -1, 5),
      predictProgramAggregated(truth, 2, -1, 5),
    );
  }
});

test('shuffled outcomes yield no exact program; stored program round-trips', () => {
  const truth: InducedProgram = { family: 'modular', params: [2, 3, -1, 9, 1] };
  const examples: RelationshipExample[] = [];
  for (let x = -5; x <= 5; x += 1) {
    for (let z = -5; z <= 5; z += 2) examples.push({ x, z, y: predictProgram(truth, x, z) });
  }
  const shuffled = examples.map((ex, i) => ({ ...ex, y: examples[(i + 11) % examples.length]!.y }));
  assert.equal(induceProgram(shuffled).exactFitCount, 0);
  const store = new SubstrateStore();
  const result = induceProgram(examples);
  storeInducedProgram(store, 'schema:program-test', result, 'test-experience');
  assert.deepEqual(readStoredProgram(store, 'schema:program-test'), result.program);
  assert.equal(readStoredProgram(store, 'schema:missing'), null);
  assert.throws(() => induceProgram([]), /at least one/);
});
