/**
 * The OpenAI-compatible transport, on the two things that cost a real reading.
 *
 * A patch prompt asks for a unified diff; the transport used to attach the planner's
 * JSON schema to every request, so a patch request was answered in the wrong shape.
 * And a 400 used to fire a second request without the format, which hid the provider's
 * complaint and spent a second call. Both are asserted here against a stubbed fetch.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { invokeOpenAiCompatible, invokeProvider, PlannerHttpError, type PlannerConfig } from './planner.js';

const cfg: PlannerConfig = {
  provider: 'openai-compatible', model: 'test-model', baseUrl: 'http://127.0.0.1:9/v1',
  apiKey: 'test-key', keyEnv: null, timeoutMs: 5_000, maxTokens: 512,
};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function stub(responses: Array<{ status: number; body?: unknown }>): { calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const next = responses[Math.min(calls.length - 1, responses.length - 1)]!;
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body ?? {},
      text: async () => JSON.stringify(next.body ?? {}),
    } as unknown as Response;
  }) as typeof fetch;
  return { calls };
}

const ok = { status: 200, body: { choices: [{ message: { content: '--- a/x\n+++ b/x\n' } }], usage: { prompt_tokens: 11, completion_tokens: 7 } } };

test('a text request carries no response_format at all', async () => {
  const { calls } = stub([ok]);
  const reply = await invokeOpenAiCompatible(cfg, 'system', 'give me a diff', AbortSignal.timeout(5_000), { responseMode: 'text' });
  assert.equal(calls.length, 1);
  assert.equal('response_format' in calls[0]!, false, 'a patch request must not carry the planner schema');
  assert.equal(reply.text, '--- a/x\n+++ b/x\n');
  assert.equal(reply.inputTokens, 11);
  assert.equal(reply.outputTokens, 7);
});

test('a json request carries the schema it was given, not the planner plan schema', async () => {
  const { calls } = stub([ok]);
  const schema = { type: 'object', properties: { answer: { type: 'string' } } };
  await invokeOpenAiCompatible(cfg, 'system', 'answer', AbortSignal.timeout(5_000), { schema });
  const format = calls[0]!['response_format'] as { json_schema?: { schema?: unknown } };
  assert.deepEqual(format.json_schema?.schema, schema);
});

test('a 400 is reported, and does not fire a second request', async () => {
  const { calls } = stub([{ status: 400, body: { error: 'response_format is not supported' } }]);
  await assert.rejects(
    () => invokeOpenAiCompatible(cfg, 'system', 'give me a diff', AbortSignal.timeout(5_000), { responseMode: 'text' }),
    (error: unknown) => error instanceof PlannerHttpError && error.status === 400,
  );
  assert.equal(calls.length, 1, 'one request, one answer: the old behaviour retried silently');
});

/* ─── Google: the mime type follows the caller, not the provider ─ */
const googleCfg: PlannerConfig = {
  provider: 'google', model: 'gemini-test', baseUrl: 'https://example.invalid/v1beta',
  apiKey: 'test-key', keyEnv: null, timeoutMs: 5_000, maxTokens: 3_000,
};

function stubGoogle(): { calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    // readJson reads the body as text and parses it, so the stub has to answer on text().
    const body = { candidates: [{ content: { parts: [{ text: '--- a/x\n+++ b/x\n' }] } }], usageMetadata: { promptTokenCount: 21, candidatesTokenCount: 9 } };
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as unknown as Response;
  }) as typeof fetch;
  return { calls };
}

test('a text-mode google request asks for no json mime type, and honours the caller token ceiling', async () => {
  const { calls } = stubGoogle();
  const reply = await invokeProvider(googleCfg, 'system', 'give me a diff', { responseMode: 'text', maxTokens: 8_000 });
  const generation = calls[0]!['generationConfig'] as Record<string, unknown>;
  assert.equal('responseMimeType' in generation, false, 'a text-mode caller must not be answered in JSON');
  assert.equal(generation['maxOutputTokens'], 8_000, 'the caller ceiling wins over the planner default');
  assert.equal(reply.text, '--- a/x\n+++ b/x\n');
  assert.equal(reply.inputTokens, 21);
});

test('a json-mode google request still asks for the json mime type', async () => {
  const { calls } = stubGoogle();
  await invokeProvider(googleCfg, 'system', 'plan', {});
  const generation = calls[0]!['generationConfig'] as Record<string, unknown>;
  assert.equal(generation['responseMimeType'], 'application/json');
  assert.equal(generation['maxOutputTokens'], 3_000, 'without an override the planner ceiling stays');
});
