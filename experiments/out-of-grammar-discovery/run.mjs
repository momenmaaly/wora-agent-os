// Runner: gate printed before capability results. See PREREG.md.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  nativeDiscovery, suppliedExhaustive, suppliedGuided, retrievalOnly,
  memorizationNN, randomSynthesis, certifyNotInG0, mulberry32, EVAL_CAP, WALL_CAP_MS,
} from './lib.mjs';
import { generateCase, OOG_SEEDS, OOG_FAMILIES, ING_SEEDS, ING_FAMILIES } from './generator.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sha = (f) => createHash('sha256').update(readFileSync(join(here, f))).digest('hex');

function scoreArm(arm, testCase) {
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
    evaluations: evaluationsBeforeScoring, wallMs: Math.round(arm.wallMs * 1000) / 1000,
    memoryDeltaBytes: arm.memoryDeltaBytes ?? 0,
    heldOutCorrect: extraCorrect + compCorrect, heldOutTotal: 40,
    extrapolationCorrect: extraCorrect, extrapolationTotal: 24,
    compositionCorrect: compCorrect, compositionTotal: 16,
    gridMatches, gridTotal: 961, gridEquivalent: gridMatches === 961,
  };
  for (const k of ['candidatesConsidered', 'candidatesPruned', 'exactFitCount', 'totalAbsError',
    'exactFitsInBeam', 'exactFitsFoundAtDepth', 'librarySize', 'combosTried']) {
    if (arm[k] !== undefined) out[k] = arm[k];
  }
  if (arm.abstainsOn) {
    out.heldOutAbstentions = testCase.extrapolation.filter((e) => arm.abstainsOn(e.x, e.z)).length;
  }
  return out;
}

function structuralRecovery(program, truthTerms) {
  if (!program || !truthTerms) return false;
  const norm = (ts) => ts.map((t) => `${t.coeff}*${t.render}`).sort().join('+');
  return norm(program) === norm(truthTerms);
}

const cases = [];
OOG_SEEDS.forEach((seed, i) => cases.push({ kind: 'oog', ...generateCase(seed, OOG_FAMILIES[i]) }));
ING_SEEDS.forEach((seed, i) => cases.push({ kind: 'in_grammar', ...generateCase(seed, ING_FAMILIES[i]) }));

const results = {
  provenance: {
    preregSha256: sha('PREREG.md'),
    codeSha256: { 'lib.mjs': sha('lib.mjs'), 'generator.mjs': sha('generator.mjs'), 'run.mjs': sha('run.mjs') },
    nodeVersion: process.version, startedAt: new Date().toISOString(),
    evalCapPerArmPerSeed: EVAL_CAP, wallCapMsPerArmPerSeed: WALL_CAP_MS,
    branch: 'research/out-of-grammar-discovery',
    baseCommit: '0fcd16dce92d49bf4cb8c16047ec517c5b6b5254',
    preregCommit: 'f585406dfd051af793f27049d8e259dcf5a3fdff',
    amendmentCommit: 'c2fff609735a46a1221e6f0deba4fcabcc848135',
    llmAssisted: 'NOT RUN (no spending; not simulated)',
    externalModelContribution: 'none',
  },
  cases: [],
};

for (const c of cases) {
  const trainKeys = new Set(c.training.map((e) => `${e.x},${e.z}`));
  const overlap = c.extrapolation.filter((e) => trainKeys.has(`${e.x},${e.z}`)).length;
  const certificate = c.kind === 'oog' ? certifyNotInG0(c.fn) : null;
  const shuffledRng = mulberry32(c.seed + 555001);
  const shuffledY = c.training.map((e) => e.y);
  for (let i = shuffledY.length - 1; i > 0; i -= 1) {
    const j = Math.floor(shuffledRng() * (i + 1));
    [shuffledY[i], shuffledY[j]] = [shuffledY[j], shuffledY[i]];
  }
  const shuffledTraining = c.training.map((e, i) => ({ x: e.x, z: e.z, y: shuffledY[i] }));
  const armsRaw = {
    native_discovery: nativeDiscovery(c.training),
    supplied_exhaustive: suppliedExhaustive(c.training),
    supplied_guided: suppliedGuided(c.training),
    retrieval_only: retrievalOnly(c.training),
    memorization_nn: memorizationNN(c.training),
    random_synthesis: randomSynthesis(c.training, c.seed + 999983),
    shuffled_native: nativeDiscovery(shuffledTraining),
    empty_native: nativeDiscovery([]),
  };
  const arms = {};
  for (const [name, arm] of Object.entries(armsRaw)) arms[name] = scoreArm(arm, c);
  arms.native_discovery.structuralRecovery = structuralRecovery(arms.native_discovery.program, c.truthTerms);
  arms.native_discovery.falseAccept = !arms.native_discovery.abstain && !arms.native_discovery.gridEquivalent;
  arms.native_discovery.falseAbstain = c.kind === 'oog' ? arms.native_discovery.abstain : null;
  for (const name of ['supplied_exhaustive', 'supplied_guided', 'random_synthesis', 'shuffled_native']) {
    arms[name].falseAccept = !arms[name].abstain && !arms[name].gridEquivalent;
  }
  arms.supplied_guided.reproducesExhaustive =
    JSON.stringify(arms.supplied_guided.program) === JSON.stringify(arms.supplied_exhaustive.program)
    && arms.supplied_guided.status === arms.supplied_exhaustive.status;
  results.cases.push({
    kind: c.kind, seed: c.seed, family: c.family, params: c.params,
    truthTerms: c.truthTerms, overlap, exactKeyHitsExtrapolation: overlap,
    certificate, arms,
  });
  console.log(`case ${c.kind} seed=${c.seed} family=${c.family} done`);
}

// Gate first in the record.
const oog = results.cases.filter((c) => c.kind === 'oog');
const ing = results.cases.filter((c) => c.kind === 'in_grammar');
const gateItems = [];
for (const c of oog) {
  gateItems.push({ seed: c.seed, item: 'overlap_zero', pass: c.overlap === 0 });
  gateItems.push({ seed: c.seed, item: 'certificate_pass', pass: c.certificate.pass });
  gateItems.push({ seed: c.seed, item: 'supplied_abstains', pass: c.arms.supplied_exhaustive.abstain === true });
  gateItems.push({
    seed: c.seed, item: 'shuffled_abstains_or_chance',
    pass: c.arms.shuffled_native.abstain === true || c.arms.shuffled_native.heldOutCorrect / 40 <= 0.25,
  });
  gateItems.push({ seed: c.seed, item: 'empty_chance', pass: c.arms.empty_native.heldOutCorrect / 40 <= 0.25 });
}
for (const c of ing) {
  gateItems.push({
    seed: c.seed, item: 'supplied_exact_in_grammar',
    pass: c.arms.supplied_exhaustive.status === 'exact' && c.arms.supplied_exhaustive.heldOutCorrect === 40,
  });
}
results.gate = { items: gateItems, passed: gateItems.filter((g) => g.pass).length, total: gateItems.length, pass: gateItems.every((g) => g.pass) };

const meanAcc = (name) => oog.reduce((s, c) => s + c.arms[name].heldOutCorrect / 40, 0) / oog.length;
results.summary = {
  nativeStructuralRecovery: oog.filter((c) => c.arms.native_discovery.structuralRecovery).length,
  nativeGridEquivalent: oog.filter((c) => c.arms.native_discovery.gridEquivalent).length,
  nativeDiscoveryOrEquivalent: oog.filter((c) => c.arms.native_discovery.structuralRecovery || c.arms.native_discovery.gridEquivalent).length,
  oogTotal: oog.length,
  nativeFalseAccept: oog.filter((c) => c.arms.native_discovery.falseAccept).length,
  nativeFalseAbstain: oog.filter((c) => c.arms.native_discovery.falseAbstain).length,
  meanHeldOutAccuracy: Object.fromEntries(
    ['native_discovery', 'supplied_exhaustive', 'supplied_guided', 'retrieval_only',
      'memorization_nn', 'random_synthesis', 'shuffled_native', 'empty_native']
      .map((n) => [n, meanAcc(n)])),
  guidedReproducesExhaustive: results.cases.filter((c) => c.arms.supplied_guided.reproducesExhaustive).length,
  casesTotal: results.cases.length,
};
results.acceptance = {
  gatePass: results.gate.pass,
  discoveryAtLeast6of8: results.summary.nativeDiscoveryOrEquivalent >= 6,
  falseAcceptZero: results.summary.nativeFalseAccept === 0,
  falseAbstainAtMost2: results.summary.nativeFalseAbstain <= 2,
  controlsAtMostChance: ['supplied_exhaustive', 'retrieval_only', 'memorization_nn', 'random_synthesis']
    .every((n) => results.summary.meanHeldOutAccuracy[n] <= 0.25),
};
results.acceptance.all = Object.values(results.acceptance).every(Boolean);
results.provenance.finishedAt = new Date().toISOString();

console.log('GATE', JSON.stringify(results.gate));
console.log('SUMMARY', JSON.stringify(results.summary, null, 1));
console.log('ACCEPTANCE', JSON.stringify(results.acceptance));
for (const c of results.cases) {
  const a = c.arms;
  console.log(`${c.kind} ${c.seed} ${c.family} params=${JSON.stringify(c.params)} cert=${c.certificate ? `match${c.certificate.matchingPrograms}/minMax${c.certificate.minMaxAbsDiff}` : 'n/a'}`
    + ` native=${a.native_discovery.status} held=${a.native_discovery.heldOutCorrect}/40 grid=${a.native_discovery.gridMatches}/961 struct=${a.native_discovery.structuralRecovery} evals=${a.native_discovery.evaluations} wallMs=${a.native_discovery.wallMs}`
    + ` supplied=${a.supplied_exhaustive.status} held=${a.supplied_exhaustive.heldOutCorrect}/40 guidedRepro=${a.supplied_guided.reproducesExhaustive}`
    + ` retrieval=${a.retrieval_only.heldOutCorrect}/40 nn=${a.memorization_nn.heldOutCorrect}/40 random=${a.random_synthesis.status}/${a.random_synthesis.heldOutCorrect}/40`
    + ` shuffled=${a.shuffled_native.status}/${a.shuffled_native.heldOutCorrect}/40 empty=${a.empty_native.heldOutCorrect}/40`);
}
writeFileSync(join(here, 'results.json'), `${JSON.stringify(results, null, 1)}\n`);
console.log('wrote results.json');
