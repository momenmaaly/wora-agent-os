// Grammar-misspecification + continual-interference runner
// (docs/GRAMMAR_MISSPEC_CONTINUAL_PREREG.md, committed c19ba76
// before this code). Gate figures print before arm results. Raw
// results, including failures and the NOT RUN llm_assisted arm, are
// written to results_misspec_continual.json next to this file.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_misspec_continual.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceProgram, predictProgram, predictProgramAggregated,
  predictProgramComposed, readStoredProgram, readStoredProgramStatus,
  storeInducedProgram,
} from '../../api-server/src/os/substrate-learning.ts';
import {
  generateContinualSet, generateInGrammarSet, generateMisspecSet,
} from './misspec_continual_generator.mjs';

// Prediction applications per held-out set: 16 extrapolation x1,
// 12 composition x2, 12 aggregation x2.
const PREDICTION_APPLICATIONS = 64;
const LLM_NOT_RUN = {
  status: 'NOT RUN',
  reason: 'No external-model provider is run inside WORA in this increment: no-spending authorization, and answers from the authoring assistant would not be a WORA arm. It was not simulated and no external answer entered any native arm.',
};

function predictCase(program, c) {
  if (c.kind === 'composition') return predictProgramComposed(program, c.x, c.z, c.w);
  if (c.kind === 'aggregation') return predictProgramAggregated(program, c.x, c.z, c.w);
  return predictProgram(program, c.x, c.z);
}

// Retention child: fresh process, only the substrate file and held-out
// inputs with task cue keys (no answers, no acquisition, no generator).
if (process.argv[2] === '--retention-child') {
  const store = loadSubstrateStore(process.argv[3]);
  const payload = JSON.parse(readFileSync(process.argv[4], 'utf8'));
  const tasks = payload.tasks.map(({ key, cases }) => {
    const program = readStoredProgram(store, key);
    const status = readStoredProgramStatus(store, key);
    if (!program || !status) { console.error(`missing program/status for ${key}`); process.exit(1); }
    const predictions = status.abstain ? cases.map(() => null) : cases.map((c) => predictCase(program, c));
    return { key, program, status: status.status, abstain: status.abstain, predictions };
  });
  console.log(JSON.stringify({ tasks }));
  process.exit(0);
}

function score(predictions, heldout) {
  const split = (kind) => {
    const idx = heldout.map((c, i) => [c, i]).filter(([c]) => c.kind === kind);
    const exact = idx.filter(([c, i]) => predictions[i] === c.y).length;
    return { exact, total: idx.length, accuracy: idx.length ? exact / idx.length : 0 };
  };
  const exact = predictions.filter((p, i) => p === heldout[i].y).length;
  const answered = predictions.filter((p) => p !== null);
  const mae = answered.length
    ? predictions.reduce((s, p, i) => (p === null ? s : s + Math.abs(p - heldout[i].y)), 0) / answered.length
    : null;
  return {
    exact, total: heldout.length, accuracy: exact / heldout.length,
    abstentions: predictions.length - answered.length,
    meanAbsError: mae === null ? null : Number(mae.toFixed(4)),
    extrapolation: split('extrapolation'),
    composition: split('composition'),
    aggregation: split('aggregation'),
  };
}

function timed(fn) {
  const started = Date.now();
  const out = fn();
  return { ...out, wallMs: Date.now() - started };
}

function retrievalPredict(records, heldout) {
  let evaluations = 0;
  const predictions = heldout.map((c) => {
    const exactHit = records.find((e) => e.x === c.x && e.z === c.z);
    if (exactHit && c.kind === 'extrapolation') return exactHit.y;
    let best = null; let bestDist = Infinity;
    for (const e of records) {
      evaluations += 1;
      const dist = (e.x - c.x) ** 2 + (e.z - c.z) ** 2;
      if (dist < bestDist) { bestDist = dist; best = e; }
    }
    return best.y;
  });
  return { predictions, evaluations };
}

function inductionFields(result) {
  return {
    program: result.program, status: result.status, abstain: result.abstain,
    candidatesConsidered: result.candidatesConsidered,
    exactFitCount: result.exactFitCount,
    distinctExactSignatures: result.distinctExactSignatures,
    totalAbsError: result.totalAbsError,
  };
}

function storeExperience(store, seed, label, acquisition) {
  for (const [i, ex] of acquisition.entries()) {
    store.acquire({
      id: `exp-${seed}-${label}-${i}`, key: `experience:${seed}:${label}:${i}`,
      kind: 'schema', tags: ['misspec-continual', label], outcome: 'observed', payload: ex,
    });
  }
}

function runRetention(store, tasks) {
  // tasks: [{key, cases(heldout with answers, stripped before IPC)}]
  const dir = mkdtempSync(join(tmpdir(), 'wora-misspec-continual-'));
  const storePath = join(dir, 'store.json');
  saveSubstrateStore(store, storePath);
  const inputs = {
    tasks: tasks.map(({ key, cases }) => ({
      key,
      cases: cases.map(({ kind, x, z, w }) => (kind === 'extrapolation' ? { kind, x, z } : { kind, x, z, w })),
    })),
  };
  const inputsPath = join(dir, 'inputs.json');
  writeFileSync(inputsPath, JSON.stringify(inputs), 'utf8');
  return timed(() => {
    const out = execFileSync(process.execPath,
      [...process.execArgv, fileURLToPath(import.meta.url), '--retention-child', storePath, inputsPath],
      { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    const answered = parsed.tasks.filter((t) => !t.abstain).length;
    return {
      tasks: parsed.tasks,
      evaluations: answered * PREDICTION_APPLICATIONS,
      bytesStored: statSync(storePath).size,
      bytesScanned: statSync(storePath).size,
      ipcBytes: Buffer.byteLength(JSON.stringify(inputs), 'utf8') + Buffer.byteLength(out, 'utf8'),
    };
  });
}

function taskGateFigures(task) {
  const acqKeys = new Set(task.acquisition.map((e) => `${e.x},${e.z}`));
  const overlap = task.heldout.filter((c) => c.kind === 'extrapolation' && acqKeys.has(`${c.x},${c.z}`)).length;
  return { exactKeyHits: overlap, overlap };
}

// ---- Q1: single-task arms (misspecification + in-grammar) ----
function runSingleTask(set, { gateEmpty }) {
  const { seed, truth, acquisition, shuffledAcquisition, heldout } = set;
  const recordBytes = acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  const key = 'schema:misspec-program';

  const native = timed(() => {
    const result = induceProgram(acquisition);
    const store = new SubstrateStore();
    storeExperience(store, seed, 'q1', acquisition);
    storeInducedProgram(store, key, result, `acquisition-seed-${seed}`);
    const program = readStoredProgram(store, key);
    const predictions = result.abstain ? heldout.map(() => null) : heldout.map((c) => predictCase(program, c));
    const forceFitPredictions = heldout.map((c) => predictCase(result.program, c));
    return {
      predictions, forceFitPredictions, result, store,
      evaluations: result.evaluations + (result.abstain ? 0 : PREDICTION_APPLICATIONS),
      bytesStored: store.stats().serializedBytes,
    };
  });
  const retention = runRetention(native.store, [{ key, cases: heldout }]);
  const retrieval = timed(() => retrievalPredict(acquisition, heldout));
  const shuffled = timed(() => {
    const result = induceProgram(shuffledAcquisition);
    const predictions = result.abstain ? heldout.map(() => null) : heldout.map((c) => predictCase(result.program, c));
    const forceFitPredictions = heldout.map((c) => predictCase(result.program, c));
    return {
      predictions, forceFitPredictions, result,
      evaluations: result.evaluations + (result.abstain ? 0 : PREDICTION_APPLICATIONS),
    };
  });
  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    return { predictions: heldout.map((c) => predictCase(prior, c)), evaluations: PREDICTION_APPLICATIONS };
  });
  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return { predictions: heldout.map(() => mean), evaluations: acquisition.length };
  });

  const arms = {
    native: { ...score(native.predictions, heldout), ...inductionFields(native.result), evaluations: native.evaluations, bytesStored: native.bytesStored, wallMs: native.wallMs },
    force_fit: { ...score(native.forceFitPredictions, heldout), program: native.result.program, evaluations: PREDICTION_APPLICATIONS, note: 'descriptive: best grammar program scored as if force-fit; native abstains instead when status is not exact' },
    retrieval_only: { ...score(retrieval.predictions, heldout), abstain: false, evaluations: retrieval.evaluations, bytesStored: recordBytes, bytesScanned: recordBytes * heldout.length, wallMs: retrieval.wallMs },
    shuffled: { ...score(shuffled.predictions, heldout), ...inductionFields(shuffled.result), forceFitAccuracy: score(shuffled.forceFitPredictions, heldout).accuracy, evaluations: shuffled.evaluations, bytesStored: recordBytes, wallMs: shuffled.wallMs },
    empty: { ...score(empty.predictions, heldout), abstain: false, evaluations: empty.evaluations, bytesStored: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...score(baseline.predictions, heldout), abstain: false, evaluations: baseline.evaluations, bytesStored: recordBytes, wallMs: baseline.wallMs },
    llm_assisted: LLM_NOT_RUN,
    retention: {
      ...score(retention.tasks[0].predictions, heldout),
      program: retention.tasks[0].program, status: retention.tasks[0].status,
      abstain: retention.tasks[0].abstain, evaluations: retention.evaluations,
      bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned,
      ipcBytes: retention.ipcBytes, wallMs: retention.wallMs,
    },
  };
  const { exactKeyHits, overlap } = taskGateFigures(set);
  const gate = {
    seed, exactKeyHits, overlap,
    shuffledAbstains: arms.shuffled.abstain,
    shuffledForceFitAccuracy: arms.shuffled.forceFitAccuracy,
    emptyAccuracy: arms.empty.accuracy, emptyGated: gateEmpty,
    retentionIdentical: JSON.stringify(retention.tasks[0].predictions) === JSON.stringify(native.predictions)
      && retention.tasks[0].status === native.result.status,
  };
  gate.passed = exactKeyHits === 0 && overlap === 0 && gate.shuffledAbstains
    && gate.shuffledForceFitAccuracy <= 0.25
    && (!gateEmpty || gate.emptyAccuracy <= 0.25) && gate.retentionIdentical;
  return { seed, truth, selectedFamilyMatchesTruth: native.result.program.family === truth.family, gate, arms };
}

// ---- Q2: continual sequence ----
function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyA = 'schema:continual-a';
  const keyB = 'schema:continual-b';
  const recordBytes = (t) => t.acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  const native = timed(() => {
    const store = new SubstrateStore();
    const resultA = induceProgram(taskA.acquisition);
    storeExperience(store, seed, 'a', taskA.acquisition);
    storeInducedProgram(store, keyA, resultA, `acquisition-seed-${seed}-a`);
    const aBefore = taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c));
    const resultB = induceProgram(taskB.acquisition);
    storeExperience(store, seed, 'b', taskB.acquisition);
    storeInducedProgram(store, keyB, resultB, `acquisition-seed-${seed}-b`);
    const aAfter = taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c));
    const bAfter = taskB.heldout.map((c) => predictCase(readStoredProgram(store, keyB), c));
    return {
      resultA, resultB, aBefore, aAfter, bAfter, store,
      evaluations: resultA.evaluations + resultB.evaluations + 3 * PREDICTION_APPLICATIONS,
      bytesStored: store.stats().serializedBytes,
    };
  });
  const retention = runRetention(native.store, [
    { key: keyA, cases: taskA.heldout }, { key: keyB, cases: taskB.heldout },
  ]);
  const joint = timed(() => {
    const store = new SubstrateStore();
    const resultA = induceProgram(taskA.acquisition);
    const resultB = induceProgram(taskB.acquisition);
    storeExperience(store, seed, 'a', taskA.acquisition);
    storeExperience(store, seed, 'b', taskB.acquisition);
    storeInducedProgram(store, keyA, resultA, `acquisition-seed-${seed}-a`);
    storeInducedProgram(store, keyB, resultB, `acquisition-seed-${seed}-b`);
    return {
      resultA, resultB,
      aAfter: taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c)),
      bAfter: taskB.heldout.map((c) => predictCase(readStoredProgram(store, keyB), c)),
      evaluations: resultA.evaluations + resultB.evaluations + 2 * PREDICTION_APPLICATIONS,
      bytesStored: store.stats().serializedBytes,
    };
  });
  const shuffledSeq = timed(() => {
    const store = new SubstrateStore();
    const resultA = induceProgram(taskA.acquisition);
    storeExperience(store, seed, 'a', taskA.acquisition);
    storeInducedProgram(store, keyA, resultA, `acquisition-seed-${seed}-a`);
    const resultB = induceProgram(taskB.shuffledAcquisition);
    storeExperience(store, seed, 'b-shuffled', taskB.shuffledAcquisition);
    storeInducedProgram(store, keyB, resultB, `acquisition-seed-${seed}-b-shuffled`);
    const aAfter = taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c));
    const bPredictions = resultB.abstain ? taskB.heldout.map(() => null)
      : taskB.heldout.map((c) => predictCase(resultB.program, c));
    const bForceFit = taskB.heldout.map((c) => predictCase(resultB.program, c));
    return {
      resultA, resultB, aAfter, bPredictions, bForceFit,
      evaluations: resultA.evaluations + resultB.evaluations
        + PREDICTION_APPLICATIONS + (resultB.abstain ? 0 : PREDICTION_APPLICATIONS),
      bytesStored: store.stats().serializedBytes,
    };
  });
  const retrieval = timed(() => {
    const before = retrievalPredict(taskA.acquisition, taskA.heldout);
    const pooled = [...taskA.acquisition, ...taskB.acquisition];
    const afterA = retrievalPredict(pooled, taskA.heldout);
    const afterB = retrievalPredict(pooled, taskB.heldout);
    return {
      aBefore: before.predictions, aAfter: afterA.predictions, bAfter: afterB.predictions,
      evaluations: before.evaluations + afterA.evaluations + afterB.evaluations,
      bytesStored: recordBytes(taskA) + recordBytes(taskB),
    };
  });
  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    return {
      aAfter: taskA.heldout.map((c) => predictCase(prior, c)),
      bAfter: taskB.heldout.map((c) => predictCase(prior, c)),
      evaluations: 2 * PREDICTION_APPLICATIONS,
    };
  });
  const baseline = timed(() => {
    const all = [...taskA.acquisition, ...taskB.acquisition];
    const mean = Math.round(all.reduce((s, e) => s + e.y, 0) / all.length);
    return {
      aAfter: taskA.heldout.map(() => mean), bAfter: taskB.heldout.map(() => mean),
      evaluations: all.length,
    };
  });
  const singleSlot = timed(() => {
    const store = new SubstrateStore();
    storeInducedProgram(store, 'schema:continual-current', native.resultA, `acquisition-seed-${seed}-a`);
    storeInducedProgram(store, 'schema:continual-current', native.resultB, `acquisition-seed-${seed}-b`);
    const program = readStoredProgram(store, 'schema:continual-current');
    return {
      aAfter: taskA.heldout.map((c) => predictCase(program, c)), program,
      evaluations: PREDICTION_APPLICATIONS, bytesStored: store.stats().serializedBytes,
    };
  });

  const pair = (predsA, predsB) => ({
    a_after: score(predsA, taskA.heldout), b_after: score(predsB, taskB.heldout),
  });
  const nativeScores = {
    a_before: score(native.aBefore, taskA.heldout),
    ...pair(native.aAfter, native.bAfter),
  };
  const arms = {
    native: {
      ...nativeScores,
      forgetting: nativeScores.a_before.accuracy - nativeScores.a_after.accuracy,
      aAfterIdenticalToBefore: JSON.stringify(native.aAfter) === JSON.stringify(native.aBefore),
      programA: inductionFields(native.resultA), programB: inductionFields(native.resultB),
      evaluations: native.evaluations, bytesStored: native.bytesStored, wallMs: native.wallMs,
    },
    joint: {
      ...pair(joint.aAfter, joint.bAfter),
      programA: inductionFields(joint.resultA), programB: inductionFields(joint.resultB),
      evaluations: joint.evaluations, bytesStored: joint.bytesStored, wallMs: joint.wallMs,
    },
    shuffled: {
      a_after: score(shuffledSeq.aAfter, taskA.heldout),
      b_after: score(shuffledSeq.bPredictions, taskB.heldout),
      bForceFitAccuracy: score(shuffledSeq.bForceFit, taskB.heldout).accuracy,
      programB: inductionFields(shuffledSeq.resultB),
      aIdenticalToNativeBefore: JSON.stringify(shuffledSeq.aAfter) === JSON.stringify(native.aBefore),
      evaluations: shuffledSeq.evaluations, bytesStored: shuffledSeq.bytesStored, wallMs: shuffledSeq.wallMs,
    },
    retrieval_only: {
      a_before: score(retrieval.aBefore, taskA.heldout),
      ...pair(retrieval.aAfter, retrieval.bAfter),
      interference: score(retrieval.aBefore, taskA.heldout).accuracy - score(retrieval.aAfter, taskA.heldout).accuracy,
      evaluations: retrieval.evaluations, bytesStored: retrieval.bytesStored, wallMs: retrieval.wallMs,
    },
    empty: { ...pair(empty.aAfter, empty.bAfter), evaluations: empty.evaluations, bytesStored: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...pair(baseline.aAfter, baseline.bAfter), evaluations: baseline.evaluations, bytesStored: recordBytes(taskA) + recordBytes(taskB), wallMs: baseline.wallMs },
    llm_assisted: LLM_NOT_RUN,
    single_slot: {
      a_after: score(singleSlot.aAfter, taskA.heldout),
      forgetting: nativeScores.a_before.accuracy - score(singleSlot.aAfter, taskA.heldout).accuracy,
      program: singleSlot.program, evaluations: singleSlot.evaluations,
      bytesStored: singleSlot.bytesStored, wallMs: singleSlot.wallMs,
      note: 'descriptive ablation: reuses native induced programs, B overwrites A under one key',
    },
    retention: {
      a_after: score(retention.tasks[0].predictions, taskA.heldout),
      b_after: score(retention.tasks[1].predictions, taskB.heldout),
      statusA: retention.tasks[0].status, statusB: retention.tasks[1].status,
      evaluations: retention.evaluations, bytesStored: retention.bytesStored,
      bytesScanned: retention.bytesScanned, ipcBytes: retention.ipcBytes, wallMs: retention.wallMs,
    },
  };
  const gateA = taskGateFigures(taskA);
  const gateB = taskGateFigures(taskB);
  const gate = {
    seed,
    exactKeyHitsA: gateA.exactKeyHits, exactKeyHitsB: gateB.exactKeyHits,
    overlapA: gateA.overlap, overlapB: gateB.overlap,
    shuffledBAbstains: arms.shuffled.programB.abstain,
    shuffledBForceFitAccuracy: arms.shuffled.bForceFitAccuracy,
    emptyAccuracyA: arms.empty.a_after.accuracy,
    emptyAccuracyB: arms.empty.b_after.accuracy,
    retentionIdentical: JSON.stringify(retention.tasks[0].predictions) === JSON.stringify(native.aAfter)
      && JSON.stringify(retention.tasks[1].predictions) === JSON.stringify(native.bAfter),
    shuffledSequenceLeavesAIdentical: arms.shuffled.aIdenticalToNativeBefore,
  };
  gate.passed = gate.exactKeyHitsA === 0 && gate.exactKeyHitsB === 0
    && gate.overlapA === 0 && gate.overlapB === 0 && gate.shuffledBAbstains
    && gate.shuffledBForceFitAccuracy <= 0.25
    && gate.emptyAccuracyA <= 0.25 && gate.emptyAccuracyB <= 0.25
    && gate.retentionIdentical && gate.shuffledSequenceLeavesAIdentical;
  return {
    seed, truthA: taskA.truth, truthB: taskB.truth,
    selectedFamilyMatchesTruthA: native.resultA.program.family === taskA.truth.family,
    selectedFamilyMatchesTruthB: native.resultB.program.family === taskB.truth.family,
    gate, arms,
  };
}

const MISSPEC_SEEDS = [20261401, 20261402, 20261403, 20261404, 20261405, 20261406, 20261407, 20261408];
const IN_GRAMMAR_SEEDS = [20261411, 20261412, 20261413, 20261414];
const CONTINUAL_SEEDS = [20261421, 20261422, 20261423, 20261424, 20261425, 20261426, 20261427, 20261428];

const misspec = MISSPEC_SEEDS.map((seed, i) => runSingleTask(generateMisspecSet(seed, i), { gateEmpty: false }));
const inGrammar = IN_GRAMMAR_SEEDS.map((seed, i) => runSingleTask(generateInGrammarSet(seed, i), { gateEmpty: true }));
const continual = CONTINUAL_SEEDS.map((seed, i) => runContinual(generateContinualSet(seed, i)));

for (const r of misspec) console.log(`GATE misspec ${JSON.stringify(r.gate)}`);
for (const r of inGrammar) console.log(`GATE in-grammar ${JSON.stringify(r.gate)}`);
for (const r of continual) console.log(`GATE continual ${JSON.stringify(r.gate)}`);

const q1Passed = misspec.every((r) => r.gate.passed && r.arms.native.abstain
  && r.arms.native.status === 'no_exact_fit' && r.arms.retention.abstain)
  && inGrammar.every((r) => r.gate.passed && !r.arms.native.abstain
    && r.arms.native.accuracy >= 0.95 && r.selectedFamilyMatchesTruth
    && r.arms.retention.accuracy === r.arms.native.accuracy);
const q2Passed = continual.every(({ gate, arms }) => gate.passed
  && arms.native.a_before.accuracy >= 0.95
  && arms.native.a_after.accuracy >= 0.95
  && arms.native.b_after.accuracy >= 0.95
  && arms.native.forgetting <= 0.025 && arms.native.aAfterIdenticalToBefore
  && arms.native.a_after.accuracy - arms.retrieval_only.a_after.accuracy >= 0.50
  && arms.native.b_after.accuracy - arms.retrieval_only.b_after.accuracy >= 0.50
  && arms.native.b_after.accuracy - arms.shuffled.b_after.accuracy >= 0.50
  && arms.native.a_after.accuracy - arms.empty.a_after.accuracy >= 0.50
  && arms.native.b_after.accuracy - arms.empty.b_after.accuracy >= 0.50
  && arms.native.a_after.accuracy - arms.non_learning_baseline.a_after.accuracy >= 0.50
  && arms.native.b_after.accuracy - arms.non_learning_baseline.b_after.accuracy >= 0.50
  && arms.joint.a_after.accuracy === arms.native.a_after.accuracy
  && arms.joint.b_after.accuracy === arms.native.b_after.accuracy
  && arms.retention.a_after.accuracy === arms.native.a_after.accuracy
  && arms.retention.b_after.accuracy === arms.native.b_after.accuracy);

const result = {
  experiment: 'grammar-misspecification-continual-interference',
  prereg: 'docs/GRAMMAR_MISSPEC_CONTINUAL_PREREG.md',
  preregCommit: 'c19ba76',
  seeds: { misspec: MISSPEC_SEEDS, inGrammar: IN_GRAMMAR_SEEDS, continual: CONTINUAL_SEEDS },
  communicationBytes: 0,
  misspec, inGrammar, continual,
  acceptance: {
    q1Abstention: {
      passed: q1Passed,
      falseAcceptance: `${misspec.filter((r) => !r.arms.native.abstain).length}/${misspec.length}`,
      falseAbstention: `${inGrammar.filter((r) => r.arms.native.abstain).length}/${inGrammar.length}`,
      label: q1Passed
        ? 'PARTIALLY VERIFIED (scoped: exact-fit abstention/no-exact-fit reporting for out-of-grammar truths over four declared OOG families, no false abstention in-grammar, abstention retained across reload)'
        : 'NOT VERIFIED',
    },
    q2Continual: {
      passed: q2Passed,
      label: q2Passed
        ? 'PARTIALLY VERIFIED (scoped: cued sequential two-program retention in one substrate store, A retained after B and after reload, B learned, sequential equals joint)'
        : 'NOT VERIFIED',
    },
  },
};
console.log(JSON.stringify(result, null, 2));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_misspec_continual.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
const allGates = [...misspec, ...inGrammar, ...continual].every((r) => r.gate.passed);
if (!allGates) process.exit(1);
