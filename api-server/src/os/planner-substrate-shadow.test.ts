/**
 * Planner substrate shadow verification + remediation (item 3).
 *
 * Originally pinned planner.ts + substrate.ts as of
 * 0963ab7e9473c93bd98aee5163e49921e24cb86f (byte-identical at
 * 6b84ca7, 0562f69 and branch head 257df96), where a throwing store
 * propagated out of runModelPlanner (126/126 combos), the discarded
 * provider-reply base query undercounted scanned bytes, scan work was
 * unbounded for a common tag, and injection accepted any object.
 *
 * This revision tests the remediated code on
 * research/planner-shadow-verification: error-isolated shadow query
 * (a failing store cannot discard an accepted plan or be misrecorded
 * as provider_error), exactly one shadow query per planner outcome,
 * hard scan bounds (32 tokens / 128 entries / 65,536 bytes) with
 * scanTruncated reporting, and an integrity-verified injection
 * boundary (plain objects and tampered stores rejected, previous
 * store unchanged; file loading via checksum + hash-chain verify).
 *
 * Shadow remains DORMANT: default store is null and no runtime
 * caller injects one. These tests inject explicitly through the
 * transport seam (no network, no provider key) and therefore
 * exercise ACTIVE shadow in tests only, not production wiring.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-planner-shadow-test-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { runModelPlanner, setPlannerSubstrateStore, setPlannerSubstrateStoreFromFile } = await import('./planner.js');
const {
  SubstrateStore,
  SUBSTRATE_SHADOW_MAX_BYTES_SCANNED,
  SUBSTRATE_SHADOW_MAX_ENTRIES_SCANNED,
} = await import('./substrate.js');
const { saveSubstrateStore } = await import('./substrate-persistence.js');

const WS = 'wora-planner-shadow-test';
const OBJECTIVE = 'Inspect my computer and identify diagnostics problems';
// Objective tokens (>=3 chars, unique): inspect computer and identify
// diagnostics problems = 7+8+3+8+11+8 = 45 token bytes scanned on a miss.
const OBJECTIVE_TOKEN_BYTES = 45;
const CONFIGURED_ENV = {
  WORA_PLANNER_PROVIDER: 'openai',
  OPENAI_API_KEY: 'test-key-not-real',
  WORA_PLANNER_SECONDARY_PROVIDER: '',
};
const SECONDARY_ENV = {
  ...CONFIGURED_ENV,
  WORA_PLANNER_SECONDARY_PROVIDER: 'groq',
  GROQ_API_KEY: 'test-key-not-real',
};

const deterministic = () => [{
  title: 'Deterministic diagnostics',
  objective: 'Collect host signals deterministically',
  specialization: 'computer_diagnostics',
  tool: 'system.diagnostics',
  toolInput: {},
  dependsOn: [] as number[],
  acceptance: ['Diagnostics collected'],
  detail: 'Deterministic fallback task.',
}];

const validPlan = {
  tasks: [{
    title: 'Run host diagnostics',
    objective: 'Collect real host signals',
    specialization: 'computer_diagnostics',
    tool: 'system.diagnostics',
    toolInput: {},
    dependsOn: [],
    acceptance: ['CPU and memory signals are present'],
    detail: 'Model-planned diagnostics.',
  }],
  assumptions: ['The API runtime host is the subject machine.'],
  risks: ['No end-user device is connected.'],
};

const unsafePlan = {
  tasks: [{
    title: 'Run a shell',
    objective: 'Run a shell command',
    specialization: 'business_analyst',
    tool: 'host.exec',
    toolInput: { command: 'node', args: ['--test', 'x.mjs'] },
    dependsOn: [],
    acceptance: ['Command ran'],
  }],
};

/** Real store that counts shadow queries, proving each call site executes. */
class CountingStore extends SubstrateStore {
  shadowQueries = 0;
  override shadowQuery(objective: string) {
    this.shadowQueries += 1;
    return super.shadowQuery(objective);
  }
}

function seededStore(): CountingStore {
  const store = new CountingStore();
  store.put({
    key: 'schema:diagnostics',
    kind: 'schema',
    tags: ['computer', 'diagnostics'],
    payload: { steps: ['inspect', 'identify'] },
    provenance: { source: 'test', sourceRef: 'planner-substrate-shadow.test', createdBy: 'test' },
  });
  store.put({
    key: 'causal:weather',
    kind: 'causal',
    tags: ['weather'],
    payload: { edges: [] },
    provenance: { source: 'test', sourceRef: 'planner-substrate-shadow.test', createdBy: 'test' },
  });
  return store;
}

afterEach(() => {
  setPlannerSubstrateStore(null);
});

test('shadow populated: every planner path queries and reports hits', async () => {
  const cases: Array<{
    name: string; env: Record<string, string>; track?: string;
    reply: () => Promise<{ text: string; inputTokens: number; outputTokens: number }>;
    source: string; fallbackReason: string | null; queries: number; invokeCalls: number;
  }> = [
    { name: 'fallback-unconfigured', env: {}, reply: async () => ({ text: '', inputTokens: 0, outputTokens: 0 }),
      source: 'deterministic', fallbackReason: 'provider_not_configured', queries: 1, invokeCalls: 0 },
    { name: 'generic-track', env: CONFIGURED_ENV, track: 'generic', reply: async () => ({ text: '', inputTokens: 0, outputTokens: 0 }),
      source: 'deterministic', fallbackReason: 'provider_not_configured', queries: 1, invokeCalls: 0 },
    { name: 'invalid-json', env: CONFIGURED_ENV, reply: async () => ({ text: 'not json at all', inputTokens: 5, outputTokens: 7 }),
      source: 'deterministic', fallbackReason: 'invalid_model_output', queries: 1, invokeCalls: 1 },
    { name: 'unsafe-2tries', env: CONFIGURED_ENV, reply: async () => ({ text: JSON.stringify(unsafePlan), inputTokens: 5, outputTokens: 7 }),
      source: 'deterministic', fallbackReason: 'unsafe_plan_rejected', queries: 1, invokeCalls: 2 },
    { name: 'provider-throw', env: CONFIGURED_ENV, reply: async () => { throw new Error('provider boom'); },
      source: 'deterministic', fallbackReason: 'provider_error', queries: 1, invokeCalls: 1 },
    { name: 'model-success', env: CONFIGURED_ENV, reply: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
      source: 'model', fallbackReason: null, queries: 1, invokeCalls: 1 },
  ];
  for (const c of cases) {
    const store = seededStore();
    setPlannerSubstrateStore(store);
    let invokeCalls = 0;
    const outcome = await runModelPlanner({
      objective: OBJECTIVE, workspaceId: WS, track: c.track, deterministic, env: c.env,
      invoke: async () => { invokeCalls += 1; return c.reply(); },
    });
    assert.equal(outcome.source, c.source, c.name);
    assert.equal(outcome.fallbackReason, c.fallbackReason, c.name);
    assert.equal(invokeCalls, c.invokeCalls, c.name);
    assert.equal(store.shadowQueries, c.queries, `${c.name}: shadow query count`);
    assert.equal(outcome.substrateShadow?.queried, true, c.name);
    assert.equal(outcome.substrateShadow?.hitCount, 1, c.name);
    assert.equal(outcome.substrateShadow?.hits[0]?.key, 'schema:diagnostics', c.name);
    assert.equal(outcome.substrateShadow?.storeEntries, 2, c.name);
    assert.equal(outcome.substrateShadow?.behaviourChanged, false, c.name);
    setPlannerSubstrateStore(null);
  }
});

test('shadow populated: secondary provider success queries exactly once', async () => {
  const store = seededStore();
  setPlannerSubstrateStore(store);
  let invokeCalls = 0;
  const outcome = await runModelPlanner({
    objective: OBJECTIVE, workspaceId: WS, deterministic, env: SECONDARY_ENV,
    invoke: async () => {
      invokeCalls += 1;
      if (invokeCalls === 1) throw new Error('primary boom');
      return { text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 };
    },
  });
  assert.equal(outcome.source, 'model');
  assert.equal(invokeCalls, 2);
  assert.equal(store.shadowQueries, 1);
  assert.equal(outcome.substrateShadow?.hitCount, 1);
});

test('shadow disabled: exact unqueried empty report on fallback and model paths', async () => {
  setPlannerSubstrateStore(null);
  const empty = {
    mode: 'shadow', queried: false, hitCount: 0, hits: [],
    bytesScanned: 0, entriesScanned: 0, scanTruncated: false,
    storeEntries: 0, behaviourChanged: false,
  };
  const fallback = await runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} });
  assert.deepEqual(fallback.substrateShadow, empty);
  const model = await runModelPlanner({
    objective: OBJECTIVE, workspaceId: WS, deterministic, env: CONFIGURED_ENV,
    invoke: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
  });
  assert.equal(model.source, 'model');
  assert.deepEqual(model.substrateShadow, empty);
});

test('shadow empty store: queried, no hits, only objective token bytes scanned', async () => {
  const store = new CountingStore();
  setPlannerSubstrateStore(store);
  const outcome = await runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} });
  assert.equal(store.shadowQueries, 1);
  assert.deepEqual(outcome.substrateShadow, {
    mode: 'shadow', queried: true, hitCount: 0, hits: [],
    bytesScanned: OBJECTIVE_TOKEN_BYTES, entriesScanned: 0, scanTruncated: false,
    storeEntries: 0, behaviourChanged: false,
  });
});

test('shadow populated no-match: queried, no hits, token bytes only, entries counted', async () => {
  const store = seededStore();
  setPlannerSubstrateStore(store);
  const outcome = await runModelPlanner({
    objective: 'zebra xylophone quasar', workspaceId: WS, deterministic, env: {},
  });
  assert.equal(outcome.substrateShadow?.queried, true);
  assert.equal(outcome.substrateShadow?.hitCount, 0);
  // zebra(5) + xylophone(9) + quasar(6)
  assert.equal(outcome.substrateShadow?.bytesScanned, 20);
  assert.equal(outcome.substrateShadow?.storeEntries, 2);
});

test('shadow accounting: exactly one query per outcome, reported bytes are actual bytes', async () => {
  const store = seededStore();
  const oneQuery = store.shadowQuery(OBJECTIVE);
  const before = store.shadowQueries;
  setPlannerSubstrateStore(store);
  const outcome = await runModelPlanner({
    objective: OBJECTIVE, workspaceId: WS, deterministic, env: CONFIGURED_ENV,
    invoke: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
  });
  // The discarded provider-reply base query was removed: model
  // success runs one shadow query and reports that query's bytes.
  assert.equal(store.shadowQueries - before, 1);
  assert.equal(outcome.substrateShadow?.bytesScanned, oneQuery.bytesScanned);
  assert.equal(outcome.substrateShadow?.entriesScanned, oneQuery.entriesScanned);
  assert.equal(outcome.substrateShadow?.scanTruncated, false);
});

test('shadow equivalence: tasks, prompts, decisions identical disabled vs empty vs populated', async () => {
  const scenarios: Array<{ name: string; env: Record<string, string>; reply: string | null }> = [
    { name: 'unconfigured fallback', env: {}, reply: null },
    { name: 'invalid output fallback', env: CONFIGURED_ENV, reply: 'not json at all' },
    { name: 'unsafe plan fallback', env: CONFIGURED_ENV, reply: JSON.stringify(unsafePlan) },
    { name: 'model success', env: CONFIGURED_ENV, reply: JSON.stringify(validPlan) },
  ];
  for (const scenario of scenarios) {
    const runs = [];
    for (const mode of ['disabled', 'empty', 'populated'] as const) {
      setPlannerSubstrateStore(
        mode === 'disabled' ? null : mode === 'empty' ? new CountingStore() : seededStore(),
      );
      const prompts: Array<{ system: string; user: string }> = [];
      const outcome = await runModelPlanner({
        objective: OBJECTIVE, workspaceId: WS, deterministic, env: scenario.env,
        invoke: async (_cfg, system, user) => {
          prompts.push({ system, user });
          return { text: scenario.reply ?? '', inputTokens: 12, outputTokens: 34 };
        },
      });
      const { substrateShadow, latencyMs, ...behaviour } = outcome;
      runs.push({ behaviour, prompts, substrateShadow });
    }
    assert.deepEqual(runs[1]!.behaviour, runs[0]!.behaviour, `${scenario.name}: empty vs disabled`);
    assert.deepEqual(runs[2]!.behaviour, runs[0]!.behaviour, `${scenario.name}: populated vs disabled`);
    assert.deepEqual(runs[1]!.prompts, runs[0]!.prompts, `${scenario.name}: prompts empty`);
    assert.deepEqual(runs[2]!.prompts, runs[0]!.prompts, `${scenario.name}: prompts populated`);
    assert.equal(runs[0]!.substrateShadow?.queried, false, scenario.name);
    assert.equal(runs[1]!.substrateShadow?.queried, true, scenario.name);
    assert.equal(runs[1]!.substrateShadow?.hitCount, 0, scenario.name);
    assert.equal(runs[2]!.substrateShadow?.queried, true, scenario.name);
    assert.equal(runs[2]!.substrateShadow?.hitCount, 1, scenario.name);
  }
});

test('throwing store is isolated: accepted plan kept, no provider_error misrecord', async () => {
  // A real, integrity-verified store whose shadowQuery throws (the
  // injection boundary now rejects plain-object fakes, tested below).
  class ThrowingStore extends SubstrateStore {
    attempts = 0;
    override shadowQuery(): never {
      this.attempts += 1;
      throw new Error('store exploded');
    }
  }
  const cases: Array<{
    name: string; env: Record<string, string>;
    reply: () => Promise<{ text: string; inputTokens: number; outputTokens: number }>;
    source: string; fallbackReason: string | null; accepted: boolean;
  }> = [
    { name: 'fallback-unconfigured', env: {}, reply: async () => ({ text: '', inputTokens: 0, outputTokens: 0 }),
      source: 'deterministic', fallbackReason: 'provider_not_configured', accepted: false },
    { name: 'invalid-json', env: CONFIGURED_ENV, reply: async () => ({ text: 'not json at all', inputTokens: 5, outputTokens: 7 }),
      source: 'deterministic', fallbackReason: 'invalid_model_output', accepted: false },
    { name: 'unsafe-2tries', env: CONFIGURED_ENV, reply: async () => ({ text: JSON.stringify(unsafePlan), inputTokens: 5, outputTokens: 7 }),
      source: 'deterministic', fallbackReason: 'unsafe_plan_rejected', accepted: false },
    { name: 'provider-throw', env: CONFIGURED_ENV, reply: async () => { throw new Error('provider boom'); },
      source: 'deterministic', fallbackReason: 'provider_error', accepted: false },
    { name: 'model-success', env: CONFIGURED_ENV, reply: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
      source: 'model', fallbackReason: null, accepted: true },
  ];
  for (const c of cases) {
    const store = new ThrowingStore();
    store.put({
      key: 'schema:diagnostics', kind: 'schema', tags: ['diagnostics'],
      payload: { steps: [] },
      provenance: { source: 'test', sourceRef: 'planner-substrate-shadow.test', createdBy: 'test' },
    });
    setPlannerSubstrateStore(store);
    const outcome = await runModelPlanner({
      objective: OBJECTIVE, workspaceId: WS, deterministic, env: c.env,
      invoke: async () => c.reply(),
    });
    assert.equal(outcome.source, c.source, c.name);
    assert.equal(outcome.fallbackReason, c.fallbackReason, c.name);
    assert.equal(outcome.modelPlanAccepted, c.accepted, c.name);
    assert.equal(store.attempts, 1, `${c.name}: exactly one shadow attempt`);
    assert.equal(outcome.substrateShadow?.queried, true, c.name);
    assert.equal(outcome.substrateShadow?.error, 'shadow_query_failed', c.name);
    assert.equal(outcome.substrateShadow?.hitCount, 0, c.name);
    // The store failure must never be recorded as a provider failure.
    assert.ok(
      !(outcome.providerChain ?? []).some((step) => step.error.includes('store exploded')),
      `${c.name}: providerChain must not contain the store error`,
    );
    assert.ok(
      !outcome.validationErrors.some((e) => e.includes('store exploded')),
      `${c.name}: validationErrors must not contain the store error`,
    );
    if (c.name === 'provider-throw') {
      assert.ok(
        outcome.validationErrors.some((e) => e.includes('provider boom')),
        'real provider error still recorded',
      );
    }
    setPlannerSubstrateStore(null);
  }
});

test('store mutated into an unprocessable shape after injection is isolated', async () => {
  const store = seededStore();
  setPlannerSubstrateStore(store);
  const entry = store.entries()[0]!;
  // Live entry references escape the store; corrupting the tag list
  // makes the real shadowQuery throw inside the planner path.
  (entry as { tags: unknown }).tags = null;
  const outcome = await runModelPlanner({
    objective: OBJECTIVE, workspaceId: WS, deterministic, env: CONFIGURED_ENV,
    invoke: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
  });
  assert.equal(outcome.source, 'model');
  assert.equal(outcome.modelPlanAccepted, true);
  assert.equal(outcome.fallbackReason, null);
  assert.equal(outcome.substrateShadow?.error, 'shadow_query_failed');
});

test('injection boundary: unverified and tampered stores rejected, previous store unchanged', async () => {
  setPlannerSubstrateStore(null);
  // Plain object with a shadowQuery method: not a SubstrateStore.
  const fake = { shadowQuery: () => { throw new Error('store exploded'); } };
  assert.throws(
    () => setPlannerSubstrateStore(fake as unknown as InstanceType<typeof SubstrateStore>),
    /injection rejected/,
  );
  // Real store tampered after construction: integrity no longer verifies.
  const tampered = seededStore();
  tampered.entries()[0]!.payload = { steps: ['tampered'] };
  assert.equal(tampered.verifyIntegrity(), false);
  assert.throws(() => setPlannerSubstrateStore(tampered), /injection rejected/);
  // Previous store (null default) is unchanged after both rejections.
  const outcome = await runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} });
  assert.equal(outcome.substrateShadow?.queried, false);
  assert.equal(outcome.substrateShadow?.error, undefined);
  // A verified store is still accepted, and null resets to dormant.
  setPlannerSubstrateStore(seededStore());
  const active = await runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} });
  assert.equal(active.substrateShadow?.queried, true);
  assert.equal(active.substrateShadow?.hitCount, 1);
  setPlannerSubstrateStore(null);
});

test('injection boundary: integrity-verified file loading, tampered file rejected', async () => {
  const file = path.join(TEST_WORKSPACE, 'substrate-shadow-store.json');
  saveSubstrateStore(seededStore(), file);
  const loaded = setPlannerSubstrateStoreFromFile(file);
  assert.equal(loaded.entries().length, 2);
  const outcome = await runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} });
  assert.equal(outcome.substrateShadow?.hitCount, 1);
  setPlannerSubstrateStore(null);
  // Tamper with the payload: envelope checksum must reject it and
  // leave the previous (null) store unchanged.
  const envelope = JSON.parse(readFileSync(file, 'utf8')) as { payload: string };
  envelope.payload = envelope.payload.replace('schema:diagnostics', 'schema:tampered00');
  writeFileSync(file, JSON.stringify(envelope), 'utf8');
  assert.throws(() => setPlannerSubstrateStoreFromFile(file), /checksum mismatch/);
  const after = await runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} });
  assert.equal(after.substrateShadow?.queried, false);
});

test('bounded scan: 12,000-entry common-tag store stays inside entry and byte caps', async () => {
  const store = new SubstrateStore();
  for (let i = 0; i < 12_000; i += 1) {
    store.put({
      key: `frag:${i}`, kind: 'schema', tags: ['diagnostics', `tag-${i % 50}`],
      payload: { steps: ['inspect', 'identify', 'report'], i },
      provenance: { source: 'test', sourceRef: 'planner-substrate-shadow.test', createdBy: 'test' },
    }, '2026-12-19T00:00:00.000Z');
  }
  const report = store.shadowQuery(OBJECTIVE);
  assert.equal(report.storeEntries, 12_000);
  assert.equal(report.hitCount, 5);
  assert.ok(report.entriesScanned <= SUBSTRATE_SHADOW_MAX_ENTRIES_SCANNED,
    `entriesScanned ${report.entriesScanned} > cap ${SUBSTRATE_SHADOW_MAX_ENTRIES_SCANNED}`);
  assert.ok(report.bytesScanned <= SUBSTRATE_SHADOW_MAX_BYTES_SCANNED,
    `bytesScanned ${report.bytesScanned} > cap ${SUBSTRATE_SHADOW_MAX_BYTES_SCANNED}`);
  assert.equal(report.scanTruncated, true);
  // Same bound through the actual planner path.
  setPlannerSubstrateStore(store);
  const outcome = await runModelPlanner({
    objective: OBJECTIVE, workspaceId: WS, deterministic, env: CONFIGURED_ENV,
    invoke: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
  });
  assert.equal(outcome.source, 'model');
  assert.equal(outcome.substrateShadow?.entriesScanned, report.entriesScanned);
  assert.equal(outcome.substrateShadow?.bytesScanned, report.bytesScanned);
  assert.equal(outcome.substrateShadow?.scanTruncated, true);
  setPlannerSubstrateStore(null);
});

test('bounded scan: a single entry larger than the byte cap is never examined', () => {
  const store = new SubstrateStore();
  store.put({
    key: 'schema:huge', kind: 'schema', tags: ['diagnostics'],
    payload: { blob: 'x'.repeat(SUBSTRATE_SHADOW_MAX_BYTES_SCANNED * 2) },
    provenance: { source: 'test', sourceRef: 'planner-substrate-shadow.test', createdBy: 'test' },
  });
  const report = store.shadowQuery(OBJECTIVE);
  assert.equal(report.entriesScanned, 0);
  assert.equal(report.hitCount, 0);
  assert.ok(report.bytesScanned <= SUBSTRATE_SHADOW_MAX_BYTES_SCANNED);
  assert.equal(report.scanTruncated, true);
  // Unbounded direct queryTags still finds it (bounds are shadow-only).
  assert.equal(store.queryTags(['diagnostics']).entries.length, 1);
});

test('bounded scan: token cap truncates and reports it', () => {
  const store = seededStore();
  const objective = Array.from({ length: 40 }, (_, i) => `token${i}`).join(' ');
  const report = store.shadowQuery(objective);
  assert.equal(report.scanTruncated, true);
  assert.ok(report.bytesScanned <= SUBSTRATE_SHADOW_MAX_BYTES_SCANNED);
});
