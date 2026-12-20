// Square-pool discrimination repair v3 runner
// (docs/SQUARE_POOL_REPAIR_V3_PREREG.md, frozen before this code;
// prereg sha256 1875fe0229070a788113ffd0134b3c6f81d387f00aec0efd
// 83f1606e7158d64e, 17295 bytes; landed alone as 34380f3).
// Adapted minimally from the v2 runner
// (experiments/substrate/run_active_falsifiers_v2.mjs): same
// generators, frozen stage 1 (signature-graded, meanAbsError
// <= 0.5 AND signatureMargin >= 1), gate K = 4 statistic, six
// controls, retention, cost accounting, gate-first printing,
// raw JSON. V3 changes only per prereg: fresh seeds (OOG
// 20262501-20262540, in-grammar 20262551-20262558, noisy
// 20262571-20262586, continual 20262591-20262606) and paired
// variants on identical datasets: S3 (judged; clean oracle,
// poolBound 6, probeSelection 'octant-adaptive' -- round-1 one
// probe per octant, same-octant follow-up of up to 8 more
// counted probes iff a round-1 probe error > 0, max 16
// queries, finalAccept iff stage-1 accept AND probes in
// {8,16} AND probeMeanAbsError <= 0.5; the adaptive mean is a
// regional falsification statistic, not an unbiased global
// error estimate), S_old (descriptive; v2 S exactly, clean
// oracle, poolBound 6, default summed selection, budget 8),
// N (descriptive reference, not re-judged; noisy oracle
// exactly as v2 incl. taskCodes/noise stream, pool
// [-10,10]^2, budget 8), R (descriptive; clean oracle,
// mechanism default options, budget 8). Acceptance bounds are
// judged for S3 only; S_old/N/R figures are reported
// descriptively with the same aggregates and no threshold.
// Gate figures print before arm aggregates. Raw results,
// including failures and the NOT RUN llm_assisted arm, are
// written to results_square_pool_repair_v3.json. Each
// variant's final report is an arm of record; stage-1
// signature-only, program-margin, exact-rule, and force-fit
// outcomes are reported alongside on identical seeds.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_square_pool_repair_v3.mjs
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
const VARIANTS = ['S3', 'S_old', 'N', 'R'];
const POOL_BOUND = { S3: 6, S_old: 6, N: 10, R: 10 };
const QUERY_BUDGET = { S3: 16, S_old: 8, N: 8, R: 8 };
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
    probeSelection: result.probeSelection,
    probeRound1Count: result.probeRound1Count,
    probeFollowupTriggered: result.probeFollowupTriggered,
    probeFollowupCount: result.probeFollowupCount,
    probeFillCount: result.probeFillCount,
    round1ProbeMeanAbsError: result.round1ProbeMeanAbsError === null
      ? null : Number(result.round1ProbeMeanAbsError.toFixed(4)),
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

const octantOf = (p) => `${p.x >= 0 ? 1 : 0}${p.z >= 0 ? 1 : 0}${p.x >= p.z ? 1 : 0}`;

const comparedSearches = [];

// One compared search: exhaustive + standalone signature stage 1 +
// active variants S3/S_old/N/R on identical examples. taskCode is the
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
    // S3 (judged): clean oracle, pool [-6,6]^2, octant-adaptive.
    S3: timed(() => ({
      result: induceProgramActiveDiscrimination(
        examples, cleanOracle, excludedInputs,
        { poolBound: POOL_BOUND.S3, probeSelection: 'octant-adaptive' }),
    })),
    // S_old (descriptive): v2 S exactly, default summed selection.
    S_old: timed(() => ({
      result: induceProgramActiveDiscrimination(
        examples, cleanOracle, excludedInputs, { poolBound: POOL_BOUND.S_old }),
    })),
    // N (descriptive): noisy oracle exactly as v2.
    N: timed(() => ({
      result: induceProgramActiveDiscrimination(
        examples, noisyOracle, excludedInputs, { poolBound: POOL_BOUND.N }),
    })),
    // Reference R: no options argument, mechanism default poolBound 10.
    R: timed(() => ({
      result: induceProgramActiveDiscrimination(examples, cleanOracle, excludedInputs),
    })),
  };
  const fields = {
    S3: activeFields(runs.S3.result),
    S_old: activeFields(runs.S_old.result),
    N: activeFields(runs.N.result, { probeRecords, noiseStreamSeed, taskCode }),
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
      oracleQueriesWithinBudgetAndEqualsProbes: act.oracleQueries <= QUERY_BUDGET[v]
        && act.oracleQueries === act.probes.length,
      rivalsLe4: act.rivals.length <= 4,
      rivalSignaturesDistinct: new Set(rivalSignatures).size === rivalSignatures.length
        && !rivalSignatures.includes(gridSignature(act.program)),
      accountingIdentity: act.activeEvaluations === act.evaluations
        + act.rivalSearchEvaluations + act.rivalSignatureEvaluations
        + act.probeSelectionEvaluations,
      probeDisjoint: act.probes.every((pr) => !blockedKeys.has(`${pr.x},${pr.z}`)),
      finalAcceptRule: act.finalAccept === (act.signatureGradedAccept
        && (v === 'S3' ? [8, 16].includes(act.probes.length) : act.probes.length === 8)
        && act.probeMeanAbsError !== null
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
    if (v === 'S3' || v === 'S_old') {
      checks.probesInSquare = act.probes.every(
        (pr) => pr.x >= -6 && pr.x <= 6 && pr.z >= -6 && pr.z <= 6,
      );
      checks.poolSizeReported = typeof act.probePoolSize === 'number';
    }
    if (v === 'S3') {
      // Prereg invariants: probes in {8,16} on stage-1
      // acceptance (0 spend otherwise), round 2 iff a round-1
      // probe error > 0, round-1 octants distinct unless a
      // recorded fill, round-2 points in erroneous octant(s)
      // unless a recorded fill, queries <= 16. Fill accounting
      // is exact: each round-1 fill duplicates an octant and
      // each round-2 fill lies outside the erroneous octants,
      // so duplicates + outside === probeFillCount.
      const round1 = act.probes.slice(0, act.probeRound1Count);
      const round2 = act.probes.slice(act.probeRound1Count);
      const erroneousOctants = new Set(
        round1.filter((pr) => pr.absError > 0).map((pr) => octantOf(pr)),
      );
      const round1Duplicates = round1.length
        - new Set(round1.map((pr) => octantOf(pr))).size;
      const round2Outside = round2.filter(
        (pr) => !erroneousOctants.has(octantOf(pr)),
      ).length;
      checks.s3ProbeSelectionOctantAdaptive = act.probeSelection === 'octant-adaptive';
      checks.s3ProbesIn8Or16 = act.signatureGradedAccept
        ? [8, 16].includes(act.probes.length)
        : act.probes.length === 0;
      checks.s3RoundCountsExact = act.probeRound1Count
          + act.probeFollowupCount === act.probes.length
        && (act.signatureGradedAccept
          ? act.probeRound1Count === 8
            && act.probeFollowupCount === (act.probeFollowupTriggered ? 8 : 0)
          : act.probeRound1Count === 0 && act.probeFollowupCount === 0);
      checks.s3Round2IffRound1Error = act.probeFollowupTriggered
        === round1.some((pr) => pr.absError > 0);
      checks.s3Round1OctantDistinctUnlessFill = round1Duplicates === 0
        || act.probeFillCount > 0;
      checks.s3Round2InErroneousOctantsUnlessFill = round2Outside === 0
        || act.probeFillCount > 0;
      checks.s3FillAccountingExact = round1Duplicates + round2Outside
        === act.probeFillCount;
      checks.s3QueriesLe16 = act.oracleQueries <= 16;
      checks.s3Round1ProbeMeanAbsErrorExact = round1.length
        ? act.round1ProbeMeanAbsError !== null
          && Math.abs(act.round1ProbeMeanAbsError
            - round1.reduce((s, pr) => s + pr.absError, 0) / round1.length) < 1e-9
        : act.round1ProbeMeanAbsError === null;
      checks.s3ProbeMeanAbsErrorExact = act.probes.length
        ? act.probeMeanAbsError !== null
          && Math.abs(act.probeMeanAbsError
            - act.probes.reduce((s, pr) => s + pr.absError, 0) / act.probes.length) < 1e-9
        : act.probeMeanAbsError === null;
    } else {
      checks.defaultSelectionFields = act.probeSelection === 'summed'
        && act.probeFollowupTriggered === false
        && act.probeFollowupCount === 0
        && act.probeFillCount === 0
        && act.probeRound1Count === act.probes.length;
    }
    variants[v] = {
      checks,
      poolExhausted: act.signatureGradedAccept
        && act.probes.length < (v === 'S3' && act.probeFollowupTriggered ? 16 : 8),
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
      S3: runs.S3.wallMs, S_old: runs.S_old.wallMs, N: runs.N.wallMs, R: runs.R.wallMs,
    },
  };
  comparedSearches.push(record);
  return { exh, gra, runs, fields, record };
}

function storeExperience(store, seed, label, acquisition) {
  for (const [i, ex] of acquisition.entries()) {
    store.acquire({
      id: `exp-${seed}-${label}-${i}`, key: `experience:${seed}:${label}:${i}`,
      kind: 'schema', tags: ['square-pool-repair-v3', label], outcome: 'observed', payload: ex,
    });
  }
}

function storeGraded(store, key, fields, sourceRef) {
  store.put({
    key,
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', 'square-pool-repair-v3-report', fields.program.family],
    payload: { program: fields.program, active: fields },
    provenance: { source: 'experience', sourceRef, createdBy: 'substrate-learning-square-pool-repair-v3' },
    evidenceStatus: 'candidate',
  });
}

function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-square-pool-repair-v3-'));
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
  const keyOf = (v) => `schema:square-pool-repair-v3-program-${v}`;
  const oracle = makeOracle(truth);
  const excludedInputs = heldout.map((c) => ({ x: c.x, z: c.z }));

  const native = searchVariants(`${kind}-${seed}-native`, acquisition, oracle, excludedInputs, seed, taskCode);
  const shuffled = searchVariants(
    `${kind}-${seed}-shuffled`, shuffledAcquisition, oracle, excludedInputs, seed, taskCode + 100,
  );
  const gra = native.gra;

  const store = new SubstrateStore();
  storeExperience(store, seed, 'square-pool-repair-v3', acquisition);
  for (const v of VARIANTS) {
    storeGraded(store, keyOf(v), native.fields[v], `acquisition-seed-${seed}-square-pool-repair-v3-${v}`);
  }
  const retention = runRetention(store, VARIANTS.map((v) => ({ key: keyOf(v), cases: heldout })));
  const retentionByVariant = {};
  VARIANTS.forEach((v, i) => {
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
      bytesStoredSharedStoreAllVariants: store.stats().serializedBytes,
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
    retentionIdenticalByVariant: Object.fromEntries(VARIANTS.map((v) => [v, retentionByVariant[v].identical])),
    retentionIdentical: VARIANTS.every((v) => retentionByVariant[v].identical),
    probeDisjointByVariant,
    probeDisjoint: VARIANTS.every((v) => probeDisjointByVariant[v]),
    s3ProbesInSquare: native.record.variants.S3.checks.probesInSquare
      && shuffled.record.variants.S3.checks.probesInSquare,
    sOldProbesInSquare: native.record.variants.S_old.checks.probesInSquare
      && shuffled.record.variants.S_old.checks.probesInSquare,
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
    && gate.probeDisjoint && gate.s3ProbesInSquare && gate.sOldProbesInSquare && gate.nDeltasValid;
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
      round1ProbeMeanAbsError: native.fields[v].round1ProbeMeanAbsError,
      probeFollowupTriggered: native.fields[v].probeFollowupTriggered,
      oracleQueries: native.fields[v].oracleQueries,
      heldoutMaeForceFit: arms.force_fit.meanAbsError,
    }])),
    gate, arms,
  };
}

function runContinual(set) {
  const { seed, taskA, taskB } = set;
  const keyOf = (task, v) => `schema:square-pool-repair-v3-continual-${task}-${v}`;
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
  storeExperience(store, seed, 'square-pool-repair-v3-a', taskA.acquisition);
  for (const v of VARIANTS) {
    storeGraded(store, keyOf('a', v), searchA.fields[v], `acquisition-seed-${seed}-square-pool-repair-v3-a-${v}`);
  }
  const aBefore = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchA.fields[v], taskA.heldout)]));
  storeExperience(store, seed, 'square-pool-repair-v3-b', taskB.acquisition);
  for (const v of VARIANTS) {
    storeGraded(store, keyOf('b', v), searchB.fields[v], `acquisition-seed-${seed}-square-pool-repair-v3-b-${v}`);
  }
  const aAfter = Object.fromEntries(VARIANTS.map((v) => [v, finalPredictions(searchA.fields[v], taskA.heldout)]));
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
      gradedA: ra.graded, gradedB: rb.graded,
      identical: JSON.stringify(ra.predictions) === JSON.stringify(aAfter[v])
        && JSON.stringify(rb.predictions) === JSON.stringify(bAfter[v])
        && JSON.stringify(ra.graded) === JSON.stringify(searchA.fields[v])
        && JSON.stringify(rb.graded) === JSON.stringify(searchB.fields[v]),
    };
  });

  const shuffledStore = new SubstrateStore();
  storeExperience(shuffledStore, seed, 'square-pool-repair-v3-shuffled-a', taskA.acquisition);
  for (const v of VARIANTS) {
    storeGraded(shuffledStore, keyOf('a', v), searchA.fields[v], `acquisition-seed-${seed}-square-pool-repair-v3-a-${v}`);
  }
  storeExperience(shuffledStore, seed, 'square-pool-repair-v3-shuffled-b', taskB.shuffledAcquisition);
  for (const v of VARIANTS) {
    storeGraded(shuffledStore, keyOf('b', v), searchShuffledB.fields[v],
      `acquisition-seed-${seed}-square-pool-repair-v3-b-shuffled-${v}`);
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
    storeGraded(slotStore, 'schema:square-pool-repair-v3-current', searchA.fields[v], `acquisition-seed-${seed}-square-pool-repair-v3-a-${v}`);
    storeGraded(slotStore, 'schema:square-pool-repair-v3-current', searchB.fields[v], `acquisition-seed-${seed}-square-pool-repair-v3-b-${v}`);
    const entry = slotStore.getByKey('schema:square-pool-repair-v3-current');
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
      bytesStoredSharedStoreAllVariants: store.stats().serializedBytes,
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
        bytesStoredSharedStoreAllVariants: shuffledStore.stats().serializedBytes,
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
    retentionIdenticalByVariant: Object.fromEntries(VARIANTS.map((v) => [v, retentionByVariant[v].identical])),
    retentionIdentical: VARIANTS.every((v) => retentionByVariant[v].identical),
    shuffledSequenceLeavesAIdenticalByVariant: Object.fromEntries(
      VARIANTS.map((v) => [v, arms.shuffled[v].aIdenticalToNativeBefore]),
    ),
    shuffledSequenceLeavesAIdentical: VARIANTS.every(
      (v) => arms.shuffled[v].aIdenticalToNativeBefore,
    ),
    probeDisjointByVariant,
    probeDisjoint: VARIANTS.every((v) => probeDisjointByVariant[v]),
    s3ProbesInSquare: [searchA, searchB, searchShuffledB].every(
      (s) => s.record.variants.S3.checks.probesInSquare,
    ),
    sOldProbesInSquare: [searchA, searchB, searchShuffledB].every(
      (s) => s.record.variants.S_old.checks.probesInSquare,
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
    && gate.probeDisjoint && gate.s3ProbesInSquare && gate.sOldProbesInSquare && gate.nDeltasValid;
  return {
    seed, kind: 'continual', truthA: taskA.truth, truthB: taskB.truth,
    selectedFamilyMatchesTruthA: searchA.gra.program.family === taskA.truth.family,
    selectedFamilyMatchesTruthB: searchB.gra.program.family === taskB.truth.family,
    gate, arms,
  };
}

const OOG_SEEDS = Array.from({ length: 40 }, (_, i) => 20262501 + i);
const IN_GRAMMAR_SEEDS = Array.from({ length: 8 }, (_, i) => 20262551 + i);
const NOISY_SEEDS = Array.from({ length: 16 }, (_, i) => 20262571 + i);
const CONTINUAL_SEEDS = Array.from({ length: 16 }, (_, i) => 20262591 + i);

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
  note: 'Gate statistic (v3 pre-registration, carried unchanged from v2): per-unit mean shuffled force-fit accuracy over K = 4 permutations (generator primary shuffle + 3 extra) <= 0.25 and pooled mean over 80 units <= 0.25; all 4 permutations exact-rule abstain. Primary single-draw shuffled force-fit per unit, its exceedance count /80, and the maximum over 320 draws are reported descriptively; they do not gate, by the v3 pre-registration carrying the v2 statistic unchanged. Extra-permutation evaluations are gate cost, reported per subset and in total, never folded into arm evaluations.',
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
    round1ProbeMeanAbsError: arm.round1ProbeMeanAbsError,
    probeSelection: arm.probeSelection,
    probeRound1Count: arm.probeRound1Count,
    probeFollowupTriggered: arm.probeFollowupTriggered,
    probeFollowupCount: arm.probeFollowupCount,
    probeFillCount: arm.probeFillCount,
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
    totalRound1Queries: sum((a) => a.probeRound1Count),
    totalFollowupQueries: sum((a) => a.probeFollowupCount),
    followupTriggerCount: spent.filter((r) => pick(r).probeFollowupTriggered).length,
    followupTriggerRatePerSpendingSearch: spent.length
      ? Number((spent.filter((r) => pick(r).probeFollowupTriggered).length / spent.length).toFixed(4)) : null,
    meanRound1ProbeMeanAbsError: spent.length
      ? Number((sum((a) => a.round1ProbeMeanAbsError ?? 0) / spent.length).toFixed(4)) : null,
    meanProbeMeanAbsError: spent.length
      ? Number((sum((a) => a.probeMeanAbsError ?? 0) / spent.length).toFixed(4)) : null,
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
          round1ProbeMeanAbsError: prog.round1ProbeMeanAbsError,
          probeFollowupTriggered: prog.probeFollowupTriggered,
          probeFillCount: prog.probeFillCount,
          oracleQueries: prog.oracleQueries, probePoolSize: prog.probePoolSize,
          ...(v === 'N' ? { probeRecords: prog.probeRecords, deltas: prog.probeRecords.map((p) => p.delta) } : {}),
        });
      }
    }
  }
  const triggeredSingle = [...oog, ...inGrammar, ...noisy]
    .filter((r) => r.arms.native[v].probeFollowupTriggered);
  const triggeredContinual = [];
  for (const r of continual) {
    for (const [task, prog] of [['A', r.arms.native[v].programA], ['B', r.arms.native[v].programB]]) {
      if (prog.probeFollowupTriggered) {
        triggeredContinual.push({
          seed: r.seed, subset: 'continual', task, variant: v,
          family: (task === 'A' ? r.truthA : r.truthB).family,
          trainMeanAbsError: prog.meanAbsError, programMargin: prog.margin,
          signatureMargin: prog.signatureMargin,
          round1ProbeMeanAbsError: prog.round1ProbeMeanAbsError,
          probeMeanAbsError: prog.probeMeanAbsError,
          probeFillCount: prog.probeFillCount,
          finalAccept: prog.finalAccept,
          oracleQueries: prog.oracleQueries, probePoolSize: prog.probePoolSize,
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
    followupTriggeredSeeds: triggeredSingle.map((r) => namedSeed(r, v)),
    followupTriggeredContinual: triggeredContinual,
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
      followupTriggerCount: noisy.filter((r) => r.arms.native[v].probeFollowupTriggered).length,
      followupTriggeredSeeds: noisy.filter((r) => r.arms.native[v].probeFollowupTriggered).map((r) => r.seed),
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
      retentionIdenticalCount: continual.filter((r) => r.arms.retention[v].identical).length,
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

// Acceptance is judged for S3 only, bounds no looser in rate
// than v2 (prereg acceptance items 1-6). S_old, N, and R are
// descriptive paired references: same figures in
// aggregate.perVariant, no threshold, no label decision, and
// the v2 scoped label for N is unchanged.
function s3Acceptance() {
  const v = 'S3';
  const agg = perVariant[v];
  const maeAgg = agg.noisy.aggregateOverFinalAcceptedSeeds;
  const checks = {
    item1_gates80of80: allGates,
    item2_invariants176of176: comparedSearches.length === 176
      && invariantCounts[v] === 176
      && comparedSearches.filter((r) => r.invariantsPassed).length === 176,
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
    item5_continualReportedPerVariant: continual.length === 16 && VARIANTS.every((w) => continual.every((r) => {
      const arm = r.arms.native[w];
      return typeof arm.programA.signatureGradedAccept === 'boolean'
        && typeof arm.programB.signatureGradedAccept === 'boolean'
        && typeof arm.programA.finalAccept === 'boolean'
        && typeof arm.programB.finalAccept === 'boolean'
        && typeof arm.forgetting === 'number'
        && typeof arm.aAfterIdenticalToBefore === 'boolean'
        && typeof r.arms.retention[w].identical === 'boolean';
    })),
    item6_rateEstimationReported: agg.oogFinalWilson95.total === 40
      && agg.oogStepSelectFinalWilson95.total === 16
      && gateAggregate.gateUnits === 80 && gateAggregate.totalDraws === 320
      && Object.values(agg.probeCost).every(
        (c) => typeof c.followupTriggerCount === 'number'
          && typeof c.totalOracleQueries === 'number',
      ),
  };
  const passed = Object.values(checks).every(Boolean);
  return {
    checks,
    failingChecks: Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k),
    figures: {
      gatesPassed: `${gatesPassed}/80`,
      invariantsPassed: `${invariantCounts[v]}/${comparedSearches.length}`,
      invariantsPassedAllVariants: `${comparedSearches.filter((r) => r.invariantsPassed).length}/${comparedSearches.length}`,
      oogFinalFalseAcceptance: agg.oogFinalFalseAcceptance,
      oogFinalWilson95: agg.oogFinalWilson95,
      oogStepSelectFinalWilson95: agg.oogStepSelectFinalWilson95,
      oogByFamilyFinalFalseAccepted: Object.fromEntries(Object.entries(agg.oogByFamily)
        .map(([fam, f]) => [fam, `${f.finalFalseAccepted}/${f.total}`])),
      referenceOogFinalFalseAcceptance: Object.fromEntries(
        ['S_old', 'N', 'R'].map((w) => [w, perVariant[w].oogFinalFalseAcceptance]),
      ),
      shuffledFinalAcceptance: agg.shuffledFinalAcceptance,
      inGrammarFinalAcceptance: agg.inGrammarFinalAcceptance,
      noisyFinalAcceptance: agg.noisy.finalAccepted,
      noisyFollowupTriggerCount: agg.noisy.followupTriggerCount,
      noisyAggregateOverFinalAcceptedSeeds: maeAgg,
      continual: agg.continual,
      queryCostBySubset: agg.probeCost,
      referenceQueryCostS_old: perVariant.S_old.probeCost,
      gate: gateAggregate,
    },
    passed,
    label: passed
      ? 'PARTIALLY VERIFIED scoped strictly to clean-oracle octant-adaptive probing inside [-6,6]^2 (round-1 octant coverage, same-octant follow-up on any round-1 error, max 16 counted queries), frozen stage-1 rule, tolerance 0.5, these families/seeds/counts, grammar size 45,969, 36 examples, shadow only, gate statistic as registered; general native learning NOT VERIFIED, no native-learning upgrade'
      : 'NOT VERIFIED as scoped for S3 (clean-oracle octant-adaptive probing inside [-6,6]^2); failing checks named in failingChecks, negative preserved; v2 S, N, item13, and all prior labels unchanged; general native learning NOT VERIFIED',
  };
}

const acceptance = {
  S3: s3Acceptance(),
  descriptiveReferences: {
    S_old: {
      status: 'DESCRIPTIVE paired reference (v2 S exactly), no threshold, not judged',
      figures: 'aggregate.perVariant.S_old',
    },
    N: {
      status: 'DESCRIPTIVE paired reference, not re-judged; v2 scoped label unchanged',
      figures: 'aggregate.perVariant.N',
    },
    R: {
      status: 'DESCRIPTIVE reference, no threshold, not judged',
      figures: 'aggregate.perVariant.R',
    },
  },
};

const result = {
  experiment: 'square-pool-discrimination-repair-v3-octant-adaptive',
  prereg: 'docs/SQUARE_POOL_REPAIR_V3_PREREG.md',
  preregSha256: '1875fe0229070a788113ffd0134b3c6f81d387f00aec0efd83f1606e7158d64e',
  preregBytes: 17295,
  preregCommit: '34380f3',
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
    primarySingleDraw: 'reported descriptively per unit with exceedance count /80 and maximum over 320 draws; does not gate, by the v3 pre-registration carrying the v2 statistic unchanged',
  },
  stage1Rule: { meanAbsErrorMax: 0.5, marginMin: 1, marginOver: 'distinct probe-grid prediction signatures' },
  probeRule: {
    S3: {
      probeSelection: 'octant-adaptive',
      round1: '8 probes, one per octant (x >= 0, z >= 0, x >= z), highest summed-disagreement pool point in the octant, ties by x then z ascending; fill by highest summed-score remaining pool point only if an octant has no pool point (fill recorded); no Chebyshev constraint',
      round2: 'iff any round-1 probe absError > 0 (clean oracle), up to 8 additional counted probes: highest summed-score remaining pool points in the erroneous octant(s), ties by x then z; fill globally only on exhaustion (fill recorded); total 16 when triggered, 8 when not',
      rivalCount: 4,
      disagreement: 'sum over rivals of |accepted - rival|',
      consistency: 'finalAccept iff stage-1 accept AND probes in {8,16} AND probeMeanAbsError <= 0.5 over all probes spent; tolerance unchanged',
      adaptiveMeanNote: 'the adaptive probeMeanAbsError is a regional falsification statistic by design, not an unbiased global error estimate',
      oracleQueriesAreAcquisitionCost: true, neverHeldOut: true,
    },
    S_old_N_R: {
      probeSelection: 'summed (mechanism default)',
      budget: 8, rivalCount: 4, minChebyshev: 3,
      disagreement: 'sum over rivals of |accepted - rival|',
      consistency: 'probeMeanAbsError <= 0.5 over queried probes',
      oracleQueriesAreAcquisitionCost: true, neverHeldOut: true,
    },
  },
  variants: {
    S3: { judged: true, oracle: 'clean truth function', poolBound: 6, pool: 'integer (x,z) in [-6,6]^2 minus acquisition and excluded held-out inputs', probeSelection: 'octant-adaptive', maxQueriesPerSpendingSearch: 16 },
    S_old: { judged: false, oracle: 'clean truth function', poolBound: 6, pool: 'integer (x,z) in [-6,6]^2 minus acquisition and excluded held-out inputs; pool exhaustion (<8 selectable) means finalAccept false', probeSelection: 'summed (default)', note: 'descriptive paired reference, v2 S exactly, no threshold' },
    N: {
      judged: false,
      oracle: 'noisy: clean truth + delta, delta in {-1,0,+1} at {0.15,0.70,0.15} per query in selection order; mechanism sees only the noisy answer; held-out scoring clean',
      poolBound: 10,
      noiseStream: 'mulberry32 seeded per search as (seed XOR 0x9e3779b9 XOR taskCode) >>> 0; per query draw r: delta -1 if r < 0.15, +1 if r >= 0.85, else 0',
      note: 'descriptive paired reference, not re-judged; v2 scoped label unchanged',
    },
    R: { judged: false, oracle: 'clean truth function', poolBound: 10, note: 'reference arm, descriptive only, no threshold and no label decision; invoked with no options argument (mechanism default)' },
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
    oogStage1FalseAcceptance: `${oog.filter((r) => r.arms.native.S3.signatureGradedAccept).length}/${oog.length}`,
    oogProgramMarginFalseAcceptance: `${oog.filter((r) => r.arms.native.S3.gradedAccept).length}/${oog.length}`,
    oogExactFalseAcceptance: `${oog.filter((r) => !r.arms.native.S3.abstain).length}/${oog.length}`,
    inGrammarProgramMarginAcceptance: `${inGrammar.filter((r) => r.arms.native.S3.gradedAccept).length}/${inGrammar.length}`,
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
      evidence: 'durable save + fresh child-process reload of all four variant final reports (S3, S_old, N, R; per-variant keys), fields/predictions identical',
      retentionIdenticalSingleTask: Object.fromEntries(VARIANTS.map((v) => [v,
        `${[...oog, ...inGrammar, ...noisy].filter((r) => r.arms.retention[v].identical).length}/64`])),
      retentionIdenticalContinual: Object.fromEntries(VARIANTS.map((v) => [v,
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
      evidence: 'S3 scoped acceptance below (S_old/N/R descriptive, same figures, no threshold); stage-1/program-margin/exact/force-fit and shuffled/empty/baseline/retrieval controls alongside; gate statistic per-unit mean over K = 4 permutations with primary single-draw descriptive only; llm_assisted NOT RUN, never simulated',
      variantLabels: { S3: acceptance.S3.label, descriptiveReferences: acceptance.descriptiveReferences },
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
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_square_pool_repair_v3.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!allGates) process.exit(1);
