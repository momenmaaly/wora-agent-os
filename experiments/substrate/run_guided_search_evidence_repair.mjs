// Guided-search evidence repair (docs/GUIDED_SEARCH_EVIDENCE_REPAIR_PREREG.md,
// frozen and committed alone before this code and before data).
//
// Why a new runner: at dc9a1e6, run_q1_repair_guided.mjs imports
// substrate-persistence.ts, which imports './substrate.js' — a file
// that does not exist in the tree (NodeNext .js specifier for
// substrate.ts, resolvable only under tsx/tsc, not declared for
// experiments/). From a clean checkout it dies at import with
// ERR_MODULE_NOT_FOUND. This runner imports only
// substrate-learning.ts (its sole substrate import is type-only,
// erased under strip-types) and the sealed generator, so it runs
// with no store, no persistence and no installed dependencies:
//   node --experimental-strip-types \
//     experiments/substrate/run_guided_search_evidence_repair.mjs
// (Node >= 22.6). Gate figures print before resource results.

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  induceProgram, induceProgramGuidedBucketed, predictProgram,
  predictProgramAggregated, predictProgramComposed,
} from '../../api-server/src/os/substrate-learning.ts';
import {
  generateContinualSet, generateInGrammarSet, generateMisspecSet,
} from './q1_repair_guided_generator.mjs';

const SEARCHES = [];
for (let i = 0; i < 8; i += 1) SEARCHES.push({ kind: 'oog-native', seed: 20261801 + i, index: i });
for (let i = 0; i < 8; i += 1) SEARCHES.push({ kind: 'oog-shuffled', seed: 20261801 + i, index: i });
for (let i = 0; i < 4; i += 1) SEARCHES.push({ kind: 'ing-native', seed: 20261811 + i, index: i });
for (let i = 0; i < 4; i += 1) SEARCHES.push({ kind: 'ing-shuffled', seed: 20261811 + i, index: i });
for (let i = 0; i < 8; i += 1) SEARCHES.push({ kind: 'cont-a', seed: 20261821 + i, index: i });
for (let i = 0; i < 8; i += 1) SEARCHES.push({ kind: 'cont-b', seed: 20261821 + i, index: i });
for (let i = 0; i < 8; i += 1) SEARCHES.push({ kind: 'cont-shuffled-b', seed: 20261821 + i, index: i });
const ARMS = ['exhaustive', 'guided'];
const REPS = 5;
const SHUFFLED_FORCE_FIT_BOUND = 0.25;

function taskFor(kind, seed, index) {
  if (kind.startsWith('oog')) {
    const set = generateMisspecSet(seed, index);
    return { task: set, examples: kind === 'oog-shuffled' ? set.shuffledAcquisition : set.acquisition };
  }
  if (kind.startsWith('ing')) {
    const set = generateInGrammarSet(seed, index);
    return { task: set, examples: kind === 'ing-shuffled' ? set.shuffledAcquisition : set.acquisition };
  }
  const set = generateContinualSet(seed, index);
  const task = kind === 'cont-a' ? set.taskA : set.taskB;
  return { task, examples: kind === 'cont-shuffled-b' ? task.shuffledAcquisition : task.acquisition };
}

function predictCase(program, c) {
  if (c.kind === 'composition') return predictProgramComposed(program, c.x, c.z, c.w);
  if (c.kind === 'aggregation') return predictProgramAggregated(program, c.x, c.z, c.w);
  return predictProgram(program, c.x, c.z);
}

// Child: one (search, arm). Internal wall covers generation/setup,
// screening + ordering + search (inside the induce call), and
// verification scoring of all 40 held-out items.
if (process.argv[2] === '--child') {
  const [, , , kind, seedArg, indexArg, arm] = process.argv;
  const seed = Number(seedArg);
  const index = Number(indexArg);
  const t0 = performance.now();
  const { task, examples } = taskFor(kind, seed, index);
  const acqKeys = new Set(task.acquisition.map((e) => `${e.x},${e.z}`));
  const exactKeyHits = task.heldout
    .filter((c) => c.kind === 'extrapolation' && acqKeys.has(`${c.x},${c.z}`)).length;
  const result = arm === 'guided'
    ? induceProgramGuidedBucketed(examples)
    : induceProgram(examples);
  let forceFitExact = 0;
  for (const c of task.heldout) {
    if (predictCase(result.program, c) === c.y) forceFitExact += 1;
  }
  const internalWallMs = performance.now() - t0;
  process.stdout.write(JSON.stringify({
    kind, seed, index, arm,
    truthFamily: task.truth.family,
    exactKeyHits,
    program: result.program,
    status: result.status,
    abstain: result.abstain,
    totalAbsError: result.totalAbsError,
    exactFitCount: result.exactFitCount,
    distinctExactSignatures: result.distinctExactSignatures,
    evaluations: result.evaluations,
    screenEvaluations: result.screenEvaluations ?? null,
    expansionEvaluations: result.expansionEvaluations ?? null,
    probeEvaluations: result.probeEvaluations ?? null,
    bucketOperations: result.bucketOperations ?? null,
    auxiliaryBytes: result.auxiliaryBytes ?? null,
    forceFitExact,
    forceFitTotal: task.heldout.length,
    forceFit: forceFitExact / task.heldout.length,
    internalWallMs,
    peakRssKiB: process.resourceUsage().maxRSS,
  }));
  process.exit(0);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const selfPath = fileURLToPath(import.meta.url);
const runs = [];
for (let rep = 0; rep < REPS; rep += 1) {
  const rotated = SEARCHES.map((_, i) => SEARCHES[(i + rep * 7) % SEARCHES.length]);
  const armOrder = rep % 2 === 0 ? ARMS : [...ARMS].reverse();
  for (const search of rotated) {
    for (const arm of armOrder) {
      const t0 = performance.now();
      const out = execFileSync(process.execPath, [
        ...process.execArgv, selfPath, '--child',
        search.kind, String(search.seed), String(search.index), arm,
      ], { encoding: 'utf8', maxBuffer: 1 << 20 });
      const parentWallMs = performance.now() - t0;
      runs.push({ rep, parentWallMs, ...JSON.parse(out) });
    }
  }
}

const perSearch = SEARCHES.map((search) => {
  const entry = { ...search, arms: {} };
  for (const arm of ARMS) {
    const armRuns = runs.filter(
      (r) => r.kind === search.kind && r.seed === search.seed && r.arm === arm,
    );
    const first = armRuns[0];
    entry.arms[arm] = {
      truthFamily: first.truthFamily,
      exactKeyHits: first.exactKeyHits,
      program: first.program,
      status: first.status,
      abstain: first.abstain,
      totalAbsError: first.totalAbsError,
      exactFitCount: first.exactFitCount,
      distinctExactSignatures: first.distinctExactSignatures,
      evaluations: first.evaluations,
      screenEvaluations: first.screenEvaluations,
      expansionEvaluations: first.expansionEvaluations,
      probeEvaluations: first.probeEvaluations,
      bucketOperations: first.bucketOperations,
      auxiliaryBytes: first.auxiliaryBytes,
      forceFitExact: first.forceFitExact,
      forceFitTotal: first.forceFitTotal,
      forceFit: first.forceFit,
      deterministicAcrossReps: armRuns.every((r) => (
        JSON.stringify(r.program) === JSON.stringify(first.program)
        && r.evaluations === first.evaluations
        && r.forceFitExact === first.forceFitExact
      )),
      medianInternalWallMs: median(armRuns.map((r) => r.internalWallMs)),
      medianParentWallMs: median(armRuns.map((r) => r.parentWallMs)),
      medianPeakRssKiB: median(armRuns.map((r) => r.peakRssKiB)),
      internalWallMsReps: armRuns.map((r) => r.internalWallMs),
      peakRssKiBReps: armRuns.map((r) => r.peakRssKiB),
    };
  }
  const e = entry.arms.exhaustive;
  const g = entry.arms.guided;
  entry.exactReproduction = JSON.stringify(e.program) === JSON.stringify(g.program)
    && e.status === g.status && e.abstain === g.abstain
    && e.totalAbsError === g.totalAbsError
    && e.exactFitCount === g.exactFitCount
    && e.distinctExactSignatures === g.distinctExactSignatures;
  entry.ratios = {
    internalWall: g.medianInternalWallMs / e.medianInternalWallMs,
    parentWall: g.medianParentWallMs / e.medianParentWallMs,
    peakRss: g.medianPeakRssKiB / e.medianPeakRssKiB,
    evaluations: g.evaluations / e.evaluations,
  };
  return entry;
});

const shuffled = perSearch.filter((s) => s.kind.includes('shuffled'));
const gate = {
  exactKeyHitsTotal: perSearch.reduce((s, x) => s + x.arms.exhaustive.exactKeyHits, 0),
  shuffledSearches: shuffled.length,
  shuffledAbstainAllArms: shuffled.every(
    (s) => s.arms.exhaustive.abstain && s.arms.guided.abstain,
  ),
  shuffledForceFitMax: Math.max(
    ...shuffled.flatMap((s) => [s.arms.exhaustive.forceFit, s.arms.guided.forceFit]),
  ),
  shuffledForceFitBound: SHUFFLED_FORCE_FIT_BOUND,
  shuffledExceedances: shuffled
    .filter((s) => s.arms.exhaustive.forceFit > SHUFFLED_FORCE_FIT_BOUND
      || s.arms.guided.forceFit > SHUFFLED_FORCE_FIT_BOUND)
    .map((s) => ({
      kind: s.kind, seed: s.seed,
      exhaustiveForceFit: s.arms.exhaustive.forceFit,
      guidedForceFit: s.arms.guided.forceFit,
    })),
  exactReproductionCount: perSearch.filter((s) => s.exactReproduction).length,
  exactReproductionTotal: perSearch.length,
  deterministicAll: perSearch.every(
    (s) => s.arms.exhaustive.deterministicAcrossReps && s.arms.guided.deterministicAcrossReps,
  ),
};
gate.passed = gate.exactKeyHitsTotal === 0
  && gate.shuffledAbstainAllArms
  && gate.shuffledExceedances.length === 0
  && gate.exactReproductionCount === gate.exactReproductionTotal;

function aggregate(arm, field) {
  return perSearch.reduce((s, x) => s + x.arms[arm][field], 0);
}
const resources = {
  medianInternalWallMs: {
    exhaustive: aggregate('exhaustive', 'medianInternalWallMs'),
    guided: aggregate('guided', 'medianInternalWallMs'),
  },
  medianParentWallMs: {
    exhaustive: aggregate('exhaustive', 'medianParentWallMs'),
    guided: aggregate('guided', 'medianParentWallMs'),
  },
  medianPeakRssKiB: {
    exhaustive: aggregate('exhaustive', 'medianPeakRssKiB'),
    guided: aggregate('guided', 'medianPeakRssKiB'),
  },
  evaluations: {
    exhaustive: aggregate('exhaustive', 'evaluations'),
    guided: aggregate('guided', 'evaluations'),
  },
};
for (const key of Object.keys(resources)) {
  resources[key].guidedFraction = resources[key].guided / resources[key].exhaustive;
}
resources.guidedSlowerSearches = perSearch
  .filter((s) => s.ratios.internalWall > 1)
  .map((s) => ({ kind: s.kind, seed: s.seed, internalWallRatio: s.ratios.internalWall }));
resources.guidedHeavierSearches = perSearch
  .filter((s) => s.ratios.peakRss > 1)
  .map((s) => ({ kind: s.kind, seed: s.seed, peakRssRatio: s.ratios.peakRss }));

const descriptive = {
  falseAcceptanceOogNative: perSearch
    .filter((s) => s.kind === 'oog-native' && !s.arms.guided.abstain).length,
  oogNativeTotal: 8,
  falseAbstentionIngNative: perSearch
    .filter((s) => s.kind === 'ing-native' && s.arms.guided.abstain).length,
  ingNativeTotal: 4,
  nativeForceFitExact: perSearch
    .filter((s) => s.kind.endsWith('native') || s.kind === 'cont-a' || s.kind === 'cont-b')
    .map((s) => ({
      kind: s.kind, seed: s.seed, truthFamily: s.arms.guided.truthFamily,
      programFamily: s.arms.guided.program.family,
      forceFitExact: s.arms.guided.forceFitExact, abstain: s.arms.guided.abstain,
    })),
};

const acceptance = {
  gatePassed: gate.passed,
  internalWallFraction: resources.medianInternalWallMs.guidedFraction,
  internalWallBound: 0.85,
  peakRssFraction: resources.medianPeakRssKiB.guidedFraction,
  peakRssBound: 1.10,
};
acceptance.passed = acceptance.gatePassed
  && acceptance.internalWallFraction <= acceptance.internalWallBound
  && acceptance.peakRssFraction <= acceptance.peakRssBound;

const results = {
  experiment: 'guided-search-evidence-repair',
  prereg: 'docs/GUIDED_SEARCH_EVIDENCE_REPAIR_PREREG.md',
  baseCommit: '1371561801c3694da11af4fcd11653763ab8668d',
  node: process.version,
  platform: `${process.platform}/${process.arch}`,
  reps: REPS,
  gate,
  resources,
  descriptive,
  acceptance,
  label: acceptance.passed
    ? 'PARTIALLY VERIFIED scoped: bucketed guided search reproduces exhaustive exactly on 48 fresh-seed searches under the unchanged 0.25 shuffled gate, at lower end-to-end internal wall (setup/screening/ordering/search/verification) and peak RSS within bound, this grammar/machine/Node only'
    : 'NOT VERIFIED as scoped (see gate/acceptance figures; numbers stand as measured)',
  perSearch,
};

console.log('GATE', JSON.stringify(gate, null, 2));
console.log('RESOURCES', JSON.stringify(resources, null, 2));
console.log('DESCRIPTIVE', JSON.stringify(descriptive, null, 2));
console.log('ACCEPTANCE', JSON.stringify(acceptance, null, 2));
console.log('LABEL', results.label);
writeFileSync(
  join(dirname(selfPath), 'results_guided_search_evidence_repair.json'),
  `${JSON.stringify(results, null, 2)}\n`,
);
