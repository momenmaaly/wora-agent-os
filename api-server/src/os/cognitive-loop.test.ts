import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureRuntimeExperience, cognitiveLoopCounters, cognitiveLoopEnabled,
  cognitiveShadowReport, evaluateHeldOut, evaluateProgramAcceptance,
  learnFromExperience,
  predictFromLearned, setCognitiveLoopStore,
} from './cognitive-loop.js';
import { SubstrateStore } from './substrate.js';
import type { RelationshipExample } from './substrate-learning.js';

const OFF: NodeJS.ProcessEnv = {};
const ON: NodeJS.ProcessEnv = { WORA_COGNITIVE_LOOP: '1' };
// Hidden truth: y = 2*x*z + x - z + 3 (bilinear family, examples only).
const truth = (x: number, z: number) => 2 * x * z + x - z + 3;
const examples: RelationshipExample[] = [];
for (const x of [-2, -1, 0, 1, 2]) for (const z of [-1, 0, 1]) {
  examples.push({ x, z, y: truth(x, z) });
}
const heldOut: RelationshipExample[] = [[3, 2], [4, -3], [-5, 4], [6, 6]]
  .map(([x, z]) => ({ x: x!, z: z!, y: truth(x!, z!) }));

test('flag off by default: hooks inert, no learning, no counters move', () => {
  setCognitiveLoopStore(null);
  assert.equal(cognitiveLoopEnabled(OFF), false);
  assert.equal(cognitiveLoopEnabled({ WORA_COGNITIVE_LOOP: 'true' }), false);
  const before = cognitiveLoopCounters();
  assert.equal(learnFromExperience('k-off', examples, 'test', OFF), null);
  assert.equal(predictFromLearned('k-off', 3, 2, OFF), null);
  assert.equal(captureRuntimeExperience(
    { missionId: 'm-off', objective: 'x', plannerSource: 'deterministic' }, OFF), false);
  assert.equal(cognitiveShadowReport('anything', OFF).queried, false);
  assert.deepEqual(cognitiveLoopCounters(), before);
});

test('flag on: experience -> learned representation -> held-out generalization', () => {
  setCognitiveLoopStore(new SubstrateStore());
  const outcome = learnFromExperience('rel-1', examples, 'test-run-1', ON);
  assert.equal(outcome?.learned, true);
  assert.equal(outcome?.abstained, false);
  const evaluation = evaluateHeldOut('rel-1', heldOut, ON);
  assert.deepEqual(evaluation, { total: 4, correct: 4, abstained: false });
  const counters = cognitiveLoopCounters();
  assert.ok(counters.schemasLearned >= 1);
  assert.ok(counters.evaluations > 0);
  assert.equal(counters.externalModelCalls, 0);
});

test('ablation: removing learned schema removes prediction; restore returns it', () => {
  const store = new SubstrateStore();
  setCognitiveLoopStore(store);
  learnFromExperience('rel-2', examples, 'test-run-2', ON);
  assert.equal(predictFromLearned('rel-2', 3, 2, ON), truth(3, 2));
  const serialized = store.serialize();
  setCognitiveLoopStore(new SubstrateStore());
  assert.equal(predictFromLearned('rel-2', 3, 2, ON), null);
  setCognitiveLoopStore(SubstrateStore.deserialize(serialized));
  assert.equal(predictFromLearned('rel-2', 3, 2, ON), truth(3, 2));
});

test('out-of-grammar experience abstains instead of force-fitting', () => {
  setCognitiveLoopStore(new SubstrateStore());
  const oog: RelationshipExample[] = [];
  for (const x of [-3, -2, -1, 0, 1, 2, 3]) for (const z of [-2, 0, 2]) {
    oog.push({ x, z, y: Math.abs(x - z) * 7 + x * x * z });
  }
  const outcome = learnFromExperience('rel-oog', oog, 'test-run-3', ON);
  assert.equal(outcome?.learned, false);
  assert.equal(outcome?.abstained, true);
  assert.equal(predictFromLearned('rel-oog', 1, 1, ON), null);
});

test('shadow retrieval is bounded, counted separately from learning', () => {
  const store = new SubstrateStore();
  setCognitiveLoopStore(store);
  captureRuntimeExperience(
    { missionId: 'm-1', objective: 'deploy the substrate kernel', plannerSource: 'deterministic' }, ON);
  const report = cognitiveShadowReport('substrate kernel deploy', ON);
  assert.equal(report.queried, true);
  assert.equal(report.behaviourChanged, false);
  assert.ok(report.bytesScanned <= 65_536);
  assert.ok(cognitiveLoopCounters().retrievalQueries >= 1);
});

test('unverified store injection is rejected', () => {
  assert.throws(() => setCognitiveLoopStore({} as SubstrateStore));
  setCognitiveLoopStore(null);
});

test('acceptance stack flag-off equivalence, flag-on shadow counted', () => {
  let oracleCalls = 0;
  const oracle = (x: number, z: number) => { oracleCalls += 1; return truth(x, z); };
  const before = cognitiveLoopCounters();
  assert.equal(evaluateProgramAcceptance(examples, oracle, [], OFF), null);
  assert.equal(oracleCalls, 0);
  assert.deepEqual(cognitiveLoopCounters(), before);
  const report = evaluateProgramAcceptance(examples, oracle, [], ON);
  assert.ok(report !== null);
  assert.equal(report.signatureGradedAccept, true);
  assert.equal(report.oracleQueries, 8);
  assert.equal(oracleCalls, 8);
  assert.equal(report.probeMeanAbsError, 0);
  assert.equal(report.finalAccept, true);
  const after = cognitiveLoopCounters();
  assert.equal(after.acceptanceRuns, before.acceptanceRuns + 1);
  assert.equal(after.oracleQueries, before.oracleQueries + 8);
  assert.equal(after.acceptanceFinalAccepts, before.acceptanceFinalAccepts + 1);
  assert.equal(after.externalModelCalls, 0);
  // Variant B pool is fixed [-6,6]^2 as registered; the legacy
  // poolBound option is retained for compatibility and ignored.
  const square = evaluateProgramAcceptance(
    examples, oracle, [], ON, { poolBound: 10 },
  );
  assert.ok(square !== null);
  assert.equal(square.path, 'stage1_octant');
  assert.equal(square.probePoolBound, 6);
  for (const probe of square.probes) {
    assert.ok(Math.abs(probe.x) <= 6 && Math.abs(probe.z) <= 6);
  }
});

test('near-fit acceptance flag-off equivalence, flag-on shadow counted', () => {
  const nearFitExamples: RelationshipExample[] = [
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
  const nearFitTruth = (x: number, z: number) =>
    ((4 * x + 4 * z - 3) % 13 + 13) % 13 + 3;
  let oracleCalls = 0;
  const oracle = (x: number, z: number) => {
    oracleCalls += 1;
    return nearFitTruth(x, z);
  };
  const before = cognitiveLoopCounters();
  assert.equal(evaluateProgramAcceptance(nearFitExamples, oracle, [], OFF), null);
  assert.equal(oracleCalls, 0);
  assert.deepEqual(cognitiveLoopCounters(), before);
  const report = evaluateProgramAcceptance(nearFitExamples, oracle, [], ON);
  assert.ok(report !== null);
  assert.equal(report.path, 'near_fit');
  assert.equal(report.nearFitTriggered, true);
  assert.equal(report.finalAccept, true);
  assert.equal(report.oracleQueries, 8);
  assert.equal(oracleCalls, 8);
  const after = cognitiveLoopCounters();
  assert.equal(after.acceptanceRuns, before.acceptanceRuns + 1);
  assert.equal(after.oracleQueries, before.oracleQueries + 8);
  assert.equal(after.acceptanceNearFitTriggers, before.acceptanceNearFitTriggers + 1);
  assert.equal(after.acceptanceNearFitAccepts, before.acceptanceNearFitAccepts + 1);
  assert.equal(after.externalModelCalls, 0);
});

test('exact-ambiguity acceptance flag-off equivalence, flag-on counted', () => {
  // Modular wrap pair: [3,2,0,13,0] and truth [3,2,-1,13,1]
  // agree except where (3x+2z) mod 13 = 0; acquisition avoids
  // those inputs, so stage 1 abstains ambiguous_exact_fits.
  const ambiguityTruth = (x: number, z: number) =>
    ((3 * x + 2 * z - 1) % 13 + 13) % 13 + 1;
  const ambiguityExamples: RelationshipExample[] = [];
  for (let x = -4; x <= 4; x += 1) {
    for (let z = -4; z <= 4; z += 1) {
      if (((3 * x + 2 * z) % 13 + 13) % 13 === 0) continue;
      ambiguityExamples.push({ x, z, y: ambiguityTruth(x, z) });
    }
  }
  let oracleCalls = 0;
  const oracle = (x: number, z: number) => {
    oracleCalls += 1;
    return ambiguityTruth(x, z);
  };
  const before = cognitiveLoopCounters();
  assert.equal(
    evaluateProgramAcceptance(ambiguityExamples, oracle, [], OFF), null,
  );
  assert.equal(oracleCalls, 0);
  assert.deepEqual(cognitiveLoopCounters(), before);
  const report = evaluateProgramAcceptance(ambiguityExamples, oracle, [], ON);
  assert.ok(report !== null);
  assert.equal(report.path, 'exact_ambiguity');
  assert.equal(report.ambiguityTriggered, true);
  assert.equal(report.finalAccept, true);
  assert.deepEqual(report.program, { family: 'modular', params: [3, 2, -1, 13, 1] });
  assert.equal(report.oracleQueries, 8);
  assert.equal(oracleCalls, 8);
  const after = cognitiveLoopCounters();
  assert.equal(after.acceptanceAmbiguityTriggers,
    before.acceptanceAmbiguityTriggers + 1);
  assert.equal(after.acceptanceAmbiguityAccepts,
    before.acceptanceAmbiguityAccepts + 1);
  assert.equal(after.externalModelCalls, 0);
});
