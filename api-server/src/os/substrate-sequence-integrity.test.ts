import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SubstrateStore } from './substrate.js';
import { loadSubstrateStore, saveSubstrateStore } from './substrate-persistence.js';

// Sequence integrity: per-record hashes alone do not establish
// completeness (a missing middle record used to pass deserialize, and
// passed load when the unkeyed envelope checksum was recomputed).
// These tests pin the sequence-level commitment: entry count +
// operation count + ordered chain head + commitment hash, verified
// in deserialize and cross-checked against the file envelope.
// Single-writer only; no concurrent-write behaviour is tested or
// claimed here.

const provenance = { source: 'test', sourceRef: 'substrate-sequence-integrity.test', createdBy: 'test' };
const NOW = '2026-12-19T00:00:00.000Z';

function sampleStore(): SubstrateStore {
  const store = new SubstrateStore();
  store.put({ key: 'a', kind: 'fragment', tags: ['alpha'], payload: { n: 1 }, provenance }, NOW);
  store.put({ key: 'b', kind: 'fragment', tags: ['beta'], payload: { n: 2 }, provenance }, NOW);
  store.put({ key: 'c', kind: 'fragment', tags: ['gamma'], payload: { n: 3 }, provenance }, NOW);
  // Update of an existing key: operation sequence grows, entry count does not.
  store.put({ key: 'a', kind: 'fragment', tags: ['alpha'], payload: { n: 4 }, provenance }, NOW);
  return store;
}

function tempPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'wora-substrate-seq-')), 'store.json');
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type Serialized = {
  entries: Array<Record<string, unknown>>;
  sequence: { entryCount: number; operationCount: number; records: Array<Record<string, unknown>> };
  [key: string]: unknown;
};

test('sequence integrity: valid save/reload and serialize/deserialize pass', () => {
  const store = sampleStore();
  assert.equal(store.verifyIntegrity(), true);
  const commitment = store.sequenceCommitment();
  assert.equal(commitment.entryCount, 3);
  assert.equal(commitment.operationCount, 4);
  const restored = SubstrateStore.deserialize(store.serialize());
  assert.deepEqual(restored.entries().map((e) => e.key), ['a', 'b', 'c']);
  assert.equal(restored.getByKey('a')?.version, 2);
  assert.equal(restored.verifyIntegrity(), true);
  assert.deepEqual(restored.sequenceCommitment(), commitment);
  // Continued writes after reload extend the same chain.
  restored.put({ key: 'd', kind: 'fragment', payload: { n: 5 }, provenance }, NOW);
  assert.equal(restored.verifyIntegrity(), true);
  assert.equal(SubstrateStore.deserialize(restored.serialize()).entries().length, 4);
  // Empty store round-trips.
  const empty = SubstrateStore.deserialize(new SubstrateStore().serialize());
  assert.equal(empty.entries().length, 0);
  assert.equal(empty.verifyIntegrity(), true);
  // File round-trip.
  const path = tempPath();
  const envelope = saveSubstrateStore(store, path, NOW);
  assert.equal(envelope.entryCount, 3);
  assert.equal(envelope.operationCount, 4);
  assert.equal(envelope.chainHead, commitment.chainHead);
  assert.equal(envelope.sequenceCommitment, commitment.commitment);
  assert.equal(loadSubstrateStore(path).verifyIntegrity(), true);
});

test('sequence integrity: missing middle record detected', () => {
  const store = sampleStore();
  // Deserialize layer: delete middle entry, change nothing else.
  const parsed = JSON.parse(store.serialize()) as Serialized;
  parsed.entries.splice(1, 1);
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed)), /integrity/);
  // Delete middle entry AND its sequence record (counts left stale).
  const parsed2 = JSON.parse(store.serialize()) as Serialized;
  parsed2.entries.splice(1, 1);
  parsed2.sequence.records.splice(1, 1);
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed2)), /integrity/);
  // File layer: delete middle entry, recompute only the payload checksum.
  const path = tempPath();
  saveSubstrateStore(store, path, NOW);
  const envelope = JSON.parse(readFileSync(path, 'utf8')) as { payload: string; sha256: string };
  const payload = JSON.parse(envelope.payload) as Serialized;
  payload.entries.splice(1, 1);
  envelope.payload = JSON.stringify(payload);
  envelope.sha256 = sha256(envelope.payload);
  writeFileSync(path, JSON.stringify(envelope), 'utf8');
  assert.throws(() => loadSubstrateStore(path), /integrity/);
});

test('sequence integrity: reordered records detected', () => {
  const store = sampleStore();
  const parsed = JSON.parse(store.serialize()) as Serialized;
  [parsed.entries[0], parsed.entries[2]] = [parsed.entries[2]!, parsed.entries[0]!];
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed)), /integrity/);
  const parsed2 = JSON.parse(store.serialize()) as Serialized;
  [parsed2.sequence.records[1], parsed2.sequence.records[2]] =
    [parsed2.sequence.records[2]!, parsed2.sequence.records[1]!];
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed2)), /integrity/);
});

test('sequence integrity: modified record detected', () => {
  const store = sampleStore();
  const parsed = JSON.parse(store.serialize()) as Serialized;
  (parsed.entries[1]!.payload as { n: number }).n = 99;
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed)), /integrity/);
  // History payload is covered by the commitment too.
  const parsed2 = JSON.parse(store.serialize()) as Serialized;
  const history = parsed2.entries[0]!.history as Array<{ payload: { n: number } }>;
  history[0]!.payload.n = 99;
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed2)), /integrity/);
  // Envelope commitment fields tampered with.
  const path = tempPath();
  saveSubstrateStore(store, path, NOW);
  const envelope = JSON.parse(readFileSync(path, 'utf8')) as { entryCount: number };
  envelope.entryCount = 2;
  writeFileSync(path, JSON.stringify(envelope), 'utf8');
  assert.throws(() => loadSubstrateStore(path), /integrity/);
});

test('sequence integrity: truncated store detected', () => {
  const store = sampleStore();
  // Last entry dropped.
  const parsed = JSON.parse(store.serialize()) as Serialized;
  parsed.entries.pop();
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed)), /integrity/);
  // Last sequence record dropped (head no longer matches).
  const parsed2 = JSON.parse(store.serialize()) as Serialized;
  parsed2.sequence.records.pop();
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed2)), /integrity/);
  // Serialized text truncated mid-JSON.
  const text = store.serialize();
  assert.throws(() => SubstrateStore.deserialize(text.slice(0, Math.floor(text.length / 2))), /integrity/);
  // Sequence commitment stripped entirely (pre-fix format shape).
  const parsed3 = JSON.parse(store.serialize()) as Record<string, unknown>;
  delete parsed3.sequence;
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed3)), /integrity|not a/);
});

test('sequence integrity: interrupted writes never silently accepted as complete', () => {
  const path = tempPath();
  const store = sampleStore();
  saveSubstrateStore(store, path, NOW);
  const complete = readFileSync(path, 'utf8');
  // Crash before rename: partial temp file beside an intact main file.
  writeFileSync(`${path}.tmp-123-deadbeef`, complete.slice(0, 40), 'utf8');
  assert.equal(loadSubstrateStore(path).entries().length, 3);
  // Crash before rename with no previous main file: temp is not a store.
  const orphanPath = tempPath();
  writeFileSync(`${orphanPath}.tmp-123-deadbeef`, complete, 'utf8');
  assert.equal(existsSync(orphanPath), false);
  assert.throws(
    () => loadSubstrateStore(orphanPath),
    (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT',
  );
  // Torn/truncated main file (crash during a non-atomic overwrite,
  // partial flush): throws, never loads a partial store.
  writeFileSync(path, complete.slice(0, Math.floor(complete.length / 2)), 'utf8');
  assert.throws(() => loadSubstrateStore(path), /not valid JSON/);
  writeFileSync(path, '', 'utf8');
  assert.throws(() => loadSubstrateStore(path), /not valid JSON/);
  // Valid JSON envelope whose payload was torn, checksum recomputed:
  // deserialize still rejects the incomplete payload.
  const envelope = JSON.parse(complete) as { payload: string; sha256: string };
  envelope.payload = envelope.payload.slice(0, Math.floor(envelope.payload.length / 2));
  envelope.sha256 = sha256(envelope.payload);
  writeFileSync(path, JSON.stringify(envelope), 'utf8');
  assert.throws(() => loadSubstrateStore(path), /integrity/);
});

test('sequence integrity: duplicate entry rejected', () => {
  const store = sampleStore();
  // Exact duplicate of the middle entry, with entryCount adjusted to
  // match the longer entries list so the count check cannot be what
  // rejects it: the duplicate-key check itself must fire.
  const parsed = JSON.parse(store.serialize()) as Serialized;
  parsed.entries.splice(2, 0, structuredClone(parsed.entries[1]!));
  parsed.sequence.entryCount = parsed.entries.length;
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed)), /duplicate entry key/);
  // Same key with a different payload is still a duplicate, not an update:
  // legitimate updates go through put() and append a sequence record.
  const parsed2 = JSON.parse(store.serialize()) as Serialized;
  const impostor = structuredClone(parsed2.entries[1]!);
  (impostor.payload as { n: number }).n = 99;
  parsed2.entries.push(impostor);
  parsed2.sequence.entryCount = parsed2.entries.length;
  assert.throws(() => SubstrateStore.deserialize(JSON.stringify(parsed2)), /duplicate entry key/);
  // File layer: duplicate entry in the payload, payload and envelope
  // entry counts adjusted, envelope checksum recomputed. Load must
  // still reject it as a duplicate, never silently keep one copy.
  const path = tempPath();
  saveSubstrateStore(store, path, NOW);
  const envelope = JSON.parse(readFileSync(path, 'utf8')) as {
    payload: string; sha256: string; entryCount: number;
  };
  const payload = JSON.parse(envelope.payload) as Serialized;
  payload.entries.splice(2, 0, structuredClone(payload.entries[1]!));
  payload.sequence.entryCount = payload.entries.length;
  envelope.entryCount = payload.entries.length;
  envelope.payload = JSON.stringify(payload);
  envelope.sha256 = sha256(envelope.payload);
  writeFileSync(path, JSON.stringify(envelope), 'utf8');
  assert.throws(() => loadSubstrateStore(path), /duplicate entry key/);
  // The unmodified store still round-trips with unique keys.
  const restored = SubstrateStore.deserialize(store.serialize());
  assert.deepEqual(restored.entries().map((e) => e.key), ['a', 'b', 'c']);
});
