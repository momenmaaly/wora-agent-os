// Guided-search compute repair runner
// (docs/GUIDED_COMPUTE_REPAIR_PREREG.md, frozen before this code;
// prereg sha256 9b527947e404fa03446921e28a89b62d22241053b44f9bcd2eb6
// f9bfe623696e, 14796 bytes including the pre-code amendment).
// Gate figures print before arm results. Raw results, including
// failures, raw timing repetitions, and the NOT RUN llm_assisted
// arm, are written to results_guided_compute_repair.json.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_guided_compute_repair.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceProgram, induceProgramGuided, induceProgramGuidedBucketed,
  predictProgram, predictProgramAggregated, predictProgramComposed,
  readStoredProgram, readStoredProgramStatus, storeInducedProgram,
} from '../../api-server/src/os/substrate-learning.ts';
import {
  generateContinualSet, generateInGrammarSet, generateMisspecSet,
} from './q1_repair_guided_generator.mjs';

const PREDICTION_APPLICATIONS = 64;
const TIMING_REPETITIONS = 5;
const LLM_NOT_RUN = {
  status: 'NOT RUN',
  reason: 'No external-model provider is run inside WORA in this increment: no-spending authorization, and answers from the authoring assistant would not be a WORA arm. It was not simulated and no external answer entered any native arm.',
};

function predictCase(program, c) {
  if (c.kind === 'composition') return predictProgramComposed(program, c.x, c.z, c.w);
  if (c.kind === 'aggregation') return predictProgramAggregated(program, c.x, c.z, c.w);
  return predictProgram(program, c.x, c.z);
}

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

function guidedFields(result) {
  return {
    ...inductionFields(result),
    screenEvaluations: result.screenEvaluations,
    expansionEvaluations: result.expansionEvaluations,
    probeEvaluations: result.probeEvaluations,
    candidatesScreened: result.candidatesScreened,
    candidatesExpanded: result.candidatesExpanded,
    candidatesPruned: result.candidatesPruned,
    candidatesAbandoned: result.candidatesAbandoned,
    sortComparisons: result.sortComparisons,
  };
}

function bucketedFields(result) {
  return {
    ...guidedFields(result),
    bucketOperations: result.bucketOperations,
    candidateRecordsMaterialized: result.candidateRecordsMaterialized,
    auxiliaryBytes: result.auxiliaryBytes,
    maxScreenPartial: result.maxScreenPartial,
  };
}

const METHODS = [
  ['exhaustive', induceProgram],
  ['guided', induceProgramGuided],
  ['bucketed', induceProgramGuidedBucketed],
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function sameResult(a, b) {
  return JSON.stringify(a.program) === JSON.stringify(b.program)
    && a.status === b.status && a.abstain === b.abstain
    && a.totalAbsError === b.totalAbsError
    && a.exactFitCount === b.exactFitCount
    && a.distinctExactSignatures === b.distinctExactSignatures;
}

// Warmup per prereg: 3 searches per method on a fixed deterministic
// non-experiment example set (y = x + z), results discarded.
const warmupExamples = [];
for (let x = -6; x <= 6 && warmupExamples.length < 36; x += 1) {
  for (let z = -6; z <= 6 && warmupExamples.length < 36; z += 2) {
    warmupExamples.push({ x, z, y: x + z });
  }
}
for (const [, fn] of METHODS) {
  for (let i = 0; i < 3; i += 1) fn(warmupExamples);
}

// One compared search: three methods, 5 timed repetitions each,
// method order rotated by repetition index (prereg wall protocol).
function searchTriple(label, examples) {
  const times = { exhaustive: [], guided: [], bucketed: [] };
  const first = {};
  let timingProtocolOk = true;
  for (let rep = 0; rep < TIMING_REPETITIONS; rep += 1) {
    const order = METHODS.map((_, i) => METHODS[(i + rep) % METHODS.length]);
    for (const [name, fn] of order) {
      const started = performance.now();
      const result = fn(examples);
      times[name].push(Number((performance.now() - started).toFixed(3)));
      if (!first[name]) first[name] = result;
      else if (!sameResult(first[name], result)
        || first[name].evaluations !== result.evaluations) {
        timingProtocolOk = false;
      }
    }
  }
  const { exhaustive: exh, guided: gui, bucketed: buc } = first;
  const wallMedianMs = {
    exhaustive: Number(median(times.exhaustive).toFixed(3)),
    guided: Number(median(times.guided).toFixed(3)),
    bucketed: Number(median(times.bucketed).toFixed(3)),
  };
  return {
    exh, gui, buc,
    record: {
      label,
      timingProtocolOk,
      exactBucketedVsExhaustive: sameResult(buc, exh),
      exactBucketedVsGuided: sameResult(buc, gui),
      evaluationsBucketedEqualsGuided: buc.evaluations === gui.evaluations
        && buc.screenEvaluations === gui.screenEvaluations
        && buc.expansionEvaluations === gui.expansionEvaluations
        && buc.probeEvaluations === gui.probeEvaluations
        && buc.candidatesExpanded === gui.candidatesExpanded
        && buc.candidatesAbandoned === gui.candidatesAbandoned,
      exhaustive: { ...inductionFields(exh), evaluations: exh.evaluations },
      guided: { ...guidedFields(gui), evaluations: gui.evaluations },
      bucketed: { ...bucketedFields(buc), evaluations: buc.evaluations },
      wallMedianMs,
      wallRepetitionsMs: times,
      bucketedFraction: Number((buc.evaluations / exh.evaluations).toFixed(4)),
      savingsRatio: Number((exh.evaluations / buc.evaluations).toFixed(4)),
      wallRatioBucketedVsExhaustive: Number((wallMedianMs.bucketed / wallMedianMs.exhaustive).toFixed(4)),
      wallRatioBucketedVsGuided: Number((wallMedianMs.bucketed / wallMedianMs.guided).toFixed(4)),
    },
  };
}

function storeExperience(store, seed, label, acquisition) {
  for (const [i, ex] of acquisition.entries()) {
    store.acquire({
      id: `exp-${seed}-${label}-${i}`, key: `experience:${seed}:${label}:${i}`,
      kind: 'schema', tags: ['guided-compute-repair', label], outcome: 'observed', payload: ex,
    });
  }
}

function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-guided-compute-repair-'));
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

const comparedSearches = [];

function runSingleTask(set, { gateEmpty, kind }) {
  const { seed, truth, acquisition, shuffledAcquisition, heldout } = set;
  const recordBytes = acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  const key = 'schema:misspec-program';

  const nativeTriple = searchTriple(`${kind}-${seed}-native`, acquisition);
  comparedSearches.push(nativeTriple.record);
  const shuffledTriple = searchTriple(`${kind}-${seed}-shuffled`, shuffledAcquisition);
  comparedSearches.push(shuffledTriple.record);

  const native = timed(() => {
    const result = nativeTriple.buc;
    const store = new SubstrateStore();
    storeExperience(store, seed, 'bucketed', acquisition);
    storeInducedProgram(store, key, result, `acquisition-seed-${seed}-bucketed`);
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
  const shuffledForceFit = heldout.map((c) => predictCase(shuffledTriple.buc.program, c));
  const shuffledPredictions = shuffledTriple.buc.abstain ? heldout.map(() => null) : shuffledForceFit;
  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    return { predictions: heldout.map((c) => predictCase(prior, c)), evaluations: PREDICTION_APPLICATIONS };
  });
  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return { predictions: heldout.map(() => mean), evaluations: acquisition.length };
  });

  const arms = {
    native_bucketed: {
      ...score(native.predictions, heldout), ...bucketedFields(native.result),
      evaluations: native.evaluations, bytesStored: native.bytesStored,
      wallMedianMs: nativeTriple.record.wallMedianMs.bucketed,
    },
    exhaustive: {
      ...inductionFields(nativeTriple.exh), evaluations: nativeTriple.exh.evaluations,
      wallMedianMs: nativeTriple.record.wallMedianMs.exhaustive,
    },
    previous_guided: {
      ...guidedFields(nativeTriple.gui), evaluations: nativeTriple.gui.evaluations,
      wallMedianMs: nativeTriple.record.wallMedianMs.guided,
    },
    force_fit: {
      ...score(native.forceFitPredictions, heldout), program: native.result.program,
      evaluations: PREDICTION_APPLICATIONS,
      totalAbsErrorPerExample: Number((native.result.totalAbsError / acquisition.length).toFixed(4)),
      note: 'descriptive graded near-fit report; native abstains instead when status is not exact; no acceptance role',
    },
    retrieval_only: { ...score(retrieval.predictions, heldout), abstain: false, evaluations: retrieval.evaluations, bytesStored: recordBytes, bytesScanned: recordBytes * heldout.length, wallMs: retrieval.wallMs },
    shuffled: {
      ...score(shuffledPredictions, heldout), ...bucketedFields(shuffledTriple.buc),
      forceFitAccuracy: score(shuffledForceFit, heldout).accuracy,
      evaluations: shuffledTriple.buc.evaluations + (shuffledTriple.buc.abstain ? 0 : PREDICTION_APPLICATIONS),
      bytesStored: recordBytes,
      abstainsExhaustive: shuffledTriple.exh.abstain,
      abstainsGuided: shuffledTriple.gui.abstain,
      abstainsBucketed: shuffledTriple.buc.abstain,
    },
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
    shuffledAbstainsExhaustive: arms.shuffled.abstainsExhaustive,
    shuffledAbstainsGuided: arms.shuffled.abstainsGuided,
    shuffledAbstainsBucketed: arms.shuffled.abstainsBucketed,
    shuffledForceFitAccuracy: arms.shuffled.forceFitAccuracy,
    emptyAccuracy: arms.empty.accuracy, emptyGated: gateEmpty,
    retentionIdentical: JSON.stringify(retention.tasks[0].predictions) === JSON.stringify(native.predictions)
      && retention.tasks[0].status === native.result.status,
  };
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.shuffledAbstainsExhaustive && gate.shuffledAbstainsGuided
    && gate.shuffledAbstainsBucketed
    && gate.shuffledForceFitAccuracy <= 0.25
    && (!gateEmpty || gate.emptyAccuracy <= 0.25) && gate.retentionIdentical;
  return { seed, truth, selectedFamilyMatchesTruth: native.result.program.family === truth.family, gate, arms };
}

function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyA = 'schema:continual-a';
  const keyB = 'schema:continual-b';
  const recordBytes = (t) => t.acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  const tripleA = searchTriple(`continual-${seed}-a-native`, taskA.acquisition);
  comparedSearches.push(tripleA.record);
  const tripleB = searchTriple(`continual-${seed}-b-native`, taskB.acquisition);
  comparedSearches.push(tripleB.record);
  const tripleShuffledB = searchTriple(`continual-${seed}-b-shuffled`, taskB.shuffledAcquisition);
  comparedSearches.push(tripleShuffledB.record);

  const sequential = (resultA, resultB, label) => {
    const store = new SubstrateStore();
    storeExperience(store, seed, `${label}-a`, taskA.acquisition);
    storeInducedProgram(store, keyA, resultA, `acquisition-seed-${seed}-${label}-a`);
    const aBefore = taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c));
    storeExperience(store, seed, `${label}-b`, taskB.acquisition);
    storeInducedProgram(store, keyB, resultB, `acquisition-seed-${seed}-${label}-b`);
    const aAfter = taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c));
    const bAfter = taskB.heldout.map((c) => predictCase(readStoredProgram(store, keyB), c));
    return {
      store, aBefore, aAfter, bAfter,
      evaluations: resultA.evaluations + resultB.evaluations + 3 * PREDICTION_APPLICATIONS,
      bytesStored: store.stats().serializedBytes,
    };
  };
  const native = sequential(tripleA.buc, tripleB.buc, 'bucketed');
  const exhaustiveSeq = sequential(tripleA.exh, tripleB.exh, 'exhaustive');
  const retention = runRetention(native.store, [
    { key: keyA, cases: taskA.heldout }, { key: keyB, cases: taskB.heldout },
  ]);

  const shuffledSeq = timed(() => {
    const store = new SubstrateStore();
    storeExperience(store, seed, 'bucketed-shuffled-a', taskA.acquisition);
    storeInducedProgram(store, keyA, tripleA.buc, `acquisition-seed-${seed}-bucketed-a`);
    storeExperience(store, seed, 'bucketed-shuffled-b', taskB.shuffledAcquisition);
    storeInducedProgram(store, keyB, tripleShuffledB.buc, `acquisition-seed-${seed}-bucketed-b-shuffled`);
    const aAfter = taskA.heldout.map((c) => predictCase(readStoredProgram(store, keyA), c));
    const bPredictions = tripleShuffledB.buc.abstain ? taskB.heldout.map(() => null)
      : taskB.heldout.map((c) => predictCase(tripleShuffledB.buc.program, c));
    const bForceFit = taskB.heldout.map((c) => predictCase(tripleShuffledB.buc.program, c));
    return {
      aAfter, bPredictions, bForceFit,
      evaluations: tripleA.buc.evaluations + tripleShuffledB.buc.evaluations
        + PREDICTION_APPLICATIONS + (tripleShuffledB.buc.abstain ? 0 : PREDICTION_APPLICATIONS),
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
    storeInducedProgram(store, 'schema:continual-current', tripleA.buc, `acquisition-seed-${seed}-bucketed-a`);
    storeInducedProgram(store, 'schema:continual-current', tripleB.buc, `acquisition-seed-${seed}-bucketed-b`);
    const program = readStoredProgram(store, 'schema:continual-current');
    return {
      aAfter: taskA.heldout.map((c) => predictCase(program, c)), program,
      evaluations: PREDICTION_APPLICATIONS, bytesStored: store.stats().serializedBytes,
    };
  });

  const pairScores = (predsA, predsB) => ({
    a_after: score(predsA, taskA.heldout), b_after: score(predsB, taskB.heldout),
  });
  const nativeScores = {
    a_before: score(native.aBefore, taskA.heldout),
    ...pairScores(native.aAfter, native.bAfter),
  };
  const arms = {
    native_bucketed: {
      ...nativeScores,
      forgetting: nativeScores.a_before.accuracy - nativeScores.a_after.accuracy,
      aAfterIdenticalToBefore: JSON.stringify(native.aAfter) === JSON.stringify(native.aBefore),
      identicalToExhaustivePredictions: JSON.stringify(native.aAfter) === JSON.stringify(exhaustiveSeq.aAfter)
        && JSON.stringify(native.bAfter) === JSON.stringify(exhaustiveSeq.bAfter),
      programA: bucketedFields(tripleA.buc), programB: bucketedFields(tripleB.buc),
      evaluations: native.evaluations, bytesStored: native.bytesStored,
    },
    exhaustive: {
      evaluations: exhaustiveSeq.evaluations, bytesStored: exhaustiveSeq.bytesStored,
      programA: inductionFields(tripleA.exh), programB: inductionFields(tripleB.exh),
    },
    shuffled: {
      a_after: score(shuffledSeq.aAfter, taskA.heldout),
      b_after: score(shuffledSeq.bPredictions, taskB.heldout),
      bForceFitAccuracy: score(shuffledSeq.bForceFit, taskB.heldout).accuracy,
      programBBucketed: bucketedFields(tripleShuffledB.buc),
      abstainsExhaustive: tripleShuffledB.exh.abstain,
      abstainsGuided: tripleShuffledB.gui.abstain,
      abstainsBucketed: tripleShuffledB.buc.abstain,
      aIdenticalToNativeBefore: JSON.stringify(shuffledSeq.aAfter) === JSON.stringify(native.aBefore),
      evaluations: shuffledSeq.evaluations, bytesStored: shuffledSeq.bytesStored,
    },
    retrieval_only: {
      a_before: score(retrieval.aBefore, taskA.heldout),
      ...pairScores(retrieval.aAfter, retrieval.bAfter),
      interference: score(retrieval.aBefore, taskA.heldout).accuracy - score(retrieval.aAfter, taskA.heldout).accuracy,
      evaluations: retrieval.evaluations, bytesStored: retrieval.bytesStored, wallMs: retrieval.wallMs,
    },
    empty: { ...pairScores(empty.aAfter, empty.bAfter), evaluations: empty.evaluations, bytesStored: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...pairScores(baseline.aAfter, baseline.bAfter), evaluations: baseline.evaluations, bytesStored: recordBytes(taskA) + recordBytes(taskB), wallMs: baseline.wallMs },
    llm_assisted: LLM_NOT_RUN,
    single_slot: {
      a_after: score(singleSlot.aAfter, taskA.heldout),
      forgetting: nativeScores.a_before.accuracy - score(singleSlot.aAfter, taskA.heldout).accuracy,
      program: singleSlot.program, evaluations: singleSlot.evaluations,
      bytesStored: singleSlot.bytesStored, wallMs: singleSlot.wallMs,
      note: 'descriptive ablation: bucketed programs, B overwrites A under one key',
    },
    retention: {
      a_after: score(retention.tasks[0].predictions, taskA.heldout),
      b_after: score(retention.tasks[1].predictions, taskB.heldout),
      statusA: retention.tasks[0].status, statusB: retention.tasks[1].status,
      evaluations: retention.evaluations, bytesStored: retention.bytesStored,
      bytesScanned: retention.bytesScanned, ipcBytes: retention.ipcBytes,
      wallMs: retention.wallMs,
    },
  };
  const gateA = taskGateFigures(taskA);
  const gateB = taskGateFigures(taskB);
  const gate = {
    seed,
    exactKeyHitsA: gateA.exactKeyHits, exactKeyHitsB: gateB.exactKeyHits,
    overlapA: gateA.overlap, overlapB: gateB.overlap,
    shuffledBAbstainsExhaustive: arms.shuffled.abstainsExhaustive,
    shuffledBAbstainsGuided: arms.shuffled.abstainsGuided,
    shuffledBAbstainsBucketed: arms.shuffled.abstainsBucketed,
    shuffledBForceFitAccuracy: arms.shuffled.bForceFitAccuracy,
    emptyAccuracyA: arms.empty.a_after.accuracy,
    emptyAccuracyB: arms.empty.b_after.accuracy,
    retentionIdentical: JSON.stringify(retention.tasks[0].predictions) === JSON.stringify(native.aAfter)
      && JSON.stringify(retention.tasks[1].predictions) === JSON.stringify(native.bAfter),
    shuffledSequenceLeavesAIdentical: arms.shuffled.aIdenticalToNativeBefore,
  };
  gate.passed = gate.exactKeyHitsA === 0 && gate.exactKeyHitsB === 0
    && gate.overlapA === 0 && gate.overlapB === 0
    && gate.shuffledBAbstainsExhaustive && gate.shuffledBAbstainsGuided
    && gate.shuffledBAbstainsBucketed
    && gate.shuffledBForceFitAccuracy <= 0.25
    && gate.emptyAccuracyA <= 0.25 && gate.emptyAccuracyB <= 0.25
    && gate.retentionIdentical && gate.shuffledSequenceLeavesAIdentical;
  return {
    seed, truthA: taskA.truth, truthB: taskB.truth,
    selectedFamilyMatchesTruthA: tripleA.buc.program.family === taskA.truth.family,
    selectedFamilyMatchesTruthB: tripleB.buc.program.family === taskB.truth.family,
    gate, arms,
  };
}

const OOG_SEEDS = [20261601, 20261602, 20261603, 20261604, 20261605, 20261606, 20261607, 20261608];
const IN_GRAMMAR_SEEDS = [20261611, 20261612, 20261613, 20261614];
const CONTINUAL_SEEDS = [20261621, 20261622, 20261623, 20261624, 20261625, 20261626, 20261627, 20261628];

const oog = OOG_SEEDS.map((seed, i) => runSingleTask(generateMisspecSet(seed, i), { gateEmpty: false, kind: 'oog' }));
const inGrammar = IN_GRAMMAR_SEEDS.map((seed, i) => runSingleTask(generateInGrammarSet(seed, i), { gateEmpty: true, kind: 'in-grammar' }));
const continual = CONTINUAL_SEEDS.map((seed, i) => runContinual(generateContinualSet(seed, i)));

for (const r of oog) console.log(`GATE oog ${JSON.stringify(r.gate)}`);
for (const r of inGrammar) console.log(`GATE in-grammar ${JSON.stringify(r.gate)}`);
for (const r of continual) console.log(`GATE continual ${JSON.stringify(r.gate)}`);

const sum = (rows, pick) => rows.reduce((s, r) => s + pick(r), 0);
const nativeSearches = comparedSearches.filter((r) => !r.label.includes('shuffled'));
const shuffledSearches = comparedSearches.filter((r) => r.label.includes('shuffled'));
const aggregate = (rows) => ({
  searches: rows.length,
  exhaustiveEvaluations: sum(rows, (r) => r.exhaustive.evaluations),
  guidedEvaluations: sum(rows, (r) => r.guided.evaluations),
  bucketedEvaluations: sum(rows, (r) => r.bucketed.evaluations),
  wallMedianMs: {
    exhaustive: Number(sum(rows, (r) => r.wallMedianMs.exhaustive).toFixed(3)),
    guided: Number(sum(rows, (r) => r.wallMedianMs.guided).toFixed(3)),
    bucketed: Number(sum(rows, (r) => r.wallMedianMs.bucketed).toFixed(3)),
  },
});
const aggAll = aggregate(comparedSearches);
const aggNative = aggregate(nativeSearches);
const aggShuffled = aggregate(shuffledSearches);
const ratio = (a, b) => Number((a / b).toFixed(4));

const allGates = [...oog, ...inGrammar, ...continual].every((r) => r.gate.passed);
const acceptanceChecks = {
  gates20of20: allGates,
  exactBucketedVsExhaustive48: comparedSearches.length === 48
    && comparedSearches.every((r) => r.exactBucketedVsExhaustive),
  exactBucketedVsGuided48: comparedSearches.every((r) => r.exactBucketedVsGuided),
  evaluationsEqualGuided48: comparedSearches.every((r) => r.evaluationsBucketedEqualsGuided),
  aggregateFractionLe050: aggAll.bucketedEvaluations <= 0.5 * aggAll.exhaustiveEvaluations,
  nativeStrictlyFewer28: nativeSearches.length === 28
    && nativeSearches.every((r) => r.bucketed.evaluations < r.exhaustive.evaluations),
  sortComparisonsZero48: comparedSearches.every((r) => r.bucketed.sortComparisons === 0),
  bucketOpsBelowGuidedSorts48: comparedSearches.every(
    (r) => r.bucketed.bucketOperations < r.guided.sortComparisons,
  ),
  auxiliaryBytesLe900k48: comparedSearches.every((r) => r.bucketed.auxiliaryBytes <= 900000),
  wallAggregateLe085Exhaustive: aggAll.wallMedianMs.bucketed <= 0.85 * aggAll.wallMedianMs.exhaustive,
  wallAggregateLe080Guided: aggAll.wallMedianMs.bucketed <= 0.8 * aggAll.wallMedianMs.guided,
  wallNativeBelowBoth: aggNative.wallMedianMs.bucketed < aggNative.wallMedianMs.exhaustive
    && aggNative.wallMedianMs.bucketed < aggNative.wallMedianMs.guided,
  timingProtocolOk48: comparedSearches.every((r) => r.timingProtocolOk),
};
const passed = Object.values(acceptanceChecks).every(Boolean);

const result = {
  experiment: 'guided-search-compute-repair-bucket-enumeration',
  prereg: 'docs/GUIDED_COMPUTE_REPAIR_PREREG.md',
  preregSha256: '9b527947e404fa03446921e28a89b62d22241053b44f9bcd2eb6f9bfe623696e',
  preregBytes: 14796,
  seeds: { oog: OOG_SEEDS, inGrammar: IN_GRAMMAR_SEEDS, continual: CONTINUAL_SEEDS },
  communicationBytes: 0,
  timingProtocol: {
    repetitions: TIMING_REPETITIONS, warmupSearchesPerMethod: 3,
    warmupExamples: '36 deterministic examples, y = x + z, non-experiment',
    orderRotation: 'method order rotated by repetition index',
    perSearchFigure: 'median of repetitions', aggregate: 'sum of per-search medians',
  },
  oog, inGrammar, continual, comparedSearches,
  aggregate: {
    all: {
      ...aggAll,
      bucketedFraction: ratio(aggAll.bucketedEvaluations, aggAll.exhaustiveEvaluations),
      savingsRatio: ratio(aggAll.exhaustiveEvaluations, aggAll.bucketedEvaluations),
      wallRatioBucketedVsExhaustive: ratio(aggAll.wallMedianMs.bucketed, aggAll.wallMedianMs.exhaustive),
      wallRatioBucketedVsGuided: ratio(aggAll.wallMedianMs.bucketed, aggAll.wallMedianMs.guided),
    },
    native: {
      ...aggNative,
      bucketedFraction: ratio(aggNative.bucketedEvaluations, aggNative.exhaustiveEvaluations),
      wallRatioBucketedVsExhaustive: ratio(aggNative.wallMedianMs.bucketed, aggNative.wallMedianMs.exhaustive),
      wallRatioBucketedVsGuided: ratio(aggNative.wallMedianMs.bucketed, aggNative.wallMedianMs.guided),
    },
    shuffled: {
      ...aggShuffled,
      bucketedFraction: ratio(aggShuffled.bucketedEvaluations, aggShuffled.exhaustiveEvaluations),
      wallRatioBucketedVsExhaustive: ratio(aggShuffled.wallMedianMs.bucketed, aggShuffled.wallMedianMs.exhaustive),
      wallRatioBucketedVsGuided: ratio(aggShuffled.wallMedianMs.bucketed, aggShuffled.wallMedianMs.guided),
    },
    exactBucketedVsExhaustive: comparedSearches.filter((r) => r.exactBucketedVsExhaustive).length,
    exactBucketedVsGuided: comparedSearches.filter((r) => r.exactBucketedVsGuided).length,
    nativeBucketedStrictlyFewer: nativeSearches.filter(
      (r) => r.bucketed.evaluations < r.exhaustive.evaluations,
    ).length,
  },
  cognitiveFigures: {
    falseAcceptance: `${oog.filter((r) => !r.arms.native_bucketed.abstain).length}/${oog.length}`,
    falseAbstention: `${inGrammar.filter((r) => r.arms.native_bucketed.abstain).length}/${inGrammar.length}`,
    note: 'reported only; no cognitive label upgrade in this cycle',
  },
  acceptance: {
    checks: acceptanceChecks,
    passed,
    label: passed
      ? 'PARTIALLY VERIFIED (scoped: bucket-enumeration guided search reproduces exhaustive union-grammar induction exactly on 48 compared searches at fewer counted evaluations, zero sort comparisons, and lower measured wall time than both exhaustive and sort-based guided search in the authoring environment at this grammar size)'
      : 'NOT VERIFIED',
  },
};
console.log(JSON.stringify(result.aggregate));
console.log(JSON.stringify(result.cognitiveFigures));
console.log(JSON.stringify(result.acceptance));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_guided_compute_repair.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!allGates) process.exit(1);
