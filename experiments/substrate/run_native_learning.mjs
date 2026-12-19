// Native-learning transfer runner (docs/NATIVE_LEARNING_PREREG.md).
// Gate figures print before arm results. Raw results, including
// failures and the NOT RUN llm_assisted arm, are written to
// results_native_learning.json next to this file.
// Usage (from repo root): api-server/node_modules/.bin/tsx \
//   experiments/substrate/run_native_learning.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import {
  induceBilinearSchema, predictComposed, predictSchema,
  readStoredSchema, storeInducedSchema,
} from '../../api-server/src/os/substrate-learning.ts';
import { generateNativeLearningSet } from './native_learning_generator.mjs';

const SCHEMA_KEY = 'schema:native-learning-bilinear';

// Retention child: fresh process, only the substrate file and held-out
// inputs (no answers, no acquisition data, no generator).
if (process.argv[2] === '--retention-child') {
  const store = loadSubstrateStore(process.argv[3]);
  const inputs = JSON.parse(readFileSync(process.argv[4], 'utf8'));
  const schema = readStoredSchema(store, SCHEMA_KEY);
  if (!schema) { console.error('no stored schema'); process.exit(1); }
  const predictions = inputs.map((c) => (c.kind === 'composition'
    ? predictComposed(schema, c.x, c.z, c.w)
    : predictSchema(schema, c.x, c.z)));
  console.log(JSON.stringify({ schema, predictions }));
  process.exit(0);
}

const SEEDS = [20261221, 20261222, 20261223];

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
    extrapolation: split('extrapolation'), composition: split('composition'),
  };
}

function timed(fn) {
  const started = Date.now();
  const out = fn();
  return { ...out, wallMs: Date.now() - started };
}

const perSeed = [];
for (const seed of SEEDS) {
  const { truth, acquisition, shuffledAcquisition, heldout } = generateNativeLearningSet(seed);
  const acqKeys = new Set(acquisition.map((e) => `${e.x},${e.z}`));
  const overlap = heldout.filter((c) => c.kind === 'extrapolation' && acqKeys.has(`${c.x},${c.z}`)).length;
  const exactKeyHits = overlap; // exact retrieval can only hit an acquired pair
  const recordBytes = acquisition.reduce((s, e) => s + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);

  // Native arm: induce, store schema in substrate, predict from store.
  const native = timed(() => {
    const result = induceBilinearSchema(acquisition);
    const store = new SubstrateStore();
    for (const [i, ex] of acquisition.entries()) {
      store.acquire({ id: `exp-${seed}-${i}`, key: `experience:${seed}:${i}`, kind: 'schema', tags: ['native-learning'], outcome: 'observed', payload: ex });
    }
    storeInducedSchema(store, SCHEMA_KEY, result, `acquisition-seed-${seed}`);
    const schema = readStoredSchema(store, SCHEMA_KEY);
    const predictions = heldout.map((c) => (c.kind === 'composition'
      ? predictComposed(schema, c.x, c.z, c.w) : predictSchema(schema, c.x, c.z)));
    const schemaBytes = Buffer.byteLength(JSON.stringify(store.entries().at(-1)), 'utf8');
    return {
      predictions, schema, exactFitCount: result.exactFitCount,
      evaluations: result.evaluations + heldout.length + 16, // +composition inner applications
      bytesStored: store.stats().serializedBytes,
      bytesScanned: schemaBytes * heldout.length, store,
    };
  });

  // Retention: persist, fresh child process, inputs only.
  const dir = mkdtempSync(join(tmpdir(), 'wora-native-learning-'));
  const storePath = join(dir, 'store.json');
  saveSubstrateStore(native.store, storePath);
  const inputs = heldout.map(({ kind, x, z, w }) => (kind === 'composition' ? { kind, x, z, w } : { kind, x, z }));
  const inputsPath = join(dir, 'inputs.json');
  writeFileSync(inputsPath, JSON.stringify(inputs), 'utf8');
  const retention = timed(() => {
    const out = execFileSync(process.execPath,
      [...process.execArgv, fileURLToPath(import.meta.url), '--retention-child', storePath, inputsPath],
      { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    return {
      predictions: parsed.predictions, schema: parsed.schema,
      evaluations: heldout.length + 16,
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
    const result = induceBilinearSchema(shuffledAcquisition);
    const predictions = heldout.map((c) => (c.kind === 'composition'
      ? predictComposed(result.schema, c.x, c.z, c.w) : predictSchema(result.schema, c.x, c.z)));
    return {
      predictions, schema: result.schema, exactFitCount: result.exactFitCount,
      evaluations: result.evaluations + heldout.length + 16,
      bytesStored: recordBytes, bytesScanned: 0,
    };
  });

  const empty = timed(() => {
    const prior = { a: 0, b: 1, c: 1, d: 0 };
    const predictions = heldout.map((c) => (c.kind === 'composition'
      ? predictComposed(prior, c.x, c.z, c.w) : predictSchema(prior, c.x, c.z)));
    return { predictions, evaluations: heldout.length + 16, bytesStored: 0, bytesScanned: 0 };
  });

  const baseline = timed(() => {
    const mean = Math.round(acquisition.reduce((s, e) => s + e.y, 0) / acquisition.length);
    return {
      predictions: heldout.map(() => mean), evaluations: acquisition.length,
      bytesStored: recordBytes, bytesScanned: recordBytes,
    };
  });

  const arms = {
    native: { ...score(native.predictions, heldout), schema: native.schema, exactFitCount: native.exactFitCount, evaluations: native.evaluations, bytesStored: native.bytesStored, bytesScanned: native.bytesScanned, wallMs: native.wallMs },
    retrieval_only: { ...score(retrieval.predictions, heldout), evaluations: retrieval.evaluations, bytesStored: retrieval.bytesStored, bytesScanned: retrieval.bytesScanned, wallMs: retrieval.wallMs },
    shuffled: { ...score(shuffled.predictions, heldout), schema: shuffled.schema, exactFitCount: shuffled.exactFitCount, evaluations: shuffled.evaluations, bytesStored: shuffled.bytesStored, bytesScanned: shuffled.bytesScanned, wallMs: shuffled.wallMs },
    empty: { ...score(empty.predictions, heldout), evaluations: empty.evaluations, bytesStored: 0, bytesScanned: 0, wallMs: empty.wallMs },
    non_learning_baseline: { ...score(baseline.predictions, heldout), evaluations: baseline.evaluations, bytesStored: baseline.bytesStored, bytesScanned: baseline.bytesScanned, wallMs: baseline.wallMs },
    llm_assisted: {
      status: 'NOT RUN',
      reason: 'No external-model provider is run inside WORA in this increment: no-spending authorization, and answers from the authoring assistant would not be a WORA arm. No external answer entered any native arm.',
    },
    retention: { ...score(retention.predictions, heldout), schema: retention.schema, evaluations: retention.evaluations, bytesStored: retention.bytesStored, bytesScanned: retention.bytesScanned, ipcBytes: retention.ipcBytes, wallMs: retention.wallMs },
  };

  const gate = {
    seed, exactKeyHits, overlap,
    shuffledAccuracy: arms.shuffled.accuracy,
    emptyAccuracy: arms.empty.accuracy,
    retentionIdentical: JSON.stringify(retention.predictions) === JSON.stringify(native.predictions),
  };
  gate.passed = exactKeyHits === 0 && overlap === 0
    && gate.shuffledAccuracy <= 0.10 && gate.emptyAccuracy <= 0.10 && gate.retentionIdentical;
  console.log(`GATE ${JSON.stringify(gate)}`);
  perSeed.push({ seed, truth, gate, arms });
}

const acceptance = perSeed.every(({ gate, arms }) => gate.passed
  && arms.native.accuracy >= 0.95
  && arms.native.accuracy - arms.retrieval_only.accuracy >= 0.50
  && arms.retention.accuracy === arms.native.accuracy
  && arms.native.exactFitCount === 1);
const result = {
  experiment: 'native-learning-transfer',
  prereg: 'docs/NATIVE_LEARNING_PREREG.md',
  seeds: SEEDS,
  communicationBytes: 0,
  perSeed,
  acceptance: {
    passed: acceptance,
    label: acceptance
      ? 'PARTIALLY VERIFIED (scoped: integer bilinear relationship induction within designer-supplied class)'
      : 'NOT VERIFIED',
  },
};
console.log(JSON.stringify(result, null, 2));
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results_native_learning.json'),
  `${JSON.stringify(result, null, 2)}\n`, 'utf8');
if (!perSeed.every(({ gate }) => gate.passed)) process.exit(1);
