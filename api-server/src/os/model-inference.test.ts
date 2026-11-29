import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

let server: Server;
let base = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'deterministic local test response' } }], usage: { prompt_tokens: 7, completion_tokens: 5 } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/v1`;
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
});

test('local OpenAI-compatible inference performs a real completion and records a digest', async () => {
  const { testLocalModelInference } = await import('./model-registry.js');
  const result = await testLocalModelInference({
    provider: 'local-openai', model: 'test-local-model', prompt: 'Reply with a short test response.',
    env: { ...process.env, WORA_LOCAL_MODEL_BASE_URL: base },
  });
  assert.equal(result.configured, true);
  assert.equal(result.reachable, true);
  assert.equal(result.responseExcerpt, 'deterministic local test response');
  assert.match(String(result.responseDigest), /^[a-f0-9]{64}$/u);
  assert.equal(result.usage?.inputTokens, 7);
  assert.equal(result.usage?.outputTokens, 5);
});

test('unconfigured local inference reports the missing endpoint without a request', async () => {
  const { testLocalModelInference } = await import('./model-registry.js');
  const result = await testLocalModelInference({
    provider: 'local-openai', model: 'test-local-model', prompt: 'Reply.',
    env: { ...process.env, WORA_LOCAL_MODEL_BASE_URL: '' },
  });
  assert.equal(result.configured, false);
  assert.equal(result.reachable, false);
  assert.match(String(result.error), /not configured|no request/u);
});
