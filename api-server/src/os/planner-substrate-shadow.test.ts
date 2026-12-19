/**
 * Planner substrate shadow verification (item 3, 2026-12-19).
 *
 * Pinned code under test: planner.ts + substrate.ts as of
 * 0963ab7e9473c93bd98aee5163e49921e24cb86f (byte-identical at
 * 6b84ca7af2a9dcde1a1b50f99ecf47e387bca677 and
 * 0562f694a239d2b5deb327421f78e6236441297b). Three
 * substrateShadowFor call sites: fallback() outcome, provider-reply
 * base object, model-success return. No store is injected by any
 * runtime caller on that branch, so production wiring is dormant;
 * these tests inject stores explicitly through the transport seam
 * (no network, no provider key) and therefore exercise ACTIVE
 * shadow, not dormant behaviour.
 *
 * Verified here: disabled / empty / populated stores leave tasks,
 * prompts and decisions identical. NOT safe yet: a throwing store
 * propagates out of runModelPlanner (characterised below as a known
 * defect), violating its "never throws" contract. Activation must
 * wait for a guard in substrateShadowFor; when that lands, flip the
 * throwing-store test to assert degradation to the empty report.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-planner-shadow-test-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { runModelPlanner, setPlannerSubstrateStore } = await import('./planner.js');
const { SubstrateStore } = await import('./substrate.js');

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
      source: 'deterministic', fallbackReason: 'invalid_model_output', queries: 2, invokeCalls: 1 },
    { name: 'unsafe-2tries', env: CONFIGURED_ENV, reply: async () => ({ text: JSON.stringify(unsafePlan), inputTokens: 5, outputTokens: 7 }),
      source: 'deterministic', fallbackReason: 'unsafe_plan_rejected', queries: 3, invokeCalls: 2 },
    { name: 'provider-throw', env: CONFIGURED_ENV, reply: async () => { throw new Error('provider boom'); },
      source: 'deterministic', fallbackReason: 'provider_error', queries: 1, invokeCalls: 1 },
    { name: 'model-success', env: CONFIGURED_ENV, reply: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
      source: 'model', fallbackReason: null, queries: 2, invokeCalls: 1 },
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

test('shadow populated: secondary provider success queries base + model return', async () => {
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
  assert.equal(store.shadowQueries, 2);
  assert.equal(outcome.substrateShadow?.hitCount, 1);
});

test('shadow disabled: exact unqueried empty report on fallback and model paths', async () => {
  setPlannerSubstrateStore(null);
  const empty = {
    mode: 'shadow', queried: false, hitCount: 0, hits: [],
    bytesScanned: 0, storeEntries: 0, behaviourChanged: false,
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
    bytesScanned: OBJECTIVE_TOKEN_BYTES, storeEntries: 0, behaviourChanged: false,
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

test('shadow accounting: model success queries twice but reports one query of bytes', async () => {
  const store = seededStore();
  const oneQueryBytes = store.shadowQuery(OBJECTIVE).bytesScanned;
  const before = store.shadowQueries;
  setPlannerSubstrateStore(store);
  const outcome = await runModelPlanner({
    objective: OBJECTIVE, workspaceId: WS, deterministic, env: CONFIGURED_ENV,
    invoke: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
  });
  // Base-object query is discarded; model-return query is reported.
  // Actual scanned bytes are therefore 2x the reported bytesScanned.
  assert.equal(store.shadowQueries - before, 2);
  assert.equal(outcome.substrateShadow?.bytesScanned, oneQueryBytes);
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

test('KNOWN DEFECT: throwing store propagates out of runModelPlanner (activation blocker)', async () => {
  // substrateShadowFor has no try/catch at the pinned commits, so an
  // injected store whose shadowQuery throws breaks the planner's
  // "never throws" contract on every path. This test characterises
  // current behaviour; it must be flipped to assert degradation to
  // the empty report in the same change that adds the guard.
  const throwing = { shadowQuery: () => { throw new Error('store exploded'); } };
  setPlannerSubstrateStore(throwing as unknown as InstanceType<typeof SubstrateStore>);
  await assert.rejects(
    runModelPlanner({ objective: OBJECTIVE, workspaceId: WS, deterministic, env: {} }),
    /store exploded/,
  );
  await assert.rejects(
    runModelPlanner({
      objective: OBJECTIVE, workspaceId: WS, deterministic, env: CONFIGURED_ENV,
      invoke: async () => ({ text: JSON.stringify(validPlan), inputTokens: 12, outputTokens: 34 }),
    }),
    /store exploded/,
  );
});
