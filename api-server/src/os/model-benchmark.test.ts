import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const SECRET = 'benchmark-secret-never-returned';
let server: Server;
let base = '';
let failingBase = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.url?.endsWith('/fail/chat/completions')) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('provider failure');
      return;
    }
    if (req.url?.endsWith('/chat/completions')) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const prompt = String((JSON.parse(body) as { messages?: Array<{ content?: string }> }).messages?.[1]?.content ?? '');
        const content = prompt.includes('Available tools')
          ? '{"tool":"or.solve_lp","arguments":{}}'
          : prompt.includes('READY')
            ? 'READY'
            : prompt.includes('Invoice total')
              ? '{"total":125.5,"currency":"USD","due":"2026-12-01"}'
              : '{"answer":42}';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
      });
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/v1`;
  failingBase = `http://127.0.0.1:${address.port}/fail`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('a configured local model is benchmarked on four real tasks and persisted without secrets', async () => {
  const { runModelBenchmark, listModelBenchmarks } = await import('./model-benchmark.js');
  const env = { ...process.env, WORA_LOCAL_MODEL_BASE_URL: base, WORA_LOCAL_MODEL_API_KEY: SECRET };
  const run = await runModelBenchmark({ workspaceId: 'wora-benchmark', provider: 'local-openai', model: 'fixture-7b', env });
  assert.equal(run.status, 'completed');
  assert.equal(run.reachable, true);
  assert.equal(run.score, 1);
  assert.equal(run.metrics.taskPassRate, 1);
  assert.equal(run.metrics.jsonValidity, 1);
  assert.equal(run.metrics.toolCallValidity, 1);
  assert.equal(run.tasks.length, 4);
  assert.ok(run.tasks.every((task) => task.passed && task.error === null));
  assert.ok(run.digest.length === 64);
  assert.equal(JSON.stringify(run).includes(SECRET), false);
  const listed = listModelBenchmarks('wora-benchmark');
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.id, run.id);
  assert.equal(JSON.stringify(listed).includes(SECRET), false);
  const second = await runModelBenchmark({ workspaceId: 'wora-benchmark', provider: 'local-openai', model: 'fixture-7b', env });
  assert.equal(second.digest, run.digest, 'the same deterministic outputs produce the same digest');
});

test('a failing local endpoint is recorded as failed without inventing a score', async () => {
  const { runModelBenchmark } = await import('./model-benchmark.js');
  const env = { ...process.env, WORA_LOCAL_MODEL_BASE_URL: failingBase };
  const run = await runModelBenchmark({ workspaceId: 'wora-benchmark-fail', provider: 'local-openai', model: 'fixture-7b', env });
  assert.equal(run.status, 'failed');
  assert.equal(run.reachable, false);
  assert.equal(run.score, 0);
  assert.ok(run.tasks.every((task) => task.error?.includes('HTTP 500')));
});

test('no local endpoint means no request and an honest failed run', async () => {
  const { runModelBenchmark } = await import('./model-benchmark.js');
  let called = false;
  const run = await runModelBenchmark({
    workspaceId: 'wora-benchmark-none', provider: 'local-openai', model: 'fixture-7b', env: {},
    fetchImpl: (async () => { called = true; throw new Error('must not be called'); }) as typeof fetch,
  });
  assert.equal(called, false);
  assert.equal(run.status, 'failed');
  assert.equal(run.reachable, false);
  assert.ok(run.limitations.some((line) => line.includes('not configured')));
});
