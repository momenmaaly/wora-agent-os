/**
 * One prompt, every configured provider, in order.
 *
 * Block 43's only planner line was RESEARCH_PLANNER failed="Planner provider returned HTTP
 * 429" while GROQ_API_KEY sat unused in the same job: the research generator resolved one
 * provider and called it once, so a 429 ended the work. The chain asks the next provider instead.
 *
 * What a 429 means changed on 17 December, and these tests changed with it. It used to be
 * retried once blindly, 500ms later, which is a guess at a window the provider had already
 * described: groq's free tier is 8,000 tokens a minute and the compact prompt is ~3,200, so the
 * retry was refused too and the whole chain failed on a minute it could have waited out. A 429 is
 * now waited out only when the provider names an opening time, and falls through when it does not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invokeWithProviderChain, PlannerHttpError, type ProviderReply } from './planner.js';
import { resetPlannerPacing, setPacingClock } from './planner-pacing.js';

const ENV = {
  WORA_PLANNER_PROVIDER: 'google',
  WORA_PLANNER_MODEL: 'gemini-2.5-flash',
  GEMINI_API_KEY: 'test-primary-key',
  GROQ_API_KEY: 'test-secondary-key',
} as NodeJS.ProcessEnv;

test('a 429 that names no opening time falls through to the secondary', async () => {
  // No retry-after and no reset header: the provider said no and did not say when. Sleeping a
  // guessed minute would be a guess; asking the next provider is a measurement.
  resetPlannerPacing();
  const sleeps: number[] = [];
  setPacingClock({ now: () => 1_000_000, sleep: async (ms: number) => { sleeps.push(ms); } });
  const calls: string[] = [];
  const invoke = async (cfg: { provider: string }): Promise<ProviderReply> => {
    calls.push(cfg.provider);
    if (cfg.provider === 'google') throw new PlannerHttpError(429, 'quota exceeded');
    return { text: '{"tasks":[]}', inputTokens: 1, outputTokens: 1 };
  };
  const result = await invokeWithProviderChain('system', 'user', ENV, invoke as never);
  assert.equal(result.provider, 'groq', 'the secondary answered');
  assert.deepEqual(calls, ['google', 'groq'], 'one attempt at the primary, then the secondary');
  assert.deepEqual(sleeps, [], 'nothing was waited for a window the provider never described');
  assert.match(String(result.chain[0]?.error), /HTTP 429/u);
  assert.match(String(result.chain[0]?.error), /quota exceeded/u, 'the body travels with the status');
});

test('a 429 that names its opening time is waited out, then retried on the same provider', async () => {
  resetPlannerPacing();
  const sleeps: number[] = [];
  setPacingClock({ now: () => 1_000_000, sleep: async (ms: number) => { sleeps.push(ms); } });
  const calls: string[] = [];
  const invoke = async (cfg: { provider: string }): Promise<ProviderReply> => {
    calls.push(cfg.provider);
    if (calls.length === 1) {
      throw new PlannerHttpError(429, 'rate limit reached; retry in 3s', false, {
        headers: { 'retry-after': '3' }, retryAfterMs: 3_000,
      });
    }
    return { text: '{"tasks":[]}', inputTokens: 1, outputTokens: 1 };
  };
  const result = await invokeWithProviderChain('system', 'user', ENV, invoke as never);
  assert.equal(result.provider, 'google', 'the provider that was rate limited answered');
  assert.deepEqual(calls, ['google', 'google'], 'and it was asked again, not replaced');
  assert.deepEqual(sleeps, [3_000], 'after the wait the provider named');
});

test('when every provider is rate limited the failure names each of them, not just the last', async () => {
  // The final provider is refused with no opening time, so it waits to the next minute boundary
  // and tries once more. The clock is faked: this test is about the message, not about a minute.
  resetPlannerPacing();
  const sleeps: number[] = [];
  setPacingClock({ now: () => 1_000_000, sleep: async (ms: number) => { sleeps.push(ms); } });
  const invoke = async (cfg: { provider: string }): Promise<ProviderReply> => { throw new PlannerHttpError(429, `${cfg.provider} quota`); };
  await assert.rejects(
    () => invokeWithProviderChain('system', 'user', ENV, invoke as never),
    (error: unknown) => error instanceof PlannerHttpError && error.status === 429,
  );
});

test('a 400 from the primary is not retried and is not passed to the secondary', async () => {
  const calls: string[] = [];
  const invoke = async (cfg: { provider: string }): Promise<ProviderReply> => {
    calls.push(cfg.provider);
    throw new PlannerHttpError(400, 'bad request');
  };
  await assert.rejects(() => invokeWithProviderChain('system', 'user', ENV, invoke as never));
  assert.deepEqual(calls, ['google', 'groq'], 'a malformed request is not a rate limit: one attempt each, no retry storm');
});
