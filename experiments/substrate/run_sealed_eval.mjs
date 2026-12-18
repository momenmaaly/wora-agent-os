// Sealed evaluation runner. Gate figures print before any capability
// result; on gate failure it exits nonzero and makes no claim.
// Usage: node --experimental-strip-types experiments/substrate/run_sealed_eval.mjs <seed>
import { SubstrateStore } from '../../api-server/src/os/substrate.ts';
import { generateSealedSet } from './sealed_generator.mjs';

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
const gate = { shuffledHits, emptyHits, tamperDetected, roundTripOk };
gate.passed = shuffledHits === 0 && emptyHits === 0 && tamperDetected && roundTripOk;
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
let tagBytes = 0;
for (const query of tagQueries) {
  const result = store.queryTags([query.tag], 1000);
  tagReturned += result.entries.length;
  tagCorrect += result.entries.filter((e) => query.expectedKeys.includes(e.key)).length;
  tagBytes += result.bytesScanned;
}
const shadow = store.shadowQuery(`objective mentioning ${entries[0].tags.join(' ')}`);
const retrieval = {
  exactHitRate: exactHits / entries.length,
  exactQueries: entries.length,
  meanBytesScannedExact: Math.round(exactBytes / entries.length),
  tagPrecision: tagReturned ? tagCorrect / tagReturned : 0,
  tagQueries: tagQueries.length,
  meanBytesScannedTag: Math.round(tagBytes / tagQueries.length),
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
