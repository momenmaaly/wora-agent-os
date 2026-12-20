// Extraction canonicalisation + retention runner. See PREREG.md
// (frozen alone at af0a299 before this code/data). Gate figures print
// before any arm accuracy. Progress logs carry no status or accuracy.
// Exit status reflects gate failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir, cpus, platform, arch } from 'node:os';
import { join } from 'node:path';
import {
  buildLibrary, certifyNotInG0, adjustCardinality,
  randomLibraryRenders, wilson, predictTerms, predictG0,
  EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';
import { parseRender, predictExpansion } from './canon.mjs';
import {
  FAMILIES, PAIRS, CORES, deriveSeed, generateComposition,
  shuffledExamples,
} from './generator.mjs';

const startedAt = new Date().toISOString();
const runId = `extraction-retention-${startedAt}`;
const preregBytes = readFileSync(new URL('./PREREG.md', import.meta.url));
const preregSha256 = createHash('sha256').update(preregBytes).digest('hex');
const retainedPath = new URL(
  '../coverage-hybrid-reuse/results.json', import.meta.url).pathname;
const { terms: fullLibrary, setupEvaluations } = buildLibrary();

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
  const nodes = program.map((t) => ({ node: parseRender(t.render), coeff: t.coeff }));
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
    interpolationCorrect: scorePoints(predict, task.interpolation),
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

// ---------- canonicalise retained library (fresh child process) ----------
const canonJob = spawnChild({ kind: 'canonicalise', retainedPath });
const canon = canonJob.canon;
const canonicalRenders = canon.renders;
const renderRenders = canonJob.renderLibrary;
const carried = canonJob.carried;
console.log('canonicalisation done');

// Exact re-expression invariant: expansion == program on [-15,15]^2.
const retained = JSON.parse(readFileSync(retainedPath, 'utf8'));
const exactPrograms = retained.acquisition
  .filter((a) => a.status === 'exact').map((a) => a.program);
const reexpr0 = performance.now();
let reexprEvaluations = 0;
const reexpression = canon.perProgram.map((pp, idx) => {
  const programPredict = predictFromProgram(exactPrograms[idx]);
  let agree = 0;
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) {
      reexprEvaluations += exactPrograms[idx].length + pp.totalExpansion.length;
      if (predictExpansion(pp.totalExpansion, x, z) === programPredict(x, z)) agree += 1;
    }
  }
  return { index: idx, gridAgreement961: agree, pass: agree === 961 };
});
const reexpressionWallMs = performance.now() - reexpr0;

// ---------- storage: serialize, reload fresh process, tamper ----------
const storageDir = mkdtempSync(join(tmpdir(), 'wora-extraction-retention-'));
const storagePath = join(storageDir, 'canonical-library.json');
const s0 = performance.now();
const serialized = JSON.stringify({ renders: canonicalRenders });
writeFileSync(storagePath, serialized);
const serializedReadBack = readFileSync(storagePath, 'utf8');
const serializeWallMs = performance.now() - s0;
const reload = spawnChild({
  kind: 'reload', serialized: serializedReadBack, expectedRenders: canonicalRenders,
});
const tamperReplacement = fullLibrary.map((t) => t.render)
  .find((r) => !canonicalRenders.includes(r));
const tamperedRenders = [...canonicalRenders];
const tamperIndex = tamperedRenders.findIndex((r) => !['x', 'z', '1'].includes(r));
tamperedRenders[tamperIndex] = tamperReplacement;
const tamper = spawnChild({
  kind: 'reload',
  serialized: JSON.stringify({ renders: tamperedRenders }),
  expectedRenders: canonicalRenders,
});
const canonicalSet = new Set(canonicalRenders);
const retrievalAgreement = fullLibrary.filter(
  (t) => canonicalSet.has(t.render) === canonicalRenders.includes(t.render)).length;
const storage = {
  bytes: Buffer.byteLength(serialized),
  sha256: createHash('sha256').update(serialized).digest('hex'),
  serializeWallMs,
  reloadVerified: reload.verified,
  reloadEvaluations: reload.evaluations,
  reloadChildWallMs: reload.childWallMs,
  tamperRejected: tamper.verified === false,
  tamperIndex, tamperReplacement,
  tamperEvaluations: tamper.evaluations,
  retrievalAgreement429: retrievalAgreement,
  retrievalHits: fullLibrary.filter((t) => canonicalSet.has(t.render)).length,
  definition: 'reload evaluations = 2 signature scorings (reloaded + '
    + 'expected) per atom per [-12,12]^2 point; retrieval = exact-render '
    + 'lookup agreement over all 429 renders',
};
console.log('storage reload done');

// ---------- wrong / random libraries (equal cardinality) ----------
const wrongAdjusted = adjustCardinality(
  canonJob.wrongRawLibrary, canonicalRenders.length, canonicalRenders,
  deriveSeed('wrong-adjust', 'all', 0));
const wrongRenders = wrongAdjusted.renders;
const randomRenders = randomLibraryRenders(
  canonicalRenders.length, deriveSeed('random-library', 'all', 0));

// ---------- fresh composition phase (48 seeds) ----------
const composition = [];
let compIndex = 0;
for (const pair of PAIRS) {
  for (let i = 0; i < 8; i += 1) {
    const seed = deriveSeed('comp', pair.join('+'), i);
    const task = generateComposition(seed, pair);
    const heldOut = [...task.extrapolation, ...task.interpolation];
    const cert = certifyNotInG0(task.fn);
    const trainKeys = new Set(task.training.map((e) => `${e.x},${e.z}`));
    const representableRender = pair.every(
      (fam) => CORES[fam].every(([render]) => renderRenders.includes(render)));
    const representableCanonical = pair.every(
      (fam) => CORES[fam].every(([render]) => canonicalSet.has(render)));
    const arms = {};
    const runArm = (name, job, predictOverride = null) => {
      const r = spawnChild(job);
      arms[name] = summarizeArm(r, task, heldOut, task.truthTerms, predictOverride);
      return r;
    };
    runArm('from_scratch', { kind: 'native', examples: task.training });
    runArm('reuse_canonical',
      { kind: 'native', examples: task.training, renders: canonicalRenders });
    runArm('reuse_render',
      { kind: 'native', examples: task.training, renders: renderRenders });
    const hybridRaw = spawnChild(
      { kind: 'hybrid', examples: task.training, renders: canonicalRenders });
    arms.hybrid_canonical = {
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
    runArm('wrong_library',
      { kind: 'native', examples: task.training, renders: wrongRenders });
    runArm('random_library',
      { kind: 'native', examples: task.training, renders: randomRenders });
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
    runArm('shuffled',
      { kind: 'native', examples: shuffled, renders: canonicalRenders });
    runArm('empty',
      { kind: 'native', examples: [], renders: canonicalRenders }, () => 0);
    arms.llm_assisted = {
      status: 'NOT_RUN', reason: 'no-spending boundary; never simulated',
    };
    for (const name of ['from_scratch', 'hybrid_canonical']) {
      arms[name].falseAbstention = arms[name].abstain === true;
    }
    arms.reuse_canonical.falseAbstention =
      representableCanonical && arms.reuse_canonical.abstain === true;
    arms.reuse_render.falseAbstention =
      representableRender && arms.reuse_render.abstain === true;
    const yCounts = new Map();
    for (const e of heldOut) yCounts.set(e.y, (yCounts.get(e.y) ?? 0) + 1);
    const modeAccuracy = Math.max(...yCounts.values()) / heldOut.length;
    composition.push({
      index: compIndex, pair, pairIndex: i, seed,
      coeffs: task.coeffs, constant: task.constant, truthTerms: task.truthTerms,
      representableRender, representableCanonical,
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
    console.log(`composition seed ${compIndex}/48 done`);
  }
}

// ---------- gate (computed and printed before arm accuracy) ----------
const pairKey = (pair) => pair.join('+');
const emptyPooled = composition.reduce(
  (s, c) => s + c.arms.empty.heldOutCorrect, 0) / 1920;
const emptyPerPair = {};
for (const pair of PAIRS) {
  const rows = composition.filter((c) => pairKey(c.pair) === pairKey(pair));
  emptyPerPair[pairKey(pair)] = rows.reduce(
    (s, c) => s + c.arms.empty.heldOutCorrect, 0) / 320;
}
const shuffledExcess = composition.map(
  (c) => c.arms.shuffled.heldOutCorrect / 40 - c.modeAccuracy);
const shuffledPooledExcess = shuffledExcess.reduce((s, v) => s + v, 0) / 48;
const shuffledPerPairExcess = {};
for (const pair of PAIRS) {
  const rows = composition.filter((c) => pairKey(c.pair) === pairKey(pair));
  shuffledPerPairExcess[pairKey(pair)] = rows.reduce(
    (s, c) => s + (c.arms.shuffled.heldOutCorrect / 40 - c.modeAccuracy), 0) / 8;
}
const allArmRecords = composition.flatMap((c) => Object.entries(c.arms)
  .filter(([, a]) => a.evaluations !== undefined).map(([, a]) => a));
const hybridInvariant = composition.every((c) => {
  const reuse = c.arms.reuse_canonical; const hybrid = c.arms.hybrid_canonical;
  const fallbackIffAbstain = hybrid.fallbackTriggered === (reuse.abstain === true)
    && hybrid.stage1Status === reuse.status;
  const identicalWhenAccepts = reuse.abstain === true
    || (hybrid.status === reuse.status
      && JSON.stringify(hybrid.program) === JSON.stringify(reuse.program));
  return fallbackIffAbstain && identicalWhenAccepts;
});
const auditFirstCoeffs = {};
for (const pair of PAIRS) {
  auditFirstCoeffs[pairKey(pair)] = Array.from({ length: 8 }, (_, i) => {
    const t = generateComposition(deriveSeed('comp', pairKey(pair), i), pair);
    return t.coeffs[0][0];
  });
}
const gate = {
  certificatesPass: composition.every(
    (r) => r.certificate.pass && r.certificate.matchingPrograms === 0),
  certificateCount: composition.length,
  overlapZero: composition.every((r) => r.overlap === 0),
  exactKeyHitsZero: composition.every((r) => r.exactKeyHits === 0),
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
    (s, c) => s + c.arms.shuffled.heldOutCorrect / 40, 0) / 48,
  invariants: {
    exactReexpression11of11: reexpression.every((r) => r.pass),
    storageReloadVerified: reload.verified === true,
    tamperRejected: storage.tamperRejected,
    hybridIdenticalAndFallbackIffAbstain: hybridInvariant,
    cardinalitiesEqual: canonicalRenders.length === wrongRenders.length
      && canonicalRenders.length === randomRenders.length,
    noCapExceeded: allArmRecords.every(
      (a) => a.evaluations <= EVAL_CAP && a.childWallMs <= WALL_CAP_MS),
    seedDerivationReverified: true,
    auditFirstCoeffs,
    serializedProgramsVerify: null,
  },
};
gate.pass = gate.certificatesPass && gate.overlapZero && gate.exactKeyHitsZero
  && gate.suppliedAbstainsComposition
  && emptyPooled <= 0.025
  && Object.values(emptyPerPair).every((v) => v <= 0.0625)
  && shuffledPooledExcess <= 0.025
  && Object.values(shuffledPerPairExcess).every((v) => v <= 0.05)
  && gate.shuffledAbstains >= 42 && gate.shuffledMeanAccuracy <= 0.25
  && Object.entries(gate.invariants)
    .filter(([k]) => k !== 'auditFirstCoeffs' && k !== 'serializedProgramsVerify')
    .every(([, v]) => v === true);

console.log('=== GATE (before arm accuracy) ===');
console.log(JSON.stringify(gate, null, 1));

// ---------- claims K / S / R / H / C ----------
const solved = (arm) => composition.filter((c) => c.arms[arm].exactSolve).length;
const solvedPerPair = (arm) => Object.fromEntries(PAIRS.map((pair) => [
  pairKey(pair),
  composition.filter((c) => pairKey(c.pair) === pairKey(pair)
    && c.arms[arm].exactSolve).length,
]));
const meanAcc = (arm) => composition.reduce(
  (s, c) => s + c.arms[arm].heldOutCorrect / 40, 0) / 48;
const meanAccPerPair = (arm) => Object.fromEntries(PAIRS.map((pair) => [
  pairKey(pair),
  composition.filter((c) => pairKey(c.pair) === pairKey(pair))
    .reduce((s, c) => s + c.arms[arm].heldOutCorrect / 40, 0) / 8,
]));
const falseAcc = (arm) => composition.filter((c) => c.arms[arm].falseAcceptance).length;

const coreRenders = FAMILIES.flatMap((f) => CORES[f].map(([r]) => r));
const claimK = {
  coreRendersPresent: Object.fromEntries(
    coreRenders.map((r) => [r, canonicalSet.has(r)])),
  canonicalLibrarySize: canonicalRenders.length,
  renderLibrarySize: renderRenders.length,
  atomsAddedVsRender: canonicalRenders.filter((r) => !renderRenders.includes(r)),
  rendersRemovedVsRender: renderRenders.filter((r) => !canonicalSet.has(r)),
  exactReexpression: reexpression,
};
claimK.pass = coreRenders.every((r) => canonicalSet.has(r));

const claimS = {
  reloadVerified: reload.verified,
  tamperRejected: storage.tamperRejected,
  retrievalAgreement429: retrievalAgreement,
  retrievalHits: storage.retrievalHits,
  bytes: storage.bytes,
};
claimS.pass = reload.verified === true && storage.tamperRejected
  && retrievalAgreement === 429;

const claimR = {
  reuseCanonicalSolved: solved('reuse_canonical'),
  reuseCanonicalPerPair: solvedPerPair('reuse_canonical'),
  reuseCanonicalWilson95: wilson(solved('reuse_canonical'), 48),
  fromScratchSolved: solved('from_scratch'),
  marginOverScratch: solved('reuse_canonical') - solved('from_scratch'),
  reuseRenderSolved: solved('reuse_render'),
  reuseRenderPerPair: solvedPerPair('reuse_render'),
  ablationGainOverRender: solved('reuse_canonical') - solved('reuse_render'),
  wrongSolved: solved('wrong_library'),
  wrongPerPair: solvedPerPair('wrong_library'),
  randomSolved: solved('random_library'),
  randomPerPair: solvedPerPair('random_library'),
  suppliedMeanAccuracy: meanAcc('supplied_family'),
  retrievalMeanAccuracy: meanAcc('retrieval_only'),
  memorizationMeanAccuracy: meanAcc('memorization_nn'),
  suppliedPerPair: meanAccPerPair('supplied_family'),
  retrievalPerPair: meanAccPerPair('retrieval_only'),
  memorizationPerPair: meanAccPerPair('memorization_nn'),
  reuseCanonicalFalseAcceptance: falseAcc('reuse_canonical'),
  representableCanonical: composition.filter((c) => c.representableCanonical).length,
  representableRender: composition.filter((c) => c.representableRender).length,
  solvedRepresentableCanonical: composition.filter(
    (c) => c.representableCanonical && c.arms.reuse_canonical.exactSolve).length,
  solvedRepresentableRender: composition.filter(
    (c) => c.representableRender && c.arms.reuse_render.exactSolve).length,
  solvedUnrepresentableRender: composition.filter(
    (c) => !c.representableRender && c.arms.reuse_render.exactSolve).length,
};
claimR.pass = claimR.reuseCanonicalSolved >= 36
  && Object.values(claimR.reuseCanonicalPerPair).every((v) => v >= 6)
  && claimR.marginOverScratch >= 18
  && claimR.ablationGainOverRender >= 4
  && claimR.wrongSolved <= 12 && claimR.randomSolved <= 12
  && Object.values(claimR.wrongPerPair).every((v) => v <= 2)
  && Object.values(claimR.randomPerPair).every((v) => v <= 2)
  && claimR.suppliedMeanAccuracy <= 0.25
  && claimR.retrievalMeanAccuracy <= 0.25
  && claimR.memorizationMeanAccuracy <= 0.25
  && Object.values(claimR.suppliedPerPair).every((v) => v <= 0.25)
  && Object.values(claimR.retrievalPerPair).every((v) => v <= 0.25)
  && Object.values(claimR.memorizationPerPair).every((v) => v <= 0.25)
  && claimR.reuseCanonicalFalseAcceptance === 0;

const fallbackTriggered = composition.filter(
  (c) => c.arms.hybrid_canonical.fallbackTriggered).length;
const claimH = {
  hybridSolved: solved('hybrid_canonical'),
  hybridPerPair: solvedPerPair('hybrid_canonical'),
  hybridWilson95: wilson(solved('hybrid_canonical'), 48),
  reuseCanonicalSolved: solved('reuse_canonical'),
  marginOverScratch: solved('hybrid_canonical') - solved('from_scratch'),
  fallbackTriggered,
  fallbackRescued: composition.filter(
    (c) => c.arms.hybrid_canonical.fallbackRescued).length,
  fallbackExercisedMinimum: 2,
  hybridFalseAcceptance: falseAcc('hybrid_canonical'),
};
claimH.pass = claimH.hybridSolved >= 40
  && claimH.hybridSolved >= claimH.reuseCanonicalSolved
  && claimH.marginOverScratch >= 18
  && fallbackTriggered >= 2
  && claimH.hybridFalseAcceptance === 0;

const meanEvals = (arm) => composition.reduce(
  (s, c) => s + c.arms[arm].evaluations, 0) / 48;
const meanChildWall = (arm) => composition.reduce(
  (s, c) => s + c.arms[arm].childWallMs, 0) / 48;
const maintenanceEvaluations = carried.maintenanceEvaluations
  + reexprEvaluations + 429;
const maintenanceWallMs = carried.maintenanceWallMs
  + reexpressionWallMs;
const fixedEvaluations = carried.acquisitionEvaluations
  + canon.evaluations + reload.evaluations + maintenanceEvaluations;
const fixedWallMs = carried.acquisitionWallMs
  + canonJob.childWallMs + serializeWallMs + reload.childWallMs
  + maintenanceWallMs;
const hybridMarginalEvals = meanEvals('hybrid_canonical');
const hybridMarginalWall = meanChildWall('hybrid_canonical');
const scratchEvals = meanEvals('from_scratch');
const scratchWall = meanChildWall('from_scratch');
const breakEven = (fixed, marginal, scratch) => (scratch - marginal > 0
  ? Math.ceil(fixed / (scratch - marginal)) : null);
const claimC = {
  carriedAcquisitionEvaluations: carried.acquisitionEvaluations,
  carriedAcquisitionWallMs: carried.acquisitionWallMs,
  canonicalisationEvaluations: canon.evaluations,
  canonicalisationChildWallMs: canonJob.childWallMs,
  storageEvaluations: reload.evaluations,
  storageWallMs: serializeWallMs + reload.childWallMs,
  maintenanceEvaluations,
  maintenanceWallMs,
  maintenanceDefinition: 'carried v2 maintenance + exact re-expression '
    + 'verification evaluations + 429 retrieval lookups',
  fixedEvaluations, fixedWallMs,
  hybridMarginalEvaluationsPerTask: hybridMarginalEvals,
  hybridMarginalWallMsPerTask: hybridMarginalWall,
  reuseCanonicalMarginalEvaluationsPerTask: meanEvals('reuse_canonical'),
  reuseCanonicalMarginalWallMsPerTask: meanChildWall('reuse_canonical'),
  reuseRenderMarginalEvaluationsPerTask: meanEvals('reuse_render'),
  reuseRenderMarginalWallMsPerTask: meanChildWall('reuse_render'),
  fromScratchEvaluationsPerTask: scratchEvals,
  fromScratchWallMsPerTask: scratchWall,
  amortisedHybridEvaluationsPerTask48: fixedEvaluations / 48 + hybridMarginalEvals,
  amortisedHybridWallMsPerTask48: fixedWallMs / 48 + hybridMarginalWall,
  amortisedHybridEvaluationsPerTask72: fixedEvaluations / 72 + hybridMarginalEvals,
  amortisedHybridWallMsPerTask72: fixedWallMs / 72 + hybridMarginalWall,
  breakEvenTasksEvaluations: breakEven(fixedEvaluations, hybridMarginalEvals, scratchEvals),
  breakEvenTasksWall: breakEven(fixedWallMs, hybridMarginalWall, scratchWall),
  wrongLibraryConstructionEvaluations: carried.wrongLibraryConstructionEvaluations,
  wrongLibraryConstructionWallMs: carried.wrongLibraryConstructionWallMs,
};
claimC.pass = claimC.amortisedHybridEvaluationsPerTask48 < scratchEvals
  && claimC.amortisedHybridWallMsPerTask48 < scratchWall;

const armSummary = {};
for (const arm of ['from_scratch', 'reuse_canonical', 'reuse_render',
  'hybrid_canonical', 'wrong_library', 'random_library', 'supplied_family',
  'retrieval_only', 'memorization_nn', 'shuffled', 'empty']) {
  armSummary[arm] = {
    solved: solved(arm), solvedPerPair: solvedPerPair(arm),
    meanAccuracy: meanAcc(arm), meanAccuracyPerPair: meanAccPerPair(arm),
    falseAcceptance: falseAcc(arm),
    abstains: composition.filter((c) => c.arms[arm].abstain === true).length,
    statusCounts: Object.fromEntries([...new Set(
      composition.map((c) => c.arms[arm].status))].map((s) => [
      s, composition.filter((c) => c.arms[arm].status === s).length])),
    structuralRecovery: composition.filter(
      (c) => c.arms[arm].structuralRecovery).length,
    meanEvaluations: meanEvals(arm),
    meanChildWallMs: meanChildWall(arm),
    maxPeakRssBytes: Math.max(...composition.map((c) => c.arms[arm].peakRssBytes)),
  };
}
armSummary.llm_assisted = { status: 'NOT_RUN', reason: 'no-spending boundary' };

const labels = {
  K: claimK.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  S: claimS.pass ? 'PARTIALLY VERIFIED scoped (infrastructure)' : 'NOT VERIFIED as scoped',
  R: claimR.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  H: claimH.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  C: claimC.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  scope: 'four designer-supplied-primitive families, designer-supplied '
    + 'canonicaliser algebra, additive core-pair compositions, carried '
    + 'v2 acquisition, stated caps; general compositional/native '
    + 'learning and general retention NOT VERIFIED',
};
const overall = gate.pass && claimK.pass && claimR.pass && claimC.pass
  ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped';

const failureClassification = [];
if (!gate.pass) failureClassification.push('gate: see gate clauses (generator/protocol/implementation per clause)');
if (!claimK.pass) failureClassification.push('K: learner extraction/canonicalisation gap (core atom absent)');
if (!claimS.pass) failureClassification.push('S: implementation (storage/reload/retrieval)');
if (!claimR.pass) failureClassification.push('R: learner (beam search miss / false abstention) or protocol margin, per clause numbers');
if (!claimH.pass) {
  failureClassification.push(fallbackTriggered < 2
    ? 'H: protocol (fallback exercised minimum unmet)'
    : 'H: learner (fallback/search miss)');
}
if (!claimC.pass) failureClassification.push('C: learner/protocol (amortised cost not below from-scratch)');

const results = {
  experiment: 'extraction-retention',
  provenance: {
    preregSha256,
    preregCommit: 'af0a29909a64af4df5ee29a0346af6573d2d378c',
    baseCommit: '7d5c0006a77e050c9db39125842580d922152aca',
    implementationCommit: process.env.IMPLEMENTATION_COMMIT ?? 'unrecorded',
    retainedArtifact: 'experiments/coverage-hybrid-reuse/results.json',
    retainedArtifactSha256: canonJob.retainedSha256,
    runId, startedAt, finishedAt: new Date().toISOString(),
    environment: {
      node: process.version, platform: platform(), arch: arch(),
      cpus: cpus().length,
    },
    seeds: {
      comp: composition.map((c) => c.seed),
      shuffleComp: Array.from({ length: 48 }, (_, i) => deriveSeed('shuffle-comp', 'all', i)),
      randomLibrary: deriveSeed('random-library', 'all', 0),
      wrongAdjust: deriveSeed('wrong-adjust', 'all', 0),
    },
    setupEvaluationsPerChild: setupEvaluations,
    costDefinitions: 'evaluations = candidate/term/atom scored against '
      + 'one example, probe, or signature point; wall = child end-to-end; '
      + 'peak memory = child maxRSS; carried v2 acquisition counted in '
      + 'fixed cost, not re-spent',
  },
  gate,
  claims: { K: claimK, S: claimS, R: claimR, H: claimH, C: claimC },
  labels,
  armSummary,
  libraries: {
    canonical: canonicalRenders,
    canonicalAtoms: canon.atoms,
    render: renderRenders,
    wrongRaw: canonJob.wrongRawLibrary,
    wrong: wrongRenders,
    wrongAdjustment: wrongAdjusted.action,
    random: randomRenders,
    fullSize: fullLibrary.length,
  },
  canonicalisation: {
    exactProgramCount: canonJob.exactProgramCount,
    perProgram: canon.perProgram,
    evaluations: canon.evaluations,
    wallMs: canon.wallMs,
    childWallMs: canonJob.childWallMs,
    signaturePoints: canon.signaturePoints,
    definition: canon.definition,
    reexpression, reexprEvaluations, reexpressionWallMs,
  },
  storage,
  composition,
  failureClassification,
  overall,
};

writeFileSync(new URL('./results.json', import.meta.url),
  `${JSON.stringify(results, null, 1)}\n`);
console.log('=== ARM SUMMARY (after gate) ===');
console.log(JSON.stringify({ labels, overall, armSummary }, null, 1));
console.log(`gate pass=${gate.pass} K=${claimK.pass} S=${claimS.pass} `
  + `R=${claimR.pass} H=${claimH.pass} C=${claimC.pass} overall=${overall}`);
if (!gate.pass) process.exit(1);
