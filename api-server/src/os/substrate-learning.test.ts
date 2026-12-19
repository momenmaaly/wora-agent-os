import test from 'node:test';
import assert from 'node:assert/strict';
import { SubstrateStore } from './substrate.js';
import {
  induceBilinearSchema, induceProgram, induceProgramGraded, induceProgramGuided,
  induceProgramGuidedBucketed, induceProgramSignatureGraded, predictComposed,
  predictProgram, predictProgramAggregated, predictProgramComposed,
  predictSchema, readStoredProgram, readStoredProgramStatus, readStoredSchema,
  storeInducedProgram, storeInducedSchema,
  type InducedProgram, type RelationshipExample,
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

test('out-of-grammar truth abstains with no_exact_fit; in-grammar does not', () => {
  const examples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 1) {
    for (let z = -6; z <= 6; z += 2) {
      examples.push({ x, z, y: x * x * z + 2 * x - z + 1 });
    }
  }
  const result = induceProgram(examples);
  assert.equal(result.status, 'no_exact_fit');
  assert.equal(result.abstain, true);
  assert.equal(result.exactFitCount, 0);
  assert.ok(result.totalAbsError > 0);
  const store = new SubstrateStore();
  storeInducedProgram(store, 'schema:oog', result, 'test-experience');
  assert.deepEqual(readStoredProgramStatus(store, 'schema:oog'),
    { status: 'no_exact_fit', abstain: true });
  assert.equal(readStoredProgramStatus(store, 'schema:missing'), null);
});

test('two programs stored sequentially under distinct keys both round-trip', () => {
  const truthA: InducedProgram = { family: 'bilinear', params: [2, -1, 3, -4] };
  const truthB: InducedProgram = { family: 'quadratic', params: [1, -2, 2, -1, 4] };
  const examplesFor = (truth: InducedProgram) => {
    const examples: RelationshipExample[] = [];
    for (let x = -6; x <= 6; x += 2) {
      for (let z = -6; z <= 6; z += 2) {
        examples.push({ x, z, y: predictProgram(truth, x, z) });
      }
    }
    return examples;
  };
  const store = new SubstrateStore();
  const resultA = induceProgram(examplesFor(truthA));
  assert.equal(resultA.status, 'exact');
  assert.equal(resultA.abstain, false);
  storeInducedProgram(store, 'schema:a', resultA, 'test-a');
  const resultB = induceProgram(examplesFor(truthB));
  storeInducedProgram(store, 'schema:b', resultB, 'test-b');
  assert.deepEqual(readStoredProgram(store, 'schema:a'), truthA);
  assert.deepEqual(readStoredProgram(store, 'schema:b'), truthB);
  assert.deepEqual(readStoredProgramStatus(store, 'schema:a'),
    { status: 'exact', abstain: false });
  // Single-slot overwrite loses A by construction (ablation semantics).
  storeInducedProgram(store, 'schema:a', resultB, 'test-overwrite');
  assert.deepEqual(readStoredProgram(store, 'schema:a'), truthB);
});

test('guided search reproduces exhaustive program/status at fewer evaluations', () => {
  const cases = [
    // In-grammar truths, one per family.
    (x: number, z: number) => predictProgram({ family: 'bilinear', params: [-2, 1, 3, -4] }, x, z),
    (x: number, z: number) => predictProgram({ family: 'modular', params: [3, -2, 1, 11, 2] }, x, z),
    (x: number, z: number) => predictProgram({ family: 'gated', params: [2, -1, 1, -3] }, x, z),
    (x: number, z: number) => predictProgram({ family: 'quadratic', params: [1, -2, 2, -1, 4] }, x, z),
    // Out-of-grammar truths with non-collapse exclusions (b != c).
    (x: number, z: number) => x * x * z + 2 * x - z + 1,
    (x: number, z: number) => 2 * Math.abs(x - z) + x - 2 * z + 3,
    (x: number, z: number) => (x >= z ? 2 * x : -z) + Math.min(x, z) - 1,
  ];
  for (const f of cases) {
    const examples: RelationshipExample[] = [];
    for (let x = -6; x <= 6; x += 1) {
      for (let z = -6; z <= 6; z += 2) examples.push({ x, z, y: f(x, z) });
    }
    const exhaustive = induceProgram(examples);
    const guided = induceProgramGuided(examples);
    assert.deepEqual(guided.program, exhaustive.program);
    assert.equal(guided.status, exhaustive.status);
    assert.equal(guided.abstain, exhaustive.abstain);
    assert.equal(guided.totalAbsError, exhaustive.totalAbsError);
    assert.equal(guided.exactFitCount, exhaustive.exactFitCount);
    assert.equal(guided.distinctExactSignatures, exhaustive.distinctExactSignatures);
    assert.ok(guided.evaluations < exhaustive.evaluations);
    assert.equal(guided.candidatesScreened, 45969);
    assert.equal(guided.screenEvaluations, 45969 * 6);
    assert.equal(
      guided.evaluations,
      guided.screenEvaluations + guided.expansionEvaluations + guided.probeEvaluations,
    );
  }
  // Shuffled outcomes: guided abstains exactly as exhaustive does.
  const examples: RelationshipExample[] = [];
  for (let x = -5; x <= 5; x += 1) {
    for (let z = -5; z <= 5; z += 2) {
      examples.push({ x, z, y: predictProgram({ family: 'modular', params: [2, 3, -1, 9, 1] }, x, z) });
    }
  }
  const shuffled = examples.map((ex, i) => ({ ...ex, y: examples[(i + 11) % examples.length]!.y }));
  const exhaustive = induceProgram(shuffled);
  const guided = induceProgramGuided(shuffled);
  assert.deepEqual(guided.program, exhaustive.program);
  assert.equal(guided.status, exhaustive.status);
  assert.equal(guided.abstain, true);
  assert.equal(guided.totalAbsError, exhaustive.totalAbsError);
  assert.throws(() => induceProgramGuided([]), /at least one/);
});

test('bucketed guided search reproduces exhaustive and sort-based guided exactly', () => {
  const cases = [
    (x: number, z: number) => predictProgram({ family: 'bilinear', params: [-2, 1, 3, -4] }, x, z),
    (x: number, z: number) => predictProgram({ family: 'modular', params: [3, -2, 1, 11, 2] }, x, z),
    (x: number, z: number) => predictProgram({ family: 'gated', params: [2, -1, 1, -3] }, x, z),
    (x: number, z: number) => predictProgram({ family: 'quadratic', params: [1, -2, 2, -1, 4] }, x, z),
    // Out-of-grammar: abstention must be reproduced, not force-fit.
    (x: number, z: number) => x * x * z + 2 * x - z + 1,
    (x: number, z: number) => 2 * Math.abs(x - z) + x - 2 * z + 3,
  ];
  for (const f of cases) {
    const examples: RelationshipExample[] = [];
    for (let x = -6; x <= 6; x += 1) {
      for (let z = -6; z <= 6; z += 2) examples.push({ x, z, y: f(x, z) });
    }
    const exhaustive = induceProgram(examples);
    const guided = induceProgramGuided(examples);
    const bucketed = induceProgramGuidedBucketed(examples);
    assert.deepEqual(bucketed.program, exhaustive.program);
    assert.equal(bucketed.status, exhaustive.status);
    assert.equal(bucketed.abstain, exhaustive.abstain);
    assert.equal(bucketed.totalAbsError, exhaustive.totalAbsError);
    assert.equal(bucketed.exactFitCount, exhaustive.exactFitCount);
    assert.equal(bucketed.distinctExactSignatures, exhaustive.distinctExactSignatures);
    assert.equal(bucketed.evaluations, guided.evaluations);
    assert.equal(bucketed.screenEvaluations, guided.screenEvaluations);
    assert.equal(bucketed.expansionEvaluations, guided.expansionEvaluations);
    assert.equal(bucketed.probeEvaluations, guided.probeEvaluations);
    assert.equal(bucketed.candidatesExpanded, guided.candidatesExpanded);
    assert.equal(bucketed.candidatesAbandoned, guided.candidatesAbandoned);
    assert.equal(bucketed.sortComparisons, 0);
    assert.ok(bucketed.bucketOperations < guided.sortComparisons);
    assert.ok(bucketed.auxiliaryBytes <= 900000);
    assert.equal(bucketed.candidateRecordsMaterialized, 45969);
  }
  assert.throws(() => induceProgramGuidedBucketed([]), /at least one/);
});

test('graded report equals exhaustive and tolerance rule accepts near-fit only', () => {
  const cases: Array<(x: number, z: number) => number> = [
    // In-grammar exact: graded accepts, margin over distinct programs.
    (x: number, z: number) => predictProgram({ family: 'bilinear', params: [-2, 1, 3, -4] }, x, z),
    // Out-of-grammar: exact rule abstains; graded fields still reported.
    (x: number, z: number) => x * x * z + 2 * x - z + 1,
    // Noisy-style in-grammar: deterministic +-1 perturbations destroy
    // exact fit; tolerance rule is the acceptance path under test.
    (x: number, z: number) => predictProgram({ family: 'gated', params: [2, -1, 1, -3] }, x, z)
      + ((x + 2 * z) % 5 === 0 ? 1 : (x - z) % 7 === 0 ? -1 : 0),
  ];
  for (const f of cases) {
    const examples: RelationshipExample[] = [];
    for (let x = -6; x <= 6; x += 1) {
      for (let z = -6; z <= 6; z += 2) examples.push({ x, z, y: f(x, z) });
    }
    const exhaustive = induceProgram(examples);
    const graded = induceProgramGraded(examples);
    assert.deepEqual(graded.program, exhaustive.program);
    assert.equal(graded.status, exhaustive.status);
    assert.equal(graded.abstain, exhaustive.abstain);
    assert.equal(graded.totalAbsError, exhaustive.totalAbsError);
    assert.equal(graded.exactFitCount, exhaustive.exactFitCount);
    assert.equal(graded.distinctExactSignatures, exhaustive.distinctExactSignatures);
    assert.equal(graded.evaluations, exhaustive.evaluations);
    assert.equal(graded.meanAbsError, graded.totalAbsError / examples.length);
    assert.ok(graded.secondBestTotalAbsError >= graded.totalAbsError);
    assert.equal(graded.margin, graded.secondBestTotalAbsError - graded.totalAbsError);
    assert.equal(
      graded.gradedAccept,
      graded.meanAbsError <= 0.5 && graded.margin >= 1,
    );
  }
  // Exact in-grammar case must graded-accept with zero error.
  const exactExamples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 2) {
    for (let z = -6; z <= 6; z += 2) {
      exactExamples.push({
        x, z,
        y: predictProgram({ family: 'quadratic', params: [1, -2, 2, -1, 4] }, x, z),
      });
    }
  }
  const exactGraded = induceProgramGraded(exactExamples);
  assert.equal(exactGraded.totalAbsError, 0);
  assert.equal(exactGraded.gradedAccept, true);
  assert.throws(() => induceProgramGraded([]), /at least one/);
});

test('signature margin ignores equivalent parameterizations, equals exhaustive core', () => {
  const cases: Array<(x: number, z: number) => number> = [
    (x: number, z: number) => predictProgram({ family: 'bilinear', params: [-2, 1, 3, -4] }, x, z),
    (x: number, z: number) => x * x * z + 2 * x - z + 1,
    (x: number, z: number) => predictProgram({ family: 'gated', params: [2, -1, 1, -3] }, x, z)
      + ((x + 2 * z) % 5 === 0 ? 1 : (x - z) % 7 === 0 ? -1 : 0),
  ];
  for (const f of cases) {
    const examples: RelationshipExample[] = [];
    for (let x = -6; x <= 6; x += 1) {
      for (let z = -6; z <= 6; z += 2) examples.push({ x, z, y: f(x, z) });
    }
    const exhaustive = induceProgram(examples);
    const graded = induceProgramGraded(examples);
    const signature = induceProgramSignatureGraded(examples);
    assert.deepEqual(signature.program, exhaustive.program);
    assert.equal(signature.status, exhaustive.status);
    assert.equal(signature.abstain, exhaustive.abstain);
    assert.equal(signature.totalAbsError, exhaustive.totalAbsError);
    assert.equal(signature.exactFitCount, exhaustive.exactFitCount);
    assert.equal(signature.distinctExactSignatures, exhaustive.distinctExactSignatures);
    assert.equal(signature.margin, graded.margin);
    assert.equal(signature.gradedAccept, graded.gradedAccept);
    assert.ok(signature.signatureMargin >= signature.margin);
    assert.ok(signature.secondBestSignatureTotalAbsError >= signature.totalAbsError);
    assert.equal(
      signature.evaluations - exhaustive.evaluations,
      signature.signatureProbeEvaluations,
    );
    assert.ok(signature.signatureProbeEvaluations >= 64);
    assert.equal(signature.candidateRecordsMaterialized, 45969);
    assert.equal(
      signature.signatureGradedAccept,
      signature.meanAbsError <= 0.5 && signature.signatureMargin >= 1,
    );
    if (graded.gradedAccept) assert.equal(signature.signatureGradedAccept, true);
  }
  // Equivalent modular parameterizations: b and b + m are the same
  // function, so the program margin is 0 and program-margin graded
  // acceptance fails on a clean exact fit, while the signature
  // margin is over distinct functions and acceptance succeeds.
  const truth: InducedProgram = { family: 'modular', params: [3, -4, -3, 7, -3] };
  const examples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 1) {
    for (let z = -6; z <= 6; z += 2) {
      examples.push({ x, z, y: predictProgram(truth, x, z) });
    }
  }
  const signature = induceProgramSignatureGraded(examples);
  assert.equal(signature.totalAbsError, 0);
  assert.equal(signature.status, 'exact');
  assert.ok(signature.exactFitCount >= 2);
  assert.equal(signature.distinctExactSignatures, 1);
  assert.equal(signature.margin, 0);
  assert.equal(signature.gradedAccept, false);
  assert.ok(signature.signatureMargin >= 1);
  assert.equal(signature.signatureGradedAccept, true);
  assert.throws(() => induceProgramSignatureGraded([]), /at least one/);
});
