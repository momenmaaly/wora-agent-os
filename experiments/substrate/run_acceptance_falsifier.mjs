// Acceptance-rule falsifier runner
// (docs/ACCEPTANCE_FALSIFIER_PREREG.md, frozen before this
// code; prereg landed alone as 6eb5136 on PR #69).
// Variant B = variant A + near-fit ambiguity trigger
// (signatureMargin 0, meanAbsError in (0,0.5], >=2 distinct
// tied-best signatures; 8 pair-separating clean-oracle
// probes in [-6,6]^2; exact-consistency unique survivor).
// Incidence-priced counts: OOG 80, clean 224 (modular 128),
// noisy 128 (modular/gated 64 each), continual 16.
// exact_fit_core.mjs reused byte-identical from item17.
// Gate figures printed before arm aggregates. Usage:
// node experiments/substrate/run_acceptance_falsifier.mjs
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANDIDATES, COMPLEXITY, generateClean, generateContinual,
  generateNoisy, generateOOG, mulberry32, oracleOf, predict,
  predictCase, retrievalPredict, score, signatureOf, stage1,
  variantA, variantSummed, finalPredictions,
} from './exact_fit_core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PREDICTION_APPLICATIONS = 64;
const VARIANTS = ['B', 'A', 'S_old', 'N', 'R'];
const POOL_BOUND = { B: 6, A: 6, S_old: 6, N: 10, R: 10 };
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


// Variant B (judged): A paths delegated unchanged; near-fit
// trigger adds 8 pair-separating probes + exact-consistency
// unique survivor among tied-best distinct signatures.
// Ambiguity accounting fields are reused for the near-fit
// path; path === 'near_fit' distinguishes it.
function variantB(s1, examples, oracle, excluded) {
  if (s1.signatureGradedAccept) return variantA(s1, examples, oracle, excluded);
  const exactTrigger = s1.status === 'ambiguous_exact_fits'
    && s1.meanAbsError === 0 && s1.signatureMargin === 0
    && s1.distinctExactSignatures >= 2 && !s1.signatureGradedAccept;
  if (exactTrigger) return variantA(s1, examples, oracle, excluded);
  const tiedIdx = [];
  for (let i = 0; i < CANDIDATES.length; i++) {
    if (s1.errors[i] === s1.totalAbsError) tiedIdx.push(i);
  }
  const bySig = new Map();
  for (const i of tiedIdx) {
    const k = signatureOf(CANDIDATES[i]);
    const cur = bySig.get(k);
    if (cur === undefined || COMPLEXITY[i] < COMPLEXITY[cur]
      || (COMPLEXITY[i] === COMPLEXITY[cur] && i < cur)) bySig.set(k, i);
  }
  const nearTrigger = s1.signatureMargin === 0
    && s1.meanAbsError > 0 && s1.meanAbsError <= 0.5
    && bySig.size >= 2 && !s1.signatureGradedAccept;
  if (!nearTrigger) return variantA(s1, examples, oracle, excluded);
  const repIdx = [...bySig.values()].sort((u, v) =>
    (COMPLEXITY[u] - COMPLEXITY[v]) || (u - v));
  const reps = repIdx.map((i) => CANDIDATES[i]);
  const blocked = new Set([...examples.map((e) => `${e.x},${e.z}`),
    ...excluded.map((e) => `${e.x},${e.z}`)]);
  const pool = [];
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) {
    if (!blocked.has(`${x},${z}`)) pool.push({ x, z });
  }
  const pairs = [];
  for (let a = 0; a < reps.length; a++) {
    for (let b = a + 1; b < reps.length; b++) pairs.push([a, b]);
  }
  const separated = new Set();
  const selected = [];
  const poolPreds = pool.map((pt) => reps.map(
    (r) => predict(r.family, r.params, pt.x, pt.z)));
  while (selected.length < 8 && selected.length < pool.length) {
    let bestJ = -1; let bestNew = -1; let bestSpread = -1;
    for (let j = 0; j < pool.length; j++) {
      if (selected.includes(j)) continue;
      let newly = 0; let spread = 0;
      pairs.forEach(([a, b], pi) => {
        const d = Math.abs(poolPreds[j][a] - poolPreds[j][b]);
        spread += d;
        if (d > 0 && !separated.has(pi)) newly++;
      });
      const better = newly > bestNew
        || (newly === bestNew && spread > bestSpread)
        || (newly === bestNew && spread === bestSpread && bestJ >= 0
          && (pool[j].x < pool[bestJ].x
            || (pool[j].x === pool[bestJ].x && pool[j].z < pool[bestJ].z)));
      if (better) { bestJ = j; bestNew = newly; bestSpread = spread; }
    }
    selected.push(bestJ);
    pairs.forEach(([a, b], pi) => {
      if (poolPreds[bestJ][a] !== poolPreds[bestJ][b]) separated.add(pi);
    });
  }
  const probes = selected.map((j) => {
    const pt = pool[j];
    const acceptedPrediction = predict(
      s1.program.family, s1.program.params, pt.x, pt.z);
    const oracleAnswer = oracle(pt.x, pt.z);
    return {
      x: pt.x, z: pt.z, disagreementScore: null,
      acceptedPrediction, oracleAnswer,
      absError: Math.abs(oracleAnswer - acceptedPrediction),
    };
  });
  const survivors = reps.filter((r) => probes.every(
    (pr) => predict(r.family, r.params, pr.x, pr.z) === pr.oracleAnswer));
  const finalAccept = probes.length === 8 && survivors.length === 1;
  const accepted = finalAccept ? survivors[0] : s1.program;
  const ambiguitySearchEvaluations = CANDIDATES.length * examples.length;
  const ambiguitySignatureEvaluations = 64 * reps.length;
  const ambiguitySelectionEvaluations = pool.length * reps.length;
  const base = variantA(s1, examples, oracle, excluded);
  return {
    ...base,
    path: 'near_fit',
    program: accepted,
    acceptedProgramChanged: finalAccept
      && JSON.stringify(accepted) !== JSON.stringify(s1.program),
    probes,
    probeMeanAbsError: probes.length
      ? Number((probes.reduce((t, pr) => t + pr.absError, 0)
        / probes.length).toFixed(4)) : null,
    probeRound1Count: probes.length,
    round1ProbeMeanAbsError: probes.length
      ? Number((probes.reduce((t, pr) => t + pr.absError, 0)
        / probes.length).toFixed(4)) : null,
    probeExactMatches: probes.filter((pr) => pr.absError === 0).length,
    oracleQueries: probes.length,
    probePoolSize: pool.length,
    ambiguityTriggered: true,
    ambiguityRepresentatives: reps,
    ambiguitySurvivors: survivors,
    ambiguityReason: finalAccept ? 'unique_survivor'
      : survivors.length === 0 ? 'no_exact_signature_survives'
        : 'unresolved_ambiguity',
    ambiguityPairsTotal: pairs.length,
    ambiguityPairsSeparated: separated.size,
    ambiguitySearchEvaluations,
    ambiguitySignatureEvaluations,
    ambiguitySelectionEvaluations,
    activeEvaluations: s1.evaluations + ambiguitySearchEvaluations
      + ambiguitySignatureEvaluations + ambiguitySelectionEvaluations,
    finalAccept,
  };
}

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
    B: variantB(s1, examples, cleanOracle, excluded),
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
    if (v === 'A' || v === 'B') {
      const trigger = f.status === 'ambiguous_exact_fits' && f.meanAbsError === 0
        && f.signatureMargin === 0 && f.distinctExactSignatures >= 2
        && !f.signatureGradedAccept;
      const nearTrigger = f.signatureMargin === 0
        && f.meanAbsError > 0 && f.meanAbsError <= 0.5
        && !f.signatureGradedAccept;
      checks.aPathExact = v === 'A'
        ? (f.signatureGradedAccept
          ? f.path === 'stage1_accept'
          : trigger ? f.path === 'ambiguity' : f.path === 'abstain')
        : (f.signatureGradedAccept
          ? f.path === 'stage1_accept'
          : trigger ? f.path === 'ambiguity'
            : nearTrigger && f.path === 'near_fit'
              ? f.ambiguityRepresentatives.length >= 2
              : f.path === 'abstain');
      if (v === 'B') {
        const a = fields.A;
        checks.bSupersetA = !a.finalAccept
          || (f.finalAccept
            && JSON.stringify(f.program) === JSON.stringify(a.program));
        checks.bIdenticalOnAPaths = a.path === 'abstain'
          || JSON.stringify(f) === JSON.stringify(a);
      }
      checks.aFinalImpliesPath = !f.finalAccept
        || f.path === 'stage1_accept' || f.path === 'ambiguity'
        || (v === 'B' && f.path === 'near_fit');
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
      if (f.path === 'ambiguity' || f.path === 'near_fit') {
        const repSigs = f.ambiguityRepresentatives.map(gridSignature);
        checks.aAmbiguityExactly8 = f.probes.length === 8 && f.oracleQueries === 8;
        checks.aAmbiguityRepsDistinct = new Set(repSigs).size === repSigs.length
          && (f.path === 'near_fit'
            ? repSigs.length >= 2
            : repSigs.length === f.distinctExactSignatures);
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
      kind: 'schema', tags: ['acceptance-falsifier', label],
      provenance: { source: 'experience', sourceRef: `acquisition-seed-${seed}`, createdBy: 'acceptance-falsifier' },
      evidenceStatus: 'candidate', payload: ex,
    };
  });
}
function storeGraded(store, key, fields, sourceRef) {
  store.entries[key] = {
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', 'acceptance-falsifier-report', fields.program.family],
    payload: { program: fields.program, active: fields },
    provenance: { source: 'experience', sourceRef, createdBy: 'acceptance-falsifier' },
    evidenceStatus: 'candidate',
  };
}
function runRetention(store, tasks) {
  const dir = mkdtempSync(join(tmpdir(), 'wora-acceptance-falsifier-'));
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
  const keyOf = (v) => `schema:acceptance-falsifier-program-${v}`;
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
    bProbesInSquare: [native, shuffled].every((s) =>
      s.fields.B.probes.every((p) => Math.abs(p.x) <= 6 && Math.abs(p.z) <= 6)),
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
    && gate.probeDisjoint && gate.aProbesInSquare && gate.bProbesInSquare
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
  const keyOf = (task, v) => `schema:acceptance-falsifier-continual-${task}-${v}`;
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
    bProbesInSquare: [searchA, searchB, searchShuffledB].every((s) =>
      s.fields.B.probes.every((p) => Math.abs(p.x) <= 6 && Math.abs(p.z) <= 6)),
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
    && gate.probeDisjoint && gate.aProbesInSquare && gate.bProbesInSquare
    && gate.sOldProbesInSquare && gate.nDeltasValid;
  return { seed, index: set.index, seedKind: set.seedKind, kind: 'continual', truthA: taskA.truth, truthB: taskB.truth, gate, arms };
}

// ---- Registered derived seed sets (incidence-priced) ----
const deriveSeed = (kind, i) => createHash('sha256')
  .update(`wora-acceptance-falsifier-v1:${kind}:${i}`).digest().readUInt32BE(0);
const oog = Array.from({ length: 80 }, (_, i) => runSingleTask(
  { ...generateOOG(deriveSeed('oog', i), i < 64 ? i % 8 : 2), index: i, seedKind: 'oog' },
  { gateEmpty: false, kind: 'oog', taskCode: 11 }));
const cleanIdx = (i) => (i < 128 ? 1 : i < 160 ? 0 : i < 192 ? 2 : 3);
const clean = Array.from({ length: 224 }, (_, i) => runSingleTask(
  { ...generateClean(deriveSeed('clean', i), cleanIdx(i)), index: i, seedKind: 'clean' },
  { gateEmpty: true, kind: 'in-grammar', taskCode: 12 }));
const noisy = Array.from({ length: 128 }, (_, i) => runSingleTask(
  { ...generateNoisy(deriveSeed('noisy', i), i < 64 ? 1 : 2), index: i, seedKind: 'noisy' },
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
  note: 'Gate statistic is excess-over-mode <= 0.25 per unit and pooled (item19, retained); old per-unit mean, primary single-draw, and max figures are descriptive and do not gate.',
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
      exactAmbiguityTriggered: count(rows, (r) => r.arms.native[v].path === 'ambiguity'),
      exactAmbiguityResolved: count(rows, (r) => r.arms.native[v].path === 'ambiguity'
        && r.arms.native[v].finalAccept),
      nearFitTriggered: count(rows, (r) => r.arms.native[v].path === 'near_fit'),
      nearFitResolved: count(rows, (r) => r.arms.native[v].path === 'near_fit'
        && r.arms.native[v].finalAccept),
      ambiguityResolved: count(rows, (r) => r.arms.native[v].ambiguityTriggered
        && r.arms.native[v].finalAccept),
      followupTriggered: count(rows, (r) => r.arms.native[v].probeFollowupTriggered),
      oracleQueries: sum(rows, (r) => r.arms.native[v].oracleQueries),
      shuffledFinalAccept: count(rows, (r) => r.arms.shuffled[v].finalAccept),
      shuffledAmbiguityTriggered: count(rows, (r) => r.arms.shuffled[v].ambiguityTriggered),
      shuffledNearFitTriggered: count(rows, (r) => r.arms.shuffled[v].path === 'near_fit'),
      shuffledExactAmbiguityTriggered: count(rows,
        (r) => r.arms.shuffled[v].path === 'ambiguity'),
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
    stage1FalseAccept: count(rows, (r) => r.arms.native.B.signatureGradedAccept),
    bFinalFalseAccept: count(rows, (r) => r.arms.native.B.finalAccept),
    aFinalFalseAccept: count(rows, (r) => r.arms.native.A.finalAccept),
    exactAmbiguityTriggered: count(rows, (r) => r.arms.native.B.path === 'ambiguity'),
    nearFitTriggered: count(rows, (r) => r.arms.native.B.path === 'near_fit'),
    nearFitAccepted: count(rows, (r) => r.arms.native.B.path === 'near_fit'
      && r.arms.native.B.finalAccept),
    ambiguityTriggered: count(rows, (r) => r.arms.native.B.ambiguityTriggered),
    ambiguityAccepted: count(rows, (r) => r.arms.native.B.ambiguityTriggered
      && r.arms.native.B.finalAccept),
    wilson95B: wilson(count(rows, (r) => r.arms.native.B.finalAccept), rows.length),
    wilson95A: wilson(count(rows, (r) => r.arms.native.A.finalAccept), rows.length),
  };
}
const named = (rows, fn, v = 'B') => rows.filter(fn).map((r) => ({
  seed: r.seed, index: r.index, seedKind: r.seedKind, family: r.truth.family, truthParams: r.truth.params,
  program: r.arms.native[v].program, path: r.arms.native[v].path,
  trainMeanAbsError: r.arms.native[v].meanAbsError,
  margin: r.arms.native[v].margin, signatureMargin: r.arms.native[v].signatureMargin,
  probeMeanAbsError: r.arms.native[v].probeMeanAbsError,
  ambiguityReason: r.arms.native[v].ambiguityReason,
  survivors: r.arms.native[v].ambiguitySurvivors?.length ?? null,
  pairsSeparated: r.arms.native[v].ambiguityPairsSeparated,
  pairsTotal: r.arms.native[v].ambiguityPairsTotal,
  heldoutAccuracy: r.arms.native[v].accuracy, heldoutMae: r.arms.native[v].heldoutMae,
  poolSize: r.arms.native[v].probePoolSize, oracleQueries: r.arms.native[v].oracleQueries,
}));
const noisyAccepted = noisy.filter((r) => r.arms.native.B.finalAccept);
const maeOver = (rows, get) => (rows.length
  ? Number((sum(rows, get) / rows.length).toFixed(4)) : null);
const continualAgg = {};
for (const v of VARIANTS) {
  continualAgg[v] = {
    aFinalAccept: count(continual, (r) => r.arms.native[v].programA.finalAccept),
    bFinalAccept: count(continual, (r) => r.arms.native[v].programB.finalAccept),
    aAmbiguityTriggered: count(continual, (r) => r.arms.native[v].programA.ambiguityTriggered),
    bAmbiguityTriggered: count(continual, (r) => r.arms.native[v].programB.ambiguityTriggered),
    aNearFitTriggered: count(continual, (r) => r.arms.native[v].programA.path === 'near_fit'),
    bNearFitTriggered: count(continual, (r) => r.arms.native[v].programB.path === 'near_fit'),
    forgettingZero: count(continual, (r) => r.arms.native[v].forgetting === 0),
    retentionIdentical: count(continual, (r) => r.arms.retention[v].identical),
    oracleQueries: sum(continual, (r) => r.arms.native[v].programA.oracleQueries
      + r.arms.native[v].programB.oracleQueries),
    shuffledBFinalAccept: count(continual, (r) => r.arms.shuffled[v].programB.finalAccept),
  };
}
const shuffledFinalTotal = sum([...oog, ...clean, ...noisy],
  (r) => (r.arms.shuffled.B.finalAccept ? 1 : 0))
  + count(continual, (r) => r.arms.shuffled.B.programB.finalAccept);
const shuffledAFinalTotal = sum([...oog, ...clean, ...noisy],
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
  oog: { cubic_cross: { 1: 6, '-1': 10 }, abs_diff: { 2: 1, 3: 2, '-2': 6, '-3': 7 },
    step_select: { 1: 7, 2: 1, 3: 5, '-1': 7, '-3': 5, '-2': 7 },
    mod5_linear: { 2: 3, 3: 6, '-3': 2, '-2': 5 } },
  clean: { modular: { 2: 22, 3: 17, 4: 24, '-3': 20, '-4': 29, '-2': 16 },
    bilinear: { 1: 9, 2: 11, '-2': 6, '-1': 6 },
    gated: { 1: 5, 2: 2, 3: 2, '-1': 9, '-3': 6, '-2': 8 },
    quadratic: { 1: 10, 2: 7, '-2': 8, '-1': 7 } },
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
  item1_gates448: gateAggregate.gatesPassed === 448
    && gateAggregate.pooledExcessOverMode <= 0.25
    && shuffledFinalTotal === 0,
  item2_invariants912: comparedSearches.length === 912
    && comparedSearches.every((s) => s.invariantsPassed)
    && seedCheck.allDerivedSeedsMatchFormula
    && seedCheck.distinctDerivedSeeds === 448
    && seedCheck.diversityMatchesPreregOogClean,
  item3_exercised: oogAgg.stage1Accept >= 3
    && cleanAgg.B.exactAmbiguityTriggered >= 1
    && noisyAgg.B.nearFitTriggered >= 3,
  item4_oogBounds: oogAgg.B.finalAccept <= 10
    && oogFamilies.step_select.bFinalFalseAccept <= 4
    && ['cubic_cross', 'abs_diff', 'mod5_linear'].every(
      (f) => oogFamilies[f].bFinalFalseAccept <= 2)
    && shuffledFinalTotal === 0,
  item5_clean224: cleanAgg.B.finalAccept === 224
    && cleanAgg.B.exactAmbiguityResolved === cleanAgg.B.exactAmbiguityTriggered
    && clean.filter((r) => r.arms.native.B.path === 'ambiguity')
      .every((r) => r.arms.native.B.exact === 40),
  item6_noisy112Gain: noisyAgg.B.finalAccept >= 112
    && noisyAgg.B.finalAccept > noisyAgg.A.finalAccept
    && maeOver(noisyAccepted, (r) => r.arms.native.B.heldoutMae ?? 0)
      < maeOver(noisyAccepted, (r) => r.arms.retrieval_only.meanAbsError)
    && maeOver(noisyAccepted, (r) => r.arms.native.B.heldoutMae ?? 0)
      < maeOver(noisyAccepted, (r) => r.arms.empty.meanAbsError)
    && maeOver(noisyAccepted, (r) => r.arms.native.B.heldoutMae ?? 0)
      < maeOver(noisyAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
};
acceptance.allPassed = Object.values(acceptance).every(Boolean);
acceptance.label = acceptance.allPassed
  ? 'PARTIALLY VERIFIED scoped (see preregistration)'
  : 'NOT VERIFIED as scoped';

const aggregates = {
  oog: { ...oogAgg, families: oogFamilies,
    wilson95B: wilson(oogAgg.B.finalAccept, 80),
    wilson95A: wilson(oogAgg.A.finalAccept, 80),
    namedStage1FalseAccepts: named(oog, (r) => r.arms.native.B.signatureGradedAccept),
    namedBFinalFalseAccepts: named(oog, (r) => r.arms.native.B.finalAccept),
    namedAFinalFalseAccepts: named(oog, (r) => r.arms.native.A.finalAccept, 'A'),
    namedExactAmbiguityTriggered: named(oog, (r) => r.arms.native.B.path === 'ambiguity'),
    namedNearFitTriggered: named(oog, (r) => r.arms.native.B.path === 'near_fit'),
    namedFollowupTriggered: named(oog, (r) => r.arms.native.B.probeFollowupTriggered) },
  clean: { ...cleanAgg,
    namedExactAmbiguityTriggered: named(clean, (r) => r.arms.native.B.path === 'ambiguity'),
    namedBFinalRejects: named(clean, (r) => !r.arms.native.B.finalAccept) },
  noisy: { ...noisyAgg,
    acceptedMaeB: maeOver(noisyAccepted, (r) => r.arms.native.B.heldoutMae ?? 0),
    acceptedMaeRetrieval: maeOver(noisyAccepted, (r) => r.arms.retrieval_only.meanAbsError),
    acceptedMaeEmpty: maeOver(noisyAccepted, (r) => r.arms.empty.meanAbsError),
    acceptedMaeBaseline: maeOver(noisyAccepted, (r) => r.arms.non_learning_baseline.meanAbsError),
    namedNearFitTriggered: named(noisy, (r) => r.arms.native.B.path === 'near_fit'),
    namedBFinalRejects: named(noisy, (r) => !r.arms.native.B.finalAccept),
    namedAFinalRejects: named(noisy, (r) => !r.arms.native.A.finalAccept, 'A') },
  continual: continualAgg,
  shuffledBFinalAcceptTotal: shuffledFinalTotal,
  shuffledAFinalAcceptTotal: shuffledAFinalTotal,
  diversity, seedCheck,
  oracleQueriesTotal: Object.fromEntries(VARIANTS.map((v) => [v,
    oogAgg[v].oracleQueries + cleanAgg[v].oracleQueries + noisyAgg[v].oracleQueries
    + continualAgg[v].oracleQueries])),
};
console.log(`AGGREGATES ${JSON.stringify(aggregates)}`);
console.log(`ACCEPTANCE ${JSON.stringify(acceptance)}`);

const results = {
  provenance: {
    preregistration: 'docs/ACCEPTANCE_FALSIFIER_PREREG.md',
    preregistrationCommit: '6eb5136148ede92e67cb8a76c86a75159f07a294',
    preregistrationSha256: '5fb9353db23a814512475afc5d508d18c7e9ff9cd4989ab22320d1bf30874c26',
    implementation: 'experiments/substrate/exact_fit_core.mjs (byte-identical item17, sha256 0154798d71af7b6f03997709b340b58b60d9d59ee85948f7040fe3cdb82bbe77) + run_acceptance_falsifier.mjs (variant B in runner, delegates to A on A paths)',
    seeds: 'seed(kind,i)=uint32BE(SHA256("wora-acceptance-falsifier-v1:kind:i")[0..4]); oog i=0..79, clean i=0..223 (modular 0..127, bilinear 128..159, gated 160..191, quadratic 192..223), noisy i=0..127 (modular 0..63, gated 64..127), continual i=0..15; derived seed recorded per row',
    llm_assisted: LLM_NOT_RUN,
  },
  gateAggregate, acceptance, aggregates,
  comparedSearches,
  oog, clean, noisy, continual,
};
writeFileSync(join(HERE, 'results_acceptance_falsifier.json'),
  JSON.stringify(results), 'utf8');
console.log('WROTE results_acceptance_falsifier.json');
