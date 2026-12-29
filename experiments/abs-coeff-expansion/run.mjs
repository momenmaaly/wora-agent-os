// Abs coefficient-expansion runner (2x2 retention x range). See
// PREREG.md (sha256
// 9d6387142340cf50002975b4aa8ea214c44ca130b5637d1e004c1fad647c00fb,
// frozen before this code/data). Gate figures print before arm
// accuracy; hard-gate failure writes gate/control numbers only and
// exits nonzero with no claim-arm scores. Learner arms receive
// examples only; truths/held-out exist only in generator/scoring
// code here. llm_assisted NOT RUN.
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
  SEED_DOMAIN, deriveSeed, generateAllTasks, makeDiscoveryTruth,
  shuffledExamples, inRangeStratum,
} from './generator.mjs';
import { discoveryBeam, SIGNATURE_CAP, SCAN_BOUND } from './diverse.mjs';

void predictG0; void nodeByRender; void predictTerms;
const here = dirname(fileURLToPath(import.meta.url));
const smoke = process.argv.includes('--smoke');
const domain = smoke ? `${SEED_DOMAIN}-smoke` : SEED_DOMAIN;
const DISC_EVAL_CAP = 20_000_000;
const DISC_WALL_CAP_MS = 120_000;
const ENVELOPE = 9_000_000_000;
const WALL_ENVELOPE_MS = 3 * 60 * 60 * 1000;
const startedAt = new Date().toISOString();
const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const tStart = performance.now();
const log = (...a) => console.log(...a);

const { tasks, derivedSeeds } = generateAllTasks({ domain, smoke });
log(`tasks ${tasks.length} domain ${domain} smoke ${smoke}`);

// ---------- design-input table (truths only) ----------
const design = {};
for (const t of tasks) {
  const key = `${t.subtest}:${t.group}:${t.family}`;
  design[key] ??= { n: 0, excludedDraws: 0, params: new Set(), firstParam: {}, modeShareSum: 0, inRange: 0, outOfRange: 0 };
  const d = design[key];
  d.n += 1; d.excludedDraws += t.excludedDraws;
  d.params.add(t.params.join(','));
  if (inRangeStratum(t.params)) d.inRange += 1; else d.outOfRange += 1;
  d.firstParam[t.params[0]] = (d.firstParam[t.params[0]] ?? 0) + 1;
  const counts = {};
  for (const e of t.heldout) counts[e.y] = (counts[e.y] ?? 0) + 1;
  d.modeShareSum += Math.max(...Object.values(counts)) / t.heldout.length;
}
const designTable = Object.fromEntries(Object.entries(design).map(([k, d]) => [k, {
  n: d.n, excludedDegenerateDraws: d.excludedDraws,
  distinctParams: d.params.size, firstParamDistribution: d.firstParam,
  inRange: d.inRange, outOfRange: d.outOfRange,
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
function discoveryArm(task, examples, libraryOverride, ranking, expandedXZ = false) {
  const r = ranking === 'old-frozen'
    ? nativeDiscovery(examples, libraryOverride, {
      beamWidth: 64, maxDepth: 5, evalCap: DISC_EVAL_CAP, wallCapMs: DISC_WALL_CAP_MS,
    })
    : discoveryBeam(examples, libraryOverride, {
      ranking, beamWidth: 64, maxDepth: 5, evalCap: DISC_EVAL_CAP,
      wallCapMs: DISC_WALL_CAP_MS, scanBound: SCAN_BOUND, expandedXZ,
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
        scanTruncations: r.scanTruncations ?? null,
        maxScannedPerDepth: r.maxScannedPerDepth ?? null,
        scannedCandidates: r.scannedCandidates ?? null,
        signatureEvaluations: r.signatureEvaluations ?? null,
        selectionComparisons: r.selectionComparisons ?? null,
        memoryDeltaBytes: r.memoryDeltaBytes ?? null,
        expandedXZ: r.expandedXZ ?? false,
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
  inRange: inRangeStratum(t.params),
  stratum: inRangeStratum(t.params) ? 'in' : 'out',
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

// Gate arms: shuffled_diverse_expanded, empty, supplied on every task.
for (const t of tasks) {
  const row = rows.get(t.id);
  row.arms.shuffled_diverse_expanded = discoveryArm(t, t.shuffledTraining, null, 'diverse', true).scored;
  log(`gate-arms ${t.id} shuffled_diverse_expanded solved=${row.arms.shuffled_diverse_expanded.solved} fa=${row.arms.shuffled_diverse_expanded.falseAcceptance} status=${row.arms.shuffled_diverse_expanded.status}`);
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
    scannedCandidates: a.reduce((s, x) => s + (x.scannedCandidates ?? 0), 0),
    scanTruncations: a.reduce((s, x) => s + (x.scanTruncations ?? 0), 0),
    scanTruncationTasks: a.filter((x) => (x.scanTruncations ?? 0) > 0).length,
    maxScannedPerDepth: a.reduce((s, x) => Math.max(s, x.maxScannedPerDepth ?? 0), 0),
    budgetExhausted: a.filter((x) => x.status === 'budget_exhausted').length,
  };
}

// Hard gates G1-G3 (G4 after claim arms for cap maxima).
const gate = {};
{
  const oogRows = [...rows.values()];
  gate.G1 = {
    oogCertificatesPass: oogRows.filter((r) => r.certificate.matchingPrograms === 0).length,
    oogN: oogRows.length,
  };
  gate.G1.pass = gate.G1.oogCertificatesPass === gate.G1.oogN;
  gate.G2 = { ...leakage, seedAuditOk, derivedSeeds: derivedSeeds.length };
  gate.G2.pass = leakage.overlap === 0 && leakage.exactKeyHits === 0
    && leakage.probeViolations === 0 && leakage.constantTraining === 0
    && leakage.shufflePermutationFailures === 0 && seedAuditOk;
  const g3 = { families: {}, pass: true };
  for (const subtest of ['discovery']) {
    const shuffledArm = 'shuffled_diverse_expanded';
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
      // PREREG G3: supplied solved 0 every family, accepted <=1
      // per family (abs n=48 keeps <=1, stricter).
      if (su.solved !== 0) g3.pass = false;
      if (su.accepted > 1) g3.pass = false;
    }
    g3[`${subtest}EmptyPooledExcess`] = +(pooledExcess / pooledN).toFixed(6);
    if (g3[`${subtest}EmptyPooledExcess`] > 0.025) g3.pass = false;
  }
  gate.G3 = g3;
}
log(`GATE G1 ${JSON.stringify(gate.G1)}`);
log(`GATE G2 ${JSON.stringify(gate.G2)}`);
log(`GATE G3 pass=${gate.G3.pass} discExcess=${gate.G3.discoveryEmptyPooledExcess}`);
for (const [k, v] of Object.entries(gate.G3.families)) log(`GATE G3 ${k} ${JSON.stringify(v)}`);

const provenance = {
  preregPath: 'PREREG.md', preregSha256: shaFile(join(here, 'PREREG.md')),
  runId: `${domain}-${startedAt}`,
  branch: 'research/abs-coeff-expansion',
  baseBranch: 'research/discovery-replication',
  baseCommit: '163fd284484de37ee920d688305db7ce773bbe75',
  landingNote: 'branch creation/push approval-blocked 2026-12-25 night; landing owed in frozen order (prereg alone, then code/evidence, then raw results) stacked on research/discovery-replication head 163fd284484de37ee920d688305db7ce773bbe75 (verify head first), draft PR base research/discovery-replication, gate-first comment, Instinct item34',
  provenanceLimitation: 'commit order does not prove prereg-before-data; frozen hashes carry it',
  seedDomain: domain,
  seedFormula: `uint32BE(SHA256("${domain}:"+kind+":"+i))`,
  signatureCap: SIGNATURE_CAP, scanBound: SCAN_BOUND,
  expandedXZ: 'terms rendering exactly x or z coefficients {+-1,+-2,+-3}; constant {+-1..+-5}; all other terms {+-1,+-2}',
  codeSha256: {
    'lib.mjs': shaFile(join(here, 'lib.mjs')),
    'generator.mjs': shaFile(join(here, 'generator.mjs')),
    'diverse.mjs': shaFile(join(here, 'diverse.mjs')),
    'run.mjs': shaFile(join(here, 'run.mjs')),
    'test.mjs': shaFile(join(here, 'test.mjs')),
    'verify.mjs': shaFile(join(here, 'verify.mjs')),
  },
  libNote: 'lib.mjs byte-identical to frozen discovery-replication staging lib (sha256 c41d1a68827f807fcc95a8aca56013b5131b4f01d2a60165632820a0c8ec5059)',
  nodeVersion: process.version, platform: platform(), arch: arch(),
  cpus: cpus().length, startedAt, smoke,
  armsNotRun: { llm_assisted: 'NOT RUN (no spending authorization; never simulated)' },
  wrongLibrary, randomLibrary, wrongConstructionEvals,
  reuseAcquisitionFixedCostEvaluations: ACQUISITION_FIXED_COST_EVALUATIONS,
};

const hardGatePass = gate.G1.pass && gate.G2.pass && gate.G3.pass;
if (!hardGatePass && smoke) log('SMOKE hard-gate failure (diagnostic only, proceeding; full run would stop)');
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

// ---------- phase 2: claim arms (PREREG section 3) ----------
for (const t of tasks) {
  const row = rows.get(t.id);
  if (t.family === 'step_select') {
    row.arms.diverse_expanded = discoveryArm(t, t.training, null, 'diverse', true).scored;
  } else {
    row.arms.old_base = discoveryArm(t, t.training, null, 'old', false).scored;
    row.arms.diverse_base = discoveryArm(t, t.training, null, 'diverse', false).scored;
    const oldExpanded = discoveryArm(t, t.training, null, 'old', true);
    row.arms.old_expanded = oldExpanded.scored;
    const diverseExpanded = discoveryArm(t, t.training, null, 'diverse', true);
    row.arms.diverse_expanded = diverseExpanded.scored;
    if (t.family === 'abs_bilinear') {
      const diverseBeams = diverseExpanded.beamRendersByDepth;
      const oldBeams = oldExpanded.beamRendersByDepth;
      let diverged = false;
      for (let d = 0; d < Math.max(diverseBeams.length, oldBeams.length); d += 1) {
        if (JSON.stringify(diverseBeams[d] ?? null) !== JSON.stringify(oldBeams[d] ?? null)) diverged = true;
      }
      row.beamDiverged = diverged;
      row.capSkipTask = diverseExpanded.scored.capSkips > 0;
      row.arms.wrong_lib_diverse_expanded = discoveryArm(t, t.training, libraryFromRenders(wrongLibrary.renders), 'diverse', true).scored;
      row.arms.random_lib_diverse_expanded = discoveryArm(t, t.training, libraryFromRenders(randomLibrary.renders), 'diverse', true).scored;
      row.arms.reuse_canonical = discoveryArm(t, t.training, libraryFromRenders(CANONICAL_RENDERS), 'old-frozen').scored;
    }
    if (t.family === 'maxmin_square') {
      // Replica check (G5): old_base (ranking 'old', base) vs frozen
      // nativeDiscovery; replica evaluations counted in gateEvals.
      const replica = discoveryArm(t, t.training, null, 'old-frozen');
      gateEvals += replica.scored.evaluations;
      row.replicaEvaluations = replica.scored.evaluations;
      row.replicaOldMatchesFrozen = replica.scored.status === row.arms.old_base.status
        && JSON.stringify(replica.scored.program) === JSON.stringify(row.arms.old_base.program)
        && replica.scored.evaluations === row.arms.old_base.evaluations;
    }
  }
  row.arms.retrieval = simpleArm(t, t.training, 'retrieval');
  log(`claim ${t.id} stratum=${row.stratum} old_base=${row.arms.old_base?.solved ?? '-'} diverse_base=${row.arms.diverse_base?.solved ?? '-'} old_expanded=${row.arms.old_expanded?.solved ?? '-'} diverse_expanded=${row.arms.diverse_expanded.solved} status=${row.arms.diverse_expanded.status} diverged=${row.beamDiverged ?? '-'}`);
}

// ---------- summaries, G4/G5, criteria, labels ----------
const summary = {};
for (const subtest of ['discovery']) {
  summary[subtest] = {};
  const keys = [...new Set(familyRows(subtest, null, null).map((r) => `${r.group}:${r.family}`))];
  for (const key of keys) {
    const [group, family] = key.split(':');
    const rs = familyRows(subtest, group, family);
    const armNames = [...new Set(rs.flatMap((r) => Object.keys(r.arms)))];
    summary[subtest][key] = Object.fromEntries(armNames.map((a) => [a, armStats(rs, a)]));
  }
  // No pooled aggregate: arm sets differ by family and PREREG
  // section 3 forbids an aggregate hiding a family/stratum.
}

// Per-stratum summaries (abs/maxmin in/out; step descriptive only).
summary.strata = {};
for (const family of ['abs_bilinear', 'maxmin_square', 'step_select']) {
  summary.strata[family] = {};
  for (const stratum of ['in', 'out']) {
    const rs = [...rows.values()].filter((r) => r.family === family && r.stratum === stratum);
    const armNames = [...new Set(rs.flatMap((r) => Object.keys(r.arms)))];
    summary.strata[family][stratum] = {
      n: rs.length,
      arms: Object.fromEntries(armNames.map((a) => [a, armStats(rs, a)])),
    };
  }
}

let maxDiscEvals = 0; let maxOracle = 0; let maxDiscWall = 0;
let totalEvals = gateEvals + wrongConstructionEvals;
for (const r of rows.values()) {
  for (const a of Object.values(r.arms)) {
    totalEvals += a.evaluations;
    maxDiscEvals = Math.max(maxDiscEvals, a.evaluations); maxDiscWall = Math.max(maxDiscWall, a.wallMs);
    maxOracle = Math.max(maxOracle, a.oracleQueries ?? 0);
  }
}
gate.G2.probeViolationsAfterClaim = leakage.probeViolations;
{
  const allRows = [...rows.values()];
  const armNames = [...new Set(allRows.flatMap((r) => Object.keys(r.arms)))];
  const perArm = {};
  for (const arm of armNames) {
    const a = allRows.map((r) => r.arms[arm]).filter(Boolean);
    perArm[arm] = {
      n: a.length,
      maxEvaluations: Math.max(...a.map((x) => x.evaluations)),
      maxWallMs: +Math.max(...a.map((x) => x.wallMs)).toFixed(1),
      maxScannedPerDepth: Math.max(0, ...a.map((x) => x.maxScannedPerDepth ?? 0)),
      scanTruncations: a.reduce((sum, x) => sum + (x.scanTruncations ?? 0), 0),
      scanTruncationTasks: a.filter((x) => (x.scanTruncations ?? 0) > 0).length,
      budgetExhausted: a.filter((x) => x.status === 'budget_exhausted').length,
    };
  }
  const elapsedMs = performance.now() - tStart;
  gate.G4 = {
    maxDiscoveryEvaluations: maxDiscEvals, discoveryCap: DISC_EVAL_CAP,
    maxDiscoveryWallMs: +maxDiscWall.toFixed(1), discoveryWallCapMs: DISC_WALL_CAP_MS,
    maxOracleQueries: maxOracle, oracleCap: 0,
    totalCountedEvaluations: totalEvals, envelope: ENVELOPE,
    elapsedWallMs: +elapsedMs.toFixed(1), wallEnvelopeMs: WALL_ENVELOPE_MS,
    scanBound: SCAN_BOUND,
    shuffledBudgetExhausted: allRows.filter((r) => r.arms.shuffled_diverse_expanded.status === 'budget_exhausted').length,
    shuffledN: rows.size,
    perArm,
    capsBind: {
      discoveryEvaluations: maxDiscEvals >= DISC_EVAL_CAP,
      discoveryWall: maxDiscWall >= DISC_WALL_CAP_MS,
      oracle: maxOracle > 0,
      envelope: totalEvals >= ENVELOPE,
      wallEnvelope: elapsedMs >= WALL_ENVELOPE_MS,
      scanBound: Object.values(perArm).some((x) => x.scanTruncations > 0),
    },
  };
  gate.G4.untestedLimits = Object.entries(gate.G4.capsBind)
    .filter(([, binds]) => !binds).map(([k]) => k);
  gate.G4.pass = maxDiscEvals <= DISC_EVAL_CAP && maxOracle === 0
    && totalEvals <= ENVELOPE && elapsedMs <= WALL_ENVELOPE_MS;
}

const absRows = familyRows('discovery', 'discovery', 'abs_bilinear');
const maxmin = familyRows('discovery', 'discovery', 'maxmin_square');
const stepRows = familyRows('discovery', 'step_guard', 'step_select');
const absIn = absRows.filter((r) => r.stratum === 'in');
const absOut = absRows.filter((r) => r.stratum === 'out');
gate.G5 = {
  absInRange: absIn.length, absInRangeMin: 16,
  absOutOfRange: absOut.length, absOutOfRangeMin: 16,
  absN: absRows.length,
  absBeamDiverged: absRows.filter((r) => r.beamDiverged).length, absBeamDivergedMin: 8,
  absCapSkipTasks: absRows.filter((r) => r.capSkipTask).length, absCapSkipMin: 8,
  replicaOldMatchesFrozen: maxmin.filter((r) => r.replicaOldMatchesFrozen).length,
  maxminN: maxmin.length,
};
gate.G5.pass = gate.G5.absInRange >= 16 && gate.G5.absOutOfRange >= 16
  && gate.G5.absBeamDiverged >= 8 && gate.G5.absCapSkipTasks >= 8
  && gate.G5.replicaOldMatchesFrozen === gate.G5.maxminN;

const criteria = {};
{
  const deAbs = armStats(absRows, 'diverse_expanded');
  const dbAbs = armStats(absRows, 'diverse_base');
  const oeAbs = armStats(absRows, 'old_expanded');
  const obAbs = armStats(absRows, 'old_base');
  const deAbsIn = armStats(absIn, 'diverse_expanded');
  const dbAbsIn = armStats(absIn, 'diverse_base');
  const deAbsOut = armStats(absOut, 'diverse_expanded');
  const dbAbsOut = armStats(absOut, 'diverse_base');
  const deMm = armStats(maxmin, 'diverse_expanded');
  const dbMm = armStats(maxmin, 'diverse_base');
  const deStep = armStats(stepRows, 'diverse_expanded');
  const stepSuccess = stepRows.filter((r) => r.arms.diverse_expanded.solved
    || !r.arms.diverse_expanded.accepted).length;
  const items = {
    rangeEffect: {
      diverseExpandedAbsSolved: deAbs.solved, floor: 28, n: deAbs.n,
      diverseBaseAbsSolved: dbAbs.solved,
      margin: deAbs.solved - dbAbs.solved, marginMin: 4,
      pass: deAbs.solved >= 28 && deAbs.solved >= dbAbs.solved + 4,
    },
    stratumAttribution: {
      outDiverseExpandedSolved: deAbsOut.solved, outN: absOut.length,
      outDiverseBaseSolved: dbAbsOut.solved,
      outMargin: deAbsOut.solved - dbAbsOut.solved, outMarginMin: 3,
      inDiverseExpandedSolved: deAbsIn.solved, inN: absIn.length,
      inDiverseBaseSolved: dbAbsIn.solved,
      inDelta: deAbsIn.solved - dbAbsIn.solved, inDeltaMin: -2,
      pass: deAbsOut.solved >= dbAbsOut.solved + 3
        && deAbsIn.solved >= dbAbsIn.solved - 2,
    },
    falseAcceptance: {
      diverseExpandedAbsFA: deAbs.falseAcceptance, absFAMax: 1,
      diverseExpandedMaxminFA: deMm.falseAcceptance, maxminFAMax: 1,
      stepFA: deStep.falseAcceptance, stepFAMax: 1,
      stepSuccess, stepSuccessMin: 20, stepN: stepRows.length,
      pass: deAbs.falseAcceptance <= 1 && deMm.falseAcceptance <= 1
        && deStep.falseAcceptance <= 1 && stepSuccess >= 20,
    },
    guard: {
      diverseExpandedMaxminSolved: deMm.solved, floor: 12, n: deMm.n,
      diverseBaseMaxminSolved: dbMm.solved,
      delta: deMm.solved - dbMm.solved, deltaMin: -2,
      pass: deMm.solved >= 12 && deMm.solved >= dbMm.solved - 2,
    },
    g5Minima: { pass: gate.G5.pass },
  };
  const retentionVerified = deAbs.solved > oeAbs.solved;
  const pass = Object.values(items).every((i) => i.pass);
  criteria.absCoeffExpansion = {
    items, pass: smoke ? null : pass,
    oldBaseAbsSolved: obAbs.solved,
    oldExpandedAbsSolved: oeAbs.solved,
    diverseExpandedAbsSolved: deAbs.solved,
    retentionAttribution: retentionVerified
      ? 'diverse_expanded > old_expanded on abs: retention advantage under expanded range reported as scoped descriptive improvement within this design'
      : 'old_expanded >= diverse_expanded on abs: retention advantage on abs under expanded range NOT VERIFIED; label narrows to range effect only',
    failureClassification: (pass || smoke) ? null
      : (!gate.G5.pass ? 'protocol (G5 exercised minima not met)'
        : 'learner/mechanism (criteria not met under exercised design)'),
  };
  criteria.absCoeffExpansion.label = smoke
    ? 'SMOKE — not evidence'
    : (pass
      ? 'PARTIALLY VERIFIED scoped (x/z linear-coefficient range expansion {+-1,+-2,+-3} within bounded-scan diverse beam, designer abs/maxmin families, clean examples; truth representability under expanded range is designer scaffolding)'
        + (retentionVerified ? '' : '; retention advantage on abs under expanded range NOT VERIFIED, label narrows to range effect only')
      : 'NOT VERIFIED as scoped');
}
log(`GATE G4 ${JSON.stringify(gate.G4)}`);
log(`GATE G5 ${JSON.stringify(gate.G5)}`);
log(`CRITERIA absCoeffExpansion ${JSON.stringify(criteria.absCoeffExpansion)}`);
for (const [family, strata] of Object.entries(summary.strata)) {
  for (const [stratum, v] of Object.entries(strata)) {
    for (const [arm, st] of Object.entries(v.arms)) {
      log(`STRATUM ${family} ${stratum} ${arm}: solved ${st.solved}/${st.n} accepted ${st.accepted} FA ${st.falseAcceptance}`);
    }
  }
}
for (const [subtest, fams] of Object.entries(summary)) {
  if (subtest === 'strata') continue;
  for (const [key, arms] of Object.entries(fams)) {
    for (const [arm, s] of Object.entries(arms)) {
      log(`ARM ${subtest} ${key} ${arm}: solved ${s.solved}/${s.n} accepted ${s.accepted} FA ${s.falseAcceptance} heldout ${s.heldoutCorrect}/${40 * s.n} evals ${s.evaluations} oracle ${s.oracleQueries} wallMs ${s.wallMs}`);
    }
  }
}

const results = {
  provenance, designTable, gate, hardGatePass, summary, criteria,
  labels: {
    absCoeffExpansionClaim: criteria.absCoeffExpansion.label,
    retentionAttribution: criteria.absCoeffExpansion.retentionAttribution,
    priorDiscoveryReplicationLabels: 'unchanged; no upgrade',
    generalNativeLearning: 'NOT VERIFIED',
    generalAutonomousResearch: 'NOT VERIFIED',
    storage: 'NOT SCORED here (no store written)',
    retrieval: 'control only, infrastructure',
    acquisition: 'NOT SCORED here (oracle queries 0); autonomous acquisition NOT VERIFIED',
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
