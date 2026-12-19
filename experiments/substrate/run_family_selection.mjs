// Family-selection / program-grammar induction runner
// (docs/FAMILY_SELECTION_PREREG.md). Gate figures print before arm
// results. Raw results, including failures and the NOT RUN
// llm_assisted arm, are written to results_family_selection.json
// next to this file.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_family_selection.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceProgram, predictProgram, predictProgramAggregated,
  predictProgramComposed, readStoredProgram, storeInducedProgram,
} from '../../api-server/src/os/substrate-learning.ts';
import { generateFamilySelectionSet } from './family_selection_generator.mjs';

const PROGRAM_KEY = 'schema:family-selection-program';
// Prediction applications per held-out set: 16 extrapolation x1,
// 12 composition x2, 12 aggregation x2.
const PREDICTION_APPLICATIONS = 16 + 24 + 24;

function predictCase(program, c) {
  if (c.kind === 'composition') return predictProgramComposed(program, c.x, c.z, c.w);
  if (c.kind === 'aggregation') return predictProgramAggregated(program, c.x, c.z, c.w);
  return predictProgram(program, c.x, c.z);
}

// Retention child: fresh process, only the substrate file and held-out
// inputs (no answers, no acquisition data, no generator).
if (process.argv[2] === '--retention-child') {
  const store = loadSubstrateStore(process.argv[3]);
  const inputs = JSON.parse(readFileSync(process.argv[4], 'utf8'));
  const program = readStoredProgram(store, PROGRAM_KEY);
  if (!program) { console.error('no stored program'); process.exit(1); }
  const predictions = inputs.map((c) => predictCase(program, c));
  console.log(JSON.stringify({ program, predictions }));
  process.exit(0);
}

const SEEDS = [20261301, 20261302, 20261303, 20261304, 20261305, 20261306, 20261307, 20261308];

function score(predictions, heldout) {
  const split = (kind) => {
    const idx = heldout.map((c, i) => [c, i]).filter(([c]) => c.kind === kind);
    const exact = idx.filter(([c, i]) => predictions[i] === c.y).length;
    return { exact, total: idx.length, accuracy: idx.length ? exact / idx.length : 0 };
  };
  const exact = predictions.filter((p, i) => p === heldout[i].y).length;
  const mae = predictions.reduce((s, p, i) => s + Math.abs(p - heldout[i].y), 0) / heldout.length;
  return {
    exact, total: heldout.length, accuracy: exact / heldout.length,
    meanAbsError: Number(mae.toFixed(4)),
    extrapolation: split('extrapolation'),
    composition: split('composition'),
    aggregation: split('aggregation'),
  };
}

function timed(fn) {
  const started = Date.now();
  const out = fn();
  return { ...out, wallMs: Date.now() - started };
}

const perSeed = [];
for (const [seedIndex, seed] of SEEDS.entries()) {
  const { truth, acquisition, shuffledAcquisition, heldout } =
    generateFamilySelectionSet(seed, seedIndex);
  const acqKeys = new Set(acquisition.map((e) => `${e.x},${e.z}`));
  const overlap = heldout.filter((c) => c.kind === 'extrapolation' && acqKeys.has(`${c.x},${c.z}`)).length;
  const exactKeyHits = overlap; // exact retrieval can only hit an acquired pair
  const recordBytes = acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  // Native arm: induce over the union grammar (examples only), store
  // the program in the substrate, predict from the stored program.
  const native = timed(() => {
    const result = induceProgram(acquisition);
    const store = new SubstrateStore();
    for (const [i, ex] of acquisition.entries()) {
      store.acquire({ id: `exp-${seed}-${i}`, key: `experience:${seed}:${i}`, kind: 'schema', tags: ['family-selection'], outcome: 'observed', payload: ex });
    }
    storeInducedProgram(store, PROGRAM_KEY, result, `acquisition-seed-${seed}`);
    const program = readStoredProgram(store, PROGRAM_KEY);
    const predictions = heldout.map((c) => predictCase(program, c));
    const programBytes = Buffer.byteLength(JSON.stringify(store.entries().at(-1)), 'utf8');
    return {
      predictions, program, result,
      evaluations: result.evaluations + PREDICTION_APPLICATIONS,
      bytesStored: store.stats().serializedBytes,
      bytesScanned: programBytes * heldout.length, store,
    };
  });

  // Retention: persist, fresh child process, inputs only.
  const dir = mkdtempSync(join(tmpdir(), 'wora-family-selection-'));
  const storePath = join(dir, 'store.json');
  saveSubstrateStore(native.store, storePath);
  const inputs = heldout.map(({ kind, x, z, w }) => (kind === 'extrapolation' ? { kind, x, z } : { kind, x, z, w }));
  const inputsPath = join(dir, 'inputs.json');
  writeFileSync(inputsPath, JSON.stringify(inputs), 'utf8');
  const retention = timed(() => {
    const out = execFileSync(process.execPath,
      [...process.execArgv, fileURLToPath(import.meta.url), '--retention-child', storePath, inputsPath],
      { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    return {
      predictions: parsed.predictions, program: parsed.program,
      evaluations: PREDICTION_APPLICATIONS,
      bytesStored: statSync(storePath).size,
      bytesScanned: statSync(storePath).size,
      ipcBytes: Buffer.byteLength(JSON.stringify(inputs), 'utf8') + Buffer.byteLength(out, 'utf8'),
    };
  });

  const retrieval = timed(() => {
    let evaluations = 0;
    const predictions = heldout.map((c) => {
      const exactHit = acquisition.find((e) => e.x === c.x && e.z === c.z);
      if (exactHit && c.kind === 'extrapolation') return exactHit.y;
      let best = null; let bestDist = Infinity;
      for (const e of acquisition) {
        evaluations += 1;
        const dist = (e.x - c.x) ** 2 + (e.z - c.z) ** 2;
        if (dist < bestDist) { bestDist = dist; best = e; }
      }
      return best.y;
    });
    return { predictions, evaluations, bytesStored: recordBytes, bytesScanned: recordBytes * heldout.length };
  });

  const shuffled = timed(() => {
    const result = induceProgram(shuffledAcquisition);
    const predictions = heldout.map((c) => predictCase(result.program, c));
    return {
      predictions, program: result.program, result,
      evaluations: result.evaluations + PREDICTION_APPLICATIONS,
      bytesStored: recordBytes, bytesScanned: 0,
    };
  });

  const empty = timed(() => {
    const prior = { family: 'bilinear', params: [0, 1, 1, 0] };
    const predictions = heldout.map((c) => predictCase(prior, c));
    return { predictions, evaluations: PREDICTION_APPLICATIONS, bytesStored: 0, bytesScanned: 0 };
  });

  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return {
      predictions: heldout.map(() => mean), evaluations: acquisition.length,
      bytesStored: recordBytes, bytesScanned: recordBytes,
    };
  });

  const inductionFields = (arm) => ({
    program: arm.program,
    candidatesConsidered: arm.result.candidatesConsidered,
    exactFitCount: arm.result.exactFitCount,
    distinctExactSignatures: arm.result.distinctExactSignatures,
    totalAbsError: arm.result.totalAbsError,
  });
  const arms = {
    native: { ...score(native.predictions, heldout), ...inductionFields(native), evaluations: native.evaluations, bytesStored: native.bytesStored, bytesScanned: native.bytesScanned, wallMs: native.wallMs },
    retrieval_only: { ...score(retrieval.predictions, heldout), evaluations: retrieval.evaluations, bytesStored: retrieval.bytesStored, bytesScanned: retrieval.bytesScanned, wallMs: retrieval.wallMs },
    shuffled: { ...score(shuffled.predictions, heldout), ...inductionFields(shuffled), evaluations: shuffled.evaluations, bytesStored: shuffled.bytesStored, bytesScanned: shuffled.bytesScanned, wallMs: shuffled.wallMs },
    empty: { ...score(empty.predictions, heldout), evaluations: empty.evaluations, bytesStored: 0, bytesScanned: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...score(baseline.predictions, heldout), evaluations: baseline.evaluations, bytesStored: baseline.bytesStored, bytesScanned: baseline.bytesScanned, wallMs: baseline.wallMs },
    llm_assisted: {
      status: 'NOT RUN',
      reason: 'No external-model provider is run inside WORA in this increment: no-spending authorization, and answers from the authoring assistant would not be a WORA arm. It was not simulated and no external answer entered any native arm.',
    },
    retention: { ...score(retention.predictions, heldout), program: retention.program, evaluations: retention.evaluations, bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned, ipcBytes: retention.ipcBytes, wallMs: retention.wallMs },
  };

  const gate = {
    seed, exactKeyHits, overlap,
    shuffledAccuracy: arms.shuffled.accuracy,
    emptyAccuracy: arms.empty.accuracy,
    retentionIdentical: JSON.stringify(retention.predictions) === JSON.stringify(native.predictions),
  };
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.shuffledAccuracy <= 0.25 && gate.emptyAccuracy <= 0.25 && gate.retentionIdentical;
  console.log(`GATE ${JSON.stringify(gate)}`);
  perSeed.push({ seed, truth, selectedFamilyMatchesTruth: native.program.family === truth.family, gate, arms });
}

const acceptance = perSeed.every(({ gate, arms, selectedFamilyMatchesTruth }) => gate.passed
  && arms.native.accuracy >= 0.95
  && arms.native.accuracy - arms.retrieval_only.accuracy >= 0.50
  && arms.native.accuracy - arms.shuffled.accuracy >= 0.50
  && arms.native.accuracy - arms.empty.accuracy >= 0.50
  && arms.native.accuracy - arms.non_learning_baseline.accuracy >= 0.50
  && arms.retention.accuracy === arms.native.accuracy
  && arms.native.distinctExactSignatures === 1
  && selectedFamilyMatchesTruth);
const result = {
  experiment: 'family-selection-program-grammar-induction',
  prereg: 'docs/FAMILY_SELECTION_PREREG.md',
  seeds: SEEDS,
  communicationBytes: 0,
  perSeed,
  acceptance: {
    passed: acceptance,
    label: acceptance
      ? 'PARTIALLY VERIFIED (scoped: form selection among four declared grammar families + parameter induction from 36 examples, transfer to extrapolation/composition/aggregation, retained across reload)'
      : 'NOT VERIFIED',
  },
};
console.log(JSON.stringify(result, null, 2));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_family_selection.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!perSeed.every(({ gate }) => gate.passed)) process.exit(1);
