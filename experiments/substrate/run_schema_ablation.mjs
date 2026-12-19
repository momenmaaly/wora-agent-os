// Remove/restore schema ablation runner
// (docs/NATIVE_LEARNING_ABLATION_PREREG.md, committed before this
// code). Per fresh seed: induce the schema in the parent, build a
// store of three distractor entries plus the schema entry, then run
// present / removed-only-schema / restored-exact arms, each a fresh
// child process given only a store file and answer-free inputs.
// The artifact is a provenance envelope (provenance.mjs) written to
// results_schema_ablation.json next to this file.
// Usage (from repo root):
//   node experiments/substrate/run_schema_ablation.mjs \
//     --implementation-commit <full 40-hex SHA of committed code>
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { induceBilinearSchema, storeInducedSchema } from '../../api-server/src/os/substrate-learning.ts';
import { generateNativeLearningSet } from './native_learning_generator.mjs';
import { createProvenanceArtifact, fileSha256, sha256Hex, verifyProvenanceArtifact } from './provenance.mjs';

const startedAt = new Date().toISOString();
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const SCHEMA_KEY = 'schema:native-learning-bilinear';
const SEEDS = [20261401, 20261402, 20261403];
const FALLBACK_PRIOR = { a: 0, b: 1, c: 1, d: 0 };

const commitIdx = process.argv.indexOf('--implementation-commit');
const implementationCommit = commitIdx >= 0 ? process.argv[commitIdx + 1] : null;
if (!implementationCommit || !/^[0-9a-f]{40}$/.test(implementationCommit)) {
  console.error('refusing to run: --implementation-commit <full 40-hex SHA> is required');
  process.exit(2);
}

// Child-source inspection: no learner, generator, or experience path.
const childPath = join(here, 'ablation_predict_child.mjs');
const childSource = readFileSync(childPath, 'utf8');
const childInspection = {
  importsSubstrateStoreOnly: childSource.includes("from '../../api-server/src/os/substrate.ts'"),
  noLearnerReference: !/induce|substrate-learning/.test(childSource),
  noGeneratorReference: !/generator|generateNativeLearningSet/.test(childSource),
  noExperienceReference: !/acquisition/.test(childSource),
  rejectsAnswersInInputs: childSource.includes("'y' in c"),
};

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

function runChild(storePath, inputsPath) {
  const t0 = Date.now();
  const out = execFileSync(process.execPath, [childPath, storePath, inputsPath], { encoding: 'utf8' });
  return { ...JSON.parse(out), wallMs: Date.now() - t0, ipcBytes: Buffer.byteLength(out, 'utf8') };
}

const perSeed = [];
for (const seed of SEEDS) {
  const { truth, acquisition, heldout } = generateNativeLearningSet(seed);
  const result = induceBilinearSchema(acquisition);

  const store = new SubstrateStore();
  for (let i = 0; i < 3; i += 1) {
    store.put({
      key: `distractor:${i}`, kind: 'concept', tags: ['ablation-distractor'],
      payload: { note: `unrelated distractor entry ${i}` },
      provenance: { source: 'lab', sourceRef: 'schema-ablation', createdBy: 'run_schema_ablation' },
      evidenceStatus: 'candidate',
    });
  }
  storeInducedSchema(store, SCHEMA_KEY, result, `acquisition-seed-${seed}`);

  const dir = mkdtempSync(join(tmpdir(), 'wora-schema-ablation-'));
  const presentPath = join(dir, 'store-present.json');
  // Same wora-substrate-file-v1 envelope substrate-persistence.ts
  // writes (format/savedAt/sha256/payload), written directly so this
  // runner needs no TypeScript loader beyond Node type stripping.
  const payloadText = store.serialize();
  const envelope = {
    format: 'wora-substrate-file-v1', savedAt: new Date().toISOString(),
    sha256: sha256Hex(payloadText), payload: payloadText,
  };
  writeFileSync(presentPath, JSON.stringify(envelope), 'utf8');

  // Removed arm: identical envelope/store minus only the schema entry.
  const parsedStore = JSON.parse(envelope.payload);
  const remaining = parsedStore.entries.filter((e) => e.key !== SCHEMA_KEY);
  const removedPayload = JSON.stringify({
    format: parsedStore.format,
    headHash: remaining.at(-1).hash,
    entries: remaining,
  });
  const removedPath = join(dir, 'store-removed.json');
  writeFileSync(removedPath, JSON.stringify({
    format: envelope.format, savedAt: envelope.savedAt,
    sha256: sha256Hex(removedPayload), payload: removedPayload,
  }), 'utf8');

  // Restored arm: byte-identical copy of the present store file.
  const restoredPath = join(dir, 'store-restored.json');
  writeFileSync(restoredPath, readFileSync(presentPath));

  const inputs = heldout.map(({ kind, x, z, w }) => (kind === 'composition' ? { kind, x, z, w } : { kind, x, z }));
  const inputsPath = join(dir, 'inputs.json');
  writeFileSync(inputsPath, JSON.stringify(inputs), 'utf8');

  const present = runChild(presentPath, inputsPath);
  const removed = runChild(removedPath, inputsPath);
  const restored = runChild(restoredPath, inputsPath);

  const fallbackPredictions = heldout.map((c) => {
    const f = (x, z) => FALLBACK_PRIOR.a * x * z + FALLBACK_PRIOR.b * x + FALLBACK_PRIOR.c * z + FALLBACK_PRIOR.d;
    return c.kind === 'composition' ? f(f(c.x, c.z), c.w) : f(c.x, c.z);
  });
  const acquisitionPayloads = new Set(acquisition.map((e) => JSON.stringify(e)));
  const gate = {
    seed,
    exactFitCount: result.exactFitCount,
    inducedSchemaEqualsTruth: JSON.stringify(result.schema) === JSON.stringify(truth),
    presentRestoredFilesIdentical: fileSha256(presentPath) === fileSha256(restoredPath),
    removedEntriesIdenticalMinusSchema:
      JSON.stringify(remaining) === JSON.stringify(parsedStore.entries.slice(0, -1)),
    removedStoreHasNoSchemaEntry: remaining.every((e) => e.key !== SCHEMA_KEY && !e.payload?.schema),
    removedStoreHasNoExperiencePayload:
      remaining.every((e) => !acquisitionPayloads.has(JSON.stringify(e.payload))),
    removedChildSchemaAbsent: removed.schemaPresent === false && removed.fallbackUsed === true,
    removedChildEntryKeys: removed.entryKeys,
    removedPredictionsEqualFrozenFallback:
      JSON.stringify(removed.predictions) === JSON.stringify(fallbackPredictions),
    inputsContainNoAnswers: inputs.every((c) => !('y' in c)),
    restoredPredictionsIdenticalToPresent:
      JSON.stringify(restored.predictions) === JSON.stringify(present.predictions),
    childInspection,
  };
  gate.passed = gate.exactFitCount === 1 && gate.inducedSchemaEqualsTruth
    && gate.presentRestoredFilesIdentical && gate.removedEntriesIdenticalMinusSchema
    && gate.removedStoreHasNoSchemaEntry && gate.removedStoreHasNoExperiencePayload
    && gate.removedChildSchemaAbsent && gate.removedPredictionsEqualFrozenFallback
    && gate.inputsContainNoAnswers && gate.restoredPredictionsIdenticalToPresent
    && Object.values(childInspection).every(Boolean);
  console.log(`GATE ${JSON.stringify(gate)}`);

  const arm = (child, storePath) => ({
    ...score(child.predictions, heldout),
    schemaPresent: child.schemaPresent, schema: child.schema,
    fallbackUsed: child.fallbackUsed, entryKeys: child.entryKeys,
    evaluations: heldout.length + 16,
    bytesStored: statSync(storePath).size, wallMs: child.wallMs, ipcBytes: child.ipcBytes,
  });
  perSeed.push({
    seed, truth, gate,
    induction: { evaluations: result.evaluations, exactFitCount: result.exactFitCount, schema: result.schema },
    arms: {
      present: arm(present, presentPath),
      removed: arm(removed, removedPath),
      restored: arm(restored, restoredPath),
    },
  });
}

const payload = {
  experiment: 'schema-remove-restore-ablation',
  prereg: 'docs/NATIVE_LEARNING_ABLATION_PREREG.md',
  originalExperiment: {
    preregCommit: '6b84ca7af2a9dcde1a1b50f99ecf47e387bca677',
    implementationCommit: '0562f694a239d2b5deb327421f78e6236441297b',
    status: 'PARTIALLY VERIFIED (scoped: integer bilinear relationship induction within designer-supplied class); unchanged by this ablation',
  },
  seeds: SEEDS,
  communicationBytes: 0,
  perSeed,
  gatePassed: perSeed.every(({ gate }) => gate.passed),
};
const artifact = createProvenanceArtifact({
  preregPath: 'docs/NATIVE_LEARNING_ABLATION_PREREG.md',
  preregFile: join(repoRoot, 'docs', 'NATIVE_LEARNING_ABLATION_PREREG.md'),
  implementationCommit,
  seeds: SEEDS,
  startedAt,
  finishedAt: new Date().toISOString(),
  implementationFiles: {
    'experiments/substrate/run_schema_ablation.mjs': fileURLToPath(import.meta.url),
    'experiments/substrate/ablation_predict_child.mjs': childPath,
    'experiments/substrate/provenance.mjs': join(here, 'provenance.mjs'),
    'experiments/substrate/native_learning_generator.mjs': join(here, 'native_learning_generator.mjs'),
    'api-server/src/os/substrate-learning.ts': join(repoRoot, 'api-server', 'src', 'os', 'substrate-learning.ts'),
    'api-server/src/os/substrate.ts': join(repoRoot, 'api-server', 'src', 'os', 'substrate.ts'),
  },
  payload,
});
if (!verifyProvenanceArtifact(artifact)) throw new Error('provenance self-verification failed');
const artifactText = `${JSON.stringify(artifact, null, 2)}\n`;
const outPath = join(here, 'results_schema_ablation.json');
writeFileSync(outPath, artifactText, 'utf8');
console.log(JSON.stringify(artifact, null, 2));
console.log(`ARTIFACT_SHA256 ${sha256Hex(artifactText)}`);
if (!payload.gatePassed) process.exit(1);
