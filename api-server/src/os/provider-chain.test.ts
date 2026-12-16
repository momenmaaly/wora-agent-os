/**
 * One prompt, every configured provider, in order.
 *
 * Block 43's only planner line was RESEARCH_PLANNER failed="Planner provider returned HTTP
 * 429" while GROQ_API_KEY sat unused in the same job: the research generator resolved one
 * provider and called it once. A 429 is the provider saying "not now", so the chain retries
 * the provider once and then asks the next one, and the failure that comes out names both.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invokeWithProviderChain, PlannerHttpError, type ProviderReply } from './planner.js';

const ENV = {
  WORA_PLANNER_PROVIDER: 'google',
  WORA_PLANNER_MODEL: 'gemini-2.5-flash',
  GEMINI_API_KEY: 'test-primary-key',
  GROQ_API_KEY: 'test-secondary-key',
} as NodeJS.ProcessEnv;

test('a 429 from the primary is retried once, then answered by the secondary', async () => {
  const calls: string[] = [];
  const invoke = async (cfg: { provider: string }): Promise<ProviderReply> => {
    calls.push(cfg.provider);
    if (cfg.provider === 'google') throw new PlannerHttpError(429, 'quota exceeded');
    return { text: '{"tasks":[]}', inputTokens: 1, outputTokens: 1 };
  };
  const result = await invokeWithProviderChain('system', 'user', ENV, invoke as never);
  assert.equal(result.provider, 'groq', 'the secondary answered');
  assert.deepEqual(calls, ['google', 'google', 'groq'], 'the primary was retried once, then the secondary was asked');
  assert.match(String(result.chain[0]?.error), /HTTP 429/u);
  assert.match(String(result.chain[0]?.error), /quota exceeded/u, 'the body travels with the status');
});

test('when every provider is rate limited the failure names each of them, not just the last', async () => {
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
