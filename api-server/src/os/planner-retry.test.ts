/**
 * Planner retry behaviour for transient provider overload.
 *
 * A 503 from the provider must not become a deterministic plan on the first
 * attempt: it is retried a bounded number of times, and when every attempt
 * fails the outcome is still recorded as a provider error.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-planner-retry-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';

const { runModelPlanner } = await import('./planner.js');

const WS = 'wora-planner-retry-test';
let server: Server;
let baseUrl = '';
let requests = 0;
let mode: 'fail-then-succeed' | 'always-fail' = 'fail-then-succeed';

const PLAN = {
  tasks: [{
    title: 'Summarize the objective',
    objective: 'Summarize the objective',
    specialization: 'generalist',
    tool: 'text.extract_summary',
    toolInput: { text: 'hello' },
    dependsOn: [],
    acceptance: ['A summary is produced'],
    detail: 'retry test plan',
  }],
};

before(async () => {
  server = createServer((req, res) => {
    requests += 1;
    req.resume();
    if (mode === 'always-fail' || requests < 3) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand.' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(PLAN) }] } }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 },
    }));
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', () => { resolve(); }); });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address && typeof address === 'object' ? address.port : 0}`;
});

after(() => { server?.close(); rmSync(TMP, { recursive: true, force: true }); });

function plannerEnv(): NodeJS.ProcessEnv {
  return {
    WORA_PLANNER_PROVIDER: 'google',
    WORA_PLANNER_BASE_URL: baseUrl,
    GEMINI_API_KEY: 'test-key',
    WORA_PLANNER_RETRY_ATTEMPTS: '3',
    WORA_PLANNER_RETRY_BACKOFF_MS: '1',
  };
}

const deterministic = () => [{
  title: 'Deterministic fallback', objective: 'fallback', specialization: 'generalist',
  tool: 'text.extract_summary', toolInput: {}, dependsOn: [], acceptance: ['fallback'], detail: 'fallback',
}];

test('a transient 503 is retried and the model plan is still used', async () => {
  mode = 'fail-then-succeed';
  requests = 0;
  const outcome = await runModelPlanner({ objective: 'Summarize a short note', workspaceId: WS, deterministic, env: plannerEnv() });
  assert.equal(requests, 3, 'two rejected attempts then one accepted');
  assert.equal(outcome.source, 'model');
  assert.equal(outcome.fallbackReason, null);
});

test('a provider that stays unavailable still falls back and records the reason', async () => {
  mode = 'always-fail';
  requests = 0;
  const outcome = await runModelPlanner({ objective: 'Summarize a short note', workspaceId: WS, deterministic, env: plannerEnv() });
  assert.equal(requests, 3, 'the retry is bounded, not unbounded');
  assert.equal(outcome.source, 'deterministic');
  assert.equal(outcome.fallbackReason, 'provider_error');
  assert.match(String(outcome.validationErrors[0] ?? ''), /HTTP 503/u);
});
