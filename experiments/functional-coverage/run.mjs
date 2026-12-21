// Functional-coverage acquisition replication runner. See PREREG.md
// (frozen alone at 999c6a6 before this code/data). Gate figures print
// before any arm accuracy. Progress logs carry no status or accuracy.
// Exit status reflects gate failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir, cpus, platform, arch } from 'node:os';
import { join } from 'node:path';
import {
  buildLibrary, certifyNotInG0, extractRenders, adjustCardinality,
  randomLibraryRenders, wilson, predictTerms, predictG0, renderNode,
  EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';
import { parseRender, predictExpansion, extractCanonicalAtoms } from './canon.mjs';
import {
  FAMILIES, PAIRS, CORES, deriveSeed, generateAcquisition,
  generateComposition, shuffledExamples, acquisitionTruthTerms,
} from './generator.mjs';

const startedAt = new Date().toISOString();
const runId = `functional-coverage-${startedAt}`;
const preregBytes = readFileSync(new URL('./PREREG.md', import.meta.url));
const preregSha256 = createHash('sha256').update(preregBytes).digest('hex');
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

// ---------- acquisition (round-robin, functional-coverage stopping) ----------
const acquisition = [];
const presentedTasks = [];
const attemptsPerFamily = Object.fromEntries(FAMILIES.map((f) => [f, 0]));
const functionallyCovered = new Set();
const renderLibrarySet = new Set(['x', 'z', '1']);
const canonicalAtomMap = new Map();
for (const r of ['x', 'z', '1']) {
  const t = fullLibrary.find((u) => u.render === r);
  canonicalAtomMap.set(r, { render: r, size: t.size, inLibrary429: true });
}
const perProgram = [];
let canonicalisationEvaluations = 0;
let canonicalisationWallMs = 0;
let maintenanceEvaluations = 0;
let maintenanceWallMs = 0;
const maintenancePerAddition = [];
let presentation = 0;
while (functionallyCovered.size < FAMILIES.length
  && FAMILIES.some((f) => !functionallyCovered.has(f) && attemptsPerFamily[f] < 8)) {
  for (const family of FAMILIES) {
    if (functionallyCovered.has(family) || attemptsPerFamily[family] >= 8) continue;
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
    const renderCovered = r.status === 'exact'
      && CORES[family].every(([render]) => programRenders.includes(render));
    let functionalCovered = false;
    let canonicalAtoms = null;
    let extractionEvaluationsDelta = null;
    if (r.status === 'exact') {
      const extraction = extractCanonicalAtoms(r.program);
      canonicalisationEvaluations = extraction.cumulativeEvaluations;
      canonicalisationWallMs += extraction.wallMs;
      extractionEvaluationsDelta = extraction.evaluationsDelta;
      canonicalAtoms = extraction.nonlinearRenders;
      functionalCovered = CORES[family].every(
        ([render]) => canonicalAtoms.includes(render));
      perProgram.push({
        presentation, family, attempt,
        perTerm: extraction.perTerm,
        totalExpansion: extraction.totalExpansion,
        nonlinearAtoms: extraction.nonlinearRenders,
        evaluationsDelta: extraction.evaluationsDelta,
        wallMs: extraction.wallMs,
      });
      const m0 = performance.now();
      const renderBefore = renderLibrarySet.size;
      const canonicalBefore = canonicalAtomMap.size;
      for (const render of extractRenders([r.program])) renderLibrarySet.add(render);
      for (const atom of extraction.atoms) {
        if (!['x', 'z', '1'].includes(atom.render)) {
          canonicalAtomMap.set(atom.render, atom);
        }
      }
      const mWall = performance.now() - m0;
      maintenanceWallMs += mWall;
      // Maintenance examinations: program terms (render extraction) +
      // nonlinear canonical atoms examined for library update.
      const examined = r.program.length + extraction.nonlinearRenders.length;
      maintenanceEvaluations += examined;
      maintenancePerAddition.push({
        presentation, termsExamined: examined,
        renderLibrarySizeBefore: renderBefore,
        renderLibrarySizeAfter: renderLibrarySet.size,
        canonicalLibrarySizeBefore: canonicalBefore,
        canonicalLibrarySizeAfter: canonicalAtomMap.size,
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
      functionalCovered, renderCovered, canonicalAtoms,
      extractionEvaluationsDelta, ...summary,
    });
    presentedTasks.push(task);
    if (functionalCovered) functionallyCovered.add(family);
    presentation += 1;
    console.log(`acquisition presentation ${presentation} done`);
  }
}
const canonicalRenders = [...canonicalAtomMap.keys()].sort();
const canonicalAtomsMeta = canonicalRenders.map((r) => canonicalAtomMap.get(r));
const renderRenders = [...renderLibrarySet].sort();
const exactAcquisition = acquisition.filter((a) => a.status === 'exact');

// Exact re-expression invariant: expansion == program on [-15,15]^2.
const reexpr0 = performance.now();
let reexprEvaluations = 0;
const reexpression = perProgram.map((pp, idx) => {
  const programPredict = predictFromProgram(exactAcquisition[idx].program);
  let agree = 0;
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) {
      reexprEvaluations += exactAcquisition[idx].program.length
        + pp.totalExpansion.length;
      if (predictExpansion(pp.totalExpansion, x, z) === programPredict(x, z)) {
        agree += 1;
      }
    }
  }
  return {
    presentation: pp.presentation, family: pp.family, attempt: pp.attempt,
    gridAgreement961: agree, pass: agree === 961,
  };
});
const reexpressionWallMs = performance.now() - reexpr0;
maintenanceEvaluations += reexprEvaluations;
maintenanceWallMs += reexpressionWallMs;

// ---------- storage: serialize, reload fresh process, tamper ----------
const storageDir = mkdtempSync(join(tmpdir(), 'wora-functional-coverage-'));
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
const retrieval0 = performance.now();
const retrievalAgreement = fullLibrary.filter(
  (t) => canonicalSet.has(t.render) === canonicalRenders.includes(t.render)).length;
const retrievalWallMs = performance.now() - retrieval0;
maintenanceEvaluations += 429;
maintenanceWallMs += retrievalWallMs;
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
    + 'lookup agreement over all 429 renders (429 lookups counted in '
    + 'maintenance)',
};
console.log('storage reload done');

// ---------- wrong / random libraries (equal cardinality) ----------
const wrongPrograms = [];
let wrongConstructionEvaluations = 0;
let wrongConstructionWallMs = 0;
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
  wrongRawRenders, canonicalRenders.length, canonicalRenders,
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
      (fam) => CORES[fam].every(([render]) => renderLibrarySet.has(render)));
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
      { kind: 'native', examples: task.training, renders: reload.renders });
    runArm('reuse_render',
      { kind: 'native', examples: task.training, renders: renderRenders });
    const hybridRaw = spawnChild(
      { kind: 'hybrid', examples: task.training, renders: reload.renders });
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
      { kind: 'native', examples: shuffled, renders: reload.renders });
    runArm('empty',
      { kind: 'native', examples: [], renders: reload.renders }, () => 0);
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
const allArmRecords = [
  ...acquisition,
  ...composition.flatMap((c) => Object.entries(c.arms)
    .filter(([, a]) => a.evaluations !== undefined).map(([, a]) => a)),
];
const hybridInvariant = composition.every((c) => {
  const reuse = c.arms.reuse_canonical; const hybrid = c.arms.hybrid_canonical;
  const fallbackIffAbstain = hybrid.fallbackTriggered === (reuse.abstain === true)
    && hybrid.stage1Status === reuse.status;
  const identicalWhenAccepts = reuse.abstain === true
    || (hybrid.status === reuse.status
      && JSON.stringify(hybrid.program) === JSON.stringify(reuse.program));
  return fallbackIffAbstain && identicalWhenAccepts;
});
const parserRoundTrip = fullLibrary.filter(
  (t) => renderNode(parseRender(t.render)) === t.render).length;
const expectedAcqFirst = {
  cubic_mixed: [-1, -1, -2, 2, 1, -2, 2, -2],
  abs_bilinear: [-1, -2, -2, -2, -1, 1, -2, 2],
  maxmin_square: [1, -2, 1, 2, 2, 2, -1, -1],
  quartic_interaction: [-2, -2, 2, -2, 1, 2, 1, 2],
};
const expectedCompFirst = {
  'cubic_mixed+abs_bilinear': [-2, 1, -1, -1, -2, -1, 2, -2],
  'cubic_mixed+maxmin_square': [1, -1, 1, 2, 2, 2, 2, -2],
  'cubic_mixed+quartic_interaction': [-1, -1, 1, 1, -2, 1, -1, -1],
  'abs_bilinear+maxmin_square': [1, 1, -1, 1, -2, 2, 1, 1],
  'abs_bilinear+quartic_interaction': [1, -2, -1, 1, -1, -1, -1, 2],
  'maxmin_square+quartic_interaction': [1, 2, 2, 1, -1, -2, 2, 1],
};
const auditAcqFirst = Object.fromEntries(FAMILIES.map((family) => [
  family,
  Array.from({ length: 8 }, (_, i) => generateAcquisition(
    deriveSeed('acq', family, i), family).params[0]),
]));
const auditCompFirst = Object.fromEntries(PAIRS.map((pair) => [
  pairKey(pair),
  Array.from({ length: 8 }, (_, i) => generateComposition(
    deriveSeed('comp', pairKey(pair), i), pair).coeffs[0][0]),
]));
const derivedSeeds = new Set();
for (const family of FAMILIES) {
  for (let i = 0; i < 8; i += 1) derivedSeeds.add(deriveSeed('acq', family, i));
}
for (const pair of PAIRS) {
  for (let i = 0; i < 8; i += 1) derivedSeeds.add(deriveSeed('comp', pairKey(pair), i));
}
for (let i = 0; i < 32; i += 1) derivedSeeds.add(deriveSeed('shuffle-acq', 'all', i));
for (let i = 0; i < 48; i += 1) derivedSeeds.add(deriveSeed('shuffle-comp', 'all', i));
derivedSeeds.add(deriveSeed('random-library', 'all', 0));
derivedSeeds.add(deriveSeed('wrong-adjust', 'all', 0));
const seedAuditMatches = derivedSeeds.size === 162
  && JSON.stringify(auditAcqFirst) === JSON.stringify(expectedAcqFirst)
  && JSON.stringify(auditCompFirst) === JSON.stringify(expectedCompFirst);
const gate = {
  certificatesPass: [...acquisition, ...composition].every(
    (r) => r.certificate.pass && r.certificate.matchingPrograms === 0),
  certificateCount: acquisition.length + composition.length,
  acquisitionCertificateCount: acquisition.length,
  compositionCertificateCount: composition.length,
  overlapZero: [...acquisition, ...composition].every((r) => r.overlap === 0),
  exactKeyHitsZero: [...acquisition, ...composition].every(
    (r) => r.exactKeyHits === 0),
  suppliedAbstainsAcquisition: acquisition.every(
    (r) => r.suppliedAbstain === true),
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
    exactReexpressionAllExact: reexpression.every((r) => r.pass),
    exactProgramCount: exactAcquisition.length,
    storageReloadVerified: reload.verified === true,
    tamperRejected: storage.tamperRejected,
    hybridIdenticalAndFallbackIffAbstain: hybridInvariant,
    cardinalitiesEqual: canonicalRenders.length === wrongRenders.length
      && canonicalRenders.length === randomRenders.length,
    cardinalities: {
      canonical: canonicalRenders.length,
      wrong: wrongRenders.length,
      random: randomRenders.length,
      render: renderRenders.length,
    },
    noCapExceeded: allArmRecords.every(
      (a) => a.evaluations <= EVAL_CAP && a.childWallMs <= WALL_CAP_MS),
    seedAuditMatches,
    auditAcqFirst,
    auditCompFirst,
    derivedSeedsDistinct: derivedSeeds.size,
    parserRoundTrip429: parserRoundTrip === 429,
    parserRoundTripCount: parserRoundTrip,
    serializedProgramsVerify: null,
  },
};
gate.pass = gate.certificatesPass && gate.overlapZero && gate.exactKeyHitsZero
  && gate.suppliedAbstainsAcquisition && gate.suppliedAbstainsComposition
  && emptyPooled <= 0.025
  && Object.values(emptyPerPair).every((v) => v <= 0.0625)
  && shuffledPooledExcess <= 0.025
  && Object.values(shuffledPerPairExcess).every((v) => v <= 0.05)
  && gate.shuffledAbstains >= 42 && gate.shuffledMeanAccuracy <= 0.25
  && Object.entries(gate.invariants)
    .filter(([k]) => !['auditAcqFirst', 'auditCompFirst',
      'derivedSeedsDistinct', 'exactProgramCount', 'cardinalities',
      'parserRoundTripCount', 'serializedProgramsVerify'].includes(k))
    .every(([, v]) => v === true);

// ---------- claims D / K / S / R / H / C ----------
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

const perFamily = Object.fromEntries(FAMILIES.map((family) => {
  const rows = acquisition.filter((r) => r.family === family);
  const firstFunctional = rows.find((r) => r.functionalCovered);
  const firstRender = rows.find((r) => r.renderCovered);
  return [family, {
    attempts: rows.length,
    exact: rows.filter((r) => r.status === 'exact').length,
    exactSolve: rows.filter((r) => r.exactSolve).length,
    functionallyCovered: rows.some((r) => r.functionalCovered),
    functionalCoveredAtAttempt: firstFunctional ? firstFunctional.attempt : null,
    attemptsToFunctionalCoverage: firstFunctional
      ? firstFunctional.attempt + 1 : null,
    renderCovered: rows.some((r) => r.renderCovered),
    renderCoveredAtAttempt: firstRender ? firstRender.attempt : null,
    renderCoverageCensoredAtFunctionalStopping: true,
    statusBreakdown: Object.fromEntries(
      [...new Set(rows.map((r) => r.status))].map(
        (s) => [s, rows.filter((r) => r.status === s).length])),
  }];
}));
const claimD = {
  perFamily,
  allFunctionallyCovered: FAMILIES.every((f) => perFamily[f].functionallyCovered),
  attemptsPerFamily,
  totalAttempts: acquisition.length,
  totalExact: exactAcquisition.length,
  quartic: perFamily.quartic_interaction,
};
claimD.pass = claimD.allFunctionallyCovered
  && FAMILIES.every((f) => attemptsPerFamily[f] <= 8);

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
  solvedUnrepresentableCanonical: composition.filter(
    (c) => !c.representableCanonical && c.arms.reuse_canonical.exactSolve).length,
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
claimH.unexercised = fallbackTriggered < 2;

const meanEvals = (arm) => composition.reduce(
  (s, c) => s + c.arms[arm].evaluations, 0) / 48;
const meanChildWall = (arm) => composition.reduce(
  (s, c) => s + c.arms[arm].childWallMs, 0) / 48;
const acquisitionEvaluations = acquisition.reduce((s, r) => s + r.evaluations, 0);
const acquisitionWallMs = acquisition.reduce((s, r) => s + r.childWallMs, 0);
const fixedEvaluations = acquisitionEvaluations + canonicalisationEvaluations
  + reload.evaluations + maintenanceEvaluations;
const fixedWallMs = acquisitionWallMs + canonicalisationWallMs
  + serializeWallMs + reload.childWallMs + maintenanceWallMs;
const hybridMarginalEvals = meanEvals('hybrid_canonical');
const hybridMarginalWall = meanChildWall('hybrid_canonical');
const scratchEvals = meanEvals('from_scratch');
const scratchWall = meanChildWall('from_scratch');
const breakEven = (fixed, marginal, scratch) => (scratch - marginal > 0
  ? Math.ceil(fixed / (scratch - marginal)) : null);
const claimC = {
  acquisitionEvaluations, acquisitionWallMs,
  acquisitionAttempts: acquisition.length,
  canonicalisationEvaluations,
  canonicalisationWallMs,
  storageEvaluations: reload.evaluations,
  storageWallMs: serializeWallMs + reload.childWallMs,
  maintenanceEvaluations,
  maintenanceWallMs,
  maintenanceDefinition: 'render+canonical extraction examinations and '
    + 'library updates per exact program + exact re-expression '
    + 'verification evaluations + 429 retrieval lookups',
  maintenancePerAddition,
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
  breakEvenTasksEvaluations: breakEven(fixedEvaluations, hybridMarginalEvals, scratchEvals),
  breakEvenTasksWall: breakEven(fixedWallMs, hybridMarginalWall, scratchWall),
  wrongLibraryConstructionEvaluations: wrongConstructionEvaluations,
  wrongLibraryConstructionWallMs: wrongConstructionWallMs,
};
claimC.pass = claimC.amortisedHybridEvaluationsPerTask48 < scratchEvals
  && claimC.amortisedHybridWallMsPerTask48 < scratchWall;

const armSummary = {};
for (const arm of ['from_scratch', 'reuse_canonical', 'reuse_render',
  'hybrid_canonical', 'wrong_library', 'random_library', 'supplied_family',
  'retrieval_only', 'memorization_nn', 'shuffled', 'empty']) {
  armSummary[arm] = {
    solved: solved(arm), solvedPerPair: solvedPerPair(arm),
    wilson95: wilson(solved(arm), 48),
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
  D: claimD.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  K: claimK.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  S: claimS.pass ? 'PARTIALLY VERIFIED scoped (infrastructure)' : 'NOT VERIFIED as scoped',
  R: claimR.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  H: claimH.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  C: claimC.pass ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped',
  scope: 'four designer-supplied-primitive families, designer-supplied '
    + 'canonicaliser algebra and functional-coverage stopping '
    + 'scaffolding, additive core-pair compositions, stated caps; '
    + 'general compositional/native learning and general retention '
    + 'NOT VERIFIED',
};

const failureClassification = [];
if (!gate.pass) failureClassification.push('gate: see gate clauses (generator/protocol/implementation per clause)');
if (!claimD.pass) {
  const uncovered = FAMILIES.filter((f) => !perFamily[f].functionallyCovered);
  failureClassification.push(
    `D: learner (search miss / identifiability / exact-but-core-atom-`
    + `missing extraction gap) for uncovered families ${uncovered.join(', ')}; `
    + 'see per-family status breakdown');
}
if (!claimK.pass) failureClassification.push('K: learner extraction/canonicalisation gap (core atom absent from canonical library)');
if (!claimS.pass) failureClassification.push('S: implementation (storage/reload/retrieval)');
if (!claimR.pass) failureClassification.push('R: learner (beam search miss / false abstention) or protocol margin/ablation, per clause numbers');
if (!claimH.pass) {
  failureClassification.push(claimH.unexercised
    ? 'H: protocol (fallback exercised minimum unmet)'
    : 'H: learner (fallback/search miss)');
}
if (!claimC.pass) failureClassification.push('C: learner/protocol (amortised cost not below from-scratch)');

const results = {
  experiment: 'functional-coverage',
  provenance: {
    preregSha256,
    preregCommit: '999c6a6aebc51ec10cb4aa830e4864ba606f095b',
    baseCommit: '20dc8c543aa224c6eca9041e85758e604c5c1e51',
    implementationCommit: process.env.IMPLEMENTATION_COMMIT ?? 'unrecorded',
    runId, startedAt, finishedAt: null,
    environment: {
      node: process.version, platform: platform(), arch: arch(),
      cpus: cpus().length,
    },
    seeds: {
      derivation: 'uint32BE(SHA256("wora-functional-coverage-v1:<kind>:<id>:<i>"))',
      acquisition: acquisition.map((r) => r.seed),
      composition: composition.map((c) => c.seed),
      shuffleAcq: presentedTasks.map((_, i) => deriveSeed('shuffle-acq', 'all', i)),
      shuffleComp: Array.from({ length: 48 }, (_, i) => deriveSeed('shuffle-comp', 'all', i)),
      randomLibrary: deriveSeed('random-library', 'all', 0),
      wrongAdjust: deriveSeed('wrong-adjust', 'all', 0),
    },
    setupEvaluationsPerChild: setupEvaluations,
    costDefinitions: 'evaluations = candidate/term/atom scored against '
      + 'one example, probe, or signature point; wall = child end-to-end '
      + '(canonical extraction wall measured in runner); peak memory = '
      + 'child maxRSS; fixed cost = this run acquisition + '
      + 'canonicalisation + storage + maintenance, counted in full; '
      + 'wrong-library construction separate control cost',
  },
  gate,
  claims: { D: claimD, K: claimK, S: claimS, R: claimR, H: claimH, C: claimC },
  labels,
  armSummary,
  libraries: {
    canonical: canonicalRenders,
    canonicalAtoms: canonicalAtomsMeta,
    render: renderRenders,
    wrongRaw: wrongRawRenders,
    wrong: wrongRenders,
    wrongAdjustment: wrongAdjusted.action,
    random: randomRenders,
    fullSize: fullLibrary.length,
  },
  canonicalisation: {
    exactProgramCount: exactAcquisition.length,
    perProgram,
    evaluations: canonicalisationEvaluations,
    wallMs: canonicalisationWallMs,
    signaturePoints: 625,
    definition: 'evaluations = 429-term signature index build (429*625) '
      + 'once + one 625-point signature per distinct constructed atom '
      + 'render, cumulative across per-program extractions',
    reexpression, reexprEvaluations, reexpressionWallMs,
  },
  storage,
  acquisition,
  composition,
  failureClassification,
  overall: null,
};
results.provenance.finishedAt = new Date().toISOString();
const resultsUrl = new URL('./results.json', import.meta.url);
writeFileSync(resultsUrl, `${JSON.stringify(results, null, 1)}\n`);

// Fresh-process verification of serialized programs (gate invariant).
const verify = spawnSync(process.execPath,
  [new URL('./verify.mjs', import.meta.url).pathname],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
const verifyLine = (verify.stdout ?? '').trim().split('\n').pop() ?? '';
gate.invariants.serializedProgramsVerify = verify.status === 0;
gate.verifyOutput = verifyLine;
if (!gate.invariants.serializedProgramsVerify) gate.pass = false;
results.overall = gate.pass && claimD.pass && claimK.pass
  && claimR.pass && claimC.pass
  ? 'PARTIALLY VERIFIED scoped' : 'NOT VERIFIED as scoped';
writeFileSync(resultsUrl, `${JSON.stringify(results, null, 1)}\n`);

console.log('=== GATE (before arm accuracy) ===');
console.log(JSON.stringify(gate, null, 1));
console.log('=== CLAIMS D/K/S/R/H/C ===');
console.log(JSON.stringify(
  { D: claimD, K: claimK, S: claimS, R: claimR, H: claimH, C: claimC }, null, 1));
console.log('=== LABELS ===');
console.log(JSON.stringify({ labels, overall: results.overall }, null, 1));
console.log('=== ARM SUMMARY ===');
console.log(JSON.stringify(armSummary, null, 1));
console.log(`gate pass=${gate.pass} D=${claimD.pass} K=${claimK.pass} `
  + `S=${claimS.pass} R=${claimR.pass} H=${claimH.pass} C=${claimC.pass} `
  + `overall=${results.overall}`);
process.exit(gate.pass ? 0 : 1);
