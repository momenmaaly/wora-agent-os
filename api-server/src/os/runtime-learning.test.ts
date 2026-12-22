/**
 * Sprint Day 4 bounded runtime-learning integration tests.
 * Gates G1-G7 frozen in docs/RUNTIME_LEARNING_DAY4_PREREG.md before
 * implementation/data. Flag-off equivalence, durable persistence
 * across a fresh store instance, retrieval-only / empty-store /
 * shuffled-store controls at equal query count, failure paths,
 * capacity, producer discipline, and demotion. Shadow only:
 * nothing here alters a plan; decision improvement NOT VERIFIED.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  existsSync, mkdtempSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  captureRuntimeExperience, cognitiveLoopCounters,
  cognitiveLoopRuntimeStatus, cognitiveShadowReport,
  ingestOperatorExamplesFile, initializeRuntimeLearning,
  learnFromExperience, measureShadowUse, predictFromLearned,
  resetCognitiveLoopForTest, setCognitiveLoopStore,
  sharedCognitiveLoopStore, verifyLearnedAgainstGroundTruth,
} from './cognitive-loop.js';
import { SubstrateStore } from './substrate.js';
import { loadSubstrateStore, saveSubstrateStore } from './substrate-persistence.js';
import type { RelationshipExample } from './substrate-learning.js';

const truth = (x: number, z: number) => 2 * x * z + x - z + 3;
const training: RelationshipExample[] = [];
for (const x of [-2, -1, 0, 1, 2]) for (const z of [-1, 0, 1]) {
  training.push({ x, z, y: truth(x, z) });
}
const heldOutInputs: Array<[number, number]> = [
  [3, 2], [4, -3], [-5, 4], [6, 6], [3, -4], [-3, 5],
  [7, 1], [-6, -2], [5, 5], [-4, -6], [8, -1], [2, 7],
];
const heldOut: RelationshipExample[] = heldOutInputs
  .map(([x, z]) => ({ x, z, y: truth(x, z) }));
const KEY = 'learned:operator:day4-harness';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'wora-runtime-learning-'));
}

function producerFile(dir: string, overrides: Record<string, unknown> = {}): string {
  const path = join(dir, 'examples.json');
  writeFileSync(path, JSON.stringify({
    key: KEY, sourceRef: 'operator-day4-v1',
    examples: training, heldOut, ...overrides,
  }), 'utf8');
  return path;
}

function onEnv(storePath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    WORA_COGNITIVE_LOOP: '1', WORA_COGNITIVE_STORE_PATH: storePath, ...extra,
  };
}

test('G1 flag-off equivalence: inert, no file read/created, counters zero', () => {
  resetCognitiveLoopForTest();
  const dir = tempDir();
  const storePath = join(dir, 'store.json');
  const badProducer = join(dir, 'bad.json');
  writeFileSync(badProducer, 'not json', 'utf8');
  const off: NodeJS.ProcessEnv = {
    WORA_COGNITIVE_STORE_PATH: storePath,
    WORA_COGNITIVE_EXAMPLES_PATH: badProducer,
  };
  const before = cognitiveLoopCounters();
  assert.equal(initializeRuntimeLearning(off), null);
  assert.equal(learnFromExperience(KEY, training, 'off', off), null);
  assert.equal(predictFromLearned(KEY, 3, 2, off), null);
  assert.equal(captureRuntimeExperience(
    { missionId: 'm-off', objective: 'substrate kernel', plannerSource: 'deterministic' }, off), false);
  assert.equal(cognitiveShadowReport('substrate kernel', off).queried, false);
  assert.equal(ingestOperatorExamplesFile(badProducer, off), null);
  assert.equal(measureShadowUse(KEY, training, heldOut, off), null);
  assert.equal(verifyLearnedAgainstGroundTruth(KEY, heldOut, off), null);
  assert.equal(sharedCognitiveLoopStore(off), null);
  assert.equal(existsSync(storePath), false);
  assert.deepEqual(cognitiveLoopCounters(), before);
  assert.equal(cognitiveLoopRuntimeStatus().state, 'uninitialized');
});

test('G2/G3 persistence across restart, controls at equal query count', () => {
  resetCognitiveLoopForTest();
  const dir = tempDir();
  const storePath = join(dir, 'nested', 'store.json');
  const examplesPath = producerFile(dir);
  const env = onEnv(storePath, { WORA_COGNITIVE_EXAMPLES_PATH: examplesPath });
  const status = initializeRuntimeLearning(env);
  assert.equal(status?.state, 'durable');
  const counters = cognitiveLoopCounters();
  assert.equal(counters.producerIngests, 1);
  assert.equal(counters.producerExamples, 15);
  assert.equal(counters.schemasLearned, 1);
  assert.ok(counters.storeSaves >= 1);
  assert.equal(counters.externalModelCalls, 0);
  assert.ok(statSync(storePath).size > 0);
  const beforeRestart = heldOut.map(
    (example) => predictFromLearned(KEY, example.x, example.z, env));
  assert.deepEqual(beforeRestart, heldOut.map((example) => example.y));

  // Restart: fresh instance loaded from disk only.
  resetCognitiveLoopForTest();
  const restarted = initializeRuntimeLearning(onEnv(storePath));
  assert.equal(restarted?.state, 'durable');
  assert.equal(cognitiveLoopCounters().storeLoads, 1);
  const afterRestart = heldOut.map(
    (example) => predictFromLearned(KEY, example.x, example.z, onEnv(storePath)));
  assert.deepEqual(afterRestart, beforeRestart);

  const shadow = measureShadowUse(KEY, training, heldOut, onEnv(storePath));
  assert.ok(shadow);
  assert.equal(shadow.total, 12);
  assert.deepEqual(
    [shadow.native.queries, shadow.retrievalOnly.queries,
      shadow.emptyStore.queries, shadow.shuffledStore.queries],
    [12, 12, 12, 12]);
  assert.equal(shadow.native.correct, 12);
  assert.equal(shadow.native.abstained, 0);
  assert.ok(shadow.retrievalOnly.correct <= 1);
  assert.equal(shadow.emptyStore.correct, 0);
  assert.equal(shadow.emptyStore.abstained, 12);
  assert.ok(shadow.shuffledStore.correct <= 1);
  assert.ok(shadow.shuffledEvaluations > 0);

  // Ablation: empty store abstains; restoring the loaded store returns it.
  setCognitiveLoopStore(new SubstrateStore());
  assert.equal(predictFromLearned(KEY, 3, 2, { WORA_COGNITIVE_LOOP: '1' }), null);
  setCognitiveLoopStore(loadSubstrateStore(storePath));
  assert.equal(
    predictFromLearned(KEY, 3, 2, { WORA_COGNITIVE_LOOP: '1' }), truth(3, 2));
});

test('G4 failure paths: corrupt/truncated/tampered fail closed, file untouched', () => {
  const dir = tempDir();
  const storePath = join(dir, 'store.json');
  const seed = new SubstrateStore();
  seed.acquire({
    id: 'exp-1', key: 'experience:exp-1', kind: 'fragment',
    tags: ['substrate'], outcome: 'deterministic',
    payload: { objective: 'substrate kernel' },
  });
  saveSubstrateStore(seed, storePath);
  const valid = readFileSync(storePath, 'utf8');
  const variants = [
    'garbage{',
    valid.slice(0, Math.floor(valid.length / 2)),
    valid.replace('substrate', 'substratf'),
  ];
  for (const variant of variants) {
    resetCognitiveLoopForTest();
    writeFileSync(storePath, variant, 'utf8');
    const env = onEnv(storePath);
    assert.equal(initializeRuntimeLearning(env)?.state, 'failed-closed');
    assert.equal(cognitiveLoopCounters().storeLoadFailures, 1);
    assert.equal(learnFromExperience(KEY, training, 'x', env)?.failedClosed, true);
    assert.equal(captureRuntimeExperience(
      { missionId: 'm-1', objective: 'substrate', plannerSource: 'deterministic' }, env), false);
    assert.equal(predictFromLearned(KEY, 3, 2, env), null);
    assert.equal(cognitiveShadowReport('substrate', env).queried, false);
    assert.equal(sharedCognitiveLoopStore(env), null);
    assert.equal(readFileSync(storePath, 'utf8'), variant);
  }
  // Leftover temp file ignored on load.
  resetCognitiveLoopForTest();
  writeFileSync(storePath, valid, 'utf8');
  writeFileSync(`${storePath}.tmp-999-deadbeef`, '{"partial":', 'utf8');
  assert.equal(initializeRuntimeLearning(onEnv(storePath))?.state, 'durable');
  assert.equal(cognitiveLoopRuntimeStatus().entries, 1);
});

test('G4 missing file fresh, unwritable save counted, capacity drops counted', () => {
  resetCognitiveLoopForTest();
  const dir = tempDir();
  const storePath = join(dir, 'store.json');
  const env = onEnv(storePath, { WORA_COGNITIVE_STORE_CAPACITY: '2' });
  assert.equal(initializeRuntimeLearning(env)?.state, 'durable');
  assert.equal(existsSync(storePath), false);
  assert.equal(learnFromExperience(KEY, training, 'cap-test', env)?.learned, true);
  assert.equal(existsSync(storePath), true);
  assert.equal(captureRuntimeExperience(
    { missionId: 'm-1', objective: 'substrate kernel deploy', plannerSource: 'deterministic' }, env), true);
  assert.equal(captureRuntimeExperience(
    { missionId: 'm-2', objective: 'another mission', plannerSource: 'deterministic' }, env), false);
  const dropped = learnFromExperience(
    'learned:operator:other', training, 'cap-test', env);
  assert.equal(dropped?.droppedCapacity, true);
  assert.equal(cognitiveLoopCounters().captureDroppedCapacity, 2);
  assert.equal(predictFromLearned(KEY, 3, 2, env), truth(3, 2));

  // Unwritable: store path under a regular file.
  resetCognitiveLoopForTest();
  const blocker = join(dir, 'blocker');
  writeFileSync(blocker, 'file', 'utf8');
  const badEnv = onEnv(join(blocker, 'store.json'));
  assert.equal(initializeRuntimeLearning(badEnv)?.state, 'durable');
  assert.equal(learnFromExperience(KEY, training, 'bad-path', badEnv)?.learned, true);
  assert.ok(cognitiveLoopCounters().storeSaveFailures >= 1);
  assert.equal(predictFromLearned(KEY, 3, 2, badEnv), truth(3, 2));
});

test('G5 one store identity: shared store shadow hit, flag-off null', () => {
  resetCognitiveLoopForTest();
  const dir = tempDir();
  const env = onEnv(join(dir, 'store.json'));
  initializeRuntimeLearning(env);
  assert.equal(captureRuntimeExperience(
    { missionId: 'm-9', objective: 'deploy substrate kernel', plannerSource: 'deterministic' }, env), true);
  const shared = sharedCognitiveLoopStore(env);
  assert.ok(shared);
  const report = shared.shadowQuery('substrate kernel deploy');
  assert.equal(report.queried, true);
  assert.ok(report.hitCount >= 1);
  assert.equal(report.behaviourChanged, false);
  assert.ok(report.bytesScanned <= 65_536);
  assert.equal(sharedCognitiveLoopStore({}), null);
});

test('G6 demotion: contradiction demotes once, history kept, survives reload', () => {
  resetCognitiveLoopForTest();
  const dir = tempDir();
  const storePath = join(dir, 'store.json');
  const env = onEnv(storePath, {
    WORA_COGNITIVE_EXAMPLES_PATH: producerFile(dir),
  });
  initializeRuntimeLearning(env);
  const versionBefore = loadSubstrateStore(storePath).getByKey(KEY)?.version;
  const otherTruth = (x: number, z: number) => -x * z + 2 * x + z - 1;
  const batch: RelationshipExample[] = [[3, 2], [4, -3], [-5, 4], [6, 6]]
    .map(([x, z]) => ({ x: x!, z: z!, y: otherTruth(x!, z!) }));
  const report = verifyLearnedAgainstGroundTruth(KEY, batch, env);
  assert.equal(report?.checked, 4);
  assert.equal(report?.contradictions, 4);
  assert.equal(report?.demoted, true);
  assert.equal(cognitiveLoopCounters().demotions, 1);
  for (const example of batch) {
    assert.equal(predictFromLearned(KEY, example.x, example.z, env), null);
  }
  const reloaded = loadSubstrateStore(storePath);
  assert.equal(reloaded.verifyIntegrity(), true);
  const entry = reloaded.getByKey(KEY);
  assert.equal(entry?.evidenceStatus, 'demoted');
  assert.equal(entry?.version, (versionBefore ?? 0) + 1);
  assert.ok((entry?.history.length ?? 0) >= 1);
  resetCognitiveLoopForTest();
  initializeRuntimeLearning(onEnv(storePath));
  assert.equal(predictFromLearned(KEY, 3, 2, onEnv(storePath)), null);
});

test('G7 producer discipline: invalid rejected counted, re-ingest skipped', () => {
  const dir = tempDir();
  const storePath = join(dir, 'store.json');
  const env = onEnv(storePath);
  const invalid: Array<Record<string, unknown>> = [
    { key: 'bad-key' },
    { examples: [{ x: 0.5, z: 0, y: 1 }] },
    { heldOut: [training[0]] },
    { examples: [...training, { ...training[0]!, y: 999 }] },
  ];
  for (const overrides of invalid) {
    resetCognitiveLoopForTest();
    const report = ingestOperatorExamplesFile(producerFile(dir, overrides), env);
    assert.equal(report?.failed, true);
    assert.equal(cognitiveLoopCounters().producerFailures, 1);
    assert.equal(cognitiveLoopCounters().schemasLearned, 0);
  }
  resetCognitiveLoopForTest();
  const path = producerFile(dir);
  const first = ingestOperatorExamplesFile(path, env);
  assert.equal(first?.learned, true);
  assert.equal(first?.shadow?.native.correct, 12);
  const version = loadSubstrateStore(storePath).getByKey(KEY)?.version;
  resetCognitiveLoopForTest();
  initializeRuntimeLearning(env);
  const second = ingestOperatorExamplesFile(path, env);
  assert.equal(second?.skippedExisting, true);
  assert.equal(cognitiveLoopCounters().producerSkippedExisting, 1);
  assert.equal(loadSubstrateStore(storePath).getByKey(KEY)?.version, version);
});
