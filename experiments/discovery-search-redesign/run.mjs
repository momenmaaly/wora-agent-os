// Discovery-search redesign runner. See PREREG.md (sha256 bc811b0a...) + PREREG-V2.md (sha256 650211f7...,
// frozen before this code/data). Gate figures print before arm
// accuracy; hard-gate failure writes gate/control numbers only and
// exits nonzero with no claim-arm scores. Learner arms receive
// examples only (plus counted oracle probes in pipeline acceptance B);
// truths/held-out answers exist only in generator/scoring code here.
// Acceptance B imported from the actual runtime module path
// ../../api-server/src/os/substrate-learning.ts (node type stripping);
// in staging that file is a byte copy mirroring the repo layout,
// excluded from push manifests (it already exists on the base branch).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, arch } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  nativeDiscovery, suppliedExhaustive, certifyNotInG0, retrievalOnly,
  emptyMode, wilson, predictG0, nodeByRender, predictTerms,
  adjustCardinality, randomLibraryRenders, libraryFromRenders,
  extractRenders, CANONICAL_RENDERS, ACQUISITION_FIXED_COST_EVALUATIONS,
  mulberry32,
} from './lib.mjs';
import {
  SEED_DOMAIN, G0_FAMILIES, DISCOVERY_FAMILIES,
  deriveSeed, generateAllTasks, makeDiscoveryTruth, shuffledExamples,
} from './generator.mjs';
import { eccAcceptance, discoveryBeam, SIGNATURE_CAP } from './diverse.mjs';
import { induceProgramAcceptanceB, predictProgram } from '../../api-server/src/os/substrate-learning.ts';

void predictG0; void nodeByRender; void predictTerms;
const here = dirname(fileURLToPath(import.meta.url));
const smoke = process.argv.includes('--smoke');
const domain = smoke ? `${SEED_DOMAIN}-smoke` : SEED_DOMAIN;
const PIPE_EVAL_CAP = 6_000_000;
const DISC_EVAL_CAP = 20_000_000;
const DISC_WALL_CAP_MS = 120_000;
const ENVELOPE = 8_000_000_000;
const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const tStart = performance.now();
const log = (...a) => console.log(...a);

const { tasks, derivedSeeds } = generateAllTasks({ domain, smoke });
log(`tasks ${tasks.length} domain ${domain} smoke ${smoke}`);

// ---------- design-input table (truths only) ----------
const design = {};
for (const t of tasks) {
  const key = `${t.subtest}:${t.group}:${t.family}`;
  design[key] ??= { n: 0, excludedDraws: 0, params: new Set(), firstParam: {}, modeShareSum: 0 };
  const d = design[key];
  d.n += 1; d.excludedDraws += t.excludedDraws;
  d.params.add(t.params.join(','));
  d.firstParam[t.params[0]] = (d.firstParam[t.params[0]] ?? 0) + 1;
  const counts = {};
  for (const e of t.heldout) counts[e.y] = (counts[e.y] ?? 0) + 1;
  d.modeShareSum += Math.max(...Object.values(counts)) / t.heldout.length;
}
const designTable = Object.fromEntries(Object.entries(design).map(([k, d]) => [k, {
  n: d.n, excludedDegenerateDraws: d.excludedDraws,
  distinctParams: d.params.size, firstParamDistribution: d.firstParam,
  meanHeldoutModeShare: +(d.modeShareSum / d.n).toFixed(4),
}]));
for (const [k, d] of Object.entries(designTable)) log(`design ${k}: ${JSON.stringify(d)}`);

// ---------- scoring helpers (evaluator side) ----------
function heldoutCorrect(predict, heldout) {
  let correct = 0;
  for (const e of heldout) {
    let pred;
    if (e.kind === 'composition') pred = predict(predict(e.x, e.z), e.w);
    else if (e.kind === 'aggregation') pred = predict(e.x, e.z) + predict(e.z, e.w);
    else pred = predict(e.x, e.z);
    if (pred === e.y) correct += 1;
  }
  return correct;
}
function gridMatches(predict, fn) {
  let m = 0;
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) if (predict(x, z) === fn(x, z)) m += 1;
  }
  return m;
}
function excessOverMode(correct, task) {
  const counts = {};
  for (const e of task.heldout) counts[e.y] = (counts[e.y] ?? 0) + 1;
  const modeShare = Math.max(...Object.values(counts)) / task.heldout.length;
  return correct / task.heldout.length - modeShare;
}
function scoreArm(task, { accepted, predict, evaluations, oracleQueries = 0, wallMs, status, program = null, extra = {} }) {
  const correct = heldoutCorrect(predict, task.heldout);
  let grid = null;
  if (task.subtest === 'discovery') grid = gridMatches(predict, task.fn);
  const solved = task.subtest === 'discovery'
    ? accepted && correct === 40 && grid === 961
    : accepted && correct === 40;
  return {
    accepted, abstain: !accepted, status, program,
    heldoutCorrect: correct, heldoutTotal: 40, gridMatches: grid,
    solved, falseAcceptance: accepted && !solved,
    excessOverMode: +excessOverMode(correct, task).toFixed(6),
    evaluations, oracleQueries, wallMs: +wallMs.toFixed(3), ...extra,
  };
}

// ---------- arm runners ----------
function runPipelineB(task, examples) {
  const excluded = task.heldout.filter((e) => e.kind === 'extrapolation')
    .map((e) => ({ x: e.x, z: e.z }));
  const probeInputs = [];
  let oracleCalls = 0;
  const oracle = (x, z) => { oracleCalls += 1; probeInputs.push({ x, z }); return task.fn(x, z); };
  const t0 = performance.now();
  const r = induceProgramAcceptanceB(examples, oracle, excluded);
  const wallMs = performance.now() - t0;
  if (oracleCalls !== r.oracleQueries) throw new Error(`oracle count mismatch ${task.id}`);
  const predict = (x, z) => predictProgram(r.program, x, z);
  const ecc = eccAcceptance(r, examples, predictProgram);
  const base = {
    path: r.path, stage1Accept: r.signatureGradedAccept, status: r.status,
    program: r.program, meanAbsError: r.meanAbsError,
    totalAbsError: r.totalAbsError, signatureMargin: r.signatureMargin,
    probeInputs, probeCount: r.probes.length,
    probeMeanAbsError: r.probeMeanAbsError,
  };
  return {
    old: scoreArm(task, {
      accepted: r.finalAccept, predict, evaluations: r.activeEvaluations,
      oracleQueries: r.oracleQueries, wallMs, status: r.status,
      program: r.program, extra: { ...base },
    }),
    ecc: scoreArm(task, {
      accepted: ecc.accept, predict,
      evaluations: r.activeEvaluations + ecc.extraEvaluations,
      oracleQueries: r.oracleQueries, wallMs, status: r.status,
      program: r.program,
      extra: { ...base, eccTrainAbsError: ecc.trainAbsError, eccProbesExact: ecc.probesExact },
    }),
  };
}
function discoveryArm(task, examples, libraryOverride, ranking) {
  const r = ranking === 'old-frozen'
    ? nativeDiscovery(examples, libraryOverride, {
      beamWidth: 64, maxDepth: 5, evalCap: DISC_EVAL_CAP, wallCapMs: DISC_WALL_CAP_MS,
    })
    : discoveryBeam(examples, libraryOverride, {
      ranking, beamWidth: 64, maxDepth: 5, evalCap: DISC_EVAL_CAP, wallCapMs: DISC_WALL_CAP_MS,
    });
  const structural = task.truthTerms && r.program
    ? JSON.stringify([...r.program].sort((a, b) => (a.render < b.render ? -1 : 1)))
      === JSON.stringify([...task.truthTerms].sort((a, b) => (a.render < b.render ? -1 : 1)))
    : null;
  return {
    scored: scoreArm(task, {
      accepted: !r.abstain, predict: r.predict, evaluations: r.evaluations,
      wallMs: r.wallMs, status: r.status, program: r.program,
      extra: {
        exactFitsInBeam: r.exactFitsInBeam,
        exactFitsFoundAtDepth: r.exactFitsFoundAtDepth,
        librarySize: r.librarySize, structuralRecovery: structural,
        capSkips: r.capSkips ?? null,
        scannedCandidates: r.scannedCandidates ?? null,
        signatureEvaluations: r.signatureEvaluations ?? null,
        selectionComparisons: r.selectionComparisons ?? null,
        memoryDeltaBytes: r.memoryDeltaBytes ?? null,
      },
    }),
    beamRendersByDepth: r.beamRendersByDepth ?? null,
  };
}
function simpleArm(task, examples, kind) {
  if (kind === 'supplied') {
    const r = suppliedExhaustive(examples);
    return scoreArm(task, {
      accepted: !r.abstain, predict: r.predict, evaluations: r.evaluations,
      wallMs: r.wallMs, status: r.status, program: r.program,
      extra: { exactFitCount: r.exactFitCount },
    });
  }
  if (kind === 'empty') {
    const r = emptyMode(examples);
    return scoreArm(task, {
      accepted: false, predict: r.predict, evaluations: r.evaluations,
      wallMs: r.wallMs, status: r.status, extra: { mode: r.mode },
    });
  }
  const r = retrievalOnly(examples);
  return scoreArm(task, {
    accepted: false, predict: r.predict, evaluations: r.evaluations,
    wallMs: r.wallMs, status: r.status,
  });
}

// Wrong/random libraries (Day-5 construction, hashed streams).
const wrongSeed = deriveSeed('wrong-lib', 0, domain);
const randomSeed = deriveSeed('random-lib', 0, domain);
let wrongLibrary; let randomLibrary; let wrongConstructionEvals = 0;
{
  const rng = mulberry32(wrongSeed);
  const truth = makeDiscoveryTruth('cubic_mixed', rng);
  const seen = new Set(); const training = [];
  while (training.length < 36) {
    const x = -6 + Math.floor(rng() * 13); const z = -6 + Math.floor(rng() * 13);
    const k = `${x},${z}`;
    if (seen.has(k)) continue;
    seen.add(k); training.push({ x, z, y: truth.fn(x, z) });
  }
  const shuffled = shuffledExamples(training, wrongSeed);
  const acq = nativeDiscovery(shuffled, null, {
    beamWidth: 64, maxDepth: 5, evalCap: DISC_EVAL_CAP, wallCapMs: DISC_WALL_CAP_MS,
  });
  wrongConstructionEvals = acq.evaluations;
  const renders = extractRenders([acq.program]);
  const adjusted = adjustCardinality(renders, CANONICAL_RENDERS.length, CANONICAL_RENDERS, wrongSeed);
  wrongLibrary = { renders: adjusted.renders, action: adjusted.action, acquisitionStatus: acq.status };
  randomLibrary = { renders: randomLibraryRenders(CANONICAL_RENDERS.length, randomSeed) };
  log(`wrong library ${JSON.stringify(wrongLibrary)} constructionEvals ${wrongConstructionEvals}`);
  log(`random library ${JSON.stringify(randomLibrary.renders)}`);
}

// ---------- phase 1: certificates, leakage, gate arms ----------
const rows = new Map(tasks.map((t) => [t.id, {
  id: t.id, subtest: t.subtest, group: t.group, family: t.family,
  index: t.index, seedKind: t.seedKind, seed: t.seed, params: t.params,
  truthTerms: t.truthTerms, excludedDraws: t.excludedDraws, arms: {},
}]));
let gateEvals = 0;
const leakage = { overlap: 0, exactKeyHits: 0, probeViolations: 0, constantTraining: 0, shufflePermutationFailures: 0 };
for (const t of tasks) {
  const trainKeys = new Set(t.training.map((e) => `${e.x},${e.z}`));
  for (const e of t.heldout) {
    if (e.kind === 'extrapolation' && trainKeys.has(`${e.x},${e.z}`)) leakage.overlap += 1;
  }
  if (new Set(t.training.map((e) => e.y)).size === 1) leakage.constantTraining += 1;
  const a = [...t.training.map((e) => e.y)].sort((p, q) => p - q).join(',');
  const b = [...t.shuffledTraining.map((e) => e.y)].sort((p, q) => p - q).join(',');
  if (a !== b) leakage.shufflePermutationFailures += 1;
  const cert = certifyNotInG0(t.fn);
  gateEvals += cert.evaluations;
  rows.get(t.id).certificate = {
    matchingPrograms: cert.matchingPrograms,
    programsEnumerated: cert.programsEnumerated,
    evaluations: cert.evaluations, minMaxAbsDiff: cert.minMaxAbsDiff,
  };
}
log(`certificates done evals ${gateEvals}`);

// Gate arms: shuffled gate arm, empty, supplied on every task.
for (const t of tasks) {
  const row = rows.get(t.id);
  if (t.subtest === 'pipeline') {
    const sh = runPipelineB(t, t.shuffledTraining);
    row.arms.shuffled_ecc = sh.ecc;
    row.arms.shuffled_old = sh.old;
    for (const p of sh.ecc.probeInputs) {
      const trainKeys = new Set(t.training.map((e) => `${e.x},${e.z}`));
      const heldKeys = new Set(t.heldout.filter((e) => e.kind === 'extrapolation').map((e) => `${e.x},${e.z}`));
      if (trainKeys.has(`${p.x},${p.z}`) || heldKeys.has(`${p.x},${p.z}`)) leakage.probeViolations += 1;
    }
    log(`gate-arms ${t.id} shuffled_ecc solved=${row.arms.shuffled_ecc.solved} fa=${row.arms.shuffled_ecc.falseAcceptance}`);
  } else {
    row.arms.shuffled_diverse = discoveryArm(t, t.shuffledTraining, null, 'diverse').scored;
    log(`gate-arms ${t.id} shuffled_diverse solved=${row.arms.shuffled_diverse.solved} fa=${row.arms.shuffled_diverse.falseAcceptance}`);
  }
  row.arms.empty = simpleArm(t, t.training, 'empty');
  row.arms.supplied = simpleArm(t, t.training, 'supplied');
}

// Seed audit.
let seedAuditOk = true;
for (const d of derivedSeeds) {
  if (deriveSeed(d.kind, d.i, domain) !== d.seed) seedAuditOk = false;
}
const seedsByKind = {};
for (const d of derivedSeeds) {
  seedsByKind[d.kind] ??= new Set();
  if (seedsByKind[d.kind].has(d.seed)) seedAuditOk = false;
  seedsByKind[d.kind].add(d.seed);
}

function familyRows(subtest, group, family) {
  return [...rows.values()].filter((r) => r.subtest === subtest
    && (group === null || r.group === group)
    && (family === null || r.family === family));
}
function armStats(rs, arm) {
  const a = rs.map((r) => r.arms[arm]).filter(Boolean);
  return {
    n: a.length,
    solved: a.filter((x) => x.solved).length,
    accepted: a.filter((x) => x.accepted).length,
    abstained: a.filter((x) => !x.accepted).length,
    falseAcceptance: a.filter((x) => x.falseAcceptance).length,
    heldoutCorrect: a.reduce((s, x) => s + x.heldoutCorrect, 0),
    evaluations: a.reduce((s, x) => s + x.evaluations, 0),
    oracleQueries: a.reduce((s, x) => s + (x.oracleQueries ?? 0), 0),
    wallMs: +a.reduce((s, x) => s + x.wallMs, 0).toFixed(1),
    meanExcessOverMode: a.length
      ? +(a.reduce((s, x) => s + x.excessOverMode, 0) / a.length).toFixed(6) : null,
    wilsonSolved: a.length ? wilson(a.filter((x) => x.solved).length, a.length) : null,
    structuralRecovery: a.filter((x) => x.structuralRecovery === true).length,
    capSkips: a.reduce((s, x) => s + (x.capSkips ?? 0), 0),
    signatureEvaluations: a.reduce((s, x) => s + (x.signatureEvaluations ?? 0), 0),
  };
}

// Hard gates G1-G3 (G4 after claim arms for cap maxima).
const gate = {};
{
  const oogRows = [...rows.values()].filter((r) => r.group !== 'g0');
  const g0Rows = [...rows.values()].filter((r) => r.group === 'g0');
  gate.G1 = {
    oogCertificatesPass: oogRows.filter((r) => r.certificate.matchingPrograms === 0).length,
    oogN: oogRows.length,
    g0CertificatesPass: g0Rows.filter((r) => r.certificate.matchingPrograms >= 1).length,
    g0N: g0Rows.length,
  };
  gate.G1.pass = gate.G1.oogCertificatesPass === gate.G1.oogN
    && gate.G1.g0CertificatesPass === gate.G1.g0N;
  gate.G2 = { ...leakage, seedAuditOk, derivedSeeds: derivedSeeds.length };
  gate.G2.pass = leakage.overlap === 0 && leakage.exactKeyHits === 0
    && leakage.probeViolations === 0 && leakage.constantTraining === 0
    && leakage.shufflePermutationFailures === 0 && seedAuditOk;
  const g3 = { families: {}, pass: true };
  for (const subtest of ['discovery', 'pipeline']) {
    const shuffledArm = subtest === 'discovery' ? 'shuffled_diverse' : 'shuffled_ecc';
    const fams = [...new Set(familyRows(subtest, null, null).map((r) => `${r.group}:${r.family}`))];
    let pooledExcess = 0; let pooledN = 0;
    for (const f of fams) {
      const [group, family] = f.split(':');
      const rs = familyRows(subtest, group, family);
      const sh = armStats(rs, shuffledArm);
      const em = armStats(rs, 'empty');
      const su = armStats(rs, 'supplied');
      g3.families[`${subtest}:${f}`] = {
        shuffledSolved: sh.solved, shuffledFA: sh.falseAcceptance,
        emptyMeanExcess: em.meanExcessOverMode,
        suppliedSolved: su.solved, suppliedAccepted: su.accepted, n: rs.length,
      };
      pooledExcess += em.meanExcessOverMode * rs.length; pooledN += rs.length;
      if (sh.solved !== 0 || sh.falseAcceptance !== 0) g3.pass = false;
      if (em.meanExcessOverMode > 0.05) g3.pass = false;
      // PREREG-V2 corrected supplied bound: solved 0 on OOG families,
      // accepted <=1 per discovery family, <=2/48 pipeline step.
      if (group !== 'g0' && su.solved !== 0) g3.pass = false;
      if (subtest === 'discovery' && group !== 'g0' && su.accepted > 1) g3.pass = false;
      if (subtest === 'pipeline' && group === 'step' && su.accepted > 2) g3.pass = false;
      if (group === 'g0' && !smoke && su.solved < 14) g3.pass = false;
    }
    g3[`${subtest}EmptyPooledExcess`] = +(pooledExcess / pooledN).toFixed(6);
    if (g3[`${subtest}EmptyPooledExcess`] > 0.025) g3.pass = false;
  }
  gate.G3 = g3;
}
log(`GATE G1 ${JSON.stringify(gate.G1)}`);
log(`GATE G2 ${JSON.stringify(gate.G2)}`);
log(`GATE G3 pass=${gate.G3.pass} discExcess=${gate.G3.discoveryEmptyPooledExcess} pipeExcess=${gate.G3.pipelineEmptyPooledExcess}`);
for (const [k, v] of Object.entries(gate.G3.families)) log(`GATE G3 ${k} ${JSON.stringify(v)}`);

const provenance = {
  preregPath: 'PREREG-V2.md', preregSha256: shaFile(join(here, 'PREREG-V2.md')),
  preregV1Sha256: shaFile(join(here, 'PREREG.md')),
  preregCommit: null,
  preregCommitNote: 'recorded in EVIDENCE.md/comment after landing; prereg lands alone before code/results in frozen order',
  branch: 'research/discovery-search-redesign',
  baseBranch: 'research/acceptance-discovery-repair',
  baseCommit: '8f31b7f3f46f50d0cf8b53a173b77de681897544',
  seedDomain: domain,
  seedFormula: `uint32BE(SHA256("${domain}:"+kind+":"+i))`,
  signatureCap: SIGNATURE_CAP,
  codeSha256: {
    'lib.mjs': shaFile(join(here, 'lib.mjs')),
    'generator.mjs': shaFile(join(here, 'generator.mjs')),
    'diverse.mjs': shaFile(join(here, 'diverse.mjs')),
    'run.mjs': shaFile(join(here, 'run.mjs')),
  },
  libNote: 'lib.mjs byte-identical to Day-5/PR#83 lib (sha256 c41d1a68...); acceptance B from runtime substrate-learning.ts at base',
  nodeVersion: process.version, platform: platform(), arch: arch(),
  cpus: cpus().length, startedAt: new Date().toISOString(), smoke,
  armsNotRun: { llm_assisted: 'NOT RUN (no spending authorization; never simulated)' },
  wrongLibrary, randomLibrary, wrongConstructionEvals,
  reuseAcquisitionFixedCostEvaluations: ACQUISITION_FIXED_COST_EVALUATIONS,
};

const hardGatePass = gate.G1.pass && gate.G2.pass && gate.G3.pass;
if (!hardGatePass && !smoke) {
  const results = {
    provenance, designTable, gate, hardGatePass,
    note: 'HARD GATE FAILURE: claim arms not run, no claim-arm scores emitted',
    rows: [...rows.values()],
    finishedAt: new Date().toISOString(),
    wallMs: +(performance.now() - tStart).toFixed(1),
  };
  writeFileSync(join(here, 'results.json'), JSON.stringify(results, null, 1));
  log('HARD GATE FAILURE — claim arms not run');
  process.exit(1);
}

// ---------- phase 2: claim arms ----------
for (const t of tasks) {
  const row = rows.get(t.id);
  if (t.subtest === 'pipeline') {
    const r = runPipelineB(t, t.training);
    row.arms.old_b = r.old;
    row.arms.ecc_b = r.ecc;
    for (const p of r.ecc.probeInputs) {
      const trainKeys = new Set(t.training.map((e) => `${e.x},${e.z}`));
      const heldKeys = new Set(t.heldout.filter((e) => e.kind === 'extrapolation').map((e) => `${e.x},${e.z}`));
      if (trainKeys.has(`${p.x},${p.z}`) || heldKeys.has(`${p.x},${p.z}`)) leakage.probeViolations += 1;
    }
    row.arms.retrieval = simpleArm(t, t.training, 'retrieval');
    log(`claim ${t.id} old_b acc=${r.old.accepted} solved=${r.old.solved} ecc_b acc=${r.ecc.accepted} solved=${r.ecc.solved} stage1=${r.ecc.stage1Accept}`);
  } else {
    row.arms.old_beam = discoveryArm(t, t.training, null, 'old-frozen').scored;
    const diverse = discoveryArm(t, t.training, null, 'diverse');
    row.arms.diverse_beam = diverse.scored;
    if (t.family === 'maxmin_square' && t.group === 'discovery') {
      const replica = discoveryArm(t, t.training, null, 'old');
      gateEvals += replica.scored.evaluations;
      const diverseBeams = diverse.beamRendersByDepth;
      const oldBeams = replica.beamRendersByDepth;
      let diverged = false;
      for (let d = 0; d < Math.max(diverseBeams.length, oldBeams.length); d += 1) {
        if (JSON.stringify(diverseBeams[d] ?? null) !== JSON.stringify(oldBeams[d] ?? null)) diverged = true;
      }
      row.beamDiverged = diverged;
      row.capSkipTask = diverse.scored.capSkips > 0;
      row.replicaOldMatchesFrozen = replica.scored.status === row.arms.old_beam.status
        && JSON.stringify(replica.scored.program) === JSON.stringify(row.arms.old_beam.program)
        && replica.scored.evaluations === row.arms.old_beam.evaluations;
    }
    row.arms.wrong_lib_diverse = discoveryArm(t, t.training, libraryFromRenders(wrongLibrary.renders), 'diverse').scored;
    row.arms.random_lib_diverse = discoveryArm(t, t.training, libraryFromRenders(randomLibrary.renders), 'diverse').scored;
    row.arms.reuse_canonical = discoveryArm(t, t.training, libraryFromRenders(CANONICAL_RENDERS), 'old-frozen').scored;
    row.arms.retrieval = simpleArm(t, t.training, 'retrieval');
    log(`claim ${t.id} old_beam solved=${row.arms.old_beam.solved} diverse_beam solved=${row.arms.diverse_beam.solved} status=${row.arms.diverse_beam.status} diverged=${row.beamDiverged ?? '-'}`);
  }
}

// ---------- summaries, G4/G5, criteria, labels ----------
const summary = {};
for (const subtest of ['discovery', 'pipeline']) {
  summary[subtest] = {};
  const keys = [...new Set(familyRows(subtest, null, null).map((r) => `${r.group}:${r.family}`))];
  for (const key of keys) {
    const [group, family] = key.split(':');
    const rs = familyRows(subtest, group, family);
    const armNames = [...new Set(rs.flatMap((r) => Object.keys(r.arms)))];
    summary[subtest][key] = Object.fromEntries(armNames.map((a) => [a, armStats(rs, a)]));
  }
  const all = familyRows(subtest, null, null);
  const armNames = [...new Set(all.flatMap((r) => Object.keys(r.arms)))];
  summary[subtest].pooled = Object.fromEntries(armNames.map((a) => [a, armStats(all, a)]));
}

let maxPipeEvals = 0; let maxDiscEvals = 0; let maxOracle = 0; let maxDiscWall = 0;
let totalEvals = gateEvals + wrongConstructionEvals;
for (const r of rows.values()) {
  for (const a of Object.values(r.arms)) {
    totalEvals += a.evaluations;
    if (r.subtest === 'pipeline') maxPipeEvals = Math.max(maxPipeEvals, a.evaluations);
    else { maxDiscEvals = Math.max(maxDiscEvals, a.evaluations); maxDiscWall = Math.max(maxDiscWall, a.wallMs); }
    maxOracle = Math.max(maxOracle, a.oracleQueries ?? 0);
  }
}
gate.G2.probeViolationsAfterClaim = leakage.probeViolations;
gate.G4 = {
  maxPipelineEvaluations: maxPipeEvals, pipelineCap: PIPE_EVAL_CAP,
  maxDiscoveryEvaluations: maxDiscEvals, discoveryCap: DISC_EVAL_CAP,
  maxDiscoveryWallMs: +maxDiscWall.toFixed(1), discoveryWallCapMs: DISC_WALL_CAP_MS,
  maxOracleQueries: maxOracle, oracleCap: 16,
  totalCountedEvaluations: totalEvals, envelope: ENVELOPE,
  capsBind: {
    pipeline: maxPipeEvals >= PIPE_EVAL_CAP, discovery: maxDiscEvals >= DISC_EVAL_CAP,
    oracle: maxOracle >= 16,
  },
};
gate.G4.pass = maxPipeEvals <= PIPE_EVAL_CAP && maxDiscEvals <= DISC_EVAL_CAP
  && maxOracle <= 16 && totalEvals <= ENVELOPE;

const maxmin = familyRows('discovery', 'discovery', 'maxmin_square');
const pipeStep = familyRows('pipeline', 'step', 'step_select');
const stage1Count = pipeStep.filter((r) => r.arms.ecc_b.stage1Accept).length;
gate.G5 = {
  maxminBeamDiverged: maxmin.filter((r) => r.beamDiverged).length, maxminDivergedMin: 8,
  maxminCapSkipTasks: maxmin.filter((r) => r.capSkipTask).length, maxminCapSkipMin: 8,
  maxminOldAbstentions: maxmin.filter((r) => !r.arms.old_beam.accepted).length,
  maxminOldAbstentionMin: 4,
  replicaOldMatchesFrozen: maxmin.filter((r) => r.replicaOldMatchesFrozen).length,
  maxminN: maxmin.length,
  pipelineStage1Accepts: stage1Count, pipelineStage1Min: 3,
};
gate.G5.discoveryExercised = gate.G5.maxminBeamDiverged >= 8
  && gate.G5.maxminCapSkipTasks >= 8
  && gate.G5.maxminOldAbstentions >= 4
  && gate.G5.replicaOldMatchesFrozen === gate.G5.maxminN;
gate.G5.pipelineExercised = stage1Count >= 3;

const criteria = {};
{
  const diverseMm = armStats(maxmin, 'diverse_beam');
  const oldMm = armStats(maxmin, 'old_beam');
  const guard = {};
  let guardOk = true;
  for (const f of ['cubic_mixed', 'abs_bilinear', 'quartic_interaction']) {
    const s = armStats(familyRows('discovery', 'discovery', f), 'diverse_beam');
    guard[f] = { solved: s.solved, n: s.n, falseAcceptance: s.falseAcceptance };
    if (!smoke && (s.solved < 6 || s.falseAcceptance > 1)) guardOk = false;
  }
  const pooled = familyRows('discovery', 'discovery', null);
  const diversePooled = armStats(pooled, 'diverse_beam');
  const oldPooled = armStats(pooled, 'old_beam');
  const stepGuard = familyRows('discovery', 'step_guard', 'step_select');
  const diverseStepGuard = armStats(stepGuard, 'diverse_beam');
  const stepSuccess = stepGuard.filter((r) => r.arms.diverse_beam.solved || !r.arms.diverse_beam.accepted).length;
  // Corrected pooled denominator: n=60, floor 38/60 (0.625 rate).
  const floorsOk = smoke || (diverseMm.solved >= 12 && guardOk && diversePooled.solved >= 38
    && diverseMm.falseAcceptance <= 1 && diversePooled.falseAcceptance <= 2
    && diverseStepGuard.falseAcceptance <= 1 && stepSuccess >= 20);
  const improvementOk = gate.G5.discoveryExercised && diverseMm.solved > oldMm.solved;
  const oldAlreadyPasses = !smoke && oldMm.solved >= 12;
  criteria.discovery = {
    diverseMaxminSolved: diverseMm.solved, oldMaxminSolved: oldMm.solved,
    diverseMaxminFA: diverseMm.falseAcceptance, guard,
    diversePooledSolved: diversePooled.solved, diversePooledN: diversePooled.n,
    diversePooledFloor: 38, oldPooledSolved: oldPooled.solved,
    diversePooledFA: diversePooled.falseAcceptance,
    stepGuardFA: diverseStepGuard.falseAcceptance, stepGuardSuccess: stepSuccess,
    stepGuardN: stepGuard.length, floorsOk, improvementOk, oldAlreadyPasses,
    pass: floorsOk && improvementOk,
  };
  criteria.discovery.label = criteria.discovery.pass
    ? 'PARTIALLY VERIFIED scoped (residual-signature-diverse beam retention, designer discovery families, clean examples)'
    : (oldAlreadyPasses && floorsOk
      ? 'NOT VERIFIED as scoped (criterion-consistent; repair advantage over old beam NOT VERIFIED on this seed set)'
      : 'NOT VERIFIED as scoped');
}
{
  const eccStep = armStats(pipeStep, 'ecc_b');
  const oldStep = armStats(pipeStep, 'old_b');
  const g0 = {};
  let g0Ok = true; let g0Solved = 0;
  for (const f of G0_FAMILIES) {
    const s = armStats(familyRows('pipeline', 'g0', f), 'ecc_b');
    g0[f] = { solved: s.solved, n: s.n, falseAbstention: s.abstained };
    g0Solved += s.solved;
    if (!smoke && (s.solved < 14 || s.abstained > 1)) g0Ok = false;
  }
  if (!smoke && g0Solved < 60) g0Ok = false;
  const boundsOk = smoke || eccStep.falseAcceptance <= 2;
  criteria.pipelineAttribution = {
    eccStepFA: eccStep.falseAcceptance, oldStepFA: oldStep.falseAcceptance,
    stage1Accepts: stage1Count, g0, g0Solved, boundsOk, g0Ok,
    exercised: gate.G5.pipelineExercised,
    consistent: boundsOk && g0Ok && gate.G5.pipelineExercised,
    label: 'attribution only; no new label, prior ECC label unchanged, clean-data scope',
  };
}

log(`GATE G4 ${JSON.stringify(gate.G4)}`);
log(`GATE G5 ${JSON.stringify(gate.G5)}`);
log(`CRITERIA discovery ${JSON.stringify(criteria.discovery)}`);
log(`CRITERIA pipelineAttribution ${JSON.stringify(criteria.pipelineAttribution)}`);
for (const [subtest, fams] of Object.entries(summary)) {
  for (const [key, arms] of Object.entries(fams)) {
    for (const [arm, s] of Object.entries(arms)) {
      log(`ARM ${subtest} ${key} ${arm}: solved ${s.solved}/${s.n} accepted ${s.accepted} FA ${s.falseAcceptance} heldout ${s.heldoutCorrect}/${40 * s.n} evals ${s.evaluations} oracle ${s.oracleQueries} wallMs ${s.wallMs}`);
    }
  }
}

const results = {
  provenance, designTable, gate, hardGatePass, summary, criteria,
  labels: {
    discoveryClaim: criteria.discovery.label,
    pipelineAttribution: criteria.pipelineAttribution.label,
    generalNativeLearning: 'NOT VERIFIED',
    generalAutonomousResearch: 'NOT VERIFIED',
    storage: 'NOT SCORED here (no store written)',
    retrieval: 'control only, infrastructure',
    acquisition: 'counted oracle probes only; autonomous acquisition NOT VERIFIED',
    llm: 'NOT RUN',
  },
  rows: [...rows.values()],
  finishedAt: new Date().toISOString(),
  wallMs: +(performance.now() - tStart).toFixed(1),
  peakRssBytes: process.memoryUsage().rss,
};
const outName = smoke ? 'results-smoke.json' : 'results.json';
writeFileSync(join(here, outName), JSON.stringify(results, null, 1));
log(`wrote ${outName} wallMs ${results.wallMs} totalEvals ${totalEvals}`);
