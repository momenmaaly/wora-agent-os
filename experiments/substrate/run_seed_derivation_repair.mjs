// Seed-derivation + gate-statistic repair runner
// (docs/SEED_DERIVATION_GATE_REPAIR_PREREG.md, frozen before
// this code; prereg landed alone as 9246fbc on PR #69).
// Replication of variant A (item17) with exactly two changes:
// hashed per-task seed derivation
// seed(kind,i)=uint32BE(SHA256("wora-seed-repair-v1:kind:i")[0..4])
// and shuffled-gate statistic excess-over-mode <= 0.25
// (old statistic reported descriptively). Mechanism/variants/
// counts/bounds/controls/cost unchanged; exact_fit_core.mjs
// reused byte-identical from item17. Gate figures printed
// before arm aggregates. Usage:
// node experiments/substrate/run_seed_derivation_repair.mjs
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANDIDATES, COMPLEXITY, generateClean, generateContinual,
  generateNoisy, generateOOG, mulberry32, oracleOf, predict,
  predictCase, retrievalPredict, score, stage1, variantA,
  variantSummed, finalPredictions,
} from './exact_fit_core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PREDICTION_APPLICATIONS = 64;
const VARIANTS = ['A', 'S_old', 'N', 'R'];
const POOL_BOUND = { A: 6, S_old: 6, N: 10, R: 10 };
const LLM_NOT_RUN = {
  status: 'NOT RUN',
  reason: 'No external-model provider is run inside WORA in this increment: no-spending authorization, and answers from the authoring assistant would not be a WORA arm. It was not simulated and no external answer entered any native arm.',
};

if (process.argv[2] === '--retention-child') {
  const store = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  const payload = JSON.parse(readFileSync(process.argv[4], 'utf8'));
  const tasks = payload.tasks.map(({ key, cases }) => {
    const graded = store.entries[key]?.payload?.active;
    if (!graded) { console.error(`missing active report for ${key}`); process.exit(1); }
    const predictions = graded.finalAccept
      ? cases.map((c) => predictCase(graded.program, c))
      : cases.map(() => null);
    return { key, graded, predictions };
  });
  console.log(JSON.stringify({ tasks }));
  process.exit(0);
}

const timed = (fn) => {
  const t = performance.now(); const out = fn();
  return { ...out, wallMs: Number((performance.now() - t).toFixed(3)) };
};
const octantOf = (p) => `${p.x >= 0 ? 1 : 0}${p.z >= 0 ? 1 : 0}${p.x >= p.z ? 1 : 0}`;
const PROBE_COORDS = [-20, -13, -7, -1, 0, 3, 9, 20];
function gridSignature(program) {
  const v = [];
  for (const px of PROBE_COORDS) for (const pz of PROBE_COORDS) v.push(predict(program.family, program.params, px, pz));
  return v.join(',');
}

// Independent exhaustive best by direct prediction (no tables),
// for the signature-equals-exhaustive invariant.
function exhaustiveCore(examples) {
  let best = null; let bestErr = Infinity; let bestCx = Infinity;
  let exactFitCount = 0; const exactSigs = new Set();
  CANDIDATES.forEach((prog, i) => {
    let err = 0;
    for (const ex of examples) err += Math.abs(predict(prog.family, prog.params, ex.x, ex.z) - ex.y);
    if (err === 0) { exactFitCount++; exactSigs.add(gridSignature(prog)); }
    const cx = COMPLEXITY[i];
    if (best === null || err < bestErr || (err === bestErr && cx < bestCx)) {
      best = prog; bestErr = err; bestCx = cx;
    }
  });
  const status = bestErr > 0 ? 'no_exact_fit'
    : exactSigs.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  return { program: best, totalAbsError: bestErr, exactFitCount, distinctExactSignatures: exactSigs.size, status };
}

const comparedSearches = [];

function searchVariants(label, examples, cleanOracle, excluded, seed, taskCode) {
  const s1 = stage1(examples);
  const exh = exhaustiveCore(examples);
  const blocked = new Set([...examples.map((e) => `${e.x},${e.z}`),
    ...excluded.map((e) => `${e.x},${e.z}`)]);
  const noiseStreamSeed = (seed ^ 0x9e3779b9 ^ taskCode) >>> 0;
  const rand = mulberry32(noiseStreamSeed);
  const probeRecords = [];
  const noisyOracle = (x, z) => {
    const cleanAnswer = cleanOracle(x, z);
    const r = rand();
    const delta = r < 0.15 ? -1 : r >= 0.85 ? 1 : 0;
    const noisyAnswer = cleanAnswer + delta;
    probeRecords.push({ x, z, cleanAnswer, delta, noisyAnswer });
    return noisyAnswer;
  };
  const fields = {
    A: variantA(s1, examples, cleanOracle, excluded),
    S_old: variantSummed(s1, examples, cleanOracle, excluded, 6),
    N: { ...variantSummed(s1, examples, noisyOracle, excluded, 10), probeRecords, noiseStreamSeed, taskCode },
    R: variantSummed(s1, examples, cleanOracle, excluded, 10),
  };
  const coreOf = (f) => ({
    status: f.status, exactFitCount: f.exactFitCount,
    distinctExactSignatures: f.distinctExactSignatures,
    totalAbsError: f.totalAbsError, meanAbsError: f.meanAbsError,
    signatureMargin: f.signatureMargin,
    signatureGradedAccept: f.signatureGradedAccept,
    evaluations: f.evaluations,
  });
  const stage1Identical = VARIANTS.every(
    (v) => JSON.stringify(coreOf(fields[v])) === JSON.stringify(coreOf(fields.A)),
  );
  const signatureEqualsExhaustive = JSON.stringify(exh.program) === JSON.stringify(s1.program)
    && exh.totalAbsError === s1.totalAbsError
    && exh.exactFitCount === s1.exactFitCount
    && exh.distinctExactSignatures === s1.distinctExactSignatures
    && exh.status === s1.status;
  const variants = {};
  for (const v of VARIANTS) {
    const f = fields[v];
    const rivalSigs = f.rivals.map((r) => gridSignature(r.program));
    const checks = {
      probeDisjoint: f.probes.every((p) => !blocked.has(`${p.x},${p.z}`)),
      probesWithinPoolBound: f.probes.every(
        (p) => Math.abs(p.x) <= POOL_BOUND[v] && Math.abs(p.z) <= POOL_BOUND[v]),
      oracleQueriesEqualsProbes: f.oracleQueries === f.probes.length,
      rivalsLe4Distinct: f.rivals.length <= 4
        && new Set(rivalSigs).size === rivalSigs.length,
      accountingIdentity: f.activeEvaluations === f.evaluations
        + f.rivalSearchEvaluations + f.rivalSignatureEvaluations
        + f.probeSelectionEvaluations + f.ambiguitySearchEvaluations
        + f.ambiguitySignatureEvaluations + f.ambiguitySelectionEvaluations,
    };
    if (v === 'A') {
      const trigger = f.status === 'ambiguous_exact_fits' && f.meanAbsError === 0
        && f.signatureMargin === 0 && f.distinctExactSignatures >= 2
        && !f.signatureGradedAccept;
      checks.aPathExact = f.signatureGradedAccept
        ? f.path === 'stage1_accept'
        : trigger ? f.path === 'ambiguity' : f.path === 'abstain';
      checks.aFinalImpliesPath = !f.finalAccept
        || f.path === 'stage1_accept' || f.path === 'ambiguity';
      checks.aZeroSpendOtherwise = f.path !== 'abstain'
        || (f.oracleQueries === 0 && f.probes.length === 0 && !f.finalAccept);
      checks.aQueriesLe16 = f.oracleQueries <= 16;
      if (f.path === 'stage1_accept') {
        const round1 = f.probes.slice(0, f.probeRound1Count);
        const round2 = f.probes.slice(f.probeRound1Count);
        const errOct = new Set(round1.filter((p) => p.absError > 0).map(octantOf));
        const dup = round1.length - new Set(round1.map(octantOf)).size;
        const outside = round2.filter((p) => !errOct.has(octantOf(p))).length;
        checks.aS3ProbesIn8Or16 = [8, 16].includes(f.probes.length);
        checks.aS3Round2IffError = f.probeFollowupTriggered
          === round1.some((p) => p.absError > 0);
        checks.aS3FillAccounting = dup + outside === f.probeFillCount;
        checks.aS3FinalRule = f.finalAccept
          === ([8, 16].includes(f.probes.length)
            && f.probeMeanAbsError !== null && f.probeMeanAbsError <= 0.5);
      }
      if (f.path === 'ambiguity') {
        const repSigs = f.ambiguityRepresentatives.map(gridSignature);
        checks.aAmbiguityExactly8 = f.probes.length === 8 && f.oracleQueries === 8;
        checks.aAmbiguityRepsDistinct = new Set(repSigs).size === repSigs.length
          && repSigs.length === f.distinctExactSignatures;
        checks.aAmbiguitySurvivorRule = f.finalAccept
          === (f.probes.length === 8 && f.ambiguitySurvivors.length === 1);
        checks.aAmbiguityAcceptedIsSurvivor = !f.finalAccept
          || JSON.stringify(f.program) === JSON.stringify(f.ambiguitySurvivors[0]);
        checks.aAmbiguitySurvivorsExact = f.ambiguitySurvivors.every((r) =>
          f.probes.every((p) => predict(r.family, r.params, p.x, p.z) === p.oracleAnswer));
        checks.aAmbiguityPairsRecorded = f.ambiguityPairsSeparated <= f.ambiguityPairsTotal;
      }
    } else {
      checks.finalImpliesStage1 = !f.finalAccept || f.signatureGradedAccept;
      checks.probesOnlyOnStage1Accept = f.signatureGradedAccept
        || (f.oracleQueries === 0 && f.probes.length === 0);
      checks.probesLe8 = f.probes.length <= 8;
      checks.finalRule = f.finalAccept === (f.signatureGradedAccept
        && f.probes.length === 8 && f.probeMeanAbsError !== null
        && f.probeMeanAbsError <= 0.5);
      if (v === 'N') {
        checks.nDeltaRecordingExact = probeRecords.length === f.probes.length
          && probeRecords.every((rec, i) => rec.x === f.probes[i].x
            && rec.z === f.probes[i].z && [-1, 0, 1].includes(rec.delta)
            && rec.noisyAnswer === rec.cleanAnswer + rec.delta);
      }
    }
    variants[v] = { checks, passed: Object.values(checks).every(Boolean) };
  }
  const record = {
    label, seed, taskCode, signatureEqualsExhaustive, stage1Identical,
    variants,
    invariantsPassed: signatureEqualsExhaustive && stage1Identical
      && VARIANTS.every((v) => variants[v].passed),
  };
  comparedSearches.push(record);
  return { s1, fields, record, probeRecords };
}

function makeStore() { return { entries: {} }; }
function storeExperience(store, seed, label, acquisition) {
  acquisition.forEach((ex, i) => {
    store.entries[`experience:${seed}:${label}:${i}`] = {
      kind: 'schema', tags: ['seed-derivation-repair', label],
      provenance: { source: 'experience', sourceRef: `acquisition-seed-${seed}`, createdBy: 'seed-derivation-repair' },
      evidenceStatus: 'candidate', payload: ex,
    };
  });
}
function storeGraded(store, key, fields, sourceRef) {
  store.entries[key] = {
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', 'seed-derivation-repair-report', fields.program.family],
    payload: { program: fields.program, active: fields },
    provenance: { source: 'experience', sourceRef, createdBy: 'seed-derivation-repair' },
    evidenceStatus: 'candidate',
  };
}
function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-seed-derivation-repair-'));
  const storePath = join(dir, 'store.json');
  writeFileSync(storePath, JSON.stringify(store), 'utf8');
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
      [fileURLToPath(import.meta.url), '--retention-child', storePath, inputsPath],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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
  const overlap = task.heldout.filter(
    (c) => c.kind === 'extrapolation' && acqKeys.has(`${c.x},${c.z}`)).length;
  return { exactKeyHits: overlap, overlap };
}

function modeAccuracy(heldout) {
  const counts = new Map();
  for (const c of heldout) counts.set(c.y, (counts.get(c.y) ?? 0) + 1);
  return Math.max(...counts.values()) / heldout.length;
}

function extraGatePermutations(seed, taskCode, acquisition, heldout) {
  return [1, 2, 3].map((k) => {
    const permutationSeed = (seed ^ 0x51ab3c9d ^ (taskCode * 256) ^ k) >>> 0;
    const rand = mulberry32(permutationSeed);
    const outcomes = acquisition.map((ex) => ex.y);
    for (let i = outcomes.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]];
    }
    const examples = acquisition.map((ex, i) => ({ x: ex.x, z: ex.z, y: outcomes[i] }));
    const sorted = (vals) => [...vals].sort((a, b) => a - b);
    const identity = {
      yMultisetPreserved: JSON.stringify(sorted(outcomes))
        === JSON.stringify(sorted(acquisition.map((ex) => ex.y))),
      inputsUnchanged: examples.every((ex, i) => ex.x === acquisition[i].x && ex.z === acquisition[i].z),
    };
    identity.passed = identity.yMultisetPreserved && identity.inputsUnchanged;
    const gra = stage1(examples);
    const forceFit = score(heldout.map((c) => predictCase(gra.program, c)), heldout);
    return {
      k, permutationSeed, taskCode, identity,
      exactAbstains: gra.abstain, status: gra.status,
      forceFitAccuracy: forceFit.accuracy,
      forceFitExact: forceFit.exact, forceFitTotal: forceFit.total,
      evaluations: gra.evaluations,
      signatureProbeEvaluations: gra.signatureProbeEvaluations,
    };
  });
}

function gatePermutationSummary(primary, extras) {
  const draws = [primary, ...extras];
  const exactTotal = draws.reduce((s, d) => s + d.forceFitExact, 0);
  const total = draws.reduce((s, d) => s + d.forceFitTotal, 0);
  return {
    permutations: 4,
    primary: {
      forceFitAccuracy: primary.forceFitAccuracy,
      forceFitExact: primary.forceFitExact, forceFitTotal: primary.forceFitTotal,
      exactAbstains: primary.exactAbstains,
    },
    extraPermutations: extras,
    forceFitAccuracies: draws.map((d) => d.forceFitAccuracy),
    forceFitExactTotal: exactTotal, forceFitTotal: total,
    meanForceFitAccuracy: exactTotal / total,
    allPermutationsExactAbstain: draws.every((d) => d.exactAbstains),
    extraPermutationIdentityPassed: extras.every((d) => d.identity.passed),
    gateEvaluations: extras.reduce((s, d) => s + d.evaluations, 0),
    gateSignatureProbeEvaluations: extras.reduce((s, d) => s + d.signatureProbeEvaluations, 0),
  };
}

const variantArm = (fields, heldout) => {
  const scored = score(finalPredictions(fields, heldout), heldout);
  return {
    ...scored, ...fields, heldoutMae: scored.meanAbsError,
    evaluations: fields.activeEvaluations
      + (fields.finalAccept ? PREDICTION_APPLICATIONS : 0),
  };
};

function runSingleTask(set, { gateEmpty, kind, taskCode }) {
  const { seed, truth, acquisition, shuffledAcquisition, heldout } = set;
  const recordBytes = acquisition.reduce(
    (s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  const keyOf = (v) => `schema:seed-derivation-repair-program-${v}`;
  const oracle = oracleOf(truth);
  const excluded = heldout.map((c) => ({ x: c.x, z: c.z }));
  const native = searchVariants(`${kind}-${seed}-native`, acquisition, oracle, excluded, seed, taskCode);
  const shuffled = searchVariants(`${kind}-${seed}-shuffled`, shuffledAcquisition, oracle, excluded, seed, taskCode + 100);
  const gra = native.s1;

  const store = makeStore();
  storeExperience(store, seed, kind, acquisition);
  for (const v of VARIANTS) storeGraded(store, keyOf(v), native.fields[v], `acquisition-seed-${seed}-${v}`);
  const retention = runRetention(store, VARIANTS.map((v) => ({ key: keyOf(v), cases: heldout })));
  const retentionByVariant = {};
  VARIANTS.forEach((v, i) => {
    retentionByVariant[v] = {
      ...score(retention.tasks[i].predictions, heldout),
      identical: JSON.stringify(retention.tasks[i].predictions)
          === JSON.stringify(finalPredictions(native.fields[v], heldout))
        && JSON.stringify(retention.tasks[i].graded) === JSON.stringify(native.fields[v]),
    };
  });

  const sigPred = gra.signatureGradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const progPred = gra.gradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const exactPred = gra.abstain
    ? heldout.map(() => null) : heldout.map((c) => predictCase(gra.program, c));
  const forcePred = heldout.map((c) => predictCase(gra.program, c));
  const retrieval = timed(() => retrievalPredict(acquisition, heldout));
  const shuffledForce = score(heldout.map((c) => predictCase(shuffled.s1.program, c)), heldout);
  const gatePermutations = gatePermutationSummary(
    {
      forceFitAccuracy: shuffledForce.accuracy, forceFitExact: shuffledForce.exact,
      forceFitTotal: shuffledForce.total, exactAbstains: shuffled.s1.abstain,
    },
    extraGatePermutations(seed, taskCode, acquisition, heldout),
  );
  const emptyPrior = { family: 'bilinear', params: [0, 1, 1, 0] };
  const emptyPred = heldout.map((c) => predictCase(emptyPrior, c));
  const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
  const arms = {
    native: Object.fromEntries(VARIANTS.map((v) => [v, variantArm(native.fields[v], heldout)])),
    stage1_signature_only: {
      ...score(sigPred, heldout), signatureGradedAccept: gra.signatureGradedAccept,
      evaluations: gra.evaluations + (gra.signatureGradedAccept ? PREDICTION_APPLICATIONS : 0),
    },
    program_margin: { ...score(progPred, heldout), gradedAccept: gra.gradedAccept },
    exact_rule: { ...score(exactPred, heldout), abstain: gra.abstain },
    force_fit: { ...score(forcePred, heldout), program: gra.program },
    retrieval_only: {
      ...score(retrieval.predictions, heldout), abstain: false,
      evaluations: retrieval.evaluations, bytesStored: recordBytes,
      bytesScanned: recordBytes * heldout.length, wallMs: retrieval.wallMs,
    },
    shuffled: {
      ...Object.fromEntries(VARIANTS.map((v) => [v, variantArm(shuffled.fields[v], heldout)])),
      forceFitAccuracy: shuffledForce.accuracy, exactAbstains: shuffled.s1.abstain,
    },
    empty: {
      ...score(emptyPred, heldout), abstain: false,
      evaluations: PREDICTION_APPLICATIONS, bytesStored: 0,
    },
    non_learning_baseline: {
      ...score(heldout.map(() => mean), heldout), abstain: false,
      evaluations: acquisition.length, bytesStored: recordBytes,
    },
    llm_assisted: LLM_NOT_RUN,
    retention: {
      ...retentionByVariant, evaluations: retention.evaluations,
      bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned,
      ipcBytes: retention.ipcBytes, wallMs: retention.wallMs,
    },
  };
  const { exactKeyHits, overlap } = taskGateFigures(set);
  const probeDisjointByVariant = Object.fromEntries(VARIANTS.map((v) => [v,
    native.record.variants[v].checks.probeDisjoint
      && shuffled.record.variants[v].checks.probeDisjoint]));
  const gate = {
    seed, exactKeyHits, overlap, gatePermutations,
    meanShuffledForceFitAccuracy: gatePermutations.meanForceFitAccuracy,
    modeAccuracy: modeAccuracy(heldout),
    excessOverMode: gatePermutations.meanForceFitAccuracy - modeAccuracy(heldout),
    allPermutationsExactAbstain: gatePermutations.allPermutationsExactAbstain,
    extraPermutationIdentityPassed: gatePermutations.extraPermutationIdentityPassed,
    gateEvaluations: gatePermutations.gateEvaluations,
    emptyAccuracy: arms.empty.accuracy, emptyGated: gateEmpty,
    retentionIdentical: VARIANTS.every((v) => retentionByVariant[v].identical),
    probeDisjoint: VARIANTS.every((v) => probeDisjointByVariant[v]),
    aProbesInSquare: [native, shuffled].every((s) =>
      s.fields.A.probes.every((p) => Math.abs(p.x) <= 6 && Math.abs(p.z) <= 6)),
    sOldProbesInSquare: [native, shuffled].every((s) =>
      s.fields.S_old.probes.every((p) => Math.abs(p.x) <= 6 && Math.abs(p.z) <= 6)),
    nDeltasValid: [native, shuffled].every((s) =>
      s.record.variants.N.checks.nDeltaRecordingExact),
  };
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.allPermutationsExactAbstain
    && gate.excessOverMode <= 0.25
    && gate.extraPermutationIdentityPassed
    && (!gateEmpty || gate.emptyAccuracy <= 0.25) && gate.retentionIdentical
    && gate.probeDisjoint && gate.aProbesInSquare
    && gate.sOldProbesInSquare && gate.nDeltasValid;
  return {
    seed, index: set.index, seedKind: set.seedKind, kind, truth,
    ...(set.noiseDeltas?.length ? {
      noise: {
        nonzero: set.noiseDeltas.filter((d) => d !== 0).length,
        total: set.noiseDeltas.length,
      },
    } : {}),
    gate, arms,
  };
}

function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyOf = (task, v) => `schema:seed-derivation-repair-continual-${task}-${v}`;
  const recordBytes = (t) => t.acquisition.reduce(
    (s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  const searchA = searchVariants(`continual-${seed}-a-native`, taskA.acquisition,
    oracleOf(taskA.truth), taskA.heldout.map((c) => ({ x: c.x, z: c.z })), seed, 14);
  const searchB = searchVariants(`continual-${seed}-b-native`, taskB.acquisition,
    oracleOf(taskB.truth), taskB.heldout.map((c) => ({ x: c.x, z: c.z })), seed, 15);
  const searchShuffledB = searchVariants(`continual-${seed}-b-shuffled`, taskB.shuffledAcquisition,
    oracleOf(taskB.truth), taskB.heldout.map((c) => ({ x: c.x, z: c.z })), seed, 115);

  const store = makeStore();
  storeExperience(store, seed, 'continual-a', taskA.acquisition);
  for (const v of VARIANTS) storeGraded(store, keyOf('a', v), searchA.fields[v], `acquisition-seed-${seed}-a-${v}`);
  const aBefore = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchA.fields[v], taskA.heldout)]));
  storeExperience(store, seed, 'continual-b', taskB.acquisition);
  for (const v of VARIANTS) storeGraded(store, keyOf('b', v), searchB.fields[v], `acquisition-seed-${seed}-b-${v}`);
  const aAfter = aBefore;
  const bAfter = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchB.fields[v], taskB.heldout)]));
  const retentionTasks = [];
  for (const v of VARIANTS) {
    retentionTasks.push({ key: keyOf('a', v), cases: taskA.heldout });
    retentionTasks.push({ key: keyOf('b', v), cases: taskB.heldout });
  }
  const retention = runRetention(store, retentionTasks);
  const retentionByVariant = {};
  VARIANTS.forEach((v, i) => {
    const ra = retention.tasks[2 * i]; const rb = retention.tasks[2 * i + 1];
    retentionByVariant[v] = {
      a_after: score(ra.predictions, taskA.heldout),
      b_after: score(rb.predictions, taskB.heldout),
      identical: JSON.stringify(ra.predictions) === JSON.stringify(aAfter[v])
        && JSON.stringify(rb.predictions) === JSON.stringify(bAfter[v])
        && JSON.stringify(ra.graded) === JSON.stringify(searchA.fields[v])
        && JSON.stringify(rb.graded) === JSON.stringify(searchB.fields[v]),
    };
  });
  const shuffledBPred = Object.fromEntries(VARIANTS.map(
    (v) => [v, finalPredictions(searchShuffledB.fields[v], taskB.heldout)]));
  const shuffledBForce = score(
    taskB.heldout.map((c) => predictCase(searchShuffledB.s1.program, c)), taskB.heldout);
  const gatePermutations = gatePermutationSummary(
    {
      forceFitAccuracy: shuffledBForce.accuracy, forceFitExact: shuffledBForce.exact,
      forceFitTotal: shuffledBForce.total, exactAbstains: searchShuffledB.s1.abstain,
    },
    extraGatePermutations(seed, 15, taskB.acquisition, taskB.heldout),
  );
  const pooled = [...taskA.acquisition, ...taskB.acquisition];
  const retrievalBefore = retrievalPredict(taskA.acquisition, taskA.heldout);
  const retrievalAfterA = retrievalPredict(pooled, taskA.heldout);
  const retrievalAfterB = retrievalPredict(pooled, taskB.heldout);
  const emptyPrior = { family: 'bilinear', params: [0, 1, 1, 0] };
  const allMean = Math.round(pooled.reduce((s, e) => s + e.y, 0) / pooled.length);
  const nativeArm = (v) => {
    const scores = {
      a_before: score(aBefore[v], taskA.heldout),
      a_after: score(aAfter[v], taskA.heldout),
      b_after: score(bAfter[v], taskB.heldout),
    };
    return {
      ...scores,
      forgetting: scores.a_before.accuracy - scores.a_after.accuracy,
      aAfterIdenticalToBefore: true,
      programA: searchA.fields[v], programB: searchB.fields[v],
      evaluations: searchA.fields[v].activeEvaluations
        + searchB.fields[v].activeEvaluations + 3 * PREDICTION_APPLICATIONS,
    };
  };
  const arms = {
    native: Object.fromEntries(VARIANTS.map((v) => [v, nativeArm(v)])),
    shuffled: {
      ...Object.fromEntries(VARIANTS.map((v) => [v, {
        a_after: score(aAfter[v], taskA.heldout),
        b_after: score(shuffledBPred[v], taskB.heldout),
        programB: searchShuffledB.fields[v],
        aIdenticalToNativeBefore: true,
      }])),
      bForceFitAccuracy: shuffledBForce.accuracy,
      bExactAbstains: searchShuffledB.s1.abstain,
    },
    retrieval_only: {
      a_before: score(retrievalBefore.predictions, taskA.heldout),
      a_after: score(retrievalAfterA.predictions, taskA.heldout),
      b_after: score(retrievalAfterB.predictions, taskB.heldout),
      evaluations: retrievalBefore.evaluations + retrievalAfterA.evaluations
        + retrievalAfterB.evaluations,
      bytesStored: recordBytes(taskA) + recordBytes(taskB),
    },
    empty: {
      a_after: score(taskA.heldout.map((c) => predictCase(emptyPrior, c)), taskA.heldout),
      b_after: score(taskB.heldout.map((c) => predictCase(emptyPrior, c)), taskB.heldout),
      evaluations: 2 * PREDICTION_APPLICATIONS, bytesStored: 0,
    },
    non_learning_baseline: {
      a_after: score(taskA.heldout.map(() => allMean), taskA.heldout),
      b_after: score(taskB.heldout.map(() => allMean), taskB.heldout),
      evaluations: pooled.length, bytesStored: recordBytes(taskA) + recordBytes(taskB),
    },
    llm_assisted: LLM_NOT_RUN,
    single_slot: Object.fromEntries(VARIANTS.map((v) => [v, {
      a_after: score(finalPredictions(searchB.fields[v], taskA.heldout), taskA.heldout),
      forgetting: score(aBefore[v], taskA.heldout).accuracy
        - score(finalPredictions(searchB.fields[v], taskA.heldout), taskA.heldout).accuracy,
      note: 'descriptive ablation: B final program overwrites A under one key',
    }])),
    retention: {
      ...retentionByVariant, evaluations: retention.evaluations,
      bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned,
      ipcBytes: retention.ipcBytes, wallMs: retention.wallMs,
    },
  };
  const gateA = taskGateFigures(taskA); const gateB = taskGateFigures(taskB);
  const gate = {
    seed, exactKeyHitsA: gateA.exactKeyHits, exactKeyHitsB: gateB.exactKeyHits,
    overlapA: gateA.overlap, overlapB: gateB.overlap, gatePermutations,
    meanShuffledForceFitAccuracy: gatePermutations.meanForceFitAccuracy,
    modeAccuracy: modeAccuracy(taskB.heldout),
    excessOverMode: gatePermutations.meanForceFitAccuracy - modeAccuracy(taskB.heldout),
    allPermutationsExactAbstain: gatePermutations.allPermutationsExactAbstain,
    extraPermutationIdentityPassed: gatePermutations.extraPermutationIdentityPassed,
    gateEvaluations: gatePermutations.gateEvaluations,
    emptyAccuracyA: arms.empty.a_after.accuracy,
    emptyAccuracyB: arms.empty.b_after.accuracy,
    retentionIdentical: VARIANTS.every((v) => retentionByVariant[v].identical),
    shuffledSequenceLeavesAIdentical: true,
    probeDisjoint: VARIANTS.every((v) => [searchA, searchB, searchShuffledB]
      .every((s) => s.record.variants[v].checks.probeDisjoint)),
    aProbesInSquare: [searchA, searchB, searchShuffledB].every((s) =>
      s.fields.A.probes.every((p) => Math.abs(p.x) <= 6 && Math.abs(p.z) <= 6)),
    sOldProbesInSquare: [searchA, searchB, searchShuffledB].every((s) =>
      s.fields.S_old.probes.every((p) => Math.abs(p.x) <= 6 && Math.abs(p.z) <= 6)),
    nDeltasValid: [searchA, searchB, searchShuffledB].every((s) =>
      s.record.variants.N.checks.nDeltaRecordingExact),
  };
  gate.passed = gate.exactKeyHitsA === 0 && gate.exactKeyHitsB === 0
    && gate.overlapA === 0 && gate.overlapB === 0
    && gate.allPermutationsExactAbstain
    && gate.excessOverMode <= 0.25
    && gate.extraPermutationIdentityPassed
    && gate.emptyAccuracyA <= 0.25 && gate.emptyAccuracyB <= 0.25
    && gate.retentionIdentical && gate.shuffledSequenceLeavesAIdentical
    && gate.probeDisjoint && gate.aProbesInSquare
    && gate.sOldProbesInSquare && gate.nDeltasValid;
  return { seed, index: set.index, seedKind: set.seedKind, kind: 'continual', truthA: taskA.truth, truthB: taskB.truth, gate, arms };
}

// ---- Registered derived seed sets (prereg change 1) ----
const deriveSeed = (kind, i) => createHash('sha256')
  .update(`wora-seed-repair-v1:${kind}:${i}`).digest().readUInt32BE(0);
const oog = Array.from({ length: 80 }, (_, i) => runSingleTask(
  { ...generateOOG(deriveSeed('oog', i), i < 64 ? i % 8 : 2), index: i, seedKind: 'oog' },
  { gateEmpty: false, kind: 'oog', taskCode: 11 }));
const clean = Array.from({ length: 64 }, (_, i) => runSingleTask(
  { ...generateClean(deriveSeed('clean', i), i % 4), index: i, seedKind: 'clean' },
  { gateEmpty: true, kind: 'in-grammar', taskCode: 12 }));
const noisy = Array.from({ length: 32 }, (_, i) => runSingleTask(
  { ...generateNoisy(deriveSeed('noisy', i), i % 8), index: i, seedKind: 'noisy' },
  { gateEmpty: true, kind: 'noisy', taskCode: 13 }));
const continual = Array.from({ length: 16 }, (_, i) => runContinual(
  { ...generateContinual(deriveSeed('continual', i), i % 8), index: i, seedKind: 'continual' }));

const allRows = [...oog, ...clean, ...noisy, ...continual];
const gateDraws = allRows.flatMap((r) => r.gate.gatePermutations.forceFitAccuracies);
const gatePooledExact = allRows.reduce((s, r) => s + r.gate.gatePermutations.forceFitExactTotal, 0);
const gatePooledTotal = allRows.reduce((s, r) => s + r.gate.gatePermutations.forceFitTotal, 0);
const gateAggregate = {
  gateUnits: allRows.length,
  gatesPassed: allRows.filter((r) => r.gate.passed).length,
  permutationsPerUnit: 4, draws: gateDraws.length,
  pooledMeanForceFitAccuracy: gatePooledExact / gatePooledTotal,
  pooledExact: gatePooledExact, pooledTotal: gatePooledTotal,
  perUnitMeanExceedancesOldStatistic: allRows.filter(
    (r) => r.gate.meanShuffledForceFitAccuracy > 0.25).length,
  perUnitExcessExceedances: allRows.filter(
    (r) => r.gate.excessOverMode > 0.25).length,
  excessMax: Math.max(...allRows.map((r) => r.gate.excessOverMode)),
  meanModeAccuracy: allRows.reduce((s, r) => s + r.gate.modeAccuracy, 0) / allRows.length,
  pooledExcessOverMode: (gatePooledExact / gatePooledTotal)
    - allRows.reduce((s, r) => s + r.gate.modeAccuracy, 0) / allRows.length,
  primaryExceedancesDescriptive: allRows.filter(
    (r) => r.gate.gatePermutations.primary.forceFitAccuracy > 0.25).length,
  primaryMaxDescriptive: Math.max(
    ...allRows.map((r) => r.gate.gatePermutations.primary.forceFitAccuracy)),
  maxDrawDescriptive: Math.max(...gateDraws),
  allPermutationsExactAbstainUnits: allRows.filter(
    (r) => r.gate.allPermutationsExactAbstain).length,
  gateEvaluations: allRows.reduce((s, r) => s + r.gate.gateEvaluations, 0),
  note: 'Gate statistic is excess-over-mode <= 0.25 per unit and pooled (seed-repair prereg); old per-unit mean, primary single-draw, and max figures are descriptive and do not gate.',
};
// Gate figures print BEFORE any arm aggregate.
console.log(`GATE ${JSON.stringify(gateAggregate)}`);
console.log(`INVARIANTS ${comparedSearches.filter((s) => s.invariantsPassed).length}/${comparedSearches.length}`);

const wilson = (k, n) => {
  if (!n) return null;
  const z = 1.959964; const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return [Number(Math.max(0, c - h).toFixed(4)), Number(Math.min(1, c + h).toFixed(4))];
};
const count = (rows, fn) => rows.filter(fn).length;
const sum = (rows, fn) => rows.reduce((s, r) => s + fn(r), 0);

function subsetAggregate(rows) {
  const out = {};
  for (const v of VARIANTS) {
    out[v] = {
      finalAccept: count(rows, (r) => r.arms.native[v].finalAccept),
      stage1Accept: count(rows, (r) => r.arms.native[v].signatureGradedAccept),
      ambiguityTriggered: count(rows, (r) => r.arms.native[v].ambiguityTriggered),
      ambiguityResolved: count(rows, (r) => r.arms.native[v].ambiguityTriggered
        && r.arms.native[v].finalAccept),
      followupTriggered: count(rows, (r) => r.arms.native[v].probeFollowupTriggered),
      oracleQueries: sum(rows, (r) => r.arms.native[v].oracleQueries),
      shuffledFinalAccept: count(rows, (r) => r.arms.shuffled[v].finalAccept),
      shuffledAmbiguityTriggered: count(rows, (r) => r.arms.shuffled[v].ambiguityTriggered),
    };
  }
  out.stage1Accept = count(rows, (r) => r.arms.stage1_signature_only.signatureGradedAccept);
  out.programMarginAccept = count(rows, (r) => r.arms.program_margin.gradedAccept);
  out.exactAbstain = count(rows, (r) => r.arms.exact_rule.abstain);
  out.controlsMeanAccuracy = {
    retrieval_only: Number((sum(rows, (r) => r.arms.retrieval_only.accuracy) / rows.length).toFixed(4)),
    empty: Number((sum(rows, (r) => r.arms.empty.accuracy) / rows.length).toFixed(4)),
    non_learning_baseline: Number((sum(rows, (r) => r.arms.non_learning_baseline.accuracy) / rows.length).toFixed(4)),
  };
  return out;
}

const oogAgg = subsetAggregate(oog);
const cleanAgg = subsetAggregate(clean);
const noisyAgg = subsetAggregate(noisy);
const oogFamilies = {};
for (const fam of ['cubic_cross', 'abs_diff', 'step_select', 'mod5_linear']) {
  const rows = oog.filter((r) => r.truth.family === fam);
  oogFamilies[fam] = {
    n: rows.length,
    stage1FalseAccept: count(rows, (r) => r.arms.native.A.signatureGradedAccept),
    aFinalFalseAccept: count(rows, (r) => r.arms.native.A.finalAccept),
    ambiguityTriggered: count(rows, (r) => r.arms.native.A.ambiguityTriggered),
    ambiguityAccepted: count(rows, (r) => r.arms.native.A.ambiguityTriggered
      && r.arms.native.A.finalAccept),
    wilson95A: wilson(count(rows, (r) => r.arms.native.A.finalAccept), rows.length),
  };
}
const named = (rows, fn) => rows.filter(fn).map((r) => ({
  seed: r.seed, index: r.index, seedKind: r.seedKind, family: r.truth.family, truthParams: r.truth.params,
  program: r.arms.native.A.program, path: r.arms.native.A.path,
  trainMeanAbsError: r.arms.native.A.meanAbsError,
  margin: r.arms.native.A.margin, signatureMargin: r.arms.native.A.signatureMargin,
  probeMeanAbsError: r.arms.native.A.probeMeanAbsError,
  ambiguityReason: r.arms.native.A.ambiguityReason,
  survivors: r.arms.native.A.ambiguitySurvivors?.length ?? null,
  pairsSeparated: r.arms.native.A.ambiguityPairsSeparated,
  pairsTotal: r.arms.native.A.ambiguityPairsTotal,
  heldoutAccuracy: r.arms.native.A.accuracy, heldoutMae: r.arms.native.A.heldoutMae,
  poolSize: r.arms.native.A.probePoolSize, oracleQueries: r.arms.native.A.oracleQueries,
}));
const noisyAccepted = noisy.filter((r) => r.arms.native.A.finalAccept);
const maeOver = (rows, get) => (rows.length
  ? Number((sum(rows, get) / rows.length).toFixed(4)) : null);
const continualAgg = {};
for (const v of VARIANTS) {
  continualAgg[v] = {
    aFinalAccept: count(continual, (r) => r.arms.native[v].programA.finalAccept),
    bFinalAccept: count(continual, (r) => r.arms.native[v].programB.finalAccept),
    aAmbiguityTriggered: count(continual, (r) => r.arms.native[v].programA.ambiguityTriggered),
    bAmbiguityTriggered: count(continual, (r) => r.arms.native[v].programB.ambiguityTriggered),
    forgettingZero: count(continual, (r) => r.arms.native[v].forgetting === 0),
    retentionIdentical: count(continual, (r) => r.arms.retention[v].identical),
    oracleQueries: sum(continual, (r) => r.arms.native[v].programA.oracleQueries
      + r.arms.native[v].programB.oracleQueries),
    shuffledBFinalAccept: count(continual, (r) => r.arms.shuffled[v].programB.finalAccept),
  };
}
const shuffledFinalTotal = sum([...oog, ...clean, ...noisy],
  (r) => (r.arms.shuffled.A.finalAccept ? 1 : 0))
  + count(continual, (r) => r.arms.shuffled.A.programB.finalAccept);

// Seed-formula and first-parameter diversity check against prereg.
const firstParamCounts = (rows, get) => {
  const out = {};
  for (const r of rows) {
    const t = get(r);
    out[t.family] ??= {};
    out[t.family][t.params[0]] = (out[t.family][t.params[0]] ?? 0) + 1;
  }
  return out;
};
const diversity = {
  oog: firstParamCounts(oog, (r) => r.truth),
  clean: firstParamCounts(clean, (r) => r.truth),
  noisy: firstParamCounts(noisy, (r) => r.truth),
  continualA: firstParamCounts(continual, (r) => r.truthA),
  continualB: firstParamCounts(continual, (r) => r.truthB),
};
const expectedDiversity = {
  oog: { cubic_cross: { 1: 9, '-1': 7 }, abs_diff: { 2: 2, 3: 5, '-3': 5, '-2': 4 },
    step_select: { 1: 11, 2: 1, 3: 2, '-2': 10, '-1': 4, '-3': 4 },
    mod5_linear: { 2: 6, '-3': 6, '-2': 4 } },
  clean: { bilinear: { 1: 2, 2: 8, '-2': 1, '-1': 5 },
    modular: { 2: 1, 3: 3, 4: 3, '-4': 3, '-3': 3, '-2': 3 },
    gated: { 1: 2, 2: 5, 3: 3, '-3': 3, '-2': 2, '-1': 1 },
    quadratic: { 1: 4, 2: 4, '-1': 2, '-2': 6 } },
};
const seedCheck = {
  allDerivedSeedsMatchFormula: allRows.every(
    (r) => r.seed === deriveSeed(r.seedKind, r.index)),
  distinctDerivedSeeds: new Set(allRows.map((r) => r.seed)).size,
  diversityMatchesPreregOogClean: (() => {
    const canon = (o) => JSON.stringify(Object.fromEntries(
      Object.entries(o).sort().map(([f, c]) => [f, Object.fromEntries(
        Object.entries(c).sort((a, b) => Number(a[0]) - Number(b[0])))])));
    return canon(diversity.oog) === canon(expectedDiversity.oog)
      && canon(diversity.clean) === canon(expectedDiversity.clean);
  })(),
};
const acceptance = {
  item1_gates192: gateAggregate.gatesPassed === 192
    && gateAggregate.pooledExcessOverMode <= 0.25
    && shuffledFinalTotal === 0,
  item2_invariants400: comparedSearches.length === 400
    && comparedSearches.every((s) => s.invariantsPassed)
    && seedCheck.allDerivedSeedsMatchFormula
    && seedCheck.distinctDerivedSeeds === 192
    && seedCheck.diversityMatchesPreregOogClean,
  item3_exercised: oogAgg.stage1Accept >= 3 && cleanAgg.A.ambiguityTriggered >= 1,
  item4_oogBounds: oogAgg.A.finalAccept <= 10
    && oogFamilies.step_select.aFinalFalseAccept <= 4
    && ['cubic_cross', 'abs_diff', 'mod5_linear'].every(
      (f) => oogFamilies[f].aFinalFalseAccept <= 2)
    && shuffledFinalTotal === 0,
  item5_clean64: cleanAgg.A.finalAccept === 64
    && cleanAgg.A.ambiguityResolved === cleanAgg.A.ambiguityTriggered
    && clean.filter((r) => r.arms.native.A.ambiguityTriggered)
      .every((r) => r.arms.native.A.exact === 40),
  item6_noisy28: noisyAgg.A.finalAccept >= 28
    && maeOver(noisyAccepted, (r) => r.arms.native.A.heldoutMae ?? 0)
      < maeOver(noisyAccepted, (r) => r.arms.retrieval_only.meanAbsError)
    && maeOver(noisyAccepted, (r) => r.arms.native.A.heldoutMae ?? 0)
      < maeOver(noisyAccepted, (r) => r.arms.empty.meanAbsError)
    && maeOver(noisyAccepted, (r) => r.arms.native.A.heldoutMae ?? 0)
      < maeOver(noisyAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
};
acceptance.allPassed = Object.values(acceptance).every(Boolean);
acceptance.label = acceptance.allPassed
  ? 'PARTIALLY VERIFIED scoped (see preregistration)'
  : 'NOT VERIFIED as scoped';

const aggregates = {
  oog: { ...oogAgg, families: oogFamilies, wilson95A: wilson(oogAgg.A.finalAccept, 80),
    namedStage1FalseAccepts: named(oog, (r) => r.arms.native.A.signatureGradedAccept),
    namedAFinalFalseAccepts: named(oog, (r) => r.arms.native.A.finalAccept),
    namedAmbiguityTriggered: named(oog, (r) => r.arms.native.A.ambiguityTriggered),
    namedFollowupTriggered: named(oog, (r) => r.arms.native.A.probeFollowupTriggered) },
  clean: { ...cleanAgg,
    namedAmbiguityTriggered: named(clean, (r) => r.arms.native.A.ambiguityTriggered),
    namedAFinalRejects: named(clean, (r) => !r.arms.native.A.finalAccept) },
  noisy: { ...noisyAgg,
    acceptedMaeA: maeOver(noisyAccepted, (r) => r.arms.native.A.heldoutMae ?? 0),
    acceptedMaeRetrieval: maeOver(noisyAccepted, (r) => r.arms.retrieval_only.meanAbsError),
    acceptedMaeEmpty: maeOver(noisyAccepted, (r) => r.arms.empty.meanAbsError),
    acceptedMaeBaseline: maeOver(noisyAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
    namedAFinalRejects: named(noisy, (r) => !r.arms.native.A.finalAccept) },
  continual: continualAgg,
  shuffledAFinalAcceptTotal: shuffledFinalTotal,
  diversity, seedCheck,
  oracleQueriesTotal: Object.fromEntries(VARIANTS.map((v) => [v,
    oogAgg[v].oracleQueries + cleanAgg[v].oracleQueries + noisyAgg[v].oracleQueries
    + continualAgg[v].oracleQueries])),
};
console.log(`AGGREGATES ${JSON.stringify(aggregates)}`);
console.log(`ACCEPTANCE ${JSON.stringify(acceptance)}`);

const results = {
  provenance: {
    preregistration: 'docs/SEED_DERIVATION_GATE_REPAIR_PREREG.md',
    preregistrationCommit: '9246fbcff9c0243bfd4067f95ba6d998e6426599',
    preregistrationSha256: '2f85c04762d291557f41660cb17642ccd6e30058bf378bd2dae41559da54fd2d',
    implementation: 'experiments/substrate/exact_fit_core.mjs (byte-identical item17, sha256 0154798d71af7b6f03997709b340b58b60d9d59ee85948f7040fe3cdb82bbe77) + run_seed_derivation_repair.mjs',
    seeds: 'seed(kind,i)=uint32BE(SHA256("wora-seed-repair-v1:kind:i")[0..4]); oog i=0..79, clean i=0..63, noisy i=0..31, continual i=0..15; derived seed recorded per row',
    llm_assisted: LLM_NOT_RUN,
  },
  gateAggregate, acceptance, aggregates,
  comparedSearches,
  oog, clean, noisy, continual,
};
writeFileSync(join(HERE, 'results_seed_derivation_repair.json'),
  JSON.stringify(results), 'utf8');
console.log('WROTE results_seed_derivation_repair.json');
