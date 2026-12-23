// Day-6 OOG discovery reproduction wrapper. Frozen design:
// ../PREREG.md section 9 (sha256 recorded in results provenance).
// lib.mjs/generator.mjs are byte-identical copies of a8a6b5c; this
// wrapper only replaces seed/family lists and scoring aggregation.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  nativeDiscovery, suppliedExhaustive, retrievalOnly,
  certifyNotInG0, mulberry32, EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';
import { generateCase } from './generator.mjs';

export const OOG_FAMILIES = ['cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction'];
export const ING_FAMILIES = ['bilinear', 'modular', 'gated', 'quadratic'];
export const PER_FAMILY = 8;
export const ING_CONTROLS = 8;

export function seedFor(kind, i) {
  const h = createHash('sha256').update(`wora-sprint-day6-oog-repro-v1:${kind}:${i}`).digest();
  return h.readUInt32BE(0);
}

export function wilson95(k, n) {
  if (n === 0) return { k, n, rate: null, lo: null, hi: null };
  const z = 1.959963984540054;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { k, n, rate: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

const here = dirname(fileURLToPath(import.meta.url));
const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

function scoreArm(arm, testCase, peakRssBytes) {
  const evaluationsBeforeScoring = arm.evaluations;
  let extraCorrect = 0;
  for (const e of testCase.extrapolation) if (arm.predict(e.x, e.z) === e.y) extraCorrect += 1;
  let compCorrect = 0;
  for (const e of testCase.composition) if (arm.predict(arm.predict(e.x, e.z), e.w) === e.y) compCorrect += 1;
  let gridMatches = 0;
  for (let x = -15; x <= 15; x += 1) for (let z = -15; z <= 15; z += 1) {
    if (arm.predict(x, z) === testCase.fn(x, z)) gridMatches += 1;
  }
  const out = {
    status: arm.status, abstain: arm.abstain, program: arm.program ?? null,
    evaluations: evaluationsBeforeScoring,
    wallMs: Math.round(arm.wallMs * 1000) / 1000,
    memoryDeltaBytes: arm.memoryDeltaBytes ?? 0,
    peakRssBytes,
    evalCap: EVAL_CAP, wallCapMs: WALL_CAP_MS,
    evalCapExceeded: evaluationsBeforeScoring > EVAL_CAP,
    wallCapExceeded: arm.wallMs > WALL_CAP_MS,
    heldOutCorrect: extraCorrect + compCorrect, heldOutTotal: 40,
    extrapolationCorrect: extraCorrect, extrapolationTotal: 24,
    compositionCorrect: compCorrect, compositionTotal: 16,
    gridMatches, gridTotal: 961, gridEquivalent: gridMatches === 961,
  };
  for (const k of ['candidatesConsidered', 'exactFitCount', 'totalAbsError',
    'exactFitsInBeam', 'exactFitsFoundAtDepth', 'librarySize']) {
    if (arm[k] !== undefined) out[k] = arm[k];
  }
  if (arm.abstainsOn) {
    out.heldOutAbstentions = testCase.extrapolation.filter((e) => arm.abstainsOn(e.x, e.z)).length;
  }
  return out;
}

function runArm(fn, testCase) {
  const rssBefore = process.memoryUsage().rss;
  const arm = fn();
  const rssAfter = process.memoryUsage().rss;
  return scoreArm(arm, testCase, Math.max(rssBefore, rssAfter));
}

function structuralRecovery(program, truthTerms) {
  if (!program || !truthTerms) return false;
  const norm = (ts) => ts.map((t) => `${t.coeff}*${t.render}`).sort().join('+');
  return norm(program) === norm(truthTerms);
}

function main() {
  const startedAt = new Date().toISOString();
  const caseSpecs = [];
  for (const family of OOG_FAMILIES) {
    for (let i = 0; i < PER_FAMILY; i += 1) {
      caseSpecs.push({ kind: 'oog', family, index: i, seed: seedFor(family, i) });
    }
  }
  for (let i = 0; i < ING_CONTROLS; i += 1) {
    caseSpecs.push({ kind: 'in_grammar', family: ING_FAMILIES[i % 4], index: i, seed: seedFor('ingrammar', i) });
  }

  // G1 seed integrity + derived-seed collision check (prereg section 1).
  const allSeeds = caseSpecs.map((c) => c.seed);
  const shuffledSeeds = caseSpecs.map((c) => (c.seed + 555001) >>> 0);
  const seedIntegrity = {
    caseSeedsDistinct: new Set(allSeeds).size === allSeeds.length,
    caseSeedCount: allSeeds.length,
    shuffledDerivedSeedsDistinct: new Set(shuffledSeeds).size === shuffledSeeds.length,
    shuffledDerivedCollidesWithCaseSeed: shuffledSeeds.some((s) => allSeeds.includes(s)),
    formulaOog: 'uint32BE(SHA256("wora-sprint-day6-oog-repro-v1:"+family+":"+i)), i=0..7',
    formulaIngrammar: 'uint32BE(SHA256("wora-sprint-day6-oog-repro-v1:ingrammar:"+i)), i=0..7, families bilinear/modular/gated/quadratic cycling i mod 4',
    shuffledDerived: '(seed+555001)>>>0, frozen a8a6b5c mechanism verbatim',
  };

  const cases = [];
  for (const spec of caseSpecs) {
    const c = { kind: spec.kind, index: spec.index, ...generateCase(spec.seed, spec.family) };
    const trainKeys = new Set(c.training.map((e) => `${e.x},${e.z}`));
    const overlap = c.extrapolation.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length;
    const certificate = c.kind === 'oog' ? certifyNotInG0(c.fn) : null;
    const shuffledRng = mulberry32((c.seed + 555001) >>> 0);
    const shuffledY = c.training.map((e) => e.y);
    for (let i = shuffledY.length - 1; i > 0; i -= 1) {
      const j = Math.floor(shuffledRng() * (i + 1));
      [shuffledY[i], shuffledY[j]] = [shuffledY[j], shuffledY[i]];
    }
    const shuffledTraining = c.training.map((e, i) => ({ x: e.x, z: e.z, y: shuffledY[i] }));
    const arms = {
      native_discovery: runArm(() => nativeDiscovery(c.training), c),
      shuffled_native: runArm(() => nativeDiscovery(shuffledTraining), c),
      empty_native: runArm(() => nativeDiscovery([]), c),
      retrieval_only: runArm(() => retrievalOnly(c.training), c),
      supplied_exhaustive: runArm(() => suppliedExhaustive(c.training), c),
    };
    arms.native_discovery.structuralRecovery = structuralRecovery(arms.native_discovery.program, c.truthTerms);
    arms.native_discovery.falseAccept = !arms.native_discovery.abstain && !arms.native_discovery.gridEquivalent;
    arms.native_discovery.falseAbstain = c.kind === 'oog' ? arms.native_discovery.abstain : null;
    arms.native_discovery.success = arms.native_discovery.gridEquivalent
      && arms.native_discovery.heldOutCorrect === 40;
    for (const name of ['supplied_exhaustive', 'shuffled_native']) {
      arms[name].falseAccept = !arms[name].abstain && !arms[name].gridEquivalent;
    }
    cases.push({
      kind: c.kind, index: c.index, seed: c.seed, family: c.family, params: c.params,
      truthTerms: c.truthTerms, overlap, exactKeyHitsExtrapolation: overlap,
      certificate, arms,
    });
    console.log(`case ${c.kind} ${c.family} i=${c.index} seed=${c.seed} done`);
  }

  // G7 gate, computed and printed before any capability summary.
  const oog = cases.filter((c) => c.kind === 'oog');
  const ing = cases.filter((c) => c.kind === 'in_grammar');
  const gateCases = oog.map((c) => {
    const items = {
      overlap_zero: c.overlap === 0,
      certificate_0_of_45969: c.certificate.pass === true
        && c.certificate.matchingPrograms === 0
        && c.certificate.programsEnumerated === 45969,
      supplied_abstains: c.arms.supplied_exhaustive.abstain === true,
      shuffled_abstains_or_chance: c.arms.shuffled_native.abstain === true
        || c.arms.shuffled_native.heldOutCorrect / 40 <= 0.25,
      empty_chance: c.arms.empty_native.heldOutCorrect / 40 <= 0.25,
    };
    return {
      family: c.family, index: c.index, seed: c.seed, items,
      pass: Object.values(items).every(Boolean),
    };
  });
  const ingSuppliedExact = ing.filter((c) => c.arms.supplied_exhaustive.status === 'exact'
    && c.arms.supplied_exhaustive.heldOutCorrect === 40).length;
  const gateFailures = gateCases.filter((g) => !g.pass).length;
  const gate = {
    name: 'G7 OOG control gate (prereg section 2)',
    cases: gateCases,
    gateFailureCases: gateFailures,
    gateFailureBound: '>4/32 gate failures fails the reproduction claim',
    certificatesPass: oog.filter((c) => c.certificate.pass).length,
    certificatesTotal: oog.length,
    inGrammarSuppliedExact: ingSuppliedExact,
    inGrammarTotal: ing.length,
    inGrammarBound: '>=7/8',
    inGrammarPass: ingSuppliedExact >= 7,
    pass: gateFailures <= 4 && ingSuppliedExact >= 7,
  };
  console.log('GATE G7', JSON.stringify({
    gateFailureCases: gate.gateFailureCases, certificates: `${gate.certificatesPass}/${gate.certificatesTotal}`,
    inGrammarSuppliedExact: `${ingSuppliedExact}/${ing.length}`, pass: gate.pass,
    failedCases: gateCases.filter((g) => !g.pass),
  }));

  // Capability scoring: gate-failed cases excluded (prereg G7).
  const gatePassKeys = new Set(gateCases.filter((g) => g.pass).map((g) => `${g.family}:${g.index}`));
  const scored = oog.filter((c) => gatePassKeys.has(`${c.family}:${c.index}`));
  const perFamily = {};
  for (const family of OOG_FAMILIES) {
    const famAll = oog.filter((c) => c.family === family);
    const famScored = scored.filter((c) => c.family === family);
    const successes = famScored.filter((c) => c.arms.native_discovery.success).length;
    perFamily[family] = {
      successes,
      scoredCases: famScored.length,
      totalCases: famAll.length,
      gateFailures: famAll.length - famScored.length,
      wilson95Scored: wilson95(successes, famScored.length),
      wilson95Of8: wilson95(successes, famAll.length),
      falseAccept: famScored.filter((c) => c.arms.native_discovery.falseAccept).length,
      falseAbstain: famScored.filter((c) => c.arms.native_discovery.falseAbstain).length,
      structuralRecovery: famScored.filter((c) => c.arms.native_discovery.structuralRecovery).length,
      params: famAll.map((c) => c.params),
      distinctParams: new Set(famAll.map((c) => JSON.stringify(c.params))).size,
    };
  }
  const pooledSuccesses = scored.filter((c) => c.arms.native_discovery.success).length;
  const falseAccept = scored.filter((c) => c.arms.native_discovery.falseAccept).length;
  const falseAbstain = scored.filter((c) => c.arms.native_discovery.falseAbstain).length;
  const structural = scored.filter((c) => c.arms.native_discovery.structuralRecovery).length;
  const armNames = ['native_discovery', 'shuffled_native', 'empty_native', 'retrieval_only', 'supplied_exhaustive'];
  const armCosts = {};
  for (const name of armNames) {
    const all = cases.map((c) => c.arms[name]);
    armCosts[name] = {
      cases: all.length,
      totalEvaluations: all.reduce((s, a) => s + a.evaluations, 0),
      maxEvaluationsPerCase: Math.max(...all.map((a) => a.evaluations)),
      totalWallMs: Math.round(all.reduce((s, a) => s + a.wallMs, 0) * 1000) / 1000,
      maxWallMsPerCase: Math.max(...all.map((a) => a.wallMs)),
      maxPeakRssBytes: Math.max(...all.map((a) => a.peakRssBytes)),
      evalCapExceededCases: all.filter((a) => a.evalCapExceeded).length,
      wallCapExceededCases: all.filter((a) => a.wallCapExceeded).length,
      meanHeldOutAccuracyOog: oog.reduce((s, c) => s + c.arms[name].heldOutCorrect / 40, 0) / oog.length,
    };
  }
  const criterion = {
    pooledSuccesses, pooledBound: '>=20/32', pooledPass: pooledSuccesses >= 20,
    scoredCases: scored.length, totalOogCases: oog.length,
    wilson95PooledScored: wilson95(pooledSuccesses, scored.length),
    wilson95PooledOf32: wilson95(pooledSuccesses, 32),
    perFamilyBound: '>=4/8 in every family',
    perFamilyPass: OOG_FAMILIES.every((f) => perFamily[f].successes >= 4),
    falseAccept, falseAcceptBound: '<=1/32', falseAcceptPass: falseAccept <= 1,
    falseAbstain, falseAbstainOriginal: '2/8',
    structuralRecovery: structural,
    gatePass: gate.pass,
  };
  criterion.all = criterion.pooledPass && criterion.perFamilyPass
    && criterion.falseAcceptPass && criterion.gatePass;

  const results = {
    provenance: {
      preregPath: '../PREREG.md',
      preregSha256: shaFile(join(here, '..', 'PREREG.md')),
      preregCommit: '3fe85c1',
      originalCommit: 'a8a6b5c',
      codeSha256: {
        'lib.mjs': shaFile(join(here, 'lib.mjs')),
        'generator.mjs': shaFile(join(here, 'generator.mjs')),
        'run-oog.mjs': shaFile(join(here, 'run-oog.mjs')),
        'test-oog.mjs': shaFile(join(here, 'test-oog.mjs')),
      },
      nodeVersion: process.version,
      startedAt,
      evalCapPerArmPerCase: EVAL_CAP,
      wallCapMsPerArmPerCase: WALL_CAP_MS,
      seedIntegrity,
      armsRun: armNames,
      armsNotRun: {
        random_synthesis: 'NOT RUN in replication (cost; prereg section 9 disclosed narrowing)',
        supplied_guided: 'NOT RUN in replication (cost; prereg section 9 disclosed narrowing)',
        memorization_nn: 'NOT RUN in replication (cost; prereg section 9 disclosed narrowing)',
        llm_assisted: 'NOT RUN (no spending authorization; never simulated)',
      },
      externalModelContribution: 'none in arms; wrapper/design scaffolding by Pax declared in prereg section 0',
      peakRssNote: 'peakRssBytes per arm = max(process.memoryUsage().rss before, after) around the synchronous arm call; sampled, not a true in-call peak',
      wallCapNote: 'lib.mjs arms are synchronous and cannot be interrupted at 120s; wall cap checked post hoc per arm per case (wallCapExceeded flag)',
    },
    gate,
    summary: { perFamily, criterion, armCosts },
    cases,
  };
  results.provenance.finishedAt = new Date().toISOString();
  results.provenance.processMaxRssBytes = process.resourceUsage().maxrss * 1024;

  console.log('SUMMARY perFamily', JSON.stringify(perFamily, null, 1));
  console.log('CRITERION', JSON.stringify(criterion, null, 1));
  console.log('ARM_COSTS', JSON.stringify(armCosts, null, 1));
  for (const c of cases) {
    const a = c.arms;
    console.log(`${c.kind} ${c.family} i=${c.index} seed=${c.seed} params=${JSON.stringify(c.params)}`
      + ` cert=${c.certificate ? `match${c.certificate.matchingPrograms}/${c.certificate.programsEnumerated}` : 'n/a'}`
      + ` native=${a.native_discovery.status} held=${a.native_discovery.heldOutCorrect}/40 grid=${a.native_discovery.gridMatches}/961`
      + ` struct=${a.native_discovery.structuralRecovery} FA=${a.native_discovery.falseAccept} FAbst=${a.native_discovery.falseAbstain}`
      + ` evals=${a.native_discovery.evaluations} wallMs=${a.native_discovery.wallMs}`
      + ` supplied=${a.supplied_exhaustive.status}/${a.supplied_exhaustive.heldOutCorrect}/40`
      + ` shuffled=${a.shuffled_native.status}/${a.shuffled_native.heldOutCorrect}/40`
      + ` empty=${a.empty_native.heldOutCorrect}/40 retrieval=${a.retrieval_only.heldOutCorrect}/40`);
  }
  writeFileSync(join(here, 'results-oog.json'), `${JSON.stringify(results, null, 1)}\n`);
  console.log('wrote results-oog.json');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
