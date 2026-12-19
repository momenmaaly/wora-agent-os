// Sealed evaluation runner. Gate figures print before any capability
// result; on gate failure it exits nonzero and makes no claim.
// Usage (from repo root, tsx resolves the .js -> .ts imports):
//   api-server/node_modules/.bin/tsx experiments/substrate/run_sealed_eval.mjs <seed>
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { loadSubstrateStore, saveSubstrateStore } from '../../api-server/src/os/substrate-persistence.ts';
import { generateSealedSet } from './sealed_generator.mjs';

// Canonical serialization, mirroring substrate.ts entryBytes, for the
// linear-scan baseline (sum of canonical bytes of all entries).
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

const seed = Number(process.argv[2]);
if (!Number.isInteger(seed)) {
  console.error('usage: run_sealed_eval.mjs <integer seed>');
  process.exit(2);
}
const { entries, tagQueries, experiences } = generateSealedSet(seed, 200);

// Build the store under test.
const store = new SubstrateStore();
for (const entry of entries) store.put(entry);
for (let i = 0; i < 20; i += 1) {
  store.put({ ...entries[i], payload: { ...entries[i].payload, revised: true } });
}

// ---- Gate (before any capability result) ----
const shuffled = new SubstrateStore();
entries.forEach((entry, i) => {
  const donor = entries[(i + 1) % entries.length];
  shuffled.put({ ...entry, key: donor.key });
});
let shuffledHits = 0;
for (const entry of entries) {
  const hit = shuffled.getByKey(entry.key);
  if (hit && hit.payload.index === entry.payload.index) shuffledHits += 1;
}
const empty = new SubstrateStore();
let emptyHits = 0;
for (const entry of entries) if (empty.getByKey(entry.key)) emptyHits += 1;
let tamperDetected = false;
try {
  SubstrateStore.deserialize(store.serialize().replace('"revised":true', '"revised":false'));
} catch {
  tamperDetected = true;
}
const restored = SubstrateStore.deserialize(store.serialize());
const roundTripOk = restored.entries().length === 200
  && restored.verifyIntegrity()
  && restored.entries().every((e) => e.provenance.source && e.provenance.sourceRef && e.provenance.createdBy)
  && restored.entries().filter((e) => e.version === 2).length === 20;
// Durable persistence gate: save, reload, corrupt, index vs brute force.
const storePath = join(mkdtempSync(join(tmpdir(), 'wora-substrate-eval-')), 'store.json');
saveSubstrateStore(store, storePath);
const durableFileBytes = statSync(storePath).size;
const reloaded = loadSubstrateStore(storePath);
const persistenceReloadOk = reloaded.entries().length === 200
  && reloaded.stats().headHash === store.stats().headHash
  && reloaded.verifyIntegrity()
  && reloaded.entries().filter((e) => e.version === 2).length === 20;
let corruptFileDetected = false;
const savedRaw = readFileSync(storePath, 'utf8');
writeFileSync(storePath, savedRaw.replace('sealed:', 'sealeX:'), 'utf8');
try {
  loadSubstrateStore(storePath);
} catch {
  corruptFileDetected = true;
}
let indexMatchesBruteForce = true;
for (const query of tagQueries) {
  const indexed = store.queryTags([query.tag], 1000).entries.map((e) => e.key).sort();
  const brute = [...query.expectedKeys].sort();
  if (indexed.length !== brute.length || indexed.some((key, i) => key !== brute[i])) {
    indexMatchesBruteForce = false;
    break;
  }
}
const gate = {
  shuffledHits, emptyHits, tamperDetected, roundTripOk,
  persistenceReloadOk, corruptFileDetected, indexMatchesBruteForce,
};
gate.passed = shuffledHits === 0 && emptyHits === 0 && tamperDetected && roundTripOk
  && persistenceReloadOk && corruptFileDetected && indexMatchesBruteForce;
console.log(`GATE ${JSON.stringify(gate)}`);
if (!gate.passed) process.exit(1);

// ---- Capability 1: storage integrity/provenance/versioning ----
const stats1 = store.stats();
const storage = {
  entries: stats1.entries,
  serializedBytes: stats1.serializedBytes,
  bytesPerEntry: Math.round(stats1.serializedBytes / stats1.entries),
  versionedKeys: store.entries().filter((e) => e.version === 2 && e.history.length === 1).length,
  provenanceComplete: store.entries().filter((e) => e.provenance.source && e.provenance.sourceRef && e.provenance.createdBy).length,
  integrity: store.verifyIntegrity(),
  durableFileBytes,
  reloadEntries: reloaded.entries().length,
  reloadHeadHashMatches: reloaded.stats().headHash === store.stats().headHash,
};

// ---- Capability 2: retrieval accuracy and resource cost (shadow) ----
// Hit-rate here measures retrieval only, not learning.
const started = Date.now();
let exactHits = 0;
let exactBytes = 0;
for (const entry of entries) {
  const before = store.stats().totalBytesScanned;
  if (store.getByKey(entry.key)) exactHits += 1;
  exactBytes += store.stats().totalBytesScanned - before;
}
let tagReturned = 0;
let tagCorrect = 0;
let tagExpected = 0;
let tagBytes = 0;
let tagEntriesScanned = 0;
const linearBytesPerQuery = store.entries()
  .reduce((sum, e) => sum + Buffer.byteLength(canonical(e), 'utf8'), 0);
for (const query of tagQueries) {
  const result = store.queryTags([query.tag], 1000);
  tagReturned += result.entries.length;
  tagCorrect += result.entries.filter((e) => query.expectedKeys.includes(e.key)).length;
  tagExpected += query.expectedKeys.length;
  tagBytes += result.bytesScanned;
  tagEntriesScanned += result.entriesScanned;
}
const shadow = store.shadowQuery(`objective mentioning ${entries[0].tags.join(' ')}`);
const retrieval = {
  exactHitRate: exactHits / entries.length,
  exactQueries: entries.length,
  meanBytesScannedExact: Math.round(exactBytes / entries.length),
  tagPrecision: tagReturned ? tagCorrect / tagReturned : 0,
  tagRecall: tagExpected ? tagCorrect / tagExpected : 0,
  tagQueries: tagQueries.length,
  meanBytesScannedTagIndexed: Math.round(tagBytes / tagQueries.length),
  meanBytesScannedTagLinearBaseline: linearBytesPerQuery,
  indexedToLinearRatio: Number((tagBytes / tagQueries.length / linearBytesPerQuery).toFixed(4)),
  meanEntriesScannedTag: Number((tagEntriesScanned / tagQueries.length).toFixed(2)),
  wallMs: Date.now() - started,
  shadowHitCount: shadow.hitCount,
  shadowBehaviourChanged: shadow.behaviourChanged,
};

// ---- Capability 3: acquisition without hand-authoring ----
const acquired = new SubstrateStore();
for (const record of experiences) acquired.acquire(record);
const acquisition = {
  experienceRecords: experiences.length,
  entriesCreated: acquired.entries().length,
  versionedRepeats: acquired.entries().filter((e) => e.version === 2).length,
  candidateStatus: acquired.entries().filter((e) => e.evidenceStatus === 'candidate').length,
  provenanceFromExperience: acquired.entries().filter((e) => e.provenance.source === 'experience').length,
  acquisitionsCounted: acquired.stats().acquisitions,
};

// ---- Capability 4: native learning ----
const nativeLearning = {
  status: 'NOT VERIFIED',
  note: 'No held-out transfer or behaviour-change-beyond-retrieval test run or claimed in this increment.',
};

console.log(JSON.stringify({ seed, gate, storage, retrieval, acquisition, nativeLearning }, null, 2));
