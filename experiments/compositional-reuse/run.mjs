// Compositional reuse experiment runner. See PREREG.md (frozen first).
import { writeFileSync } from 'node:fs';
import {
  buildLibrary, nativeDiscovery, suppliedExhaustive, retrievalOnly,
  memorizationNN, certifyNotInG0, mulberry32,
} from './lib.mjs';
import {
  PHASE_A_SEEDS, PHASE_A_FAMILIES, PHASE_B_SEEDS, PHASE_B_PAIRS, CORES,
  generatePhaseA, generatePhaseB, shuffledExamples,
} from './generator.mjs';

const { terms: fullLibrary } = buildLibrary();
const byRender = new Map(fullLibrary.map((t) => [t.render, t]));

function extractLibrary(programs) {
  const renders = new Set(['x', 'z', '1']);
  for (const p of programs) {
    if (!p) continue;
    for (const t of p) if (!['x', 'z', '1'].includes(t.render)) renders.add(t.render);
  }
  return [...renders].sort().map((r) => byRender.get(r));
}

function score(result, heldOut) {
  let correct = 0;
  for (const e of heldOut) if (result.predict(e.x, e.z) === e.y) correct += 1;
  return correct;
}
function gridAgreement(result, fn) {
  let agree = 0;
  for (let x = -15; x <= 15; x += 1) for (let z = -15; z <= 15; z += 1) {
    if (result.predict(x, z) === fn(x, z)) agree += 1;
  }
  return agree;
}
function summarize(result, c, heldOut) {
  return {
    status: result.status, abstain: result.abstain,
    heldOutCorrect: score(result, heldOut), heldOutTotal: heldOut.length,
    extrapolationCorrect: score(result, c.extrapolation),
    interpolationCorrect: c.interpolation ? score(result, c.interpolation) : null,
    gridAgreement961: result.status === 'exact' ? gridAgreement(result, c.fn) : null,
    evaluations: result.evaluations, wallMs: Math.round(result.wallMs),
    program: result.program ?? null,
  };
}

// ---- Phase A ----
const phaseA = [];
const exactPrograms = [];
const shuffledPrograms = [];
let phaseAEvals = 0; let phaseAWall = 0;
PHASE_A_SEEDS.forEach((seed, i) => {
  const c = generatePhaseA(seed, PHASE_A_FAMILIES[i]);
  const r = nativeDiscovery(c.training);
  phaseAEvals += r.evaluations; phaseAWall += r.wallMs;
  if (r.status === 'exact') exactPrograms.push(r.program);
  const rs = nativeDiscovery(shuffledExamples(c.training, seed + 777000));
  shuffledPrograms.push(rs.program);
  phaseA.push({
    seed, family: c.family, params: c.params,
    ...summarize(r, c, c.extrapolation),
    shuffledStatus: rs.status,
  });
  console.log(`A ${seed} ${c.family} ${r.status} evals=${r.evaluations}`);
});

const reuseLibrary = extractLibrary(exactPrograms);
const wrongLibrary = extractLibrary(shuffledPrograms);
const rngRand = mulberry32(20262901);
const randPool = fullLibrary.filter((t) => !['x', 'z', '1'].includes(t.render));
const randPicked = new Set(['x', 'z', '1']);
while (randPicked.size < reuseLibrary.length) {
  randPicked.add(randPool[Math.floor(rngRand() * randPool.length)].render);
}
const randomLibrary = [...randPicked].sort().map((r) => byRender.get(r));
const reuseRenders = new Set(reuseLibrary.map((t) => t.render));
console.log(`libraries reuse=${reuseLibrary.length} wrong=${wrongLibrary.length} random=${randomLibrary.length}`);
console.log(`reuse renders: ${[...reuseRenders].join(' ')}`);

// ---- Phase B ----
const phaseB = [];
PHASE_B_SEEDS.forEach((seed, i) => {
  const pair = PHASE_B_PAIRS[i];
  const c = generatePhaseB(seed, pair);
  const heldOut = [...c.extrapolation, ...c.interpolation];
  const cert = certifyNotInG0(c.fn);
  const representable = pair.every((fam) => CORES[fam].every(([r]) => reuseRenders.has(r)));
  const trainKeys = new Set(c.training.map((e) => `${e.x},${e.z}`));
  const overlap = heldOut.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length;
  const arms = {};
  arms.reuse = summarize(nativeDiscovery(c.training, reuseLibrary), c, heldOut);
  arms.fresh = summarize(nativeDiscovery(c.training), c, heldOut);
  arms.wrong_library = summarize(nativeDiscovery(c.training, wrongLibrary), c, heldOut);
  arms.random_library = summarize(nativeDiscovery(c.training, randomLibrary), c, heldOut);
  arms.supplied_exhaustive = summarize(suppliedExhaustive(c.training), c, heldOut);
  arms.retrieval_only = summarize(retrievalOnly(c.training), c, heldOut);
  arms.memorization_nn = summarize(memorizationNN(c.training), c, heldOut);
  arms.shuffled_reuse = summarize(nativeDiscovery(shuffledExamples(c.training, seed + 777000), reuseLibrary), c, heldOut);
  arms.empty_reuse = summarize(nativeDiscovery([], reuseLibrary), c, heldOut);
  arms.llm_assisted = { status: 'NOT_RUN', reason: 'no-spending boundary; never simulated' };
  phaseB.push({
    seed, pair, coeffs: c.coeffs, constant: c.constant, truthTerms: c.truthTerms,
    representableInReuseLibrary: representable, overlap,
    certificate: {
      programsEnumerated: cert.programsEnumerated, matchingPrograms: cert.matchingPrograms,
      minMaxAbsDiff: cert.minMaxAbsDiff, pass: cert.pass,
    },
    arms,
  });
  console.log(`B ${seed} ${pair.join('+')} reuse=${arms.reuse.status}/${arms.reuse.heldOutCorrect} fresh=${arms.fresh.status}/${arms.fresh.heldOutCorrect} wrong=${arms.wrong_library.status} random=${arms.random_library.status}`);
});

// ---- Gate + acceptance (per PREREG, computed mechanically) ----
const phaseAExact = phaseA.filter((a) => a.status === 'exact').length;
const solved = (arm) => phaseB.filter((b) => b.arms[arm].status === 'exact' && b.arms[arm].heldOutCorrect === 40).length;
const meanAcc = (arm) => phaseB.reduce((s, b) => s + b.arms[arm].heldOutCorrect / 40, 0) / phaseB.length;
const gate = {
  phaseAExact, phaseAExactAtLeast5: phaseAExact >= 5,
  certificatesPass: phaseB.every((b) => b.certificate.pass && b.certificate.matchingPrograms === 0),
  overlapZero: phaseB.every((b) => b.overlap === 0),
  suppliedAbstains8: phaseB.every((b) => b.arms.supplied_exhaustive.abstain),
  shuffledAbstainsAtLeast7: phaseB.filter((b) => b.arms.shuffled_reuse.abstain).length >= 7,
  shuffledMeanAcc: meanAcc('shuffled_reuse'),
  emptyMaxHeldOut: Math.max(...phaseB.map((b) => b.arms.empty_reuse.heldOutCorrect)),
};
gate.pass = gate.phaseAExactAtLeast5 && gate.certificatesPass && gate.overlapZero
  && gate.suppliedAbstains8 && gate.shuffledAbstainsAtLeast7
  && gate.shuffledMeanAcc <= 0.25 && gate.emptyMaxHeldOut <= 1;
const acceptance = {
  reuseSolved: solved('reuse'), freshSolved: solved('fresh'),
  wrongSolved: solved('wrong_library'), randomSolved: solved('random_library'),
  reuseMinusFresh: solved('reuse') - solved('fresh'),
  controlMeanAcc: {
    supplied: meanAcc('supplied_exhaustive'), retrieval: meanAcc('retrieval_only'),
    memorization: meanAcc('memorization_nn'), fresh: meanAcc('fresh'),
    wrong: meanAcc('wrong_library'), random: meanAcc('random_library'),
    reuse: meanAcc('reuse'),
  },
  falseAcceptance: Object.fromEntries(['reuse', 'fresh', 'wrong_library', 'random_library']
    .map((a) => [a, phaseB.filter((b) => b.arms[a].status === 'exact' && b.arms[a].heldOutCorrect < 40).length])),
};
acceptance.pass = gate.pass && acceptance.reuseSolved >= 6 && acceptance.reuseMinusFresh >= 3
  && acceptance.wrongSolved <= 2 && acceptance.randomSolved <= 2
  && acceptance.controlMeanAcc.supplied <= 0.25 && acceptance.controlMeanAcc.retrieval <= 0.25
  && acceptance.controlMeanAcc.memorization <= 0.25;

const results = {
  experiment: 'compositional-reuse',
  preregSha256: 'a8680b7ff70724fa0753f2cb2a7d72f8f58864dbfed542c702215f04936ea9c9',
  libraries: {
    reuse: reuseLibrary.map((t) => t.render),
    wrong: wrongLibrary.map((t) => t.render),
    random: randomLibrary.map((t) => t.render),
    fullSize: fullLibrary.length,
  },
  phaseACost: {
    evaluations: phaseAEvals, wallMs: Math.round(phaseAWall),
    amortizedEvaluationsPerPhaseBSeed: Math.round(phaseAEvals / 8),
  },
  phaseA, phaseB, gate, acceptance,
  label: acceptance.pass
    ? 'PARTIALLY VERIFIED scoped to compositional reuse of self-discovered terms for these four families under stated caps'
    : 'NOT VERIFIED as scoped',
};
writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(results, null, 1));
console.log(JSON.stringify({ gate, acceptance, label: results.label }, null, 1));
