import test from 'node:test';
import assert from 'node:assert/strict';
import { SubstrateStore } from './substrate.js';
import {
  induceBilinearSchema, induceProgram, induceProgramActiveDiscrimination,
  induceProgramAcceptanceB, induceProgramGraded, induceProgramGuided,
  induceProgramNearFitAmbiguity,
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

test('active discrimination probes veto near-fit false accepts, confirm truths', () => {
  // step_select truth fitted by a gated near-fit: the scaled
  // cycle's false-acceptance mode. Oracle is the clean truth.
  const stepTruth = (x: number, z: number): number =>
    (x >= z ? 2 * x : -1 * z) + 1 * Math.min(x, z) - 2;
  const examples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 1) {
    for (let z = -6; z <= 6; z += 2) examples.push({ x, z, y: stepTruth(x, z) });
  }
  let oracleCalls = 0;
  const oracle = (x: number, z: number): number => {
    oracleCalls += 1;
    return stepTruth(x, z);
  };
  const excluded = [{ x: 10, z: 10 }, { x: -10, z: 9 }];
  const active = induceProgramActiveDiscrimination(examples, oracle, excluded);
  const stage1 = induceProgramSignatureGraded(examples);
  assert.deepEqual(active.program, stage1.program);
  assert.equal(active.signatureGradedAccept, stage1.signatureGradedAccept);
  assert.equal(active.excludedInputCount, 2);
  if (stage1.signatureGradedAccept) {
    assert.equal(active.oracleQueries, 8);
    assert.equal(oracleCalls, 8);
    assert.equal(active.probes.length, 8);
    assert.ok(active.rivals.length >= 1 && active.rivals.length <= 4);
    const acqKeys = new Set(examples.map((e) => `${e.x},${e.z}`));
    for (const probe of active.probes) {
      assert.ok(!acqKeys.has(`${probe.x},${probe.z}`));
      assert.ok(!excluded.some((e) => e.x === probe.x && e.z === probe.z));
      assert.ok(Math.abs(probe.x) <= 10 && Math.abs(probe.z) <= 10);
      assert.equal(probe.oracleAnswer, stepTruth(probe.x, probe.z));
      assert.equal(
        probe.absError,
        Math.abs(probe.oracleAnswer - probe.acceptedPrediction),
      );
    }
    assert.equal(
      active.activeEvaluations,
      active.evaluations + active.rivalSearchEvaluations
        + active.rivalSignatureEvaluations + active.probeSelectionEvaluations,
    );
    assert.equal(active.rivalSearchEvaluations, 45969 * examples.length);
    assert.equal(
      active.finalAccept,
      active.probeMeanAbsError !== null && active.probeMeanAbsError <= 0.5,
    );
    // The accepted program is not the step_select truth, so exact
    // probe agreement on all 8 disagreement points would require
    // functional identity there; a veto is the designed outcome
    // whenever probe error exceeds the frozen tolerance.
    if (active.probeMeanAbsError !== null && active.probeMeanAbsError > 0.5) {
      assert.equal(active.finalAccept, false);
    }
  } else {
    assert.equal(active.oracleQueries, 0);
    assert.equal(oracleCalls, 0);
    assert.equal(active.finalAccept, false);
  }

  // Clean in-grammar truth: stage 1 accepts exactly and probes
  // confirm with zero error.
  const truth: InducedProgram = { family: 'gated', params: [2, -1, 1, -3] };
  const cleanExamples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 1) {
    for (let z = -6; z <= 6; z += 2) {
      cleanExamples.push({ x, z, y: predictProgram(truth, x, z) });
    }
  }
  const clean = induceProgramActiveDiscrimination(
    cleanExamples, (x, z) => predictProgram(truth, x, z), [],
  );
  assert.equal(clean.signatureGradedAccept, true);
  assert.equal(clean.oracleQueries, 8);
  assert.equal(clean.probeMeanAbsError, 0);
  assert.equal(clean.probeExactMatches, 8);
  assert.equal(clean.finalAccept, true);

  // No stage-1 acceptance, no spend: shuffled outcomes abstain
  // and the oracle is never queried.
  const shuffled = cleanExamples.map(
    (ex, i) => ({ ...ex, y: cleanExamples[(i + 11) % cleanExamples.length]!.y }),
  );
  let shuffledOracleCalls = 0;
  const shuffledActive = induceProgramActiveDiscrimination(shuffled, (x, z) => {
    shuffledOracleCalls += 1;
    return predictProgram(truth, x, z);
  }, []);
  if (!shuffledActive.signatureGradedAccept) {
    assert.equal(shuffledActive.oracleQueries, 0);
    assert.equal(shuffledOracleCalls, 0);
    assert.equal(shuffledActive.rivals.length, 0);
    assert.equal(shuffledActive.activeEvaluations, shuffledActive.evaluations);
  }
  assert.equal(
    shuffledActive.finalAccept,
    shuffledActive.signatureGradedAccept && shuffledActive.oracleQueries === 8
      && shuffledActive.probeMeanAbsError !== null
      && shuffledActive.probeMeanAbsError <= 0.5,
  );
  assert.throws(
    () => induceProgramActiveDiscrimination([], (x, z) => x + z, []),
    /at least one/,
  );
});

test('active discrimination poolBound restricts probes, default unchanged', () => {
  const truth: InducedProgram = { family: 'gated', params: [2, -1, 1, -3] };
  const examples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 1) {
    for (let z = -6; z <= 6; z += 2) {
      examples.push({ x, z, y: predictProgram(truth, x, z) });
    }
  }
  const oracle = (x: number, z: number) => predictProgram(truth, x, z);
  const square = induceProgramActiveDiscrimination(examples, oracle, [], { poolBound: 6 });
  assert.equal(square.probePoolBound, 6);
  assert.equal(square.oracleQueries, 8);
  assert.equal(square.finalAccept, true);
  for (const probe of square.probes) {
    assert.ok(Math.abs(probe.x) <= 6 && Math.abs(probe.z) <= 6);
  }
  const dflt = induceProgramActiveDiscrimination(examples, oracle, []);
  assert.equal(dflt.probePoolBound, 10);
  assert.equal(dflt.finalAccept, true);
  assert.throws(
    () => induceProgramActiveDiscrimination(examples, oracle, [], { poolBound: -1 }),
    /poolBound/,
  );
  assert.throws(
    () => induceProgramActiveDiscrimination(examples, oracle, [], { poolBound: 2.5 }),
    /poolBound/,
  );
});

// Recorded variant B near-fit case (PR #69 item20, noisy index 22,
// seed 3139979339): stage-1 signatureMargin 0, meanAbsError
// 12/36, tied-best representatives modular [4,4,-2,13,2] and
// truth [4,4,-3,13,3]; 8 pair-separating probes in [-6,6]^2
// resolve to the unique exact survivor (truth).
const NEAR_FIT_EXAMPLES: RelationshipExample[] = [
    { x: 4, z: -6, y: 4 },
    { x: 5, z: -2, y: 12 },
    { x: 0, z: 6, y: 11 },
    { x: 6, z: 0, y: 11 },
    { x: -1, z: -4, y: 6 },
    { x: 3, z: -4, y: 10 },
    { x: 3, z: 6, y: 10 },
    { x: -5, z: 5, y: 13 },
    { x: 6, z: -5, y: 4 },
    { x: 1, z: 2, y: 13 },
    { x: 6, z: -4, y: 7 },
    { x: 6, z: 6, y: 9 },
    { x: 2, z: -6, y: 10 },
    { x: -4, z: -5, y: 2 },
    { x: 2, z: 2, y: 3 },
    { x: 4, z: -3, y: 4 },
    { x: -5, z: 2, y: 15 },
    { x: 5, z: 6, y: 4 },
    { x: 3, z: 5, y: 6 },
    { x: 1, z: -5, y: 10 },
    { x: -2, z: 0, y: 4 },
    { x: -6, z: 6, y: 13 },
    { x: -1, z: -2, y: 14 },
    { x: -4, z: -3, y: 11 },
    { x: 4, z: -5, y: 8 },
    { x: -5, z: 1, y: 9 },
    { x: 6, z: 3, y: 10 },
    { x: -1, z: 3, y: 8 },
    { x: 5, z: 0, y: 7 },
    { x: -6, z: 5, y: 10 },
    { x: -6, z: 2, y: 10 },
    { x: 0, z: 4, y: 3 },
    { x: 1, z: -1, y: 12 },
    { x: -1, z: 6, y: 7 },
    { x: -6, z: -6, y: 4 },
    { x: 1, z: -4, y: 14 },
];
const NEAR_FIT_TRUTH: InducedProgram = { family: 'modular', params: [4, 4, -3, 13, 3] };

test('near-fit trigger resolves tied-best signatures to unique survivor', () => {
  let oracleCalls = 0;
  const result = induceProgramNearFitAmbiguity(NEAR_FIT_EXAMPLES, (x, z) => {
    oracleCalls += 1;
    return predictProgram(NEAR_FIT_TRUTH, x, z);
  }, []);
  assert.equal(result.signatureGradedAccept, false);
  assert.equal(result.signatureMargin, 0);
  assert.equal(result.meanAbsError, 12 / 36);
  assert.equal(result.path, 'near_fit');
  assert.equal(result.nearFitTriggered, true);
  assert.deepEqual(result.nearFitRepresentatives, [
    { family: 'modular', params: [4, 4, -2, 13, 2] },
    NEAR_FIT_TRUTH,
  ]);
  assert.deepEqual(result.nearFitSurvivors, [NEAR_FIT_TRUTH]);
  assert.equal(result.nearFitReason, 'unique_survivor');
  assert.equal(result.oracleQueries, 8);
  assert.equal(oracleCalls, 8);
  assert.deepEqual(
    result.probes.map((probe) => [probe.x, probe.z]),
    [[-6, 0], [-5, -1], [-4, -2], [-3, -3], [-2, -4], [-1, -5], [0, -6], [1, 6]],
  );
  for (const probe of result.probes) {
    assert.ok(Math.abs(probe.x) <= 6 && Math.abs(probe.z) <= 6);
    assert.equal(probe.disagreementScore, null);
  }
  assert.equal(result.nearFitPairsTotal, 1);
  assert.equal(result.nearFitPairsSeparated, 1);
  assert.equal(result.finalAccept, true);
  assert.deepEqual(result.program, NEAR_FIT_TRUTH);
  assert.equal(result.activeEvaluations, result.evaluations
    + result.nearFitSearchEvaluations
    + result.nearFitSignatureEvaluations
    + result.nearFitSelectionEvaluations);
});

test('near-fit trigger abstains when no signature survives probes', () => {
  const result = induceProgramNearFitAmbiguity(
    NEAR_FIT_EXAMPLES, () => 999, [],
  );
  assert.equal(result.path, 'near_fit');
  assert.equal(result.nearFitTriggered, true);
  assert.deepEqual(result.nearFitSurvivors, []);
  assert.equal(result.nearFitReason, 'no_exact_signature_survives');
  assert.equal(result.oracleQueries, 8);
  assert.equal(result.finalAccept, false);
  assert.equal(result.acceptedProgramChanged, false);
});

test('near-fit path does not trigger on stage-1 acceptance', () => {
  const truth: InducedProgram = { family: 'gated', params: [2, -1, 1, -3] };
  const examples: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 1) {
    for (let z = -6; z <= 6; z += 2) {
      examples.push({ x, z, y: predictProgram(truth, x, z) });
    }
  }
  const result = induceProgramNearFitAmbiguity(
    examples, (x, z) => predictProgram(truth, x, z), [],
  );
  assert.equal(result.signatureGradedAccept, true);
  assert.equal(result.path, 'stage1_active');
  assert.equal(result.nearFitTriggered, false);
  assert.equal(result.nearFitReason, 'not_triggered');
  assert.equal(result.oracleQueries, 8);
  assert.equal(result.finalAccept, true);
});

// Recorded variant B cases (docs/ACCEPTANCE_FALSIFIER_EVIDENCE.md,
// raw results sha256 5cc0c311): examples regenerated from the
// registered seed domain wora-acceptance-falsifier-v1.
const CLEAN60_EXAMPLES: RelationshipExample[] = [
  { x: -6, z: 1, y: 10 }, { x: 4, z: -1, y: 10 }, { x: 0, z: -3, y: 7 },
  { x: 1, z: 2, y: 7 }, { x: -2, z: -1, y: 5 }, { x: -3, z: -3, y: 11 },
  { x: -3, z: 0, y: 4 }, { x: -5, z: -5, y: 1 }, { x: 6, z: 5, y: 2 },
  { x: -4, z: -1, y: 12 }, { x: -4, z: 5, y: 11 }, { x: -5, z: 3, y: 4 },
  { x: 5, z: 0, y: 2 }, { x: 3, z: 3, y: 2 }, { x: 2, z: 2, y: 10 },
  { x: -4, z: -3, y: 8 }, { x: 6, z: -6, y: 6 }, { x: 3, z: 0, y: 9 },
  { x: 4, z: -5, y: 2 }, { x: 0, z: -6, y: 1 }, { x: 5, z: 3, y: 8 },
  { x: 3, z: -1, y: 7 }, { x: -4, z: -6, y: 2 }, { x: -6, z: 3, y: 1 },
  { x: -1, z: 2, y: 1 }, { x: 5, z: 4, y: 10 }, { x: 1, z: -1, y: 1 },
  { x: -6, z: -2, y: 4 }, { x: 6, z: 1, y: 7 }, { x: 2, z: 5, y: 3 },
  { x: -4, z: -4, y: 6 }, { x: -4, z: 4, y: 9 }, { x: -2, z: 4, y: 2 },
  { x: 3, z: -3, y: 3 }, { x: 3, z: 6, y: 8 }, { x: 3, z: -4, y: 1 },
];
// Held-out inputs excluded from probe pools, as the registered
// runner passed them (pool sizes 120 / 122 as recorded).
const CLEAN60_EXCLUDED = [[-17,-7],[17,-15],[-17,-12],[-20,17],[17,-18],[-19,17],[20,-13],[-19,-9],[14,18],[-18,16],[7,9],[11,16],[-7,20],[20,14],[-19,-17],[11,15],[-8,-4],[-7,0],[-4,8],[3,-7],[-2,-2],[-2,-3],[-6,3],[2,1],[0,5],[6,0],[-4,-5],[6,-3],[1,3],[8,1],[6,-5],[8,4],[-3,8],[-7,-7],[-3,4],[4,1],[-4,3],[-5,2],[-6,-7],[3,7]]
  .map(([x, z]) => ({ x: x!, z: z! }));
const OOG69_EXCLUDED = [[8,-16],[-8,20],[19,19],[15,16],[-12,-9],[11,11],[-15,14],[-10,10],[12,-17],[-7,-17],[12,-20],[-15,-12],[-12,16],[-18,13],[14,19],[-9,-7],[1,5],[-6,4],[2,5],[-7,3],[-1,-7],[1,4],[-4,6],[-5,-2],[4,-2],[2,5],[-8,-8],[5,6],[-2,5],[-2,4],[7,2],[-7,2],[-4,-7],[-7,7],[0,4],[1,4],[4,4],[2,-2],[4,6],[-7,3]]
  .map(([x, z]) => ({ x: x!, z: z! }));
const OOG69_EXAMPLES: RelationshipExample[] = [
  { x: 0, z: -4, y: -8 }, { x: 3, z: -4, y: -2 }, { x: 4, z: -3, y: 2 },
  { x: -4, z: 4, y: -4 }, { x: -5, z: -2, y: -12 }, { x: -2, z: -4, y: -12 },
  { x: 0, z: -6, y: -12 }, { x: -5, z: 4, y: -6 }, { x: 2, z: 0, y: 4 },
  { x: 1, z: -4, y: -6 }, { x: -3, z: -1, y: -7 }, { x: -5, z: 5, y: -5 },
  { x: -5, z: -1, y: -11 }, { x: -3, z: 3, y: -3 }, { x: -3, z: 0, y: -6 },
  { x: -3, z: 5, y: -1 }, { x: 3, z: -6, y: -6 }, { x: 2, z: -2, y: 0 },
  { x: 5, z: 2, y: 14 }, { x: 1, z: -6, y: -10 }, { x: -4, z: -2, y: -10 },
  { x: -2, z: 5, y: 1 }, { x: 5, z: -6, y: -2 }, { x: -1, z: 2, y: 0 },
  { x: -1, z: 1, y: -1 }, { x: 5, z: 1, y: 12 }, { x: 5, z: -3, y: 4 },
  { x: 4, z: -5, y: -2 }, { x: 2, z: 4, y: 8 }, { x: 1, z: 6, y: 8 },
  { x: -4, z: 2, y: -6 }, { x: 6, z: 4, y: 20 }, { x: 0, z: 1, y: 1 },
  { x: -4, z: -3, y: -11 }, { x: -1, z: 5, y: 3 }, { x: -2, z: 6, y: 2 },
];

test('acceptance B exact-ambiguity mirrors recorded clean idx60', () => {
  const truth: InducedProgram = { family: 'modular', params: [3, 2, -1, 13, 1] };
  let oracleCalls = 0;
  const result = induceProgramAcceptanceB(CLEAN60_EXAMPLES, (x, z) => {
    oracleCalls += 1;
    return predictProgram(truth, x, z);
  }, CLEAN60_EXCLUDED);
  assert.equal(result.status, 'ambiguous_exact_fits');
  assert.equal(result.path, 'exact_ambiguity');
  assert.equal(result.ambiguityTriggered, true);
  assert.deepEqual(result.ambiguityRepresentatives, [
    { family: 'modular', params: [3, 2, 0, 13, 0] },
    truth,
  ]);
  assert.deepEqual(
    result.probes.map((probe) => [probe.x, probe.z]),
    [[-6, -4], [-5, 1], [-4, 6], [-3, -2], [-2, 3], [-1, -5], [0, 0], [1, 5]],
  );
  assert.deepEqual(result.ambiguitySurvivors, [truth]);
  assert.equal(result.ambiguityReason, 'unique_survivor');
  assert.equal(result.ambiguityPairsTotal, 1);
  assert.equal(result.ambiguityPairsSeparated, 1);
  assert.equal(result.oracleQueries, 8);
  assert.equal(oracleCalls, 8);
  assert.equal(result.finalAccept, true);
  assert.deepEqual(result.program, truth);
  assert.equal(result.acceptedProgramChanged, true);
});

test('acceptance B octant mirrors recorded OOG idx69 false acceptance', () => {
  // Known B final false acceptance on OOG (1/80): step_select
  // truth, gated program accepted after octant follow-up.
  const truth = (x: number, z: number) =>
    (x >= z ? 2 * x : z) + 2 * Math.min(x, z);
  let oracleCalls = 0;
  const result = induceProgramAcceptanceB(OOG69_EXAMPLES, (x, z) => {
    oracleCalls += 1;
    return truth(x, z);
  }, OOG69_EXCLUDED);
  assert.equal(result.signatureGradedAccept, true);
  assert.equal(result.path, 'stage1_octant');
  assert.deepEqual(result.program, { family: 'gated', params: [2, 1, 2, 0] });
  assert.deepEqual(
    result.probes.map((probe) => [probe.x, probe.z]),
    [[6, -6], [6, 0], [4, 5], [-2, -6], [-6, -5], [-6, 0], [6, -5],
      [6, -4], [3, 4], [3, 5], [2, 3], [3, 6], [1, 2], [0, 2], [0, 3],
      [0, 5]],
  );
  assert.equal(result.probeRound1Count, 8);
  assert.equal(result.probeFollowupTriggered, true);
  assert.equal(result.probeFollowupCount, 8);
  assert.equal(result.probeFillCount, 2);
  assert.equal(result.round1ProbeMeanAbsError, 0.375);
  assert.equal(result.probeMeanAbsError, 0.4375);
  assert.equal(result.oracleQueries, 16);
  assert.equal(oracleCalls, 16);
  assert.equal(result.finalAccept, true);
  for (const probe of result.probes) {
    assert.ok(Math.abs(probe.x) <= 6 && Math.abs(probe.z) <= 6);
  }
});

test('acceptance B near-fit and zero-spend abstention paths', () => {
  const nearFit = induceProgramAcceptanceB(
    NEAR_FIT_EXAMPLES,
    (x, z) => predictProgram(NEAR_FIT_TRUTH, x, z),
    [],
  );
  assert.equal(nearFit.path, 'near_fit');
  assert.equal(nearFit.nearFitTriggered, true);
  assert.equal(nearFit.finalAccept, true);
  assert.deepEqual(nearFit.program, NEAR_FIT_TRUTH);
  assert.equal(nearFit.oracleQueries, 8);

  const oog: RelationshipExample[] = [];
  for (let x = -6; x <= 6; x += 2) {
    for (let z = -6; z <= 6; z += 3) {
      oog.push({ x, z, y: 3 * Math.abs(x - z) + 2 * x - z + 1 });
    }
  }
  let oracleCalls = 0;
  const abstain = induceProgramAcceptanceB(oog, () => {
    oracleCalls += 1;
    return 0;
  }, []);
  assert.equal(abstain.signatureGradedAccept, false);
  assert.equal(abstain.path, 'abstain');
  assert.equal(abstain.oracleQueries, 0);
  assert.equal(oracleCalls, 0);
  assert.equal(abstain.finalAccept, false);
});
