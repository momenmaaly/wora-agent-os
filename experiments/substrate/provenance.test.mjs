// Tests for the provenance envelope and the ablation child's
// structural isolation. Run: node --test experiments/substrate/provenance.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import {
  createProvenanceArtifact, sha256Hex, verifyProvenanceArtifact,
} from './provenance.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');

function makeArtifact(payload) {
  return createProvenanceArtifact({
    preregPath: 'docs/NATIVE_LEARNING_ABLATION_PREREG.md',
    preregFile: join(repoRoot, 'docs', 'NATIVE_LEARNING_ABLATION_PREREG.md'),
    implementationCommit: '0'.repeat(40),
    seeds: [20261401],
    startedAt: '2026-12-19T00:00:00.000Z',
    finishedAt: '2026-12-19T00:00:01.000Z',
    implementationFiles: { 'experiments/substrate/provenance.mjs': join(here, 'provenance.mjs') },
    command: ['test'],
    payload,
  });
}

test('provenance envelope records required fields and verifies', () => {
  const artifact = makeArtifact({ exact: 40, total: 40 });
  const p = artifact.provenance;
  assert.equal(p.format, 'wora-run-provenance-v1');
  assert.match(p.runId, /^[0-9a-f-]{36}$/);
  assert.match(p.preregSha256, /^[0-9a-f]{64}$/);
  assert.equal(p.implementationCommit, '0'.repeat(40));
  assert.deepEqual(p.seeds, [20261401]);
  assert.equal(p.startedAt, '2026-12-19T00:00:00.000Z');
  assert.equal(p.finishedAt, '2026-12-19T00:00:01.000Z');
  assert.equal(p.environment.node, process.version);
  assert.match(p.implementationFileSha256['experiments/substrate/provenance.mjs'], /^[0-9a-f]{64}$/);
  assert.equal(verifyProvenanceArtifact(artifact), true);
});

test('tampering with payload or provenance breaks verification', () => {
  const artifact = makeArtifact({ exact: 40 });
  const tamperedPayload = structuredClone(artifact);
  tamperedPayload.payload.exact = 41;
  assert.equal(verifyProvenanceArtifact(tamperedPayload), false);
  const tamperedProvenance = structuredClone(artifact);
  tamperedProvenance.provenance.seeds = [1];
  assert.equal(verifyProvenanceArtifact(tamperedProvenance), false);
});

test('runner refuses a missing or short implementation commit', () => {
  assert.throws(() => createProvenanceArtifact({
    preregPath: 'x', preregFile: join(here, 'provenance.mjs'),
    implementationCommit: 'abc123', seeds: [1],
    startedAt: 'a', finishedAt: 'b', payload: {},
  }), /full 40-hex/);
});

function writeStoreFile(store, path) {
  const payload = store.serialize();
  writeFileSync(path, JSON.stringify({
    format: 'wora-substrate-file-v1', savedAt: '2026-12-19T00:00:00.000Z',
    sha256: sha256Hex(payload), payload,
  }), 'utf8');
}

test('ablation child: schema present predicts, removed falls back, no regeneration path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wora-ablation-test-'));
  const inputsPath = join(dir, 'inputs.json');
  writeFileSync(inputsPath, JSON.stringify([
    { kind: 'extrapolation', x: 10, z: -7 },
    { kind: 'composition', x: 2, z: 3, w: -1 },
  ]), 'utf8');
  const child = join(here, 'ablation_predict_child.mjs');

  const withSchema = new SubstrateStore();
  withSchema.put({
    key: 'distractor:0', kind: 'concept', tags: [],
    payload: { note: 'unrelated' },
    provenance: { source: 'lab', sourceRef: 'test', createdBy: 'test' },
  });
  withSchema.put({
    key: 'schema:native-learning-bilinear', kind: 'schema', tags: ['native-learning'],
    payload: { schema: { a: 2, b: 1, c: -1, d: 3 } },
    provenance: { source: 'experience', sourceRef: 'test', createdBy: 'test' },
  });
  const presentPath = join(dir, 'present.json');
  writeStoreFile(withSchema, presentPath);
  const present = JSON.parse(execFileSync(process.execPath, [child, presentPath, inputsPath], { encoding: 'utf8' }));
  assert.equal(present.schemaPresent, true);
  assert.deepEqual(present.predictions, [2 * 10 * -7 + 10 + 7 + 3, 2 * 14 * -1 + 14 + 1 + 3]);

  const withoutSchema = new SubstrateStore();
  withoutSchema.put({
    key: 'distractor:0', kind: 'concept', tags: [],
    payload: { note: 'unrelated' },
    provenance: { source: 'lab', sourceRef: 'test', createdBy: 'test' },
  });
  const removedPath = join(dir, 'removed.json');
  writeStoreFile(withoutSchema, removedPath);
  const removed = JSON.parse(execFileSync(process.execPath, [child, removedPath, inputsPath], { encoding: 'utf8' }));
  assert.equal(removed.schemaPresent, false);
  assert.equal(removed.fallbackUsed, true);
  assert.deepEqual(removed.entryKeys, ['distractor:0']);
  // Frozen fallback prior {a:0,b:1,c:1,d:0}: x+z, then composed.
  assert.deepEqual(removed.predictions, [3, 4]);

  const source = readFileSync(child, 'utf8');
  assert.doesNotMatch(source, /induce|substrate-learning|generator|acquisition/);
  assert.match(source, /from '\.\.\/\.\.\/api-server\/src\/os\/substrate\.ts'/);
});

test('ablation child rejects inputs containing answers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wora-ablation-test-'));
  const storePath = join(dir, 'store.json');
  writeStoreFile(new SubstrateStore(), storePath);
  const inputsPath = join(dir, 'inputs.json');
  writeFileSync(inputsPath, JSON.stringify([{ kind: 'extrapolation', x: 1, z: 2, y: 3 }]), 'utf8');
  assert.throws(() => execFileSync(
    process.execPath,
    [join(here, 'ablation_predict_child.mjs'), storePath, inputsPath],
    { encoding: 'utf8', stdio: 'pipe' },
  ));
});
