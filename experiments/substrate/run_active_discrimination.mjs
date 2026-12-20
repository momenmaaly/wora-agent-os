// Active-discrimination probes runner
// (docs/ACTIVE_DISCRIMINATION_PREREG.md, frozen before this code;
// prereg sha256 3530d850c5e2606f56e27ec58af85d141a7419a76902d46b
// 7b1f0a7e62524134, 19763 bytes; landed alone as bd59b29).
// Stage 1 frozen signature rule unchanged; stage 2 spends up to
// 8 counted clean-oracle probes at maximal accepted-vs-rival
// disagreement points, final acceptance requires
// probeMeanAbsError <= 0.5. Fresh seeds: OOG 40 (32 stratified
// + 8 step_select oversample), in-grammar 8, noisy 16, continual
// 8; generators unchanged. Gate figures print before arm
// aggregates. Raw results, including failures and the NOT RUN
// llm_assisted arm, are written to
// results_active_discrimination.json. The active final report is
// the arm of record; signature-only stage-1, program-margin,
// exact-rule, and force-fit outcomes are reported alongside on
// identical seeds.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_active_discrimination.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceProgram, induceProgramActiveDiscrimination, induceProgramGraded,
  induceProgramGuidedBucketed, induceProgramSignatureGraded,
  predictProgram, predictProgramAggregated, predictProgramComposed,
} from '../../api-server/src/os/substrate-learning.ts';
import {
  generateContinualSet, generateInGrammarSet, generateMisspecSet,
} from './q1_repair_guided_generator.mjs';
import { generateNoisyInGrammarSet } from './graded_noisy_generator.mjs';
import { makeOracle } from './active_discrimination_oracle.mjs';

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

function activeFields(result) {
  return {
    ...signatureFields(result),
    rivals: result.rivals,
    probes: result.probes,
    probeMeanAbsError: result.probeMeanAbsError === null
      ? null : Number(result.probeMeanAbsError.toFixed(4)),
    probeExactMatches: result.probeExactMatches,
    oracleQueries: result.oracleQueries,
    probePoolSize: result.probePoolSize,
    excludedInputCount: result.excludedInputCount,
    rivalSearchEvaluations: result.rivalSearchEvaluations,
    rivalSignatureEvaluations: result.rivalSignatureEvaluations,
    probeSelectionEvaluations: result.probeSelectionEvaluations,
    activeSortComparisons: result.activeSortComparisons,
    activeEvaluations: result.activeEvaluations,
    finalAccept: result.finalAccept,
  };
}

const PROBE_COORDS = [-20, -13, -7, -1, 0, 3, 9, 20];
function gridSignature(program) {
  const values = [];
  for (const px of PROBE_COORDS) {
    for (const pz of PROBE_COORDS) values.push(predictProgram(program, px, pz));
  }
  return values.join(',');
}

if (process.argv[2] === '--retention-child') {
  const store = loadSubstrateStore(process.argv[3]);
  const payload = JSON.parse(readFileSync(process.argv[4], 'utf8'));
  const tasks = payload.tasks.map(({ key, cases }) => {
    const entry = store.getByKey(key);
    const graded = entry?.payload?.active;
    if (!graded) { console.error(`missing active report for ${key}`); process.exit(1); }
    const predictions = graded.finalAccept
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

function searchTriple(label, examples, oracle, excludedInputs) {
  const exhT = timed(() => ({ result: induceProgram(examples) }));
  const bucT = timed(() => ({ result: induceProgramGuidedBucketed(examples) }));
  const progT = timed(() => ({ result: induceProgramGraded(examples) }));
  const graT = timed(() => ({ result: induceProgramSignatureGraded(examples) }));
  const actT = timed(() => ({
    result: induceProgramActiveDiscrimination(examples, oracle, excludedInputs),
  }));
  const exh = exhT.result; const buc = bucT.result;
  const prog = progT.result; const gra = graT.result; const act = actT.result;
  const blockedKeys = new Set([
    ...examples.map((e) => `${e.x},${e.z}`),
    ...excludedInputs.map((e) => `${e.x},${e.z}`),
  ]);
  const rivalSignatures = act.rivals.map((r) => gridSignature(r.program));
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
    activeStage1EqualsSignature: JSON.stringify(signatureFields(act))
      === JSON.stringify(signatureFields(gra)),
    finalImpliesStage1: !act.finalAccept || act.signatureGradedAccept,
    probesOnlyOnStage1Accept: act.signatureGradedAccept
      || (act.oracleQueries === 0 && act.probes.length === 0
        && act.rivals.length === 0 && act.rivalSearchEvaluations === 0),
    oracleQueriesLe8: act.oracleQueries <= 8
      && act.oracleQueries === act.probes.length,
    rivalCountLe4: act.rivals.length <= 4,
    rivalSignaturesDistinct: new Set(rivalSignatures).size === rivalSignatures.length
      && !rivalSignatures.includes(gridSignature(act.program)),
    activeAccounting: act.activeEvaluations === act.evaluations
      + act.rivalSearchEvaluations + act.rivalSignatureEvaluations
      + act.probeSelectionEvaluations,
    probeDisjoint: act.probes.every((pr) => !blockedKeys.has(`${pr.x},${pr.z}`)),
    finalAcceptRule: act.finalAccept === (act.signatureGradedAccept
      && act.probes.length === 8 && act.probeMeanAbsError !== null
      && act.probeMeanAbsError <= 0.5),
    signature: signatureFields(gra),
    active: activeFields(act),
    exhaustiveEvaluations: exh.evaluations,
    bucketedEvaluations: buc.evaluations,
    programMarginEvaluations: prog.evaluations,
    wallMs: {
      exhaustive: exhT.wallMs, bucketed: bucT.wallMs,
      programMargin: progT.wallMs, signature: graT.wallMs, active: actT.wallMs,
    },
  };
  comparedSearches.push(record);
  return { exh, buc, prog, gra, act, record };
}

function storeExperience(store, seed, label, acquisition) {
  for (const [i, ex] of acquisition.entries()) {
    store.acquire({
      id: `exp-${seed}-${label}-${i}`, key: `experience:${seed}:${label}:${i}`,
      kind: 'schema', tags: ['active-discrimination', label], outcome: 'observed', payload: ex,
    });
  }
}

function storeGraded(store, key, result, sourceRef) {
  store.put({
    key,
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', 'active-discrimination-report', result.program.family],
    payload: { program: result.program, active: activeFields(result) },
    provenance: { source: 'experience', sourceRef, createdBy: 'substrate-learning-active-discrimination' },
    evidenceStatus: 'candidate',
  });
}

function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-active-discrimination-'));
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
    const answered = parsed.tasks.filter((t) => t.graded.finalAccept).length;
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
  const key = 'schema:active-discrimination-program';
  const oracle = makeOracle(truth);
  const excludedInputs = heldout.map((c) => ({ x: c.x, z: c.z }));

  const nativeTriple = searchTriple(`${kind}-${seed}-native`, acquisition, oracle, excludedInputs);
  const shuffledTriple = searchTriple(`${kind}-${seed}-shuffled`, shuffledAcquisition, oracle, excludedInputs);
  const gra = nativeTriple.gra;
  const act = nativeTriple.act;

  const store = new SubstrateStore();
  storeExperience(store, seed, 'active-discrimination', acquisition);
  storeGraded(store, key, act, `acquisition-seed-${seed}-active-discrimination`);
  const gradedPredictions = act.finalAccept
    ? heldout.map((c) => predictCase(act.program, c)) : heldout.map(() => null);
  const signatureOnlyPredictions = gra.signatureGradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const programMarginPredictions = gra.gradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const exactPredictions = gra.abstain
    ? heldout.map(() => null) : heldout.map((c) => predictCase(gra.program, c));
  const forceFitPredictions = heldout.map((c) => predictCase(gra.program, c));
  const retention = runRetention(store, [{ key, cases: heldout }]);
  const retrieval = timed(() => retrievalPredict(acquisition, heldout));
  const shuffledForceFit = heldout.map((c) => predictCase(shuffledTriple.gra.program, c));
  const shuffledPredictions = shuffledTriple.act.finalAccept ? shuffledForceFit : heldout.map(() => null);
  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    return { predictions: heldout.map((c) => predictCase(prior, c)), evaluations: PREDICTION_APPLICATIONS };
  });
  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return { predictions: heldout.map(() => mean), evaluations: acquisition.length };
  });

  const arms = {
    native_active: {
      ...score(gradedPredictions, heldout), ...activeFields(act),
      heldoutMae: score(gradedPredictions, heldout).meanAbsError,
      signatureOnlyRule: {
        ...score(signatureOnlyPredictions, heldout),
        signatureGradedAccept: gra.signatureGradedAccept,
        heldoutMae: score(signatureOnlyPredictions, heldout).meanAbsError,
      },
      exactRule: score(exactPredictions, heldout),
      programMarginRule: score(programMarginPredictions, heldout),
      evaluations: act.activeEvaluations + (act.finalAccept ? PREDICTION_APPLICATIONS : 0),
      bytesStored: store.stats().serializedBytes,
      wallMs: nativeTriple.record.wallMs.active,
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
      ...score(shuffledPredictions, heldout), ...activeFields(shuffledTriple.act),
      heldoutMae: score(shuffledPredictions, heldout).meanAbsError,
      forceFitAccuracy: score(shuffledForceFit, heldout).accuracy,
      evaluations: shuffledTriple.act.activeEvaluations
        + (shuffledTriple.act.finalAccept ? PREDICTION_APPLICATIONS : 0),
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
      && JSON.stringify(retention.tasks[0].graded) === JSON.stringify(activeFields(act)),
    probeDisjoint: nativeTriple.record.probeDisjoint && shuffledTriple.record.probeDisjoint,
  };
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.shuffledExactAbstains
    && gate.shuffledForceFitAccuracy <= 0.25
    && (!gateEmpty || gate.emptyAccuracy <= 0.25) && gate.retentionIdentical
    && gate.probeDisjoint;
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
      probeMeanAbsError: act.probeMeanAbsError === null
        ? null : Number(act.probeMeanAbsError.toFixed(4)),
      heldoutMaeForceFit: arms.force_fit.meanAbsError,
    },
    gate, arms,
  };
}

function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyA = 'schema:active-discrimination-continual-a';
  const keyB = 'schema:active-discrimination-continual-b';
  const recordBytes = (t) => t.acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  const oracleA = makeOracle(taskA.truth);
  const oracleB = makeOracle(taskB.truth);
  const excludedA = taskA.heldout.map((c) => ({ x: c.x, z: c.z }));
  const excludedB = taskB.heldout.map((c) => ({ x: c.x, z: c.z }));
  const tripleA = searchTriple(`continual-${seed}-a-native`, taskA.acquisition, oracleA, excludedA);
  const tripleB = searchTriple(`continual-${seed}-b-native`, taskB.acquisition, oracleB, excludedB);
  const tripleShuffledB = searchTriple(`continual-${seed}-b-shuffled`, taskB.shuffledAcquisition, oracleB, excludedB);

  const gradedPredict = (result, heldout) => (result.finalAccept
    ? heldout.map((c) => predictCase(result.program, c)) : heldout.map(() => null));

  const store = new SubstrateStore();
  storeExperience(store, seed, 'active-discrimination-a', taskA.acquisition);
  storeGraded(store, keyA, tripleA.act, `acquisition-seed-${seed}-active-discrimination-a`);
  const aBefore = gradedPredict(tripleA.act, taskA.heldout);
  storeExperience(store, seed, 'active-discrimination-b', taskB.acquisition);
  storeGraded(store, keyB, tripleB.act, `acquisition-seed-${seed}-active-discrimination-b`);
  const aAfter = gradedPredict(tripleA.act, taskA.heldout);
  const bAfter = gradedPredict(tripleB.act, taskB.heldout);
  const retention = runRetention(store, [
    { key: keyA, cases: taskA.heldout }, { key: keyB, cases: taskB.heldout },
  ]);

  const shuffledStore = new SubstrateStore();
  storeExperience(shuffledStore, seed, 'active-discrimination-shuffled-a', taskA.acquisition);
  storeGraded(shuffledStore, keyA, tripleA.act, `acquisition-seed-${seed}-active-discrimination-a`);
  storeExperience(shuffledStore, seed, 'active-discrimination-shuffled-b', taskB.shuffledAcquisition);
  storeGraded(shuffledStore, keyB, tripleShuffledB.act, `acquisition-seed-${seed}-active-discrimination-b-shuffled`);
  const shuffledAAfter = gradedPredict(tripleA.act, taskA.heldout);
  const shuffledBPredictions = gradedPredict(tripleShuffledB.act, taskB.heldout);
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
    storeGraded(slotStore, 'schema:active-discrimination-current', tripleA.act, `acquisition-seed-${seed}-active-discrimination-a`);
    storeGraded(slotStore, 'schema:active-discrimination-current', tripleB.act, `acquisition-seed-${seed}-active-discrimination-b`);
    const entry = slotStore.getByKey('schema:active-discrimination-current');
    const program = entry.payload.active.program;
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
    native_active: {
      ...nativeScores,
      forgetting: nativeScores.a_before.accuracy - nativeScores.a_after.accuracy,
      aAfterIdenticalToBefore: JSON.stringify(aAfter) === JSON.stringify(aBefore),
      programA: activeFields(tripleA.act), programB: activeFields(tripleB.act),
      evaluations: tripleA.act.activeEvaluations + tripleB.act.activeEvaluations + 3 * PREDICTION_APPLICATIONS,
      bytesStored: store.stats().serializedBytes,
    },
    shuffled: {
      a_after: score(shuffledAAfter, taskA.heldout),
      b_after: score(shuffledBPredictions, taskB.heldout),
      bForceFitAccuracy: score(shuffledBForceFit, taskB.heldout).accuracy,
      programB: activeFields(tripleShuffledB.act),
      aIdenticalToNativeBefore: JSON.stringify(shuffledAAfter) === JSON.stringify(aBefore),
      evaluations: tripleA.act.activeEvaluations + tripleShuffledB.act.activeEvaluations
        + PREDICTION_APPLICATIONS
        + (tripleShuffledB.act.finalAccept ? PREDICTION_APPLICATIONS : 0),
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
      note: 'descriptive ablation: active final programs, B overwrites A under one key',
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
      && JSON.stringify(retention.tasks[0].graded) === JSON.stringify(activeFields(tripleA.act))
      && JSON.stringify(retention.tasks[1].graded) === JSON.stringify(activeFields(tripleB.act)),
    shuffledSequenceLeavesAIdentical: arms.shuffled.aIdenticalToNativeBefore,
    probeDisjoint: tripleA.record.probeDisjoint && tripleB.record.probeDisjoint
      && tripleShuffledB.record.probeDisjoint,
  };
  gate.passed = gate.exactKeyHitsA === 0 && gate.exactKeyHitsB === 0
    && gate.overlapA === 0 && gate.overlapB === 0
    && gate.shuffledBExactAbstains
    && gate.shuffledBForceFitAccuracy <= 0.25
    && gate.emptyAccuracyA <= 0.25 && gate.emptyAccuracyB <= 0.25
    && gate.retentionIdentical && gate.shuffledSequenceLeavesAIdentical
    && gate.probeDisjoint;
  return {
    seed, truthA: taskA.truth, truthB: taskB.truth,
    selectedFamilyMatchesTruthA: tripleA.gra.program.family === taskA.truth.family,
    selectedFamilyMatchesTruthB: tripleB.gra.program.family === taskB.truth.family,
    gate, arms,
  };
}

const OOG_SEEDS = Array.from({ length: 40 }, (_, i) => 20262101 + i);
const IN_GRAMMAR_SEEDS = Array.from({ length: 8 }, (_, i) => 20262151 + i);
const NOISY_SEEDS = Array.from({ length: 16 }, (_, i) => 20262171 + i);
const CONTINUAL_SEEDS = Array.from({ length: 8 }, (_, i) => 20262191 + i);

// Family index modulo each generator's fixed index array, plus
// 8 extra step_select OOG seeds (seedIndex 2), per prereg;
// generators unchanged. OOG totals: step_select 16, others 8.
const oog = OOG_SEEDS.map((seed, i) => runSingleTask(
  generateMisspecSet(seed, i < 32 ? i % 8 : 2), { gateEmpty: false, kind: 'oog' },
));
const inGrammar = IN_GRAMMAR_SEEDS.map((seed, i) => runSingleTask(generateInGrammarSet(seed, i % 4), { gateEmpty: true, kind: 'in-grammar' }));
const noisy = NOISY_SEEDS.map((seed, i) => runSingleTask(generateNoisyInGrammarSet(seed, i % 8), { gateEmpty: true, kind: 'noisy' }));
const continual = CONTINUAL_SEEDS.map((seed, i) => runContinual(generateContinualSet(seed, i)));

for (const r of oog) console.log(`GATE oog ${JSON.stringify(r.gate)}`);
for (const r of inGrammar) console.log(`GATE in-grammar ${JSON.stringify(r.gate)}`);
for (const r of noisy) console.log(`GATE noisy ${JSON.stringify(r.gate)}`);
for (const r of continual) console.log(`GATE continual ${JSON.stringify(r.gate)}`);

const allGates = [...oog, ...inGrammar, ...noisy, ...continual].every((r) => r.gate.passed);
const shuffledFinalAccepts = [
  ...oog, ...inGrammar, ...noisy,
].filter((r) => r.arms.shuffled.finalAccept).length
  + continual.filter((r) => r.arms.shuffled.programB.finalAccept).length;
const shuffledStage1Accepts = [
  ...oog, ...inGrammar, ...noisy,
].filter((r) => r.arms.shuffled.signatureGradedAccept).length
  + continual.filter((r) => r.arms.shuffled.programB.signatureGradedAccept).length;
const noisyFinalAccepted = noisy.filter((r) => r.arms.native_active.finalAccept);
const meanOf = (rows, pick) => (rows.length
  ? Number((rows.reduce((s, r) => s + pick(r), 0) / rows.length).toFixed(4)) : null);
const noisyAggregate = {
  finalAccepted: `${noisyFinalAccepted.length}/${noisy.length}`,
  signatureOnlyAccepted: `${noisy.filter((r) => r.arms.native_active.signatureGradedAccept).length}/${noisy.length}`,
  programMarginAccepted: `${noisy.filter((r) => r.arms.native_active.gradedAccept).length}/${noisy.length}`,
  exactRuleAccepted: `${noisy.filter((r) => !r.arms.native_active.abstain).length}/${noisy.length}`,
  aggregateOverFinalAcceptedSeeds: {
    seeds: noisyFinalAccepted.map((r) => r.seed),
    finalMae: meanOf(noisyFinalAccepted, (r) => r.arms.native_active.heldoutMae),
    finalExactAccuracy: meanOf(noisyFinalAccepted, (r) => r.arms.native_active.accuracy),
    retrievalMae: meanOf(noisyFinalAccepted, (r) => r.arms.retrieval_only.meanAbsError),
    emptyMae: meanOf(noisyFinalAccepted, (r) => r.arms.empty.meanAbsError),
    baselineMae: meanOf(noisyFinalAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
  },
};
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
const oogStage1FalseAccepted = oog.filter((r) => r.arms.native_active.signatureGradedAccept);
const oogFinalFalseAccepted = oog.filter((r) => r.arms.native_active.finalAccept);
const oogByFamily = {};
for (const r of oog) {
  const fam = r.truth.family;
  oogByFamily[fam] ??= {
    total: 0, stage1FalseAccepted: 0, finalFalseAccepted: 0,
    stage1Seeds: [], finalSeeds: [], vetoedSeeds: [],
  };
  oogByFamily[fam].total += 1;
  if (r.arms.native_active.signatureGradedAccept) {
    oogByFamily[fam].stage1FalseAccepted += 1;
    oogByFamily[fam].stage1Seeds.push(r.seed);
    if (!r.arms.native_active.finalAccept) oogByFamily[fam].vetoedSeeds.push(r.seed);
  }
  if (r.arms.native_active.finalAccept) {
    oogByFamily[fam].finalFalseAccepted += 1;
    oogByFamily[fam].finalSeeds.push(r.seed);
  }
}
const namedSeed = (r) => ({
  seed: r.seed, family: r.truth.family, truthParams: r.truth.params,
  selectedProgram: r.arms.native_active.program,
  trainMeanAbsError: r.arms.native_active.meanAbsError,
  programMargin: r.arms.native_active.margin,
  signatureMargin: r.arms.native_active.signatureMargin,
  probeMeanAbsError: r.arms.native_active.probeMeanAbsError,
  probeExactMatches: r.arms.native_active.probeExactMatches,
  oracleQueries: r.arms.native_active.oracleQueries,
  heldoutAccuracy: r.arms.native_active.signatureOnlyRule.accuracy,
  heldoutMae: r.arms.native_active.signatureOnlyRule.heldoutMae,
});
const vetoed = [...oog, ...inGrammar, ...noisy]
  .filter((r) => r.arms.native_active.signatureGradedAccept && !r.arms.native_active.finalAccept)
  .map(namedSeed);
const probeCostOf = (rows, pick) => {
  const spent = rows.filter((r) => pick(r).oracleQueries > 0);
  const sum = (f) => spent.reduce((acc, r) => acc + f(pick(r)), 0);
  return {
    searchesSpendingProbes: spent.length,
    totalSearches: rows.length,
    totalOracleQueries: sum((a) => a.oracleQueries),
    meanOracleQueriesPerSpendingSearch: spent.length
      ? Number((sum((a) => a.oracleQueries) / spent.length).toFixed(4)) : null,
    maxOracleQueries: spent.length ? Math.max(...spent.map((r) => pick(r).oracleQueries)) : 0,
    rivalSearchEvaluations: sum((a) => a.rivalSearchEvaluations),
    rivalSignatureEvaluations: sum((a) => a.rivalSignatureEvaluations),
    probeSelectionEvaluations: sum((a) => a.probeSelectionEvaluations),
    stage1EvaluationsSpending: sum((a) => a.activeEvaluations
      - a.rivalSearchEvaluations - a.rivalSignatureEvaluations
      - a.probeSelectionEvaluations),
    activeEvaluationsSpending: sum((a) => a.activeEvaluations),
  };
};
const acceptanceChecks = {
  gates72of72: allGates,
  signatureEqualsExhaustive152: comparedSearches.length === 152
    && comparedSearches.every((r) => r.signatureEqualsExhaustive),
  gradedEqualsExhaustive152: comparedSearches.every((r) => r.gradedEqualsExhaustive),
  bucketedEqualsExhaustive152: comparedSearches.every((r) => r.bucketedEqualsExhaustive),
  signatureMarginGeProgramMargin152: comparedSearches.every(
    (r) => r.signatureMarginGeProgramMargin && r.signatureAcceptSuperset,
  ),
  marginFields152: comparedSearches.every(
    (r) => r.marginNonNegative && r.secondBestAtLeastBest && r.meanAbsErrorExact
      && r.evaluationsAccounting,
  ),
  activeInvariants152: comparedSearches.every(
    (r) => r.activeStage1EqualsSignature && r.finalImpliesStage1
      && r.probesOnlyOnStage1Accept && r.oracleQueriesLe8 && r.rivalCountLe4
      && r.rivalSignaturesDistinct && r.activeAccounting && r.probeDisjoint
      && r.finalAcceptRule,
  ),
  oogFinalFalseAcceptanceLe5of40: oogFinalFalseAccepted.length <= 5,
  oogStepSelectFinalLe2of16: oogByFamily.step_select.finalFalseAccepted <= 2,
  oogOtherFamiliesFinalLe1of8: ['cubic_cross', 'abs_diff', 'mod5_linear']
    .every((fam) => oogByFamily[fam].finalFalseAccepted <= 1),
  shuffledFinalAcceptance0of72: shuffledFinalAccepts === 0,
  inGrammarFinalAcceptance8of8: inGrammar.every((r) => r.arms.native_active.finalAccept),
  inGrammarExactFalseAbstention0of8: inGrammar.every((r) => !r.arms.native_active.abstain),
  noisyFinalAcceptanceGe14of16: noisyFinalAccepted.length >= 14,
  noisyFinalMaeBelowControls: noisyFinalAccepted.length >= 14
    && noisyAggregate.aggregateOverFinalAcceptedSeeds.finalMae
      < noisyAggregate.aggregateOverFinalAcceptedSeeds.retrievalMae
    && noisyAggregate.aggregateOverFinalAcceptedSeeds.finalMae
      < noisyAggregate.aggregateOverFinalAcceptedSeeds.emptyMae
    && noisyAggregate.aggregateOverFinalAcceptedSeeds.finalMae
      < noisyAggregate.aggregateOverFinalAcceptedSeeds.baselineMae,
};
const passed = Object.values(acceptanceChecks).every(Boolean);

const result = {
  experiment: 'active-discrimination-probes-after-signature-acceptance',
  prereg: 'docs/ACTIVE_DISCRIMINATION_PREREG.md',
  preregSha256: '3530d850c5e2606f56e27ec58af85d141a7419a76902d46b7b1f0a7e62524134',
  preregBytes: 19763,
  preregCommit: 'bd59b2973918477a802506d001ea364d674180ec',
  seeds: {
    oog: OOG_SEEDS, inGrammar: IN_GRAMMAR_SEEDS,
    noisy: NOISY_SEEDS, continual: CONTINUAL_SEEDS,
  },
  stage1Rule: { meanAbsErrorMax: 0.5, marginMin: 1, marginOver: 'distinct probe-grid prediction signatures' },
  probeRule: {
    budget: 8, rivalCount: 4, poolBound: 10, minChebyshev: 3,
    disagreement: 'sum over rivals of |accepted - rival|',
    consistency: 'probeMeanAbsError <= 0.5 over queried probes',
    oracle: 'clean truth function, counted as acquisition cost, never held-out',
  },
  noiseModel: { deltaProbabilities: { '-1': 0.15, 0: 0.7, 1: 0.15 }, heldoutClean: true },
  communicationBytes: 0,
  oog, inGrammar, noisy, continual, comparedSearches,
  aggregate: {
    comparedSearches: comparedSearches.length,
    signatureEqualsExhaustive: comparedSearches.filter((r) => r.signatureEqualsExhaustive).length,
    gradedEqualsExhaustive: comparedSearches.filter((r) => r.gradedEqualsExhaustive).length,
    bucketedEqualsExhaustive: comparedSearches.filter((r) => r.bucketedEqualsExhaustive).length,
    activeInvariants: comparedSearches.filter(
      (r) => r.activeStage1EqualsSignature && r.finalImpliesStage1
        && r.probesOnlyOnStage1Accept && r.oracleQueriesLe8 && r.rivalCountLe4
        && r.rivalSignaturesDistinct && r.activeAccounting && r.probeDisjoint
        && r.finalAcceptRule,
    ).length,
    signatureProbeEvaluationsTotal: comparedSearches.reduce(
      (sum, r) => sum + r.signature.signatureProbeEvaluations, 0,
    ),
    oogStage1FalseAcceptance: `${oogStage1FalseAccepted.length}/${oog.length}`,
    oogFinalFalseAcceptance: `${oogFinalFalseAccepted.length}/${oog.length}`,
    oogFinalWilson95: wilson95(oogFinalFalseAccepted.length, oog.length),
    oogStepSelectFinalWilson95: wilson95(
      oogByFamily.step_select.finalFalseAccepted, oogByFamily.step_select.total,
    ),
    oogByFamily,
    oogFinalFalseAcceptedSeeds: oogFinalFalseAccepted.map(namedSeed),
    oogStage1FalseAcceptedSeeds: oogStage1FalseAccepted.map(namedSeed),
    probeVetoedSeeds: vetoed,
    oogProgramMarginFalseAcceptance: `${oog.filter((r) => r.arms.native_active.gradedAccept).length}/${oog.length}`,
    oogExactFalseAcceptance: `${oog.filter((r) => !r.arms.native_active.abstain).length}/${oog.length}`,
    shuffledStage1Acceptance: `${shuffledStage1Accepts}/72`,
    shuffledFinalAcceptance: `${shuffledFinalAccepts}/72`,
    inGrammarStage1Acceptance: `${inGrammar.filter((r) => r.arms.native_active.signatureGradedAccept).length}/${inGrammar.length}`,
    inGrammarFinalAcceptance: `${inGrammar.filter((r) => r.arms.native_active.finalAccept).length}/${inGrammar.length}`,
    inGrammarProgramMarginAcceptance: `${inGrammar.filter((r) => r.arms.native_active.gradedAccept).length}/${inGrammar.length}`,
    continualStage1AcceptanceA: `${continual.filter((r) => r.arms.native_active.programA.signatureGradedAccept).length}/${continual.length}`,
    continualStage1AcceptanceB: `${continual.filter((r) => r.arms.native_active.programB.signatureGradedAccept).length}/${continual.length}`,
    continualFinalAcceptanceA: `${continual.filter((r) => r.arms.native_active.programA.finalAccept).length}/${continual.length}`,
    continualFinalAcceptanceB: `${continual.filter((r) => r.arms.native_active.programB.finalAccept).length}/${continual.length}`,
    continualProgramMarginAcceptanceA: `${continual.filter((r) => r.arms.native_active.programA.gradedAccept).length}/${continual.length}`,
    continualProgramMarginAcceptanceB: `${continual.filter((r) => r.arms.native_active.programB.gradedAccept).length}/${continual.length}`,
    noisy: noisyAggregate,
    continualForgetting: continual.map((r) => r.arms.native_active.forgetting),
    probeCost: {
      oogNative: probeCostOf(oog, (r) => r.arms.native_active),
      inGrammarNative: probeCostOf(inGrammar, (r) => r.arms.native_active),
      noisyNative: probeCostOf(noisy, (r) => r.arms.native_active),
      continualA: probeCostOf(continual, (r) => r.arms.native_active.programA),
      continualB: probeCostOf(continual, (r) => r.arms.native_active.programB),
      shuffledSingleTask: probeCostOf([...oog, ...inGrammar, ...noisy], (r) => r.arms.shuffled),
      shuffledContinualB: probeCostOf(continual, (r) => r.arms.shuffled.programB),
    },
    calibration: {
      oog: oog.map((r) => ({ seed: r.seed, family: r.truth.family, ...r.calibration })),
      noisy: noisy.map((r) => ({ seed: r.seed, family: r.truth.family, ...r.calibration })),
    },
  },
  acceptance: {
    checks: acceptanceChecks,
    passed,
    label: passed
      ? 'PARTIALLY VERIFIED (scoped: active-discrimination stage after the frozen signature rule meanAbsError <= 0.5 and signatureMargin >= 1, up to 8 counted clean-oracle probes at maximal accepted-vs-rival disagreement points in [-10,10]^2 disjoint from acquisition and held-out inputs, probeMeanAbsError <= 0.5 required for final acceptance, controls final false acceptance at rate <= 1/8 overall and per out-of-grammar family on 40 fresh seeds (step_select 16) and retains final acceptance at rate >= 7/8 on 16 fresh seeds under this integer-noise model at this grammar size, shadow only; no native-learning upgrade)'
      : 'NOT VERIFIED',
  },
};
console.log(JSON.stringify(result.aggregate));
console.log(JSON.stringify(result.acceptance));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_active_discrimination.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!allGates) process.exit(1);
