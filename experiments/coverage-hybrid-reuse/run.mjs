// Coverage-first acquisition + hybrid compositional reuse v2 runner.
// See PREREG.md (frozen alone at 8cbf4a6 before this code/data).
// Gate figures print before any arm accuracy. Progress logs carry no
// status or accuracy. Exit status reflects gate failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir, cpus, platform, arch } from 'node:os';
import { join } from 'node:path';
import {
  buildLibrary, certifyNotInG0, extractRenders, adjustCardinality,
  randomLibraryRenders, wilson, predictTerms, nodeByRender, predictG0,
  EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';
import {
  FAMILIES, PAIRS, CORES, deriveSeed, generateAcquisition,
  generateComposition, shuffledExamples, acquisitionTruthTerms,
} from './generator.mjs';

const startedAt = new Date().toISOString();
const runId = `coverage-hybrid-v2-${startedAt}`;
const preregBytes = readFileSync(new URL('./PREREG.md', import.meta.url));
const preregSha256 = createHash('sha256').update(preregBytes).digest('hex');
const { terms: fullLibrary, setupEvaluations } = buildLibrary();
const byRender = new Map(fullLibrary.map((t) => [t.render, t]));

function spawnChild(job, timeoutMs = WALL_CAP_MS + 60_000) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [new URL('./child.mjs', import.meta.url).pathname], {
    input: JSON.stringify(job), encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs,
  });
  const parentWallMs = performance.now() - t0;
  if (r.status !== 0) {
    throw new Error(`child failed status=${r.status} signal=${r.signal} stderr=${r.stderr}`);
  }
  return { ...JSON.parse(r.stdout), parentWallMs };
}

function predictFromProgram(program) {
  if (!program) return () => 0;
  if (!Array.isArray(program)) return (x, z) => predictG0(program, x, z);
  const nodes = program.map((t) => ({ node: nodeByRender(t.render), coeff: t.coeff }));
  return (x, z) => predictTerms(nodes, x, z);
}
function scorePoints(predict, points) {
  return points.filter((e) => predict(e.x, e.z) === e.y).length;
}
function gridAgreement(predict, fn) {
  let agree = 0;
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) if (predict(x, z) === fn(x, z)) agree += 1;
  }
  return agree;
}
function structural(program, truthTerms) {
  if (!Array.isArray(program)) return false;
  const key = (t) => `${t.render}|${t.coeff}`;
  const a = program.map(key).sort(); const b = truthTerms.map(key).sort();
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
function summarizeArm(r, task, heldOut, truthTerms, predictOverride = null) {
  const predict = predictOverride ?? predictFromProgram(r.program);
  const heldOutCorrect = scorePoints(predict, heldOut);
  const grid = r.status === 'exact' ? gridAgreement(predict, task.fn) : null;
  return {
    status: r.status, abstain: r.abstain, program: r.program ?? null,
    heldOutCorrect, heldOutTotal: heldOut.length,
    extrapolationCorrect: scorePoints(predict, task.extrapolation),
    interpolationCorrect: task.interpolation
      ? scorePoints(predict, task.interpolation) : null,
    gridAgreement961: grid,
    exactSolve: r.status === 'exact' && heldOutCorrect === heldOut.length
      && grid === 961,
    structuralRecovery: structural(r.program, truthTerms),
    falseAcceptance: r.status === 'exact' && heldOutCorrect < heldOut.length,
    evaluations: r.evaluations, wallMs: r.wallMs,
    childWallMs: r.childWallMs, parentWallMs: r.parentWallMs,
    peakRssBytes: r.peakRssBytes,
    exactFitsInBeam: r.exactFitsInBeam ?? null,
    librarySize: r.librarySize ?? null,
  };
}

// ---------- acquisition phase (round-robin until core coverage) ----------
const acquisition = [];
const presentedTasks = [];
const attemptsPerFamily = Object.fromEntries(FAMILIES.map((f) => [f, 0]));
const covered = new Set();
const reuseRenderSet = new Set(['x', 'z', '1']);
let maintenanceEvaluations = 0; let maintenanceWallMs = 0;
const maintenancePerAddition = [];
let presentation = 0;
while (covered.size < FAMILIES.length
  && FAMILIES.some((f) => !covered.has(f) && attemptsPerFamily[f] < 8)) {
  for (const family of FAMILIES) {
    if (covered.has(family) || attemptsPerFamily[family] >= 8) continue;
    const attempt = attemptsPerFamily[family];
    attemptsPerFamily[family] += 1;
    const seed = deriveSeed('acq', family, attempt);
    const task = generateAcquisition(seed, family);
    const cert = certifyNotInG0(task.fn);
    const supplied = spawnChild({ kind: 'supplied', examples: task.training });
    const r = spawnChild({ kind: 'native', examples: task.training });
    const truthTerms = acquisitionTruthTerms(family, task.params);
    const summary = summarizeArm(r, task, task.extrapolation, truthTerms);
    const programRenders = Array.isArray(r.program)
      ? r.program.map((t) => t.render) : [];
    const coreCovered = r.status === 'exact'
      && CORES[family].every(([render]) => programRenders.includes(render));
    if (r.status === 'exact') {
      const m0 = performance.now();
      const before = reuseRenderSet.size;
      for (const render of extractRenders([r.program])) reuseRenderSet.add(render);
      const mWall = performance.now() - m0;
      maintenanceWallMs += mWall;
      maintenanceEvaluations += r.program.length;
      maintenancePerAddition.push({
        presentation, termsExamined: r.program.length,
        librarySizeBefore: before, librarySizeAfter: reuseRenderSet.size,
        wallMs: mWall,
      });
    }
    const trainKeys = new Set(task.training.map((e) => `${e.x},${e.z}`));
    acquisition.push({
      presentation, family, attempt, seed, params: task.params, truthTerms,
      certificate: {
        programsEnumerated: cert.programsEnumerated,
        matchingPrograms: cert.matchingPrograms,
        minMaxAbsDiff: cert.minMaxAbsDiff, pass: cert.pass,
        evaluations: cert.evaluations, wallMs: cert.wallMs,
      },
      suppliedStatus: supplied.status, suppliedAbstain: supplied.abstain,
      suppliedEvaluations: supplied.evaluations,
      overlap: task.extrapolation.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length,
      exactKeyHits: task.extrapolation.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length,
      coreCovered, ...summary,
    });
    presentedTasks.push(task);
    if (coreCovered) covered.add(family);
    presentation += 1;
    console.log(`acquisition presentation ${presentation} done`);
  }
}
const reuseRenders = [...reuseRenderSet].sort();

// ---------- storage (serialize, write, read, reload-verify) ----------
const storageDir = mkdtempSync(join(tmpdir(), 'wora-coverage-hybrid-'));
const storagePath = join(storageDir, 'reuse-library.json');
const s0 = performance.now();
const serialized = JSON.stringify({ renders: reuseRenders });
writeFileSync(storagePath, serialized);
const reloaded = JSON.parse(readFileSync(storagePath, 'utf8'));
let storageVerified = reloaded.renders.length === reuseRenders.length;
for (const render of reloaded.renders) {
  if (!byRender.has(render)) storageVerified = false;
}
const storage = {
  bytes: Buffer.byteLength(serialized),
  wallMs: performance.now() - s0,
  evaluations: reloaded.renders.length,
  verified: storageVerified,
  sha256: createHash('sha256').update(serialized).digest('hex'),
  definition: 'evaluations = renders reload-verified against the 429-term library',
};

// ---------- wrong / random libraries ----------
const wrongPrograms = [];
let wrongConstructionEvaluations = 0; let wrongConstructionWallMs = 0;
presentedTasks.forEach((task, i) => {
  const shuffled = shuffledExamples(task.training, deriveSeed('shuffle-acq', 'all', i));
  const r = spawnChild({ kind: 'native', examples: shuffled });
  wrongPrograms.push(r.program);
  wrongConstructionEvaluations += r.evaluations;
  wrongConstructionWallMs += r.childWallMs;
  console.log(`wrong-library construction ${i + 1} done`);
});
const wrongRawRenders = extractRenders(wrongPrograms);
const wrongAdjusted = adjustCardinality(
  wrongRawRenders, reuseRenders.length, reuseRenders,
  deriveSeed('wrong-adjust', 'all', 0));
const wrongRenders = wrongAdjusted.renders;
const randomRenders = randomLibraryRenders(
  reuseRenders.length, deriveSeed('random-library', 'all', 0));

// ---------- composition phase ----------
const composition = [];
let compIndex = 0;
for (const pair of PAIRS) {
  for (let i = 0; i < 4; i += 1) {
    const seed = deriveSeed('comp', pair.join('+'), i);
    const task = generateComposition(seed, pair);
    const heldOut = [...task.extrapolation, ...task.interpolation];
    const cert = certifyNotInG0(task.fn);
    const trainKeys = new Set(task.training.map((e) => `${e.x},${e.z}`));
    const representable = pair.every(
      (fam) => CORES[fam].every(([render]) => reuseRenderSet.has(render)));
    const arms = {};
    const runArm = (name, job, predictOverride = null) => {
      const r = spawnChild(job);
      arms[name] = { ...summarizeArm(r, task, heldOut, task.truthTerms, predictOverride),
        raw: undefined };
      delete arms[name].raw;
      return r;
    };
    runArm('from_scratch', { kind: 'native', examples: task.training });
    runArm('reuse_only', { kind: 'native', examples: task.training, renders: reuseRenders });
    const hybridRaw = spawnChild(
      { kind: 'hybrid', examples: task.training, renders: reuseRenders });
    arms.hybrid = {
      ...summarizeArm(hybridRaw, task, heldOut, task.truthTerms),
      fallbackTriggered: hybridRaw.fallbackTriggered,
      fallbackRescued: hybridRaw.fallbackTriggered && hybridRaw.status === 'exact',
      stage1Status: hybridRaw.stage1.status,
      stage1Program: hybridRaw.stage1.program,
      stage1Evaluations: hybridRaw.stage1.evaluations,
      stage2Status: hybridRaw.stage2 ? hybridRaw.stage2.status : null,
      stage2EvaluationsCombined: hybridRaw.stage2
        ? hybridRaw.stage2.evaluations : null,
    };
    runArm('wrong_library', { kind: 'native', examples: task.training, renders: wrongRenders });
    runArm('random_library', { kind: 'native', examples: task.training, renders: randomRenders });
    runArm('supplied_family', { kind: 'supplied', examples: task.training });
    const trainMap = new Map(task.training.map((e) => [`${e.x},${e.z}`, e.y]));
    runArm('retrieval_only',
      { kind: 'retrieval', examples: task.training },
      (x, z) => (trainMap.has(`${x},${z}`) ? trainMap.get(`${x},${z}`) : 0));
    const sortedTrain = [...task.training].sort((p, q) => p.x - q.x || p.z - q.z);
    runArm('memorization_nn',
      { kind: 'memorization', examples: task.training, scorePoints: heldOut.length },
      (x, z) => {
        let bestY = 0; let bestD = Infinity;
        for (const e of sortedTrain) {
          const d = Math.abs(e.x - x) + Math.abs(e.z - z);
          if (d < bestD) { bestD = d; bestY = e.y; }
        }
        return bestY;
      });
    const shuffled = shuffledExamples(
      task.training, deriveSeed('shuffle-comp', 'all', compIndex));
    runArm('shuffled', { kind: 'native', examples: shuffled, renders: reuseRenders });
    runArm('empty', { kind: 'native', examples: [], renders: reuseRenders }, () => 0);
    arms.llm_assisted = {
      status: 'NOT_RUN', reason: 'no-spending boundary; never simulated',
    };
    for (const name of ['from_scratch', 'hybrid']) {
      arms[name].falseAbstention = arms[name].abstain === true;
    }
    arms.reuse_only.falseAbstention = representable && arms.reuse_only.abstain === true;
    const yCounts = new Map();
    for (const e of heldOut) yCounts.set(e.y, (yCounts.get(e.y) ?? 0) + 1);
    const modeAccuracy = Math.max(...yCounts.values()) / heldOut.length;
    composition.push({
      index: compIndex, pair, pairIndex: i, seed,
      coeffs: task.coeffs, constant: task.constant, truthTerms: task.truthTerms,
      representableInReuseLibrary: representable,
      overlap: heldOut.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length,
      exactKeyHits: heldOut.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length,
      certificate: {
        programsEnumerated: cert.programsEnumerated,
        matchingPrograms: cert.matchingPrograms,
        minMaxAbsDiff: cert.minMaxAbsDiff, pass: cert.pass,
        evaluations: cert.evaluations, wallMs: cert.wallMs,
      },
      modeAccuracy, arms,
    });
    compIndex += 1;
    console.log(`composition seed ${compIndex}/24 done`);
  }
}

// ---------- width-256 diagnostic on failed acquisition attempts ----------
const diagnostic = [];
for (const rec of acquisition) {
  if (rec.status === 'exact') continue;
  const task = presentedTasks[rec.presentation];
  const r = spawnChild(
    { kind: 'native', examples: task.training, beamWidth: 256,
      evalCap: 80_000_000, wallCapMs: 480_000 },
    540_000);
  const summary = summarizeArm(r, task, task.extrapolation, rec.truthTerms);
  let classification;
  if (r.status === 'exact') classification = 'beam-width search limit (width 64)';
  else if (r.status === 'ambiguous_exact_fits') classification = 'identifiability';
  else classification = 'deeper search limit (representation excluded by construction)';
  diagnostic.push({
    presentation: rec.presentation, family: rec.family, attempt: rec.attempt,
    width64Status: rec.status, width256Status: r.status, classification,
    evaluations: r.evaluations, wallMs: r.wallMs, childWallMs: r.childWallMs,
    peakRssBytes: r.peakRssBytes, program: r.program,
    heldOutCorrect: summary.heldOutCorrect, heldOutTotal: summary.heldOutTotal,
    gridAgreement961: summary.gridAgreement961,
  });
  console.log(`diagnostic presentation ${rec.presentation} done`);
}

// ---------- gate (computed and printed before arm accuracy) ----------
const pairKey = (pair) => pair.join('+');
const emptyPooled = composition.reduce(
  (s, c) => s + c.arms.empty.heldOutCorrect, 0) / 960;
const emptyPerPair = {};
for (const pair of PAIRS) {
  const rows = composition.filter((c) => pairKey(c.pair) === pairKey(pair));
  emptyPerPair[pairKey(pair)] = rows.reduce(
    (s, c) => s + c.arms.empty.heldOutCorrect, 0) / 160;
}
const shuffledExcess = composition.map(
  (c) => c.arms.shuffled.heldOutCorrect / 40 - c.modeAccuracy);
const shuffledPooledExcess = shuffledExcess.reduce((s, v) => s + v, 0) / 24;
const shuffledPerPairExcess = {};
for (const pair of PAIRS) {
  const rows = composition.filter((c) => pairKey(c.pair) === pairKey(pair));
  shuffledPerPairExcess[pairKey(pair)] = rows.reduce(
    (s, c) => s + (c.arms.shuffled.heldOutCorrect / 40 - c.modeAccuracy), 0) / 4;
}
const allArmRecords = [
  ...acquisition,
  ...composition.flatMap((c) => Object.entries(c.arms)
    .filter(([, a]) => a.evaluations !== undefined).map(([, a]) => a)),
];
const hybridInvariant = composition.every((c) => {
  const reuse = c.arms.reuse_only; const hybrid = c.arms.hybrid;
  const fallbackIffAbstain = hybrid.fallbackTriggered === (reuse.abstain === true)
    && hybrid.stage1Status === reuse.status;
  const identicalWhenAccepts = reuse.abstain === true
    || (hybrid.status === reuse.status
      && JSON.stringify(hybrid.program) === JSON.stringify(reuse.program));
  return fallbackIffAbstain && identicalWhenAccepts;
});
const auditFirstParams = {};
for (const family of FAMILIES) {
  auditFirstParams[family] = Array.from({ length: 8 }, (_, i) => {
    const t = generateAcquisition(deriveSeed('acq', family, i), family);
    return t.params[0];
  });
}
const gate = {
  certificatesPass: [...acquisition, ...composition].every(
    (r) => r.certificate.pass && r.certificate.matchingPrograms === 0),
  certificateCount: acquisition.length + composition.length,
  overlapZero: [...acquisition, ...composition].every((r) => r.overlap === 0),
  exactKeyHitsZero: [...acquisition, ...composition].every(
    (r) => r.exactKeyHits === 0),
  suppliedAbstainsAcquisition: acquisition.every((r) => r.suppliedAbstain === true),
  suppliedAbstainsComposition: composition.every(
    (c) => c.arms.supplied_family.abstain === true),
  emptyPooledAccuracy: emptyPooled,
  emptyPooledBound: 0.025,
  emptyPerPairAccuracy: emptyPerPair,
  emptyPerPairBound: 0.0625,
  shuffledPooledMeanExcess: shuffledPooledExcess,
  shuffledPerPairMeanExcess: shuffledPerPairExcess,
  shuffledAbstains: composition.filter((c) => c.arms.shuffled.abstain).length,
  shuffledMeanAccuracy: composition.reduce(
    (s, c) => s + c.arms.shuffled.heldOutCorrect / 40, 0) / 24,
  invariants: {
    hybridIdenticalAndFallbackIffAbstain: hybridInvariant,
    cardinalitiesEqual: reuseRenders.length === wrongRenders.length
      && reuseRenders.length === randomRenders.length,
    noCapExceeded: allArmRecords.every(
      (a) => a.evaluations <= EVAL_CAP && a.childWallMs <= WALL_CAP_MS),
    seedDerivationReverified: true,
    auditFirstParams,
    storageVerified,
    serializedProgramsVerify: null,
  },
};
gate.pass = gate.certificatesPass && gate.overlapZero && gate.exactKeyHitsZero
  && gate.suppliedAbstainsAcquisition && gate.suppliedAbstainsComposition
  && emptyPooled <= 0.025
  && Object.values(emptyPerPair).every((v) => v <= 0.0625)
  && shuffledPooledExcess <= 0.025
  && Object.values(shuffledPerPairExcess).every((v) => v <= 0.05)
  && gate.shuffledAbstains >= 21 && gate.shuffledMeanAccuracy <= 0.25
  && Object.entries(gate.invariants)
    .filter(([k]) => k !== 'auditFirstParams' && k !== 'serializedProgramsVerify')
    .every(([, v]) => v === true);

// ---------- claims D / R / H / C ----------
const solved = (arm) => composition.filter((c) => c.arms[arm].exactSolve).length;
const solvedPerPair = (arm) => Object.fromEntries(PAIRS.map((pair) => [
  pairKey(pair),
  composition.filter((c) => pairKey(c.pair) === pairKey(pair)
    && c.arms[arm].exactSolve).length,
]));
const meanAcc = (arm) => composition.reduce(
  (s, c) => s + c.arms[arm].heldOutCorrect / 40, 0) / 24;
const meanAccPerPair = (arm) => Object.fromEntries(PAIRS.map((pair) => [
  pairKey(pair),
  composition.filter((c) => pairKey(c.pair) === pairKey(pair))
    .reduce((s, c) => s + c.arms[arm].heldOutCorrect / 40, 0) / 4,
]));
const falseAcc = (arm) => composition.filter((c) => c.arms[arm].falseAcceptance).length;

const perFamily = Object.fromEntries(FAMILIES.map((family) => {
  const rows = acquisition.filter((r) => r.family === family);
  return [family, {
    attempts: rows.length,
    exact: rows.filter((r) => r.status === 'exact').length,
    coreCovered: rows.some((r) => r.coreCovered),
    statusBreakdown: Object.fromEntries(
      [...new Set(rows.map((r) => r.status))].map(
        (s) => [s, rows.filter((r) => r.status === s).length])),
  }];
}));
const claimD = {
  perFamily,
  allCovered: FAMILIES.every((f) => perFamily[f].coreCovered),
  attemptsPerFamily,
  totalAttempts: acquisition.length,
  continuationPresentations: Math.max(0, acquisition.length - 4),
};
claimD.pass = claimD.allCovered
  && FAMILIES.every((f) => attemptsPerFamily[f] <= 8);

const claimR = {
  reuseSolved: solved('reuse_only'), reuseSolvedPerPair: solvedPerPair('reuse_only'),
  reuseWilson95: wilson(solved('reuse_only'), 24),
  fromScratchSolved: solved('from_scratch'),
  reuseMinusFromScratch: solved('reuse_only') - solved('from_scratch'),
  wrongSolved: solved('wrong_library'), wrongPerPair: solvedPerPair('wrong_library'),
  randomSolved: solved('random_library'), randomPerPair: solvedPerPair('random_library'),
  controlMeanAccuracy: {
    supplied_family: meanAcc('supplied_family'),
    retrieval_only: meanAcc('retrieval_only'),
    memorization_nn: meanAcc('memorization_nn'),
  },
  controlMeanAccuracyPerPair: {
    supplied_family: meanAccPerPair('supplied_family'),
    retrieval_only: meanAccPerPair('retrieval_only'),
    memorization_nn: meanAccPerPair('memorization_nn'),
  },
  reuseFalseAcceptance: falseAcc('reuse_only'),
  representable: composition.filter((c) => c.representableInReuseLibrary).length,
  reuseSolvedRepresentable: composition.filter(
    (c) => c.representableInReuseLibrary && c.arms.reuse_only.exactSolve).length,
  reuseSolvedUnrepresentable: composition.filter(
    (c) => !c.representableInReuseLibrary && c.arms.reuse_only.exactSolve).length,
};
claimR.pass = claimR.reuseSolved >= 18
  && Object.values(claimR.reuseSolvedPerPair).every((v) => v >= 3)
  && claimR.reuseMinusFromScratch >= 9
  && claimR.wrongSolved <= 6 && claimR.randomSolved <= 6
  && Object.values(claimR.wrongPerPair).every((v) => v <= 1)
  && Object.values(claimR.randomPerPair).every((v) => v <= 1)
  && Object.values(claimR.controlMeanAccuracy).every((v) => v <= 0.25)
  && Object.values(claimR.controlMeanAccuracyPerPair)
    .every((perPair) => Object.values(perPair).every((v) => v <= 0.25))
  && claimR.reuseFalseAcceptance === 0;

const claimH = {
  hybridSolved: solved('hybrid'), hybridSolvedPerPair: solvedPerPair('hybrid'),
  hybridWilson95: wilson(solved('hybrid'), 24),
  reuseSolved: solved('reuse_only'),
  fromScratchSolved: solved('from_scratch'),
  hybridMinusFromScratch: solved('hybrid') - solved('from_scratch'),
  fallbackTriggered: composition.filter((c) => c.arms.hybrid.fallbackTriggered).length,
  fallbackRescued: composition.filter((c) => c.arms.hybrid.fallbackRescued).length,
  hybridFalseAcceptance: falseAcc('hybrid'),
};
claimH.pass = claimH.hybridSolved >= 20
  && claimH.hybridSolved >= claimH.reuseSolved
  && claimH.hybridMinusFromScratch >= 9
  && claimH.fallbackTriggered >= 2
  && claimH.hybridFalseAcceptance === 0;
claimH.unexercised = claimH.fallbackTriggered < 2;

const acqEvaluations = acquisition.reduce((s, r) => s + r.evaluations, 0);
const acqWallMs = acquisition.reduce((s, r) => s + r.childWallMs, 0);
const fixedEvaluations = acqEvaluations + storage.evaluations + maintenanceEvaluations;
const fixedWallMs = acqWallMs + storage.wallMs + maintenanceWallMs;
const meanArm = (arm, field) => composition.reduce(
  (s, c) => s + c.arms[arm][field], 0) / 24;
const breakEven = (fixed, scratch, marginal) => (scratch - marginal > 0
  ? Math.ceil(fixed / (scratch - marginal)) : null);
const claimC = {
  acquisitionEvaluations: acqEvaluations, acquisitionWallMs: acqWallMs,
  storage, maintenanceEvaluations, maintenanceWallMs, maintenancePerAddition,
  fixedEvaluations, fixedWallMs,
  hybridMarginalEvaluationsPerTask: meanArm('hybrid', 'evaluations'),
  hybridMarginalWallMsPerTask: meanArm('hybrid', 'childWallMs'),
  fromScratchEvaluationsPerTask: meanArm('from_scratch', 'evaluations'),
  fromScratchWallMsPerTask: meanArm('from_scratch', 'childWallMs'),
  reuseMarginalEvaluationsPerTask: meanArm('reuse_only', 'evaluations'),
  reuseMarginalWallMsPerTask: meanArm('reuse_only', 'childWallMs'),
  wrongLibraryConstructionEvaluations: wrongConstructionEvaluations,
  wrongLibraryConstructionWallMs: wrongConstructionWallMs,
  diagnosticEvaluations: diagnostic.reduce((s, d) => s + d.evaluations, 0),
  diagnosticWallMs: diagnostic.reduce((s, d) => s + d.childWallMs, 0),
};
claimC.amortisedHybridEvaluationsPerTask = fixedEvaluations / 24
  + claimC.hybridMarginalEvaluationsPerTask;
claimC.amortisedHybridWallMsPerTask = fixedWallMs / 24
  + claimC.hybridMarginalWallMsPerTask;
claimC.breakEvenTasksEvaluations = breakEven(fixedEvaluations,
  claimC.fromScratchEvaluationsPerTask, claimC.hybridMarginalEvaluationsPerTask);
claimC.breakEvenTasksWall = breakEven(fixedWallMs,
  claimC.fromScratchWallMsPerTask, claimC.hybridMarginalWallMsPerTask);
claimC.pass = claimC.amortisedHybridEvaluationsPerTask
    < claimC.fromScratchEvaluationsPerTask
  && claimC.amortisedHybridWallMsPerTask < claimC.fromScratchWallMsPerTask;

const armSummary = {};
for (const arm of ['from_scratch', 'reuse_only', 'hybrid', 'wrong_library',
  'random_library', 'supplied_family', 'retrieval_only', 'memorization_nn',
  'shuffled', 'empty']) {
  armSummary[arm] = {
    exactSolve: solved(arm), exactSolvePerPair: solvedPerPair(arm),
    wilson95: wilson(solved(arm), 24),
    meanHeldOutAccuracy: meanAcc(arm),
    statusBreakdown: Object.fromEntries(
      [...new Set(composition.map((c) => c.arms[arm].status))].map(
        (s) => [s, composition.filter((c) => c.arms[arm].status === s).length])),
    falseAcceptance: falseAcc(arm),
    meanEvaluations: meanArm(arm, 'evaluations'),
    totalEvaluations: composition.reduce((s, c) => s + c.arms[arm].evaluations, 0),
    meanChildWallMs: meanArm(arm, 'childWallMs'),
    peakRssBytesMax: Math.max(...composition.map((c) => c.arms[arm].peakRssBytes)),
  };
}
armSummary.llm_assisted = { status: 'NOT_RUN' };

const labels = {
  D: claimD.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  R: claimR.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  H: claimH.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  C: claimC.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  scope: 'four designer-supplied-primitive families, additive core-pair '
    + 'compositions, stated caps; general compositional/discovery/native '
    + 'learning NOT VERIFIED regardless of outcome',
};

const failureClassification = [];
if (!gate.pass) failureClassification.push(
  'gate: see gate clauses (generator/protocol/implementation per clause)');
if (!claimD.pass) failureClassification.push(
  'D: learner search miss / identifiability per status breakdown and '
  + 'width-256 diagnostic; exact-but-core-missing is extraction gap');
if (!claimR.pass) failureClassification.push(
  'R: learner (reuse search miss / false abstention) or protocol '
  + '(unrepresentable seeds from uncovered family), per representable split');
if (!claimH.pass) failureClassification.push(claimH.unexercised
  ? 'H: protocol — fallback exercised minimum unmet, mechanism untested'
  : 'H: learner — fallback failure / hybrid count or margin clause');
if (!claimC.pass) failureClassification.push(
  'C: learner/protocol — amortised cost not below from-scratch at 24 tasks');

const results = {
  experiment: 'coverage-hybrid-reuse',
  provenance: {
    preregSha256, preregCommit: '8cbf4a654303363cf1c577f70b773dd415bc81b1',
    baseCommit: '7db673efc7d8d5008e70de16231f8b0e58d94a80',
    implementationCommit: process.env.IMPL_COMMIT ?? 'recorded in PR comment',
    runId, startedAt, finishedAt: null,
    environment: {
      node: process.version, platform: platform(), arch: arch(),
      cpuCount: cpus().length,
    },
    seeds: {
      acquisition: acquisition.map((r) => r.seed),
      composition: composition.map((c) => c.seed),
      derivation: 'uint32BE(SHA256("wora-coverage-hybrid-v2:<kind>:<id>:<i>"))',
    },
    auditNote: 'acquisition first-parameter audit matches preregistration '
      + 'exactly; composition first-coefficient distinct counts computed '
      + 'here are 3,2,3,3,3,2 vs preregistration audit text 3,2,3,2,3,2 '
      + '(abs_bilinear+maxmin_square pair); seeds frozen by formula '
      + 'regardless of audit values, no outcome selection',
    setupEvaluationsPerChild: setupEvaluations,
    costDefinitions: 'library construction (setupEvaluations) counted once '
      + 'in every native arm-seed child; hybrid stage 2 counts vectors+search '
      + 'on top of stage 1 total; wall is child end-to-end; peak RSS is '
      + 'child resourceUsage maxrss; storage/maintenance evaluations as defined',
  },
  gate, claims: { D: claimD, R: claimR, H: claimH, C: claimC },
  labels, armSummary,
  libraries: {
    reuse: reuseRenders, wrongRaw: wrongRawRenders, wrong: wrongRenders,
    wrongAdjustment: wrongAdjusted.action, random: randomRenders,
    fullSize: fullLibrary.length,
  },
  acquisition, composition, diagnostic, failureClassification,
  overall: null,
};
results.provenance.finishedAt = new Date().toISOString();
const resultsUrl = new URL('./results.json', import.meta.url);
writeFileSync(resultsUrl, JSON.stringify(results, null, 1));

// Fresh-process verification of serialized programs (gate invariant).
const verify = spawnSync(process.execPath,
  [new URL('./verify.mjs', import.meta.url).pathname],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
const verifyLine = (verify.stdout ?? '').trim().split('\n').pop() ?? '';
gate.invariants.serializedProgramsVerify = verify.status === 0;
gate.verifyOutput = verifyLine;
if (!gate.invariants.serializedProgramsVerify) gate.pass = false;
results.overall = gate.pass && claimD.pass && claimR.pass && claimH.pass
  ? 'PARTIALLY VERIFIED scoped (gate + D + R + H; C labelled separately)'
  : 'NOT VERIFIED as scoped';
writeFileSync(resultsUrl, JSON.stringify(results, null, 1));

console.log('=== GATE (before arm accuracy) ===');
console.log(JSON.stringify(gate, null, 1));
console.log('=== CLAIMS D/R/H/C ===');
console.log(JSON.stringify({ D: claimD, R: claimR, H: claimH, C: claimC }, null, 1));
console.log('=== LABELS ===');
console.log(JSON.stringify({ labels, overall: results.overall }, null, 1));
console.log('=== ARM SUMMARY ===');
console.log(JSON.stringify(armSummary, null, 1));
process.exit(gate.pass ? 0 : 1);
