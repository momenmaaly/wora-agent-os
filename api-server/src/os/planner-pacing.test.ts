/**
 * A free tier says no because the minute is spent, not because the provider is broken.
 *
 * Block 55 reached groq on every fallback with the compact catalogue - 3,235 tokens - and still
 * failed: "Rate limit reached ... on tokens per minute (TPM): Limit 8000". Nothing in the chain
 * had asked how much of the minute was left before spending it, so every item spent it again.
 * These tests hold the two answers in place: wait for the window the provider described, and
 * refuse the wait with both numbers when the block cannot afford it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteProviderResponse, paceBeforeCall, parseDurationMs, printPlannerPacing, resetPlannerPacing, setPacingClock } from './planner-pacing.js';

const PLAN = JSON.stringify({
  tasks: [{
    title: 'Repair add()', objective: 'Make add(2, 3) return 5.', specialization: 'software_engineer',
    tool: 'code.repair',
    toolInput: { repoPath: 'fixture', defect: 'add subtracts instead of adding', patch: '--- a/src/add.mjs\n+++ b/src/add.mjs', testPath: 'test/add.test.mjs' },
    dependsOn: [], acceptance: ['test/add.test.mjs passes'], detail: 'Bounded repair.',
  }],
  assumptions: [], risks: [],
});

const ENV = { GROQ_API_KEY: 'test-groq-key', GEMINI_API_KEY: 'test-google-key' } as NodeJS.ProcessEnv;

/** A clock that never sleeps for real and remembers what it was asked to wait. */
function fakeClock(startMs = 1_000_000): { sleeps: number[]; now: () => number } {
  let now = startMs;
  const sleeps: number[] = [];
  setPacingClock({
    now: () => now,
    sleep: async (ms: number) => { sleeps.push(ms); now += ms; },
  });
  return { sleeps, now: () => now };
}

test('a request that will not fit the window waits for the reset the provider named', async () => {
  resetPlannerPacing();
  const clock = fakeClock();
  // Groq's own answer after a call: 8,000 tokens a minute, 4,000 left, resetting in 12 seconds.
  noteProviderResponse('groq', 'openai/gpt-oss-120b', {
    'x-ratelimit-limit-tokens': '8000',
    'x-ratelimit-remaining-tokens': '4000',
    'x-ratelimit-reset-tokens': '12s',
  }, 3235);

  const paced = await paceBeforeCall('groq', 'openai/gpt-oss-120b', 6235, {} as NodeJS.ProcessEnv);
  assert.equal(paced.refusal, null);
  assert.equal(paced.waitedMs, 12_000, 'the wait is the window the provider described');
  assert.deepEqual(clock.sleeps, [12_000], 'and it is actually waited, not just reported');

  const snapshot = printPlannerPacing('test');
  const groq = snapshot.find((row) => row.provider === 'groq');
  assert.equal(groq?.limitTokens, 8000, 'the window the provider allows is on the record');
  assert.equal(groq?.usedTokens, 3235, 'so is what the request cost');
  assert.equal(groq?.delayedCalls, 1);
  assert.equal(groq?.waitedMs, 12_000);
});

test('a request that fits the window is sent without waiting', async () => {
  resetPlannerPacing();
  const clock = fakeClock();
  noteProviderResponse('groq', 'openai/gpt-oss-120b', {
    'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '7000', 'x-ratelimit-reset-tokens': '12s',
  }, 1000);
  const paced = await paceBeforeCall('groq', 'openai/gpt-oss-120b', 3235, {} as NodeJS.ProcessEnv);
  assert.equal(paced.waitedMs, 0);
  assert.deepEqual(clock.sleeps, [], 'nothing was waited for a request that fits');
});

test('a wait the block cannot pay for is refused with both numbers, not slept through', async () => {
  resetPlannerPacing();
  const clock = fakeClock();
  noteProviderResponse('groq', 'openai/gpt-oss-120b', {
    'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '100', 'x-ratelimit-reset-tokens': '60s',
  }, 3235);
  // The block has three seconds left, and the reserve is five: there is nothing to spend.
  const env = { WORA_QUEUE_DEADLINE_EPOCH_MS: String(clock.now() + 3_000) } as NodeJS.ProcessEnv;
  const paced = await paceBeforeCall('groq', 'openai/gpt-oss-120b', 6235, env);
  assert.ok(paced.refusal, 'the pacing refused');
  assert.match(paced.refusal ?? '', /would have needed 60000ms/u, 'it says how long it would have needed');
  assert.match(paced.refusal ?? '', /is left in the block/u, 'and how much was left');
  assert.deepEqual(clock.sleeps, [], 'it did not sleep the block away');
});

test('a request larger than the whole window is refused at once, because waiting cannot make room', async () => {
  resetPlannerPacing();
  fakeClock();
  noteProviderResponse('groq', 'openai/gpt-oss-120b', {
    'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '5s',
  }, 3235);
  const paced = await paceBeforeCall('groq', 'openai/gpt-oss-120b', 10_680, {} as NodeJS.ProcessEnv);
  assert.ok(paced.refusal);
  assert.match(paced.refusal ?? '', /cannot fit a window of 8000 tokens/u);
});

test('a 429 that names its opening time is waited out and retried on the same provider', async () => {
  // The whole point: a 429 from the fallback used to exhaust the chain, so one rate-limited
  // minute turned every repair in the block into a refusal. It is a wait now.
  resetPlannerPacing();
  const clock = fakeClock();
  const { runModelPlanner, PlannerHttpError } = await import('./planner.js');
  const calls: string[] = [];
  const outcome = await runModelPlanner({
    objective: 'Repair the defect in fixture/src/add.mjs: add(2, 3) returns -1. The failing test is test/add.test.mjs.',
    workspaceId: 'window',
    env: { ...ENV, WORA_PLANNER_PROVIDER: 'google' } as NodeJS.ProcessEnv,
    deterministic: () => [],
    invoke: async (cfg) => {
      calls.push(cfg.provider);
      if (calls.length === 1) {
        throw new PlannerHttpError(429, 'quota exceeded; retry in 5s', false, {
          headers: { 'retry-after': '5' }, retryAfterMs: 5_000,
        });
      }
      return { text: PLAN, inputTokens: 2800, outputTokens: 300 };
    },
  });
  assert.deepEqual(calls, ['google', 'google'], 'the same provider was tried again, not the next one');
  assert.deepEqual(clock.sleeps, [5_000], 'and the wait was the opening time the provider named');
  assert.equal(outcome.source, 'model', 'the plan that came back after the wait is a model plan');
  assert.equal(outcome.fallbackReason, null);
});

test('a 429 with no opening time falls through instead of guessing a wait', async () => {
  resetPlannerPacing();
  const clock = fakeClock();
  const { runModelPlanner, PlannerHttpError } = await import('./planner.js');
  const calls: string[] = [];
  const outcome = await runModelPlanner({
    objective: 'Repair the defect in fixture/src/add.mjs.',
    workspaceId: 'window',
    env: { ...ENV, WORA_PLANNER_PROVIDER: 'google' } as NodeJS.ProcessEnv,
    deterministic: () => [],
    invoke: async (cfg) => { calls.push(cfg.provider); throw new PlannerHttpError(429, 'quota exceeded'); },
  });
  assert.deepEqual(calls, ['google', 'groq'], 'the chain moved on');
  assert.deepEqual(clock.sleeps, [], 'without sleeping a minute it had no evidence for');
  assert.equal(outcome.fallbackReason, 'provider_error');
});

test('durations are read the way providers write them', () => {
  assert.equal(parseDurationMs('12s'), 12_000);
  assert.equal(parseDurationMs('7.66s'), 7_660);
  assert.equal(parseDurationMs('1m2.5s'), 62_500);
  assert.equal(parseDurationMs('20ms'), 20);
  assert.equal(parseDurationMs('5'), 5_000, 'retry-after is in seconds when it is a bare number');
  assert.equal(parseDurationMs(null), null);
});
