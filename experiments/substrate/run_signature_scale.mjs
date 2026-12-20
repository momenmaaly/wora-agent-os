// Signature-margin false-acceptance scaled replication runner
// (docs/SIGNATURE_SCALE_PREREG.md, frozen before this code;
// prereg sha256 99ded0c45ae4a8c3d4c33a1a89e43ee4c551e0fd34b111
// b1e2dd4dea610fbbb6, 14989 bytes; landed alone as 947ef56).
// Same frozen signature rule, fresh scaled seed sets (32 OOG,
// 8 in-grammar, 16 noisy, 8 continual), family index modulo
// the generators' fixed index arrays, generators unchanged.
// Gate figures print before arm aggregates. Raw results,
// including failures and the NOT RUN llm_assisted arm, are
// written to results_signature_scale.json. The
// signature-graded report is the arm of record; program-margin
// graded, exact-rule, and force-fit predictions are reported
// alongside.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_signature_scale.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceProgram, induceProgramGraded, induceProgramGuidedBucketed,
  induceProgramSignatureGraded,
  predictProgram, predictProgramAggregated, predictProgramComposed,
} from '../../api-server/src/os/substrate-learning.ts';
import {
  generateContinualSet, generateInGrammarSet, generateMisspecSet,
} from './q1_repair_guided_generator.mjs';
import { generateNoisyInGrammarSet } from './graded_noisy_generator.mjs';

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

function signatureFields(result) {
  return {
    program: result.program, status: result.status, abstain: result.abstain,
    candidatesConsidered: result.candidatesConsidered,
    exactFitCount: result.exactFitCount,
    distinctExactSignatures: result.distinctExactSignatures,
    totalAbsError: result.totalAbsError,
    meanAbsError: Number(result.meanAbsError.toFixed(4)),
    secondBestTotalAbsError: result.secondBestTotalAbsError,
    margin: result.margin,
    gradedAccept: result.gradedAccept,
    secondBestSignatureTotalAbsError: result.secondBestSignatureTotalAbsError,
    signatureMargin: result.signatureMargin,
    signatureGradedAccept: result.signatureGradedAccept,
    signatureProbeEvaluations: result.signatureProbeEvaluations,
    candidateRecordsMaterialized: result.candidateRecordsMaterialized,
    auxiliaryBytes: result.auxiliaryBytes,
    evaluations: result.evaluations,
  };
}

if (process.argv[2] === '--retention-child') {
  const store = loadSubstrateStore(process.argv[3]);
  const payload = JSON.parse(readFileSync(process.argv[4], 'utf8'));
  const tasks = payload.tasks.map(({ key, cases }) => {
    const entry = store.getByKey(key);
    const graded = entry?.payload?.signature;
    if (!graded) { console.error(`missing signature report for ${key}`); process.exit(1); }
    const predictions = graded.signatureGradedAccept
      ? cases.map((c) => predictCase(graded.program, c))
      : cases.map(() => null);
    return { key, graded, predictions };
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
  const started = performance.now();
  const out = fn();
  return { ...out, wallMs: Number((performance.now() - started).toFixed(3)) };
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

function sameCore(a, b) {
  return JSON.stringify(a.program) === JSON.stringify(b.program)
    && a.status === b.status && a.abstain === b.abstain
    && a.totalAbsError === b.totalAbsError
    && a.exactFitCount === b.exactFitCount
    && a.distinctExactSignatures === b.distinctExactSignatures;
}

const comparedSearches = [];

function searchTriple(label, examples) {
  const exhT = timed(() => ({ result: induceProgram(examples) }));
  const bucT = timed(() => ({ result: induceProgramGuidedBucketed(examples) }));
  const progT = timed(() => ({ result: induceProgramGraded(examples) }));
  const graT = timed(() => ({ result: induceProgramSignatureGraded(examples) }));
  const exh = exhT.result; const buc = bucT.result;
  const prog = progT.result; const gra = graT.result;
  const record = {
    label,
    signatureEqualsExhaustive: sameCore(gra, exh),
    gradedEqualsExhaustive: sameCore(prog, exh) && prog.evaluations === exh.evaluations,
    bucketedEqualsExhaustive: sameCore(buc, exh),
    signatureMarginGeProgramMargin: gra.signatureMargin >= gra.margin
      && gra.margin === prog.margin && gra.gradedAccept === prog.gradedAccept,
    signatureAcceptSuperset: !prog.gradedAccept || gra.signatureGradedAccept,
    marginNonNegative: gra.signatureMargin >= 0 && gra.margin >= 0,
    secondBestAtLeastBest: gra.secondBestSignatureTotalAbsError >= gra.totalAbsError
      && gra.secondBestTotalAbsError >= gra.totalAbsError,
    meanAbsErrorExact: gra.meanAbsError === gra.totalAbsError / examples.length,
    evaluationsAccounting: gra.evaluations
      === exh.evaluations + gra.signatureProbeEvaluations,
    signature: signatureFields(gra),
    exhaustiveEvaluations: exh.evaluations,
    bucketedEvaluations: buc.evaluations,
    programMarginEvaluations: prog.evaluations,
    wallMs: {
      exhaustive: exhT.wallMs, bucketed: bucT.wallMs,
      programMargin: progT.wallMs, signature: graT.wallMs,
    },
  };
  comparedSearches.push(record);
  return { exh, buc, prog, gra, record };
}

function storeExperience(store, seed, label, acquisition) {
  for (const [i, ex] of acquisition.entries()) {
    store.acquire({
      id: `exp-${seed}-${label}-${i}`, key: `experience:${seed}:${label}:${i}`,
      kind: 'schema', tags: ['signature-scale', label], outcome: 'observed', payload: ex,
    });
  }
}

function storeGraded(store, key, result, sourceRef) {
  store.put({
    key,
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', 'signature-graded-report', result.program.family],
    payload: { program: result.program, signature: signatureFields(result) },
    provenance: { source: 'experience', sourceRef, createdBy: 'substrate-learning-signature-graded' },
    evidenceStatus: 'candidate',
  });
}

function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-signature-scale-'));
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
    const answered = parsed.tasks.filter((t) => t.graded.signatureGradedAccept).length;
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

function runSingleTask(set, { gateEmpty, kind }) {
  const { seed, truth, acquisition, shuffledAcquisition, heldout } = set;
  const recordBytes = acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  const key = 'schema:signature-scale-graded-program';

  const nativeTriple = searchTriple(`${kind}-${seed}-native`, acquisition);
  const shuffledTriple = searchTriple(`${kind}-${seed}-shuffled`, shuffledAcquisition);
  const gra = nativeTriple.gra;

  const store = new SubstrateStore();
  storeExperience(store, seed, 'signature-scale', acquisition);
  storeGraded(store, key, gra, `acquisition-seed-${seed}-signature-scale`);
  const gradedPredictions = gra.signatureGradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const programMarginPredictions = gra.gradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const exactPredictions = gra.abstain
    ? heldout.map(() => null) : heldout.map((c) => predictCase(gra.program, c));
  const forceFitPredictions = heldout.map((c) => predictCase(gra.program, c));
  const retention = runRetention(store, [{ key, cases: heldout }]);
  const retrieval = timed(() => retrievalPredict(acquisition, heldout));
  const shuffledForceFit = heldout.map((c) => predictCase(shuffledTriple.gra.program, c));
  const shuffledPredictions = shuffledTriple.gra.signatureGradedAccept ? shuffledForceFit : heldout.map(() => null);
  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    return { predictions: heldout.map((c) => predictCase(prior, c)), evaluations: PREDICTION_APPLICATIONS };
  });
  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return { predictions: heldout.map(() => mean), evaluations: acquisition.length };
  });

  const arms = {
    native_signature: {
      ...score(gradedPredictions, heldout), ...signatureFields(gra),
      heldoutMae: score(gradedPredictions, heldout).meanAbsError,
      exactRule: score(exactPredictions, heldout),
      programMarginRule: score(programMarginPredictions, heldout),
      evaluations: gra.evaluations + (gra.signatureGradedAccept ? PREDICTION_APPLICATIONS : 0),
      bytesStored: store.stats().serializedBytes,
      wallMs: nativeTriple.record.wallMs.signature,
    },
    exhaustive: {
      program: nativeTriple.exh.program, status: nativeTriple.exh.status,
      abstain: nativeTriple.exh.abstain, totalAbsError: nativeTriple.exh.totalAbsError,
      evaluations: nativeTriple.exh.evaluations, wallMs: nativeTriple.record.wallMs.exhaustive,
    },
    bucketed: {
      program: nativeTriple.buc.program, status: nativeTriple.buc.status,
      abstain: nativeTriple.buc.abstain, totalAbsError: nativeTriple.buc.totalAbsError,
      evaluations: nativeTriple.buc.evaluations, wallMs: nativeTriple.record.wallMs.bucketed,
    },
    force_fit: {
      ...score(forceFitPredictions, heldout), program: gra.program,
      evaluations: PREDICTION_APPLICATIONS,
      note: 'descriptive: signature-graded program predictions regardless of acceptance',
    },
    retrieval_only: { ...score(retrieval.predictions, heldout), abstain: false, evaluations: retrieval.evaluations, bytesStored: recordBytes, bytesScanned: recordBytes * heldout.length, wallMs: retrieval.wallMs },
    shuffled: {
      ...score(shuffledPredictions, heldout), ...signatureFields(shuffledTriple.gra),
      heldoutMae: score(shuffledPredictions, heldout).meanAbsError,
      forceFitAccuracy: score(shuffledForceFit, heldout).accuracy,
      evaluations: shuffledTriple.gra.evaluations
        + (shuffledTriple.gra.signatureGradedAccept ? PREDICTION_APPLICATIONS : 0),
      bytesStored: recordBytes,
    },
    empty: { ...score(empty.predictions, heldout), abstain: false, evaluations: empty.evaluations, bytesStored: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...score(baseline.predictions, heldout), abstain: false, evaluations: baseline.evaluations, bytesStored: recordBytes, wallMs: baseline.wallMs },
    llm_assisted: LLM_NOT_RUN,
    retention: {
      ...score(retention.tasks[0].predictions, heldout),
      graded: retention.tasks[0].graded,
      evaluations: retention.evaluations,
      bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned,
      ipcBytes: retention.ipcBytes, wallMs: retention.wallMs,
    },
  };
  const { exactKeyHits, overlap } = taskGateFigures(set);
  const gate = {
    seed, exactKeyHits, overlap,
    shuffledExactAbstains: shuffledTriple.gra.abstain,
    shuffledForceFitAccuracy: arms.shuffled.forceFitAccuracy,
    emptyAccuracy: arms.empty.accuracy, emptyGated: gateEmpty,
    retentionIdentical: JSON.stringify(retention.tasks[0].predictions) === JSON.stringify(gradedPredictions)
      && JSON.stringify(retention.tasks[0].graded) === JSON.stringify(signatureFields(gra)),
  };
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.shuffledExactAbstains
    && gate.shuffledForceFitAccuracy <= 0.25
    && (!gateEmpty || gate.emptyAccuracy <= 0.25) && gate.retentionIdentical;
  return {
    seed, truth,
    ...(set.noiseDeltas ? {
      noise: {
        nonzero: set.noiseDeltas.filter((d) => d !== 0).length,
        total: set.noiseDeltas.length,
        sumAbsDelta: set.noiseDeltas.reduce((s, d) => s + Math.abs(d), 0),
      },
    } : {}),
    selectedFamilyMatchesTruth: gra.program.family === truth.family,
    calibration: {
      trainMeanAbsError: Number(gra.meanAbsError.toFixed(4)),
      heldoutMaeForceFit: arms.force_fit.meanAbsError,
    },
    gate, arms,
  };
}

function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyA = 'schema:signature-scale-continual-a';
  const keyB = 'schema:signature-scale-continual-b';
  const recordBytes = (t) => t.acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  const tripleA = searchTriple(`continual-${seed}-a-native`, taskA.acquisition);
  const tripleB = searchTriple(`continual-${seed}-b-native`, taskB.acquisition);
  const tripleShuffledB = searchTriple(`continual-${seed}-b-shuffled`, taskB.shuffledAcquisition);

  const gradedPredict = (result, heldout) => (result.signatureGradedAccept
    ? heldout.map((c) => predictCase(result.program, c)) : heldout.map(() => null));

  const store = new SubstrateStore();
  storeExperience(store, seed, 'signature-scale-a', taskA.acquisition);
  storeGraded(store, keyA, tripleA.gra, `acquisition-seed-${seed}-signature-scale-a`);
  const aBefore = gradedPredict(tripleA.gra, taskA.heldout);
  storeExperience(store, seed, 'signature-scale-b', taskB.acquisition);
  storeGraded(store, keyB, tripleB.gra, `acquisition-seed-${seed}-signature-scale-b`);
  const aAfter = gradedPredict(tripleA.gra, taskA.heldout);
  const bAfter = gradedPredict(tripleB.gra, taskB.heldout);
  const retention = runRetention(store, [
    { key: keyA, cases: taskA.heldout }, { key: keyB, cases: taskB.heldout },
  ]);

  const shuffledStore = new SubstrateStore();
  storeExperience(shuffledStore, seed, 'signature-scale-shuffled-a', taskA.acquisition);
  storeGraded(shuffledStore, keyA, tripleA.gra, `acquisition-seed-${seed}-signature-scale-a`);
  storeExperience(shuffledStore, seed, 'signature-shuffled-b', taskB.shuffledAcquisition);
  storeGraded(shuffledStore, keyB, tripleShuffledB.gra, `acquisition-seed-${seed}-signature-scale-b-shuffled`);
  const shuffledAAfter = gradedPredict(tripleA.gra, taskA.heldout);
  const shuffledBPredictions = gradedPredict(tripleShuffledB.gra, taskB.heldout);
  const shuffledBForceFit = taskB.heldout.map((c) => predictCase(tripleShuffledB.gra.program, c));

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
    const slotStore = new SubstrateStore();
    storeGraded(slotStore, 'schema:signature-scale-current', tripleA.gra, `acquisition-seed-${seed}-signature-scale-a`);
    storeGraded(slotStore, 'schema:signature-scale-current', tripleB.gra, `acquisition-seed-${seed}-signature-scale-b`);
    const entry = slotStore.getByKey('schema:signature-scale-current');
    const program = entry.payload.signature.program;
    return {
      aAfter: taskA.heldout.map((c) => predictCase(program, c)), program,
      evaluations: PREDICTION_APPLICATIONS, bytesStored: slotStore.stats().serializedBytes,
    };
  });

  const nativeScores = {
    a_before: score(aBefore, taskA.heldout),
    a_after: score(aAfter, taskA.heldout),
    b_after: score(bAfter, taskB.heldout),
  };
  const arms = {
    native_signature: {
      ...nativeScores,
      forgetting: nativeScores.a_before.accuracy - nativeScores.a_after.accuracy,
      aAfterIdenticalToBefore: JSON.stringify(aAfter) === JSON.stringify(aBefore),
      programA: signatureFields(tripleA.gra), programB: signatureFields(tripleB.gra),
      evaluations: tripleA.gra.evaluations + tripleB.gra.evaluations + 3 * PREDICTION_APPLICATIONS,
      bytesStored: store.stats().serializedBytes,
    },
    shuffled: {
      a_after: score(shuffledAAfter, taskA.heldout),
      b_after: score(shuffledBPredictions, taskB.heldout),
      bForceFitAccuracy: score(shuffledBForceFit, taskB.heldout).accuracy,
      programB: signatureFields(tripleShuffledB.gra),
      aIdenticalToNativeBefore: JSON.stringify(shuffledAAfter) === JSON.stringify(aBefore),
      evaluations: tripleA.gra.evaluations + tripleShuffledB.gra.evaluations
        + PREDICTION_APPLICATIONS
        + (tripleShuffledB.gra.signatureGradedAccept ? PREDICTION_APPLICATIONS : 0),
      bytesStored: shuffledStore.stats().serializedBytes,
    },
    retrieval_only: {
      a_before: score(retrieval.aBefore, taskA.heldout),
      a_after: score(retrieval.aAfter, taskA.heldout),
      b_after: score(retrieval.bAfter, taskB.heldout),
      interference: score(retrieval.aBefore, taskA.heldout).accuracy
        - score(retrieval.aAfter, taskA.heldout).accuracy,
      evaluations: retrieval.evaluations, bytesStored: retrieval.bytesStored, wallMs: retrieval.wallMs,
    },
    empty: {
      a_after: score(empty.aAfter, taskA.heldout),
      b_after: score(empty.bAfter, taskB.heldout),
      evaluations: empty.evaluations, bytesStored: 0, wallMs: empty.wallMs,
    },
    non_learning_baseline: {
      a_after: score(baseline.aAfter, taskA.heldout),
      b_after: score(baseline.bAfter, taskB.heldout),
      evaluations: baseline.evaluations,
      bytesStored: recordBytes(taskA) + recordBytes(taskB), wallMs: baseline.wallMs,
    },
    llm_assisted: LLM_NOT_RUN,
    single_slot: {
      a_after: score(singleSlot.aAfter, taskA.heldout),
      forgetting: nativeScores.a_before.accuracy - score(singleSlot.aAfter, taskA.heldout).accuracy,
      program: singleSlot.program, evaluations: singleSlot.evaluations,
      bytesStored: singleSlot.bytesStored, wallMs: singleSlot.wallMs,
      note: 'descriptive ablation: signature-graded programs, B overwrites A under one key',
    },
    retention: {
      a_after: score(retention.tasks[0].predictions, taskA.heldout),
      b_after: score(retention.tasks[1].predictions, taskB.heldout),
      gradedA: retention.tasks[0].graded, gradedB: retention.tasks[1].graded,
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
    shuffledBExactAbstains: tripleShuffledB.gra.abstain,
    shuffledBForceFitAccuracy: arms.shuffled.bForceFitAccuracy,
    emptyAccuracyA: arms.empty.a_after.accuracy,
    emptyAccuracyB: arms.empty.b_after.accuracy,
    retentionIdentical: JSON.stringify(retention.tasks[0].predictions) === JSON.stringify(aAfter)
      && JSON.stringify(retention.tasks[1].predictions) === JSON.stringify(bAfter)
      && JSON.stringify(retention.tasks[0].graded) === JSON.stringify(signatureFields(tripleA.gra))
      && JSON.stringify(retention.tasks[1].graded) === JSON.stringify(signatureFields(tripleB.gra)),
    shuffledSequenceLeavesAIdentical: arms.shuffled.aIdenticalToNativeBefore,
  };
  gate.passed = gate.exactKeyHitsA === 0 && gate.exactKeyHitsB === 0
    && gate.overlapA === 0 && gate.overlapB === 0
    && gate.shuffledBExactAbstains
    && gate.shuffledBForceFitAccuracy <= 0.25
    && gate.emptyAccuracyA <= 0.25 && gate.emptyAccuracyB <= 0.25
    && gate.retentionIdentical && gate.shuffledSequenceLeavesAIdentical;
  return {
    seed, truthA: taskA.truth, truthB: taskB.truth,
    selectedFamilyMatchesTruthA: tripleA.gra.program.family === taskA.truth.family,
    selectedFamilyMatchesTruthB: tripleB.gra.program.family === taskB.truth.family,
    gate, arms,
  };
}

const OOG_SEEDS = Array.from({ length: 32 }, (_, i) => 20262001 + i);
const IN_GRAMMAR_SEEDS = Array.from({ length: 8 }, (_, i) => 20262041 + i);
const NOISY_SEEDS = Array.from({ length: 16 }, (_, i) => 20262061 + i);
const CONTINUAL_SEEDS = Array.from({ length: 8 }, (_, i) => 20262081 + i);

// Family index modulo each generator's fixed index array
// (OOG 8, in-grammar 4, noisy 8, continual 8), per prereg;
// generators unchanged, family balance exact.
const oog = OOG_SEEDS.map((seed, i) => runSingleTask(generateMisspecSet(seed, i % 8), { gateEmpty: false, kind: 'oog' }));
const inGrammar = IN_GRAMMAR_SEEDS.map((seed, i) => runSingleTask(generateInGrammarSet(seed, i % 4), { gateEmpty: true, kind: 'in-grammar' }));
const noisy = NOISY_SEEDS.map((seed, i) => runSingleTask(generateNoisyInGrammarSet(seed, i % 8), { gateEmpty: true, kind: 'noisy' }));
const continual = CONTINUAL_SEEDS.map((seed, i) => runContinual(generateContinualSet(seed, i)));

for (const r of oog) console.log(`GATE oog ${JSON.stringify(r.gate)}`);
for (const r of inGrammar) console.log(`GATE in-grammar ${JSON.stringify(r.gate)}`);
for (const r of noisy) console.log(`GATE noisy ${JSON.stringify(r.gate)}`);
for (const r of continual) console.log(`GATE continual ${JSON.stringify(r.gate)}`);

const allGates = [...oog, ...inGrammar, ...noisy, ...continual].every((r) => r.gate.passed);
const shuffledGradedAccepts = [
  ...oog, ...inGrammar, ...noisy,
].filter((r) => r.arms.shuffled.signatureGradedAccept).length
  + continual.filter((r) => r.arms.shuffled.programB.signatureGradedAccept).length;
const noisyAccepted = noisy.filter((r) => r.arms.native_signature.signatureGradedAccept);
const meanOf = (rows, pick) => (rows.length
  ? Number((rows.reduce((s, r) => s + pick(r), 0) / rows.length).toFixed(4)) : null);
const noisyAggregate = {
  signatureGradedAccepted: `${noisyAccepted.length}/${noisy.length}`,
  programMarginAccepted: `${noisy.filter((r) => r.arms.native_signature.gradedAccept).length}/${noisy.length}`,
  exactRuleAccepted: `${noisy.filter((r) => !r.arms.native_signature.abstain).length}/${noisy.length}`,
  aggregateOverAcceptedSeeds: {
    seeds: noisyAccepted.map((r) => r.seed),
    gradedMae: meanOf(noisyAccepted, (r) => r.arms.native_signature.heldoutMae),
    gradedExactAccuracy: meanOf(noisyAccepted, (r) => r.arms.native_signature.accuracy),
    retrievalMae: meanOf(noisyAccepted, (r) => r.arms.retrieval_only.meanAbsError),
    emptyMae: meanOf(noisyAccepted, (r) => r.arms.empty.meanAbsError),
    baselineMae: meanOf(noisyAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
  },
};
const oogFalseAccepted = oog.filter((r) => r.arms.native_signature.signatureGradedAccept);
function wilson95(k, n) {
  const z = 1.959963984540054;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    count: k, total: n, rate: Number(p.toFixed(4)),
    lower: Number(Math.max(0, centre - half).toFixed(4)),
    upper: Number(Math.min(1, centre + half).toFixed(4)),
  };
}
const oogByFamily = {};
for (const r of oog) {
  const fam = r.truth.family;
  oogByFamily[fam] ??= { falseAccepted: 0, total: 0, seeds: [] };
  oogByFamily[fam].total += 1;
  if (r.arms.native_signature.signatureGradedAccept) {
    oogByFamily[fam].falseAccepted += 1;
    oogByFamily[fam].seeds.push(r.seed);
  }
}
const acceptanceChecks = {
  gates64of64: allGates,
  signatureEqualsExhaustive136: comparedSearches.length === 136
    && comparedSearches.every((r) => r.signatureEqualsExhaustive),
  gradedEqualsExhaustive136: comparedSearches.every((r) => r.gradedEqualsExhaustive),
  bucketedEqualsExhaustive136: comparedSearches.every((r) => r.bucketedEqualsExhaustive),
  signatureMarginGeProgramMargin136: comparedSearches.every(
    (r) => r.signatureMarginGeProgramMargin && r.signatureAcceptSuperset,
  ),
  marginFields136: comparedSearches.every(
    (r) => r.marginNonNegative && r.secondBestAtLeastBest && r.meanAbsErrorExact
      && r.evaluationsAccounting,
  ),
  oogSignatureFalseAcceptanceLe4of32: oogFalseAccepted.length <= 4,
  shuffledSignatureAcceptance0of64: shuffledGradedAccepts === 0,
  inGrammarSignatureAcceptance8of8: inGrammar.every(
    (r) => r.arms.native_signature.signatureGradedAccept,
  ),
  inGrammarExactFalseAbstention0of8: inGrammar.every((r) => !r.arms.native_signature.abstain),
  noisySignatureAcceptanceGe14of16: noisyAccepted.length >= 14,
  noisyGradedMaeBelowControls: noisyAccepted.length >= 14
    && noisyAggregate.aggregateOverAcceptedSeeds.gradedMae
      < noisyAggregate.aggregateOverAcceptedSeeds.retrievalMae
    && noisyAggregate.aggregateOverAcceptedSeeds.gradedMae
      < noisyAggregate.aggregateOverAcceptedSeeds.emptyMae
    && noisyAggregate.aggregateOverAcceptedSeeds.gradedMae
      < noisyAggregate.aggregateOverAcceptedSeeds.baselineMae,
};
const passed = Object.values(acceptanceChecks).every(Boolean);

const result = {
  experiment: 'signature-margin-false-acceptance-scaled-replication',
  prereg: 'docs/SIGNATURE_SCALE_PREREG.md',
  preregSha256: '99ded0c45ae4a8c3d4c33a1a89e43ee4c551e0fd34b111b1e2dd4dea610fbbb6',
  preregBytes: 14989,
  preregCommit: '947ef56cbdd77b86b85e8781e7bbdb8f5413ded4',
  seeds: {
    oog: OOG_SEEDS, inGrammar: IN_GRAMMAR_SEEDS,
    noisy: NOISY_SEEDS, continual: CONTINUAL_SEEDS,
  },
  toleranceRule: { meanAbsErrorMax: 0.5, marginMin: 1, marginOver: 'distinct probe-grid prediction signatures' },
  noiseModel: { deltaProbabilities: { '-1': 0.15, 0: 0.7, 1: 0.15 }, heldoutClean: true },
  communicationBytes: 0,
  oog, inGrammar, noisy, continual, comparedSearches,
  aggregate: {
    comparedSearches: comparedSearches.length,
    signatureEqualsExhaustive: comparedSearches.filter((r) => r.signatureEqualsExhaustive).length,
    gradedEqualsExhaustive: comparedSearches.filter((r) => r.gradedEqualsExhaustive).length,
    bucketedEqualsExhaustive: comparedSearches.filter((r) => r.bucketedEqualsExhaustive).length,
    signatureMarginGeProgramMargin: comparedSearches.filter(
      (r) => r.signatureMarginGeProgramMargin,
    ).length,
    signatureProbeEvaluationsTotal: comparedSearches.reduce(
      (sum, r) => sum + r.signature.signatureProbeEvaluations, 0,
    ),
    oogSignatureFalseAcceptance: `${oogFalseAccepted.length}/${oog.length}`,
    oogFalseAcceptanceWilson95: wilson95(oogFalseAccepted.length, oog.length),
    oogFalseAcceptanceByFamily: oogByFamily,
    oogFalseAcceptedSeeds: oogFalseAccepted.map((r) => ({
      seed: r.seed, family: r.truth.family, truthParams: r.truth.params,
      selectedProgram: r.arms.native_signature.program,
      trainMeanAbsError: r.arms.native_signature.meanAbsError,
      programMargin: r.arms.native_signature.margin,
      signatureMargin: r.arms.native_signature.signatureMargin,
      programMarginAlsoAccepts: r.arms.native_signature.gradedAccept,
      heldoutAccuracy: r.arms.native_signature.accuracy,
      heldoutMae: r.arms.native_signature.heldoutMae,
    })),
    oogProgramMarginFalseAcceptance: `${oog.filter((r) => r.arms.native_signature.gradedAccept).length}/${oog.length}`,
    oogExactFalseAcceptance: `${oog.filter((r) => !r.arms.native_signature.abstain).length}/${oog.length}`,
    shuffledSignatureAcceptance: `${shuffledGradedAccepts}/64`,
    inGrammarSignatureAcceptance: `${inGrammar.filter((r) => r.arms.native_signature.signatureGradedAccept).length}/${inGrammar.length}`,
    inGrammarProgramMarginAcceptance: `${inGrammar.filter((r) => r.arms.native_signature.gradedAccept).length}/${inGrammar.length}`,
    continualSignatureAcceptanceA: `${continual.filter((r) => r.arms.native_signature.programA.signatureGradedAccept).length}/${continual.length}`,
    continualSignatureAcceptanceB: `${continual.filter((r) => r.arms.native_signature.programB.signatureGradedAccept).length}/${continual.length}`,
    continualProgramMarginAcceptanceA: `${continual.filter((r) => r.arms.native_signature.programA.gradedAccept).length}/${continual.length}`,
    continualProgramMarginAcceptanceB: `${continual.filter((r) => r.arms.native_signature.programB.gradedAccept).length}/${continual.length}`,
    noisy: noisyAggregate,
    continualForgetting: continual.map((r) => r.arms.native_signature.forgetting),
    calibration: {
      oog: oog.map((r) => ({ seed: r.seed, ...r.calibration })),
      noisy: noisy.map((r) => ({ seed: r.seed, ...r.calibration })),
    },
  },
  acceptance: {
    checks: acceptanceChecks,
    passed,
    label: passed
      ? 'PARTIALLY VERIFIED (scoped: graded near-fit report whose margin is over distinct probe-grid prediction signatures instead of distinct programs, frozen tolerance rule meanAbsError <= 0.5 and signatureMargin >= 1 controls false acceptance at rate <= 1/8 on 32 fresh seeds from these out-of-grammar families and retains acceptance at rate >= 7/8 on 16 fresh seeds under this integer-noise model at this grammar size, shadow only; scaled sample only, no native-learning upgrade)'
      : 'NOT VERIFIED',
  },
};
console.log(JSON.stringify(result.aggregate));
console.log(JSON.stringify(result.acceptance));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_signature_scale.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!allGates) process.exit(1);
