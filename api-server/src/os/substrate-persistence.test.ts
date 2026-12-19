import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SubstrateStore } from './substrate.js';
import { loadSubstrateStore, saveSubstrateStore } from './substrate-persistence.js';

const provenance = { source: 'test', sourceRef: 'substrate-persistence.test', createdBy: 'test' };

function tempPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'wora-substrate-')), 'nested', 'store.json');
}

function sampleStore(): SubstrateStore {
  const store = new SubstrateStore();
  store.put({ key: 'schema:sort', kind: 'schema', tags: ['sorting'], payload: { steps: 3 }, provenance });
  store.put({ key: 'schema:sort', kind: 'schema', tags: ['sorting', 'lists'], payload: { steps: 4 }, provenance });
  store.acquire({ id: 'exp-1', key: 'policy:retry', tags: ['retry'], outcome: 'succeeded' });
  return store;
}

test('durable persistence: save/load round-trip exact, overwrite updates', () => {
  const path = tempPath();
  const store = sampleStore();
  const envelope = saveSubstrateStore(store, path);
  assert.equal(envelope.format, 'wora-substrate-file-v1');
  const loaded = loadSubstrateStore(path);
  assert.equal(loaded.entries().length, 2);
  assert.equal(loaded.stats().headHash, store.stats().headHash);
  assert.equal(loaded.verifyIntegrity(), true);
  assert.equal(loaded.getByKey('schema:sort')?.version, 2);
  assert.deepEqual(loaded.queryTags(['sorting']).entries.map((e) => e.key), ['schema:sort']);
  // Overwrite with a newer store replaces the file atomically.
  store.put({ key: 'causal:rain', kind: 'causal', tags: ['weather'], payload: { edges: [] }, provenance });
  saveSubstrateStore(store, path);
  assert.equal(loadSubstrateStore(path).entries().length, 3);
});

test('durable persistence: tamper, truncation, leftover temp, missing file', () => {
  const path = tempPath();
  saveSubstrateStore(sampleStore(), path);
  const raw = readFileSync(path, 'utf8');
  // Flip one payload character: checksum must catch it.
  const tampered = raw.replace('sorting', 'sortinh');
  assert.notEqual(tampered, raw);
  writeFileSync(path, tampered, 'utf8');
  assert.throws(() => loadSubstrateStore(path), /checksum|integrity/);
  // Truncated file: invalid JSON, throws rather than loading partial state.
  writeFileSync(path, raw.slice(0, Math.floor(raw.length / 2)), 'utf8');
  assert.throws(() => loadSubstrateStore(path), /not valid JSON/);
  // A leftover temp file from an interrupted save never affects load.
  writeFileSync(path, raw, 'utf8');
  writeFileSync(`${path}.tmp-999-deadbeef`, '{"partial":', 'utf8');
  assert.equal(loadSubstrateStore(path).entries().length, 2);
  // Missing file propagates ENOENT.
  assert.throws(
    () => loadSubstrateStore(join(tmpdir(), 'wora-substrate-definitely-missing.json')),
    (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT',
  );
});
