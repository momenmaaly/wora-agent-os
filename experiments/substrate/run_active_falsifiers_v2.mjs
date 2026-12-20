// Active-discrimination falsifiers replication v2 runner
// (docs/ACTIVE_FALSIFIERS_V2_PREREG.md, frozen before this code;
// prereg sha256 4f8909eee7df09b157afafc0bb713d3d9b9a641a568db48d
// 128260d786c883df, 15311 bytes; landed alone as ae93a14).
// Adapted minimally from the v1 runner
// (experiments/substrate/run_active_falsifiers.mjs); mechanism
// code unchanged. V2 changes only: fresh seeds, continual
// 8 -> 16 sequences (pair index i mod 8), and the shuffled
// force-fit gate statistic (per-unit mean over K = 4
// permutations <= 0.25, bound unchanged; pooled mean <= 0.25;
// all 4 permutations exact-rule abstain; primary single-draw
// figure reported descriptively, does not gate).
// Paired variants on identical fresh-seed datasets, same frozen
// stage 1 (signature-graded, meanAbsError <= 0.5 AND
// signatureMargin >= 1): N = noisy oracle (delta in {-1,0,+1} at
// {0.15,0.70,0.15} per query, pool [-10,10]^2), S = clean oracle
// with poolBound 6 (pool [-6,6]^2), R = clean oracle pool
// [-10,10]^2 reference (descriptive, no threshold, mechanism
// default options). Fresh seeds: OOG 40 (32 stratified + 8
// step_select oversample), in-grammar 8, noisy 16, continual 16;
// generators unchanged. Gate figures print before arm
// aggregates. Raw results, including failures and the NOT RUN
// llm_assisted arm, are written to
// results_active_falsifiers_v2.json. Each variant's final report is
// an arm of record; stage-1 signature-only, program-margin,
// exact-rule, and force-fit outcomes are reported alongside on
// identical seeds. Variants N and S are judged separately.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_active_falsifiers_v2.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceProgram, induceProgramActiveDiscrimination,
  induceProgramSignatureGraded,
  predictProgram, predictProgramAggregated, predictProgramComposed,
} from '../../api-server/src/os/substrate-learning.ts';
import {
  generateContinualSet, generateInGrammarSet, generateMisspecSet,
} from './q1_repair_guided_generator.mjs';
import { generateNoisyInGrammarSet } from './graded_noisy_generator.mjs';
import { makeOracle } from './active_discrimination_oracle.mjs';

const PREDICTION_APPLICATIONS = 64;
const VARIANTS = ['N', 'S', 'R'];
const POOL_BOUND = { N: 10, S: 6, R: 10 };
const LLM_NOT_RUN = {
  status: 'NOT RUN',
  reason: 'No external-model provider is run inside WORA in this increment: no-spending authorization, and answers from the authoring assistant would not be a WORA arm. It was not simulated and no external answer entered any native arm.',
};

// Canonical mulberry32; the prereg names the algorithm and the
// per-search seed derivation but not the recurrence constants.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

// extra: { probeRecords, noiseStreamSeed, taskCode } for variant N.
function activeFields(result, extra = {}) {
  const probes = extra.probeRecords
    ? result.probes.map((p, i) => ({
      ...p,
      cleanAnswer: extra.probeRecords[i]?.cleanAnswer ?? null,
      delta: extra.probeRecords[i]?.delta ?? null,
      noisyAnswer: extra.probeRecords[i]?.noisyAnswer ?? null,
    }))
    : result.probes;
  return {
    ...signatureFields(result),
    rivals: result.rivals,
    probes,
    ...(extra.probeRecords ? { probeRecords: extra.probeRecords } : {}),
    ...(extra.noiseStreamSeed !== undefined
      ? { noiseStreamSeed: extra.noiseStreamSeed, taskCode: extra.taskCode } : {}),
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

// One compared search: exhaustive + standalone signature stage 1 +
// active variants N/S/R on identical examples. taskCode is the
// registered code for this subset/task (shuffled already +100).
function searchVariants(label, examples, cleanOracle, excludedInputs, seed, taskCode) {
  const exhT = timed(() => ({ result: induceProgram(examples) }));
  const graT = timed(() => ({ result: induceProgramSignatureGraded(examples) }));
  const exh = exhT.result; const gra = graT.result;
  const blockedKeys = new Set([
    ...examples.map((e) => `${e.x},${e.z}`),
    ...excludedInputs.map((e) => `${e.x},${e.z}`),
  ]);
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
  const runs = {
    N: timed(() => ({
      result: induceProgramActiveDiscrimination(
        examples, noisyOracle, excludedInputs, { poolBound: POOL_BOUND.N }),
    })),
    S: timed(() => ({
      result: induceProgramActiveDiscrimination(
        examples, cleanOracle, excludedInputs, { poolBound: POOL_BOUND.S }),
    })),
    // Reference R: no options argument, mechanism default poolBound 10.
    R: timed(() => ({
      result: induceProgramActiveDiscrimination(examples, cleanOracle, excludedInputs),
    })),
  };
  const fields = {
    N: activeFields(runs.N.result, { probeRecords, noiseStreamSeed, taskCode }),
    S: activeFields(runs.S.result),
    R: activeFields(runs.R.result),
  };
  const stage1Json = JSON.stringify(signatureFields(gra));
  const stage1IdenticalAcrossVariants = VARIANTS.every(
    (v) => JSON.stringify(signatureFields(runs[v].result)) === stage1Json,
  );
  const signatureEqualsExhaustive = sameCore(gra, exh);
  const variants = {};
  for (const v of VARIANTS) {
    const act = runs[v].result;
    const rivalSignatures = act.rivals.map((r) => gridSignature(r.program));
    const checks = {
      finalImpliesStage1: !act.finalAccept || act.signatureGradedAccept,
      probesOnlyOnStage1Accept: act.signatureGradedAccept
        || (act.oracleQueries === 0 && act.probes.length === 0
          && act.rivals.length === 0 && act.rivalSearchEvaluations === 0),
      oracleQueriesLe8AndEqualsProbes: act.oracleQueries <= 8
        && act.oracleQueries === act.probes.length,
      rivalsLe4: act.rivals.length <= 4,
      rivalSignaturesDistinct: new Set(rivalSignatures).size === rivalSignatures.length
        && !rivalSignatures.includes(gridSignature(act.program)),
      accountingIdentity: act.activeEvaluations === act.evaluations
        + act.rivalSearchEvaluations + act.rivalSignatureEvaluations
        + act.probeSelectionEvaluations,
      probeDisjoint: act.probes.every((pr) => !blockedKeys.has(`${pr.x},${pr.z}`)),
      finalAcceptRule: act.finalAccept === (act.signatureGradedAccept
        && act.probes.length === 8 && act.probeMeanAbsError !== null
        && act.probeMeanAbsError <= 0.5),
      probesWithinPoolBound: act.probes.every(
        (pr) => Math.abs(pr.x) <= POOL_BOUND[v] && Math.abs(pr.z) <= POOL_BOUND[v],
      ),
    };
    if (v === 'N') {
      checks.nDeltaRecordingExact = probeRecords.length === act.probes.length
        && probeRecords.every((rec, i) => rec.x === act.probes[i].x
          && rec.z === act.probes[i].z
          && [-1, 0, 1].includes(rec.delta)
          && rec.noisyAnswer === rec.cleanAnswer + rec.delta);
      checks.nDeltasValid = probeRecords.every(
        (rec) => [-1, 0, 1].includes(rec.delta)
          && rec.noisyAnswer === rec.cleanAnswer + rec.delta,
      );
    }
    if (v === 'S') {
      checks.sProbesInSquare = act.probes.every(
        (pr) => pr.x >= -6 && pr.x <= 6 && pr.z >= -6 && pr.z <= 6,
      );
      checks.sPoolSizeReported = typeof act.probePoolSize === 'number';
    }
    variants[v] = {
      checks,
      poolExhausted: act.signatureGradedAccept && act.probes.length < 8,
      active: fields[v],
      wallMs: runs[v].wallMs,
    };
  }
  const variantInvariantsPassed = Object.fromEntries(VARIANTS.map((v) => [v,
    signatureEqualsExhaustive && stage1IdenticalAcrossVariants
      && Object.values(variants[v].checks).every(Boolean)]));
  const record = {
    label, seed, taskCode,
    signatureEqualsExhaustive,
    stage1IdenticalAcrossVariants,
    variantInvariantsPassed,
    invariantsPassed: VARIANTS.every((v) => variantInvariantsPassed[v]),
    signature: signatureFields(gra),
    variants,
    exhaustiveEvaluations: exh.evaluations,
    wallMs: {
      exhaustive: exhT.wallMs, signature: graT.wallMs,
      N: runs.N.wallMs, S: runs.S.wallMs, R: runs.R.wallMs,
    },
  };
  comparedSearches.push(record);
  return { exh, gra, runs, fields, record };
}

function storeExperience(store, seed, label, acquisition) {
  for (const [i, ex] of acquisition.entries()) {
    store.acquire({
      id: `exp-${seed}-${label}-${i}`, key: `experience:${seed}:${label}:${i}`,
      kind: 'schema', tags: ['active-falsifiers-v2', label], outcome: 'observed', payload: ex,
    });
  }
}

function storeGraded(store, key, fields, sourceRef) {
  store.put({
    key,
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', 'active-falsifiers-v2-report', fields.program.family],
    payload: { program: fields.program, active: fields },
    provenance: { source: 'experience', sourceRef, createdBy: 'substrate-learning-active-falsifiers-v2' },
    evidenceStatus: 'candidate',
  });
}

function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-active-falsifiers-v2-'));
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

// V2 gate permutations (prereg: gate statistic). The primary
// permutation is the generator's shuffledAcquisition, exactly as
// v1. The 3 extra permutations permute the acquisition y-values
// (Fisher-Yates, same loop as the generators) with mulberry32
// seeded (seed XOR 0x51ab3c9d XOR (taskCode * 256) XOR k) >>> 0
// for k = 1, 2, 3; taskCode is the registered code without the
// shuffled +100 (oog 11, in-grammar 12, noisy 13, continual B
// 15). Each extra permutation runs stage-1 signature-graded
// search only: no probes, no oracle queries. Its evaluations
// are gate cost, reported separately, never folded into arm
// evaluations. Permutation identity (y multiset preserved,
// inputs unchanged) is checked per draw.
function extraGatePermutations(seed, taskCode, acquisition, heldout) {
  return [1, 2, 3].map((k) => {
    const permutationSeed = (seed ^ 0x51ab3c9d ^ (taskCode * 256) ^ k) >>> 0;
    const rand = mulberry32(permutationSeed);
    const outcomes = acquisition.map((ex) => ex.y);
    for (let i = outcomes.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]];
    }
    const examples = acquisition.map((ex, i) => ({ x: ex.x, z: ex.z, y: outcomes[i] }));
    const sorted = (vals) => [...vals].sort((a, b) => a - b);
    const identity = {
      yMultisetPreserved: JSON.stringify(sorted(outcomes))
        === JSON.stringify(sorted(acquisition.map((ex) => ex.y))),
      inputsUnchanged: examples.every(
        (ex, i) => ex.x === acquisition[i].x && ex.z === acquisition[i].z,
      ),
    };
    identity.passed = identity.yMultisetPreserved && identity.inputsUnchanged;
    const graT = timed(() => ({ result: induceProgramSignatureGraded(examples) }));
    const gra = graT.result;
    const forceFit = score(heldout.map((c) => predictCase(gra.program, c)), heldout);
    return {
      k, permutationSeed, taskCode, examples, identity,
      exactAbstains: gra.abstain,
      forceFitAccuracy: forceFit.accuracy,
      forceFitExact: forceFit.exact, forceFitTotal: forceFit.total,
      evaluations: gra.evaluations,
      signatureProbeEvaluations: gra.signatureProbeEvaluations,
      signature: signatureFields(gra),
      wallMs: graT.wallMs,
    };
  });
}

// Per-unit gate summary over K = 4 permutations (primary + 3
// extra). The mean is computed from exact counts
// (exactTotal / (4 * heldoutTotal)) so the <= 0.25 comparison
// is not affected by floating-point summation of accuracies.
function gatePermutationSummary(primary, extras) {
  const draws = [primary, ...extras];
  const forceFitExactTotal = draws.reduce((sum, d) => sum + d.forceFitExact, 0);
  const forceFitTotal = draws.reduce((sum, d) => sum + d.forceFitTotal, 0);
  return {
    permutations: 4,
    primary: {
      forceFitAccuracy: primary.forceFitAccuracy,
      forceFitExact: primary.forceFitExact, forceFitTotal: primary.forceFitTotal,
      exactAbstains: primary.exactAbstains,
    },
    extraPermutations: extras,
    forceFitAccuracies: draws.map((d) => d.forceFitAccuracy),
    forceFitExactTotal, forceFitTotal,
    meanForceFitAccuracy: forceFitExactTotal / forceFitTotal,
    allPermutationsExactAbstain: draws.every((d) => d.exactAbstains),
    extraPermutationIdentityPassed: extras.every((d) => d.identity.passed),
    gateEvaluations: extras.reduce((sum, d) => sum + d.evaluations, 0),
    gateSignatureProbeEvaluations: extras.reduce(
      (sum, d) => sum + d.signatureProbeEvaluations, 0,
    ),
  };
}

const finalPredictions = (fields, heldout) => (fields.finalAccept
  ? heldout.map((c) => predictCase(fields.program, c)) : heldout.map(() => null));

function variantArm(fields, heldout, wallMs) {
  const predictions = finalPredictions(fields, heldout);
  const scored = score(predictions, heldout);
  return {
    ...scored, ...fields,
    heldoutMae: scored.meanAbsError,
    evaluations: fields.activeEvaluations
      + (fields.finalAccept ? PREDICTION_APPLICATIONS : 0),
    wallMs,
  };
}

function runSingleTask(set, { gateEmpty, kind, taskCode }) {
  const { seed, truth, acquisition, shuffledAcquisition, heldout } = set;
  const recordBytes = acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  const keyOf = (v) => `schema:active-falsifiers-v2-program-${v}`;
  const oracle = makeOracle(truth);
  const excludedInputs = heldout.map((c) => ({ x: c.x, z: c.z }));

  const native = searchVariants(`${kind}-${seed}-native`, acquisition, oracle, excludedInputs, seed, taskCode);
  const shuffled = searchVariants(
    `${kind}-${seed}-shuffled`, shuffledAcquisition, oracle, excludedInputs, seed, taskCode + 100,
  );
  const gra = native.gra;

  const store = new SubstrateStore();
  storeExperience(store, seed, 'active-falsifiers-v2', acquisition);
  for (const v of ['N', 'S']) {
    storeGraded(store, keyOf(v), native.fields[v], `acquisition-seed-${seed}-active-falsifiers-v2-${v}`);
  }
  const retention = runRetention(store, ['N', 'S'].map((v) => ({ key: keyOf(v), cases: heldout })));
  const retentionByVariant = {};
  ['N', 'S'].forEach((v, i) => {
    retentionByVariant[v] = {
      ...score(retention.tasks[i].predictions, heldout),
      graded: retention.tasks[i].graded,
      identical: JSON.stringify(retention.tasks[i].predictions)
          === JSON.stringify(finalPredictions(native.fields[v], heldout))
        && JSON.stringify(retention.tasks[i].graded) === JSON.stringify(native.fields[v]),
    };
  });

  const signatureOnlyPredictions = gra.signatureGradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const programMarginPredictions = gra.gradedAccept
    ? heldout.map((c) => predictCase(gra.program, c)) : heldout.map(() => null);
  const exactPredictions = gra.abstain
    ? heldout.map(() => null) : heldout.map((c) => predictCase(gra.program, c));
  const forceFitPredictions = heldout.map((c) => predictCase(gra.program, c));
  const retrieval = timed(() => retrievalPredict(acquisition, heldout));
  const shuffledForceFit = heldout.map((c) => predictCase(shuffled.gra.program, c));
  const shuffledForceFitScore = score(shuffledForceFit, heldout);
  const gatePermutations = gatePermutationSummary(
    {
      forceFitAccuracy: shuffledForceFitScore.accuracy,
      forceFitExact: shuffledForceFitScore.exact,
      forceFitTotal: shuffledForceFitScore.total,
      exactAbstains: shuffled.gra.abstain,
    },
    extraGatePermutations(seed, taskCode, acquisition, heldout),
  );
  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    return { predictions: heldout.map((c) => predictCase(prior, c)), evaluations: PREDICTION_APPLICATIONS };
  });
  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return { predictions: heldout.map(() => mean), evaluations: acquisition.length };
  });

  const arms = {
    native: Object.fromEntries(VARIANTS.map((v) => [v, {
      ...variantArm(native.fields[v], heldout, native.record.wallMs[v]),
      bytesStoredSharedStoreNS: store.stats().serializedBytes,
    }])),
    stage1_signature_only: {
      ...score(signatureOnlyPredictions, heldout),
      signatureGradedAccept: gra.signatureGradedAccept,
      heldoutMae: score(signatureOnlyPredictions, heldout).meanAbsError,
      evaluations: gra.evaluations
        + (gra.signatureGradedAccept ? PREDICTION_APPLICATIONS : 0),
    },
    program_margin: {
      ...score(programMarginPredictions, heldout),
      gradedAccept: gra.gradedAccept,
      heldoutMae: score(programMarginPredictions, heldout).meanAbsError,
    },
    exact_rule: {
      ...score(exactPredictions, heldout), abstain: gra.abstain,
      heldoutMae: score(exactPredictions, heldout).meanAbsError,
    },
    force_fit: {
      ...score(forceFitPredictions, heldout), program: gra.program,
      evaluations: PREDICTION_APPLICATIONS,
      note: 'descriptive: signature-graded program predictions regardless of acceptance',
    },
    retrieval_only: { ...score(retrieval.predictions, heldout), abstain: false, evaluations: retrieval.evaluations, bytesStored: recordBytes, bytesScanned: recordBytes * heldout.length, wallMs: retrieval.wallMs },
    shuffled: {
      ...Object.fromEntries(VARIANTS.map((v) => [v,
        variantArm(shuffled.fields[v], heldout, shuffled.record.wallMs[v])])),
      forceFitAccuracy: score(shuffledForceFit, heldout).accuracy,
      exactAbstains: shuffled.gra.abstain,
      bytesStored: recordBytes,
    },
    empty: { ...score(empty.predictions, heldout), abstain: false, evaluations: empty.evaluations, bytesStored: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...score(baseline.predictions, heldout), abstain: false, evaluations: baseline.evaluations, bytesStored: recordBytes, wallMs: baseline.wallMs },
    llm_assisted: LLM_NOT_RUN,
    retention: {
      ...retentionByVariant,
      evaluations: retention.evaluations,
      bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned,
      ipcBytes: retention.ipcBytes, wallMs: retention.wallMs,
    },
  };
  const { exactKeyHits, overlap } = taskGateFigures(set);
  const probeDisjointByVariant = Object.fromEntries(VARIANTS.map((v) => [v,
    native.record.variants[v].checks.probeDisjoint
      && shuffled.record.variants[v].checks.probeDisjoint]));
  const gate = {
    seed, exactKeyHits, overlap,
    shuffledExactAbstains: shuffled.gra.abstain,
    shuffledForceFitAccuracy: arms.shuffled.forceFitAccuracy,
    primaryShuffledForceFitAccuracy: gatePermutations.primary.forceFitAccuracy,
    gatePermutations,
    meanShuffledForceFitAccuracy: gatePermutations.meanForceFitAccuracy,
    allPermutationsExactAbstain: gatePermutations.allPermutationsExactAbstain,
    extraPermutationIdentityPassed: gatePermutations.extraPermutationIdentityPassed,
    gateEvaluations: gatePermutations.gateEvaluations,
    gateSignatureProbeEvaluations: gatePermutations.gateSignatureProbeEvaluations,
    emptyAccuracy: arms.empty.accuracy, emptyGated: gateEmpty,
    retentionIdenticalByVariant: { N: retentionByVariant.N.identical, S: retentionByVariant.S.identical },
    retentionIdentical: retentionByVariant.N.identical && retentionByVariant.S.identical,
    probeDisjointByVariant,
    probeDisjoint: VARIANTS.every((v) => probeDisjointByVariant[v]),
    sProbesInSquare: native.record.variants.S.checks.sProbesInSquare
      && shuffled.record.variants.S.checks.sProbesInSquare,
    nDeltasValid: native.record.variants.N.checks.nDeltasValid
      && shuffled.record.variants.N.checks.nDeltasValid,
  };
  // V2 gate: per-unit mean shuffled force-fit over K = 4
  // permutations <= 0.25 (bound as-is) and all 4 permutations
  // exact-rule abstain; the primary single-draw figure above is
  // descriptive and does not gate, by the v2 pre-registration.
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.allPermutationsExactAbstain
    && gate.meanShuffledForceFitAccuracy <= 0.25
    && gate.extraPermutationIdentityPassed
    && (!gateEmpty || gate.emptyAccuracy <= 0.25) && gate.retentionIdentical
    && gate.probeDisjoint && gate.sProbesInSquare && gate.nDeltasValid;
  return {
    seed, kind, truth,
    ...(set.noiseDeltas ? {
      noise: {
        nonzero: set.noiseDeltas.filter((d) => d !== 0).length,
        total: set.noiseDeltas.length,
        sumAbsDelta: set.noiseDeltas.reduce((s, d) => s + Math.abs(d), 0),
      },
    } : {}),
    selectedFamilyMatchesTruth: gra.program.family === truth.family,
    calibration: Object.fromEntries(VARIANTS.map((v) => [v, {
      trainMeanAbsError: Number(gra.meanAbsError.toFixed(4)),
      probeMeanAbsError: native.fields[v].probeMeanAbsError,
      heldoutMaeForceFit: arms.force_fit.meanAbsError,
    }])),
    gate, arms,
  };
}

function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyOf = (task, v) => `schema:active-falsifiers-v2-continual-${task}-${v}`;
  const recordBytes = (t) => t.acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  const oracleA = makeOracle(taskA.truth);
  const oracleB = makeOracle(taskB.truth);
  const excludedA = taskA.heldout.map((c) => ({ x: c.x, z: c.z }));
  const excludedB = taskB.heldout.map((c) => ({ x: c.x, z: c.z }));
  const searchA = searchVariants(`continual-${seed}-a-native`, taskA.acquisition, oracleA, excludedA, seed, 14);
  const searchB = searchVariants(`continual-${seed}-b-native`, taskB.acquisition, oracleB, excludedB, seed, 15);
  const searchShuffledB = searchVariants(
    `continual-${seed}-b-shuffled`, taskB.shuffledAcquisition, oracleB, excludedB, seed, 115,
  );

  const store = new SubstrateStore();
  storeExperience(store, seed, 'active-falsifiers-v2-a', taskA.acquisition);
  for (const v of ['N', 'S']) {
    storeGraded(store, keyOf('a', v), searchA.fields[v], `acquisition-seed-${seed}-active-falsifiers-v2-a-${v}`);
  }
  const aBefore = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchA.fields[v], taskA.heldout)]));
  storeExperience(store, seed, 'active-falsifiers-v2-b', taskB.acquisition);
  for (const v of ['N', 'S']) {
    storeGraded(store, keyOf('b', v), searchB.fields[v], `acquisition-seed-${seed}-active-falsifiers-v2-b-${v}`);
  }
  const aAfter = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchA.fields[v], taskA.heldout)]));
  const bAfter = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchB.fields[v], taskB.heldout)]));
  const retentionTasks = [];
  for (const v of ['N', 'S']) {
    retentionTasks.push({ key: keyOf('a', v), cases: taskA.heldout });
    retentionTasks.push({ key: keyOf('b', v), cases: taskB.heldout });
  }
  const retention = runRetention(store, retentionTasks);
  const retentionByVariant = {};
  ['N', 'S'].forEach((v, i) => {
    const ra = retention.tasks[2 * i]; const rb = retention.tasks[2 * i + 1];
    retentionByVariant[v] = {
      a_after: score(ra.predictions, taskA.heldout),
      b_after: score(rb.predictions, taskB.heldout),
      gradedA: ra.graded, gradedB: rb.graded,
      identical: JSON.stringify(ra.predictions) === JSON.stringify(aAfter[v])
        && JSON.stringify(rb.predictions) === JSON.stringify(bAfter[v])
        && JSON.stringify(ra.graded) === JSON.stringify(searchA.fields[v])
        && JSON.stringify(rb.graded) === JSON.stringify(searchB.fields[v]),
    };
  });

  const shuffledStore = new SubstrateStore();
  storeExperience(shuffledStore, seed, 'active-falsifiers-v2-shuffled-a', taskA.acquisition);
  for (const v of ['N', 'S']) {
    storeGraded(shuffledStore, keyOf('a', v), searchA.fields[v], `acquisition-seed-${seed}-active-falsifiers-v2-a-${v}`);
  }
  storeExperience(shuffledStore, seed, 'active-falsifiers-v2-shuffled-b', taskB.shuffledAcquisition);
  for (const v of ['N', 'S']) {
    storeGraded(shuffledStore, keyOf('b', v), searchShuffledB.fields[v],
      `acquisition-seed-${seed}-active-falsifiers-v2-b-shuffled-${v}`);
  }
  const shuffledBPredictions = Object.fromEntries(VARIANTS.map(
    (v) => [v, finalPredictions(searchShuffledB.fields[v], taskB.heldout)],
  ));
  const shuffledBForceFit = taskB.heldout.map((c) => predictCase(searchShuffledB.gra.program, c));
  const shuffledBForceFitScore = score(shuffledBForceFit, taskB.heldout);
  const gatePermutations = gatePermutationSummary(
    {
      forceFitAccuracy: shuffledBForceFitScore.accuracy,
      forceFitExact: shuffledBForceFitScore.exact,
      forceFitTotal: shuffledBForceFitScore.total,
      exactAbstains: searchShuffledB.gra.abstain,
    },
    extraGatePermutations(seed, 15, taskB.acquisition, taskB.heldout),
  );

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
  const singleSlot = Object.fromEntries(VARIANTS.map((v) => [v, timed(() => {
    const slotStore = new SubstrateStore();
    storeGraded(slotStore, 'schema:active-falsifiers-v2-current', searchA.fields[v], `acquisition-seed-${seed}-active-falsifiers-v2-a-${v}`);
    storeGraded(slotStore, 'schema:active-falsifiers-v2-current', searchB.fields[v], `acquisition-seed-${seed}-active-falsifiers-v2-b-${v}`);
    const entry = slotStore.getByKey('schema:active-falsifiers-v2-current');
    const program = entry.payload.active.program;
    return {
      aAfter: taskA.heldout.map((c) => predictCase(program, c)), program,
      evaluations: PREDICTION_APPLICATIONS, bytesStored: slotStore.stats().serializedBytes,
    };
  })]));

  const nativeArm = (v) => {
    const scores = {
      a_before: score(aBefore[v], taskA.heldout),
      a_after: score(aAfter[v], taskA.heldout),
      b_after: score(bAfter[v], taskB.heldout),
    };
    return {
      ...scores,
      forgetting: scores.a_before.accuracy - scores.a_after.accuracy,
      aAfterIdenticalToBefore: JSON.stringify(aAfter[v]) === JSON.stringify(aBefore[v]),
      programA: searchA.fields[v], programB: searchB.fields[v],
      evaluations: searchA.fields[v].activeEvaluations
        + searchB.fields[v].activeEvaluations + 3 * PREDICTION_APPLICATIONS,
      bytesStoredSharedStoreNS: store.stats().serializedBytes,
    };
  };
  const arms = {
    native: Object.fromEntries(VARIANTS.map((v) => [v, nativeArm(v)])),
    shuffled: {
      ...Object.fromEntries(VARIANTS.map((v) => [v, {
        a_after: score(aAfter[v], taskA.heldout),
        b_after: score(shuffledBPredictions[v], taskB.heldout),
        programB: searchShuffledB.fields[v],
        aIdenticalToNativeBefore: JSON.stringify(aAfter[v]) === JSON.stringify(aBefore[v]),
        evaluations: searchA.fields[v].activeEvaluations
          + searchShuffledB.fields[v].activeEvaluations
          + PREDICTION_APPLICATIONS
          + (searchShuffledB.fields[v].finalAccept ? PREDICTION_APPLICATIONS : 0),
        bytesStoredSharedStoreNS: shuffledStore.stats().serializedBytes,
      }])),
      bForceFitAccuracy: score(shuffledBForceFit, taskB.heldout).accuracy,
      bExactAbstains: searchShuffledB.gra.abstain,
    },
    retrieval_only: {
      a_before: score(retrieval.aBefore, taskA.heldout),
      a_after: score(retrieval.aAfter, taskA.heldout),
      b_after: score(retrieval.bAfter, taskB.heldout),
      interference: score(retrieval.aBefore, taskA.heldout).accuracy
        - score(retrieval.aAfter, taskA.heldout).accuracy,
      evaluations: retrieval.evaluations, bytesStored: retrieval.bytesStored, wallMs: retrieval.wallMs,
      note: 'pooled retrieval over A+B acquisition records',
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
    single_slot: Object.fromEntries(VARIANTS.map((v) => [v, {
      a_after: score(singleSlot[v].aAfter, taskA.heldout),
      forgetting: score(aBefore[v], taskA.heldout).accuracy
        - score(singleSlot[v].aAfter, taskA.heldout).accuracy,
      program: singleSlot[v].program, evaluations: singleSlot[v].evaluations,
      bytesStored: singleSlot[v].bytesStored, wallMs: singleSlot[v].wallMs,
      note: 'descriptive ablation: variant final programs, B overwrites A under one key',
    }])),
    force_fit: {
      a: score(taskA.heldout.map((c) => predictCase(searchA.gra.program, c)), taskA.heldout),
      b: score(taskB.heldout.map((c) => predictCase(searchB.gra.program, c)), taskB.heldout),
      note: 'descriptive: signature-graded programs regardless of acceptance',
    },
    retention: {
      ...retentionByVariant,
      evaluations: retention.evaluations, bytesStored: retention.bytesStored,
      bytesScanned: retention.bytesScanned, ipcBytes: retention.ipcBytes,
      wallMs: retention.wallMs,
    },
  };
  const gateA = taskGateFigures(taskA);
  const gateB = taskGateFigures(taskB);
  const probeDisjointByVariant = Object.fromEntries(VARIANTS.map((v) => [v,
    searchA.record.variants[v].checks.probeDisjoint
      && searchB.record.variants[v].checks.probeDisjoint
      && searchShuffledB.record.variants[v].checks.probeDisjoint]));
  const gate = {
    seed,
    exactKeyHitsA: gateA.exactKeyHits, exactKeyHitsB: gateB.exactKeyHits,
    overlapA: gateA.overlap, overlapB: gateB.overlap,
    shuffledBExactAbstains: searchShuffledB.gra.abstain,
    shuffledBForceFitAccuracy: arms.shuffled.bForceFitAccuracy,
    primaryShuffledForceFitAccuracy: gatePermutations.primary.forceFitAccuracy,
    gatePermutations,
    meanShuffledForceFitAccuracy: gatePermutations.meanForceFitAccuracy,
    allPermutationsExactAbstain: gatePermutations.allPermutationsExactAbstain,
    extraPermutationIdentityPassed: gatePermutations.extraPermutationIdentityPassed,
    gateEvaluations: gatePermutations.gateEvaluations,
    gateSignatureProbeEvaluations: gatePermutations.gateSignatureProbeEvaluations,
    emptyAccuracyA: arms.empty.a_after.accuracy,
    emptyAccuracyB: arms.empty.b_after.accuracy,
    retentionIdenticalByVariant: { N: retentionByVariant.N.identical, S: retentionByVariant.S.identical },
    retentionIdentical: retentionByVariant.N.identical && retentionByVariant.S.identical,
    shuffledSequenceLeavesAIdenticalByVariant: Object.fromEntries(
      VARIANTS.map((v) => [v, arms.shuffled[v].aIdenticalToNativeBefore]),
    ),
    shuffledSequenceLeavesAIdentical: VARIANTS.every(
      (v) => arms.shuffled[v].aIdenticalToNativeBefore,
    ),
    probeDisjointByVariant,
    probeDisjoint: VARIANTS.every((v) => probeDisjointByVariant[v]),
    sProbesInSquare: [searchA, searchB, searchShuffledB].every(
      (s) => s.record.variants.S.checks.sProbesInSquare,
    ),
    nDeltasValid: [searchA, searchB, searchShuffledB].every(
      (s) => s.record.variants.N.checks.nDeltasValid,
    ),
  };
  // Empty gated on continual A/B per the v2 prereg gate list.
  // V2 gate statistic as in runSingleTask: per-unit mean over
  // K = 4 permutations <= 0.25, all 4 exact-rule abstain,
  // primary single-draw descriptive only.
  gate.passed = gate.exactKeyHitsA === 0 && gate.exactKeyHitsB === 0
    && gate.overlapA === 0 && gate.overlapB === 0
    && gate.allPermutationsExactAbstain
    && gate.meanShuffledForceFitAccuracy <= 0.25
    && gate.extraPermutationIdentityPassed
    && gate.emptyAccuracyA <= 0.25 && gate.emptyAccuracyB <= 0.25
    && gate.retentionIdentical && gate.shuffledSequenceLeavesAIdentical
    && gate.probeDisjoint && gate.sProbesInSquare && gate.nDeltasValid;
  return {
    seed, kind: 'continual', truthA: taskA.truth, truthB: taskB.truth,
    selectedFamilyMatchesTruthA: searchA.gra.program.family === taskA.truth.family,
    selectedFamilyMatchesTruthB: searchB.gra.program.family === taskB.truth.family,
    gate, arms,
  };
}

const OOG_SEEDS = Array.from({ length: 40 }, (_, i) => 20262301 + i);
const IN_GRAMMAR_SEEDS = Array.from({ length: 8 }, (_, i) => 20262351 + i);
const NOISY_SEEDS = Array.from({ length: 16 }, (_, i) => 20262371 + i);
const CONTINUAL_SEEDS = Array.from({ length: 16 }, (_, i) => 20262391 + i);

// Family index modulo each generator's fixed index array, plus
// 8 extra step_select OOG seeds (seedIndex 2), per prereg;
// generators unchanged. OOG totals: step_select 16, others 8.
const oog = OOG_SEEDS.map((seed, i) => runSingleTask(
  generateMisspecSet(seed, i < 32 ? i % 8 : 2), { gateEmpty: false, kind: 'oog', taskCode: 11 },
));
const inGrammar = IN_GRAMMAR_SEEDS.map((seed, i) => runSingleTask(
  generateInGrammarSet(seed, i % 4), { gateEmpty: true, kind: 'in-grammar', taskCode: 12 },
));
const noisy = NOISY_SEEDS.map((seed, i) => runSingleTask(
  generateNoisyInGrammarSet(seed, i % 8), { gateEmpty: true, kind: 'noisy', taskCode: 13 },
));
const continual = CONTINUAL_SEEDS.map((seed, i) => runContinual(generateContinualSet(seed, i % 8)));

// Gate figures print BEFORE any aggregate or acceptance output.
for (const r of oog) console.log(`GATE oog ${JSON.stringify(r.gate)}`);
for (const r of inGrammar) console.log(`GATE in-grammar ${JSON.stringify(r.gate)}`);
for (const r of noisy) console.log(`GATE noisy ${JSON.stringify(r.gate)}`);
for (const r of continual) console.log(`GATE continual ${JSON.stringify(r.gate)}`);

const allRows = [...oog, ...inGrammar, ...noisy, ...continual];
const gatesPassed = allRows.filter((r) => r.gate.passed).length;
// Gate aggregate over the 80 gate units (40 OOG + 8 in-grammar
// + 16 noisy + 16 continual), K = 4 permutations each, 320
// draws. Pooled mean <= 0.25 is gated alongside the per-unit
// means. Primary single-draw figures are descriptive only and
// do not gate, by the v2 pre-registration; that fact is stated
// in the note below wherever the gate result is reported.
const gateDraws = allRows.flatMap((r) => r.gate.gatePermutations.forceFitAccuracies);
const gatePooledExact = allRows.reduce(
  (sum, r) => sum + r.gate.gatePermutations.forceFitExactTotal, 0,
);
const gatePooledTotal = allRows.reduce(
  (sum, r) => sum + r.gate.gatePermutations.forceFitTotal, 0,
);
const gateEvaluationsOf = (rows) => rows.reduce((sum, r) => sum + r.gate.gateEvaluations, 0);
const gateSignatureProbeEvaluationsOf = (rows) => rows.reduce(
  (sum, r) => sum + r.gate.gateSignatureProbeEvaluations, 0,
);
const gateAggregate = {
  gateUnits: allRows.length,
  gatesPassed: `${gatesPassed}/80`,
  permutationsPerUnit: 4,
  totalDraws: gateDraws.length,
  bound: 0.25,
  perUnitMeanExceedanceCount: allRows.filter(
    (r) => r.gate.meanShuffledForceFitAccuracy > 0.25,
  ).length,
  pooledMeanForceFitAccuracy: gatePooledExact / gatePooledTotal,
  pooledMeanLeBound: gatePooledExact / gatePooledTotal <= 0.25,
  allPermutationsExactAbstainUnits: `${allRows.filter(
    (r) => r.gate.allPermutationsExactAbstain,
  ).length}/80`,
  extraPermutationIdentityPassedUnits: `${allRows.filter(
    (r) => r.gate.extraPermutationIdentityPassed,
  ).length}/80`,
  primarySingleDraw: {
    exceedanceCount: allRows.filter(
      (r) => r.gate.primaryShuffledForceFitAccuracy > 0.25,
    ).length,
    exceedance: `${allRows.filter(
      (r) => r.gate.primaryShuffledForceFitAccuracy > 0.25,
    ).length}/80`,
    maxForceFitAccuracy: Math.max(
      ...allRows.map((r) => r.gate.primaryShuffledForceFitAccuracy),
    ),
    meanForceFitAccuracy: allRows.reduce(
      (sum, r) => sum + r.gate.gatePermutations.primary.forceFitExact, 0,
    ) / allRows.reduce(
      (sum, r) => sum + r.gate.gatePermutations.primary.forceFitTotal, 0,
    ),
  },
  maxForceFitAccuracyAllDraws: Math.max(...gateDraws),
  gateEvaluationsBySubset: {
    oog: gateEvaluationsOf(oog), inGrammar: gateEvaluationsOf(inGrammar),
    noisy: gateEvaluationsOf(noisy), continual: gateEvaluationsOf(continual),
  },
  gateEvaluationsTotal: gateEvaluationsOf(allRows),
  gateSignatureProbeEvaluationsBySubset: {
    oog: gateSignatureProbeEvaluationsOf(oog),
    inGrammar: gateSignatureProbeEvaluationsOf(inGrammar),
    noisy: gateSignatureProbeEvaluationsOf(noisy),
    continual: gateSignatureProbeEvaluationsOf(continual),
  },
  gateSignatureProbeEvaluationsTotal: gateSignatureProbeEvaluationsOf(allRows),
  note: 'Gate statistic (v2 pre-registration): per-unit mean shuffled force-fit accuracy over K = 4 permutations (generator primary shuffle + 3 extra) <= 0.25 and pooled mean over 80 units <= 0.25; all 4 permutations exact-rule abstain. Primary single-draw shuffled force-fit per unit, its exceedance count /80, and the maximum over 320 draws are reported descriptively; they do not gate, by the v2 pre-registration. Extra-permutation evaluations are gate cost, reported per subset and in total, never folded into arm evaluations.',
};
console.log(`GATE aggregate ${JSON.stringify(gateAggregate)}`);
const allGates = gatesPassed === 80 && allRows.length === 80
  && gateAggregate.pooledMeanLeBound;
const meanOf = (rows, pick) => (rows.length
  ? Number((rows.reduce((s, r) => s + pick(r), 0) / rows.length).toFixed(4)) : null);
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
const namedSeed = (r, v) => {
  const arm = r.arms.native[v];
  return {
    seed: r.seed, subset: r.kind, family: r.truth.family, truthParams: r.truth.params,
    variant: v,
    selectedProgram: arm.program,
    trainMeanAbsError: arm.meanAbsError,
    programMargin: arm.margin,
    signatureMargin: arm.signatureMargin,
    probeMeanAbsError: arm.probeMeanAbsError,
    probeExactMatches: arm.probeExactMatches,
    oracleQueries: arm.oracleQueries,
    probePoolSize: arm.probePoolSize,
    heldoutAccuracy: r.arms.stage1_signature_only.accuracy,
    heldoutMae: r.arms.stage1_signature_only.heldoutMae,
    ...(v === 'N' ? { probeRecords: arm.probeRecords, deltas: arm.probeRecords.map((p) => p.delta) } : {}),
  };
};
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

function variantAggregate(v) {
  const oogStage1 = oog.filter((r) => r.arms.native[v].signatureGradedAccept);
  const oogFinal = oog.filter((r) => r.arms.native[v].finalAccept);
  const byFamily = {};
  for (const r of oog) {
    const fam = r.truth.family;
    byFamily[fam] ??= {
      total: 0, stage1FalseAccepted: 0, finalFalseAccepted: 0,
      stage1Seeds: [], finalSeeds: [], vetoedSeeds: [],
    };
    byFamily[fam].total += 1;
    if (r.arms.native[v].signatureGradedAccept) {
      byFamily[fam].stage1FalseAccepted += 1;
      byFamily[fam].stage1Seeds.push(r.seed);
      if (!r.arms.native[v].finalAccept) byFamily[fam].vetoedSeeds.push(r.seed);
    }
    if (r.arms.native[v].finalAccept) {
      byFamily[fam].finalFalseAccepted += 1;
      byFamily[fam].finalSeeds.push(r.seed);
    }
  }
  const shuffledFinalAccepts = [...oog, ...inGrammar, ...noisy]
    .filter((r) => r.arms.shuffled[v].finalAccept).length
    + continual.filter((r) => r.arms.shuffled[v].programB.finalAccept).length;
  const shuffledStage1Accepts = [...oog, ...inGrammar, ...noisy]
    .filter((r) => r.arms.shuffled[v].signatureGradedAccept).length
    + continual.filter((r) => r.arms.shuffled[v].programB.signatureGradedAccept).length;
  const noisyFinalAccepted = noisy.filter((r) => r.arms.native[v].finalAccept);
  const vetoedSingle = [...oog, ...inGrammar, ...noisy]
    .filter((r) => r.arms.native[v].signatureGradedAccept && !r.arms.native[v].finalAccept);
  const vetoedContinual = [];
  for (const r of continual) {
    for (const [task, prog] of [['A', r.arms.native[v].programA], ['B', r.arms.native[v].programB]]) {
      if (prog.signatureGradedAccept && !prog.finalAccept) {
        vetoedContinual.push({
          seed: r.seed, subset: 'continual', task, variant: v,
          family: (task === 'A' ? r.truthA : r.truthB).family,
          trainMeanAbsError: prog.meanAbsError, programMargin: prog.margin,
          signatureMargin: prog.signatureMargin,
          probeMeanAbsError: prog.probeMeanAbsError,
          oracleQueries: prog.oracleQueries, probePoolSize: prog.probePoolSize,
          ...(v === 'N' ? { probeRecords: prog.probeRecords, deltas: prog.probeRecords.map((p) => p.delta) } : {}),
        });
      }
    }
  }
  return {
    oogStage1FalseAcceptance: `${oogStage1.length}/${oog.length}`,
    oogFinalFalseAcceptance: `${oogFinal.length}/${oog.length}`,
    oogFinalWilson95: wilson95(oogFinal.length, oog.length),
    oogStepSelectFinalWilson95: wilson95(
      byFamily.step_select.finalFalseAccepted, byFamily.step_select.total,
    ),
    oogByFamily: byFamily,
    oogFinalFalseAcceptedSeeds: oogFinal.map((r) => namedSeed(r, v)),
    oogStage1FalseAcceptedSeeds: oogStage1.map((r) => namedSeed(r, v)),
    probeVetoedSeeds: vetoedSingle.map((r) => namedSeed(r, v)),
    probeVetoedContinual: vetoedContinual,
    shuffledStage1Acceptance: `${shuffledStage1Accepts}/80`,
    shuffledFinalAcceptance: `${shuffledFinalAccepts}/80`,
    shuffledFinalAccepts,
    inGrammarStage1Acceptance: `${inGrammar.filter((r) => r.arms.native[v].signatureGradedAccept).length}/${inGrammar.length}`,
    inGrammarFinalAcceptance: `${inGrammar.filter((r) => r.arms.native[v].finalAccept).length}/${inGrammar.length}`,
    inGrammarFinalAccepts: inGrammar.filter((r) => r.arms.native[v].finalAccept).length,
    inGrammarExactFalseAbstention: `${inGrammar.filter((r) => r.arms.native[v].abstain).length}/${inGrammar.length}`,
    noisy: {
      finalAccepted: `${noisyFinalAccepted.length}/${noisy.length}`,
      finalAccepts: noisyFinalAccepted.length,
      stage1Accepted: `${noisy.filter((r) => r.arms.native[v].signatureGradedAccept).length}/${noisy.length}`,
      programMarginAccepted: `${noisy.filter((r) => r.arms.native[v].gradedAccept).length}/${noisy.length}`,
      exactRuleAccepted: `${noisy.filter((r) => !r.arms.native[v].abstain).length}/${noisy.length}`,
      aggregateOverFinalAcceptedSeeds: {
        seeds: noisyFinalAccepted.map((r) => r.seed),
        finalMae: meanOf(noisyFinalAccepted, (r) => r.arms.native[v].heldoutMae),
        finalExactAccuracy: meanOf(noisyFinalAccepted, (r) => r.arms.native[v].accuracy),
        retrievalMae: meanOf(noisyFinalAccepted, (r) => r.arms.retrieval_only.meanAbsError),
        emptyMae: meanOf(noisyFinalAccepted, (r) => r.arms.empty.meanAbsError),
        baselineMae: meanOf(noisyFinalAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
      },
    },
    continual: {
      stage1AcceptanceA: `${continual.filter((r) => r.arms.native[v].programA.signatureGradedAccept).length}/${continual.length}`,
      stage1AcceptanceB: `${continual.filter((r) => r.arms.native[v].programB.signatureGradedAccept).length}/${continual.length}`,
      finalAcceptanceA: `${continual.filter((r) => r.arms.native[v].programA.finalAccept).length}/${continual.length}`,
      finalAcceptanceB: `${continual.filter((r) => r.arms.native[v].programB.finalAccept).length}/${continual.length}`,
      programMarginAcceptanceA: `${continual.filter((r) => r.arms.native[v].programA.gradedAccept).length}/${continual.length}`,
      programMarginAcceptanceB: `${continual.filter((r) => r.arms.native[v].programB.gradedAccept).length}/${continual.length}`,
      forgetting: continual.map((r) => r.arms.native[v].forgetting),
      aAfterIdenticalCount: continual.filter((r) => r.arms.native[v].aAfterIdenticalToBefore).length,
      retentionIdenticalCount: v === 'R' ? null
        : continual.filter((r) => r.arms.retention[v].identical).length,
    },
    probeCost: {
      oogNative: probeCostOf(oog, (r) => r.arms.native[v]),
      inGrammarNative: probeCostOf(inGrammar, (r) => r.arms.native[v]),
      noisyNative: probeCostOf(noisy, (r) => r.arms.native[v]),
      continualA: probeCostOf(continual, (r) => r.arms.native[v].programA),
      continualB: probeCostOf(continual, (r) => r.arms.native[v].programB),
      shuffledSingleTask: probeCostOf([...oog, ...inGrammar, ...noisy], (r) => r.arms.shuffled[v]),
      shuffledContinualB: probeCostOf(continual, (r) => r.arms.shuffled[v].programB),
    },
    calibration: {
      oog: oog.map((r) => ({ seed: r.seed, family: r.truth.family, ...r.calibration[v] })),
      noisy: noisy.map((r) => ({ seed: r.seed, family: r.truth.family, ...r.calibration[v] })),
    },
  };
}

const perVariant = Object.fromEntries(VARIANTS.map((v) => [v, variantAggregate(v)]));
const invariantCounts = Object.fromEntries(VARIANTS.map((v) => [v,
  comparedSearches.filter((r) => r.variantInvariantsPassed[v]).length]));

function variantAcceptance(v) {
  const agg = perVariant[v];
  const maeAgg = agg.noisy.aggregateOverFinalAcceptedSeeds;
  const checks = {
    item1_gates80of80: allGates,
    item2_invariants176of176: comparedSearches.length === 176 && invariantCounts[v] === 176,
    item3_oogFinalFalseAcceptanceLe5of40: agg.oogFinalWilson95.count <= 5,
    item3_oogStepSelectFinalLe2of16: agg.oogByFamily.step_select.finalFalseAccepted <= 2,
    item3_oogOtherFamiliesFinalLe1of8: ['cubic_cross', 'abs_diff', 'mod5_linear']
      .every((fam) => agg.oogByFamily[fam].finalFalseAccepted <= 1),
    item3_shuffledFinalAcceptance0of80: agg.shuffledFinalAccepts === 0,
    item3_inGrammarFinalAcceptance8of8: agg.inGrammarFinalAccepts === 8,
    item3_inGrammarExactFalseAbstention0of8: inGrammar.every((r) => !r.arms.native[v].abstain),
    item4_noisyFinalAcceptanceGe14of16: agg.noisy.finalAccepts >= 14,
    item4_noisyFinalMaeBelowControls: maeAgg.finalMae !== null
      && maeAgg.finalMae < maeAgg.retrievalMae
      && maeAgg.finalMae < maeAgg.emptyMae
      && maeAgg.finalMae < maeAgg.baselineMae,
    item5_continualReportedPerVariant: continual.length === 16 && continual.every((r) => {
      const arm = r.arms.native[v];
      return typeof arm.programA.signatureGradedAccept === 'boolean'
        && typeof arm.programB.signatureGradedAccept === 'boolean'
        && typeof arm.programA.finalAccept === 'boolean'
        && typeof arm.programB.finalAccept === 'boolean'
        && typeof arm.forgetting === 'number'
        && typeof arm.aAfterIdenticalToBefore === 'boolean'
        && typeof r.arms.retention[v].identical === 'boolean';
    }),
    item6_rateEstimationReported: agg.oogFinalWilson95.total === 40
      && agg.oogStepSelectFinalWilson95.total === 16
      && gateAggregate.gateUnits === 80 && gateAggregate.totalDraws === 320,
  };
  const passed = Object.values(checks).every(Boolean);
  const scope = v === 'N'
    ? 'oracle noise delta in {-1,0,+1} at {0.15,0.70,0.15} per query, pool [-10,10]^2'
    : 'clean oracle, pool [-6,6]^2';
  return {
    checks,
    failingChecks: Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k),
    figures: {
      gatesPassed: `${gatesPassed}/80`,
      invariantsPassed: `${invariantCounts[v]}/${comparedSearches.length}`,
      oogFinalFalseAcceptance: agg.oogFinalFalseAcceptance,
      oogFinalWilson95: agg.oogFinalWilson95,
      oogStepSelectFinalWilson95: agg.oogStepSelectFinalWilson95,
      oogByFamilyFinalFalseAccepted: Object.fromEntries(Object.entries(agg.oogByFamily)
        .map(([fam, f]) => [fam, `${f.finalFalseAccepted}/${f.total}`])),
      shuffledFinalAcceptance: agg.shuffledFinalAcceptance,
      inGrammarFinalAcceptance: agg.inGrammarFinalAcceptance,
      noisyFinalAcceptance: agg.noisy.finalAccepted,
      noisyAggregateOverFinalAcceptedSeeds: maeAgg,
      continual: agg.continual,
      gate: gateAggregate,
    },
    passed,
    label: passed
      ? `PARTIALLY VERIFIED (scoped strictly to variant ${v}: ${scope}, frozen stage-1 rule meanAbsError <= 0.5 and signatureMargin >= 1, budget 8, tolerance 0.5, these families/seeds/counts, grammar size 45,969, 36 examples, shadow only, gate statistic per-unit mean shuffled force-fit over K = 4 permutations <= 0.25 with pooled mean <= 0.25 and primary single-draw descriptive only; general native learning NOT VERIFIED, no native-learning upgrade)`
      : `NOT VERIFIED as scoped for variant ${v} (${scope}); failing checks named in failingChecks, negative preserved; v1, item13, and other prior labels unchanged; general native learning NOT VERIFIED`,
  };
}

const acceptance = { N: variantAcceptance('N'), S: variantAcceptance('S') };

const result = {
  experiment: 'active-discrimination-falsifiers-replication-v2-noisy-oracle-and-square-pool',
  prereg: 'docs/ACTIVE_FALSIFIERS_V2_PREREG.md',
  preregSha256: '4f8909eee7df09b157afafc0bb713d3d9b9a641a568db48d128260d786c883df',
  preregBytes: 15311,
  preregCommit: 'ae93a14',
  seeds: {
    oog: OOG_SEEDS, inGrammar: IN_GRAMMAR_SEEDS,
    noisy: NOISY_SEEDS, continual: CONTINUAL_SEEDS,
  },
  taskCodes: { oog: 11, inGrammar: 12, noisy: 13, continualA: 14, continualB: 15, shuffledAdd: 100 },
  counts: {
    gateUnits: 80, comparedSearches: 176,
    shuffledFinalDenominator: 80, continualSequences: 16,
  },
  gateStatistic: {
    permutationsPerUnit: 4,
    bound: 0.25,
    statistic: 'per-unit mean shuffled force-fit accuracy over K = 4 permutations (generator primary shuffle + 3 extra) <= 0.25; pooled mean over 80 units <= 0.25; all 4 permutations exact-rule abstain',
    extraPermutations: 'Fisher-Yates permutations of acquisition y-values, mulberry32 seeded (seed XOR 0x51ab3c9d XOR (taskCode * 256) XOR k) >>> 0 for k = 1, 2, 3, taskCode without shuffled +100 (oog 11, in-grammar 12, noisy 13, continual B 15); stage-1 signature-graded search only, no probes, no oracle queries; evaluations counted as gate cost separately, never folded into arm evaluations; permutation identity (y multiset preserved, inputs unchanged) checked per draw',
    primarySingleDraw: 'reported descriptively per unit with exceedance count /80 and maximum over 320 draws; does not gate, by the v2 pre-registration',
  },
  stage1Rule: { meanAbsErrorMax: 0.5, marginMin: 1, marginOver: 'distinct probe-grid prediction signatures' },
  probeRule: {
    budget: 8, rivalCount: 4, minChebyshev: 3,
    disagreement: 'sum over rivals of |accepted - rival|',
    consistency: 'probeMeanAbsError <= 0.5 over queried probes',
    oracleQueriesAreAcquisitionCost: true, neverHeldOut: true,
  },
  variants: {
    N: {
      oracle: 'noisy: clean truth + delta, delta in {-1,0,+1} at {0.15,0.70,0.15} per query in selection order; mechanism sees only the noisy answer; held-out scoring clean',
      poolBound: 10,
      noiseStream: 'mulberry32 seeded per search as (seed XOR 0x9e3779b9 XOR taskCode) >>> 0; per query draw r: delta -1 if r < 0.15, +1 if r >= 0.85, else 0',
    },
    S: { oracle: 'clean truth function', poolBound: 6, pool: 'integer (x,z) in [-6,6]^2 minus acquisition and excluded held-out inputs; pool exhaustion (<8 selectable) means finalAccept false' },
    R: { oracle: 'clean truth function', poolBound: 10, note: 'reference arm, descriptive only, no threshold and no label decision; invoked with no options argument (mechanism default)' },
  },
  noiseModel: { deltaProbabilities: { '-1': 0.15, 0: 0.7, 1: 0.15 }, heldoutClean: true },
  communicationBytes: 0,
  oog, inGrammar, noisy, continual, comparedSearches,
  aggregate: {
    gatesPassed: `${gatesPassed}/80`,
    gate: gateAggregate,
    gateFailingSeeds: allRows.filter((r) => !r.gate.passed)
      .map((r) => ({ seed: r.seed, subset: r.kind })),
    comparedSearches: comparedSearches.length,
    signatureEqualsExhaustive: comparedSearches.filter((r) => r.signatureEqualsExhaustive).length,
    stage1IdenticalAcrossVariants: comparedSearches.filter((r) => r.stage1IdenticalAcrossVariants).length,
    invariantsPassedAllVariants: comparedSearches.filter((r) => r.invariantsPassed).length,
    invariantsPassedByVariant: invariantCounts,
    signatureProbeEvaluationsTotal: comparedSearches.reduce(
      (sum, r) => sum + r.signature.signatureProbeEvaluations, 0,
    ),
    oogStage1FalseAcceptance: `${oog.filter((r) => r.arms.native.N.signatureGradedAccept).length}/${oog.length}`,
    oogProgramMarginFalseAcceptance: `${oog.filter((r) => r.arms.native.N.gradedAccept).length}/${oog.length}`,
    oogExactFalseAcceptance: `${oog.filter((r) => !r.arms.native.N.abstain).length}/${oog.length}`,
    inGrammarProgramMarginAcceptance: `${inGrammar.filter((r) => r.arms.native.N.gradedAccept).length}/${inGrammar.length}`,
    controlsMeanAccuracy: {
      oog: {
        retrievalOnly: meanOf(oog, (r) => r.arms.retrieval_only.accuracy),
        empty: meanOf(oog, (r) => r.arms.empty.accuracy),
        baseline: meanOf(oog, (r) => r.arms.non_learning_baseline.accuracy),
      },
      inGrammar: {
        retrievalOnly: meanOf(inGrammar, (r) => r.arms.retrieval_only.accuracy),
        empty: meanOf(inGrammar, (r) => r.arms.empty.accuracy),
        baseline: meanOf(inGrammar, (r) => r.arms.non_learning_baseline.accuracy),
      },
      noisy: {
        retrievalOnly: meanOf(noisy, (r) => r.arms.retrieval_only.accuracy),
        empty: meanOf(noisy, (r) => r.arms.empty.accuracy),
        baseline: meanOf(noisy, (r) => r.arms.non_learning_baseline.accuracy),
      },
    },
    perVariant,
  },
  // Four capabilities and infrastructure vs cognitive progress are
  // reported separately; no label is upgraded by this runner
  // beyond the per-variant scoped acceptance labels below.
  capabilityReport: {
    persistentStorage: {
      evidence: 'durable save + fresh child-process reload of both variant final reports (per-variant keys), fields/predictions identical',
      retentionIdenticalSingleTask: Object.fromEntries(['N', 'S'].map((v) => [v,
        `${[...oog, ...inGrammar, ...noisy].filter((r) => r.arms.retention[v].identical).length}/64`])),
      retentionIdenticalContinual: Object.fromEntries(['N', 'S'].map((v) => [v,
        `${continual.filter((r) => r.arms.retention[v].identical).length}/16`])),
      labelChangeFromThisCycle: 'none claimed',
    },
    retrieval: {
      evidence: 'retrieval-only control (nearest neighbour, never abstains; pooled on continual) in every subset arm set',
      meanAccuracy: {
        oog: meanOf(oog, (r) => r.arms.retrieval_only.accuracy),
        inGrammar: meanOf(inGrammar, (r) => r.arms.retrieval_only.accuracy),
        noisy: meanOf(noisy, (r) => r.arms.retrieval_only.accuracy),
      },
      labelChangeFromThisCycle: 'none claimed',
    },
    acquisition: {
      evidence: 'oracle queries counted as acquisition cost per variant per subset (aggregate.perVariant.*.probeCost), never held-out, never folded into evaluations; extra gate-permutation evaluations counted as gate cost separately (aggregate.gate.gateEvaluationsBySubset / gateEvaluationsTotal), never folded into arm evaluations',
      gateEvaluationsTotal: gateAggregate.gateEvaluationsTotal,
      totalOracleQueriesNativeAndShuffled: Object.fromEntries(VARIANTS.map((v) => {
        const c = perVariant[v].probeCost;
        return [v, c.oogNative.totalOracleQueries + c.inGrammarNative.totalOracleQueries
          + c.noisyNative.totalOracleQueries + c.continualA.totalOracleQueries
          + c.continualB.totalOracleQueries + c.shuffledSingleTask.totalOracleQueries
          + c.shuffledContinualB.totalOracleQueries];
      })),
      labelChangeFromThisCycle: 'none claimed',
    },
    nativeLearning: {
      evidence: 'per-variant scoped acceptance below; stage-1/program-margin/exact/force-fit and shuffled/empty/baseline/retrieval controls alongside; gate statistic per-unit mean over K = 4 permutations with primary single-draw descriptive only; llm_assisted NOT RUN, never simulated',
      variantLabels: { N: acceptance.N.label, S: acceptance.S.label },
      generalNativeLearning: 'NOT VERIFIED',
    },
    infrastructureVsCognitive: {
      infrastructure: 'persistent storage, retrieval control, acquisition (probe) cost accounting — reported above, separately from cognitive figures',
      cognitive: 'stage-1 and per-variant final acceptance/false-acceptance, vetoes, shuffled controls, continual forgetting — aggregate.perVariant and acceptance',
    },
  },
  acceptance,
};
console.log(JSON.stringify(result.aggregate));
console.log(JSON.stringify(result.acceptance));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_active_falsifiers_v2.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!allGates) process.exit(1);
