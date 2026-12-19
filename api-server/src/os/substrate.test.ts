import test from 'node:test';
import assert from 'node:assert/strict';
import { SubstrateStore } from './substrate.js';

const provenance = { source: 'test', sourceRef: 'substrate.test', createdBy: 'test' };

test('storage: versioning, provenance, hash chain, round-trip, tamper detection', () => {
  const store = new SubstrateStore();
  const first = store.put({ key: 'frag:a', kind: 'fragment', tags: ['alpha'], payload: { ops: [1] }, provenance });
  const second = store.put({ key: 'frag:a', kind: 'fragment', tags: ['alpha'], payload: { ops: [1, 2] }, provenance });
  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.equal(second.history.length, 1);
  assert.deepEqual(second.history[0]?.payload, { ops: [1] });
  assert.equal(store.verifyIntegrity(), true);
  const restored = SubstrateStore.deserialize(store.serialize());
  assert.equal(restored.entries().length, 1);
  assert.equal(restored.getByKey('frag:a')?.version, 2);
  const tampered = store.serialize().replace('"ops":[1,2]', '"ops":[9,9]');
  assert.throws(() => SubstrateStore.deserialize(tampered), /integrity/);
  assert.throws(() => store.put({ key: 'x', kind: 'concept', payload: null, provenance: { source: '', sourceRef: '', createdBy: '' } }), /provenance/);
});

test('retrieval: exact key, tag query, shadow report changes no behaviour', () => {
  const store = new SubstrateStore();
  store.put({ key: 'schema:sort', kind: 'schema', tags: ['sorting', 'lists'], payload: { steps: 3 }, provenance });
  store.put({ key: 'causal:rain', kind: 'causal', tags: ['weather'], payload: { edges: [] }, provenance });
  assert.equal(store.getByKey('schema:sort')?.kind, 'schema');
  assert.equal(store.getByKey('missing'), null);
  const result = store.queryTags(['sorting']);
  assert.equal(result.entries.length, 1);
  assert.ok(result.bytesScanned > 0);
  const shadow = store.shadowQuery('plan a sorting task for lists');
  assert.equal(shadow.mode, 'shadow');
  assert.equal(shadow.behaviourChanged, false);
  assert.equal(shadow.hitCount, 1);
});

test('indexed retrieval: candidates only, stale tags removed, revoked excluded, bytes below linear', () => {
  const store = new SubstrateStore();
  for (let i = 0; i < 50; i += 1) {
    store.put({ key: `frag:${i}`, kind: 'fragment', tags: [`tag-${i % 10}`], payload: { i }, provenance });
  }
  const result = store.queryTags(['tag-3'], 100);
  assert.equal(result.entries.length, 5);
  assert.equal(result.entriesScanned, 5);
  assert.ok(result.entries.every((e) => e.tags.includes('tag-3')));
  const linearBytes = store.entries().reduce((sum, e) => sum + Buffer.byteLength(JSON.stringify(e), 'utf8'), 0);
  assert.ok(result.bytesScanned < linearBytes, `indexed ${result.bytesScanned} !< linear ${linearBytes}`);
  // Re-tagging a key must remove it from the old posting list.
  store.put({ key: 'frag:3', kind: 'fragment', tags: ['moved'], payload: { i: 3 }, provenance });
  assert.equal(store.queryTags(['tag-3'], 100).entries.length, 4);
  assert.deepEqual(store.queryTags(['moved'], 100).entries.map((e) => e.key), ['frag:3']);
  // Revoked entries stay indexed as candidates but are never returned.
  store.setEvidenceStatus('frag:13', 'revoked');
  const afterRevoke = store.queryTags(['tag-3'], 100);
  assert.equal(afterRevoke.entries.length, 3);
  assert.ok(!afterRevoke.entries.some((e) => e.key === 'frag:13'));
  // Unknown tag: no candidates, only the tag bytes counted.
  const miss = store.queryTags(['no-such-tag'], 100);
  assert.equal(miss.entries.length, 0);
  assert.equal(miss.entriesScanned, 0);
  assert.equal(miss.bytesScanned, Buffer.byteLength('no-such-tag', 'utf8'));
  // Index is rebuilt on deserialize.
  const restored = SubstrateStore.deserialize(store.serialize());
  assert.deepEqual(
    restored.queryTags(['tag-3'], 100).entries.map((e) => e.key).sort(),
    afterRevoke.entries.map((e) => e.key).sort(),
  );
});

test('acquisition: experience records become candidate entries with provenance, repeats version', () => {
  const store = new SubstrateStore();
  const entry = store.acquire({ id: 'exp-1', key: 'policy:retry', tags: ['retry'], outcome: 'succeeded' });
  assert.equal(entry.evidenceStatus, 'candidate');
  assert.equal(entry.provenance.source, 'experience');
  assert.equal(entry.provenance.sourceRef, 'exp-1');
  const again = store.acquire({ id: 'exp-2', key: 'policy:retry', tags: ['retry'], outcome: 'failed' });
  assert.equal(again.version, 2);
  assert.equal(store.entries().length, 1);
  const demoted = store.setEvidenceStatus('policy:retry', 'demoted');
  assert.equal(demoted.evidenceStatus, 'demoted');
});
