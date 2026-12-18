/**
 * A rate limit and an outage do not deserve the same patience.
 *
 * A 429 clears on a known boundary - a tokens-per-minute window resets on the minute - so waiting
 * across it is what makes the retry worth making: measured against a server that answers 429 until
 * 60 seconds, the fourth attempt at 70.7 s returned the model's plan.
 *
 * An outage does not clear on a boundary. The same schedule spent 150 s per provider before any
 * HTTP timeout, and a block asks two providers, so one item could cost minutes of a block's budget
 * for a failure a second attempt would not have fixed either.
 *
 * These tests hold both halves: the 429 path still takes the configured backoff, and every other
 * retryable failure takes the short default even when the configured backoff is large.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-retry-backoff-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['NODE_ENV'] = 'test';

const { runModelPlanner } = await import('./planner.js');

after(() => { rmSync(TMP, { recursive: true, force: true }); });

const PLAN = JSON.stringify({
  tasks: [{
    title: 'Summarize the notes', objective: 'Summarize the release notes.',
    specialization: 'research', tool: 'text.extract_summary',
    toolInput: { text: 'release notes' }, dependsOn: [], acceptance: ['a summary'],
  }],
  assumptions: [], risks: [],
});

type PlanTask = import('./orchestrator.js').PlanTask;
const deterministic = (): PlanTask[] => [{
  title: 'fallback', objective: 'fallback', specialization: 'research', tool: 'text.extract_summary',
  toolInput: { text: 'x' }, dependsOn: [], acceptance: ['a'], detail: 'fallback plan',
}];

/** A provider that refuses the first `failures` requests with `status`, then returns a plan. */
async function withProvider(status: number, failures: number, run: (baseUrl: string) => Promise<void>): Promise<void> {
  let hits = 0;
  const server: Server = createServer((req, res) => {
    req.on('data', () => { /* drain */ });
    req.on('end', () => {
      hits += 1;
      if (hits <= failures) {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `status ${status}` } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: PLAN } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try { await run(`http://127.0.0.1:${port}/v1`); }
  finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
}

function plannerInput(baseUrl: string) {
  return {
    objective: 'Summarize the release notes and list their open questions.',
    workspaceId: 'retry-backoff', track: undefined,
    env: {
      WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: baseUrl,
      WORA_PLANNER_MODEL: 'gpt-4o-mini', WORA_PLANNER_RETRY_ATTEMPTS: '3',
      WORA_PLANNER_RETRY_BACKOFF_MS: '200',
    } as NodeJS.ProcessEnv,
    deterministic,
  };
}

test('a 429 retries on the configured backoff and returns the plan the provider finally gives', async () => {
  process.env['WORA_PLANNER_RETRY_ATTEMPTS'] = '3';
  process.env['WORA_PLANNER_RETRY_BACKOFF_MS'] = '200';
  try {
    await withProvider(429, 2, async (baseUrl) => {
      const started = Date.now();
      const outcome = await runModelPlanner(plannerInput(baseUrl));
      const elapsed = Date.now() - started;
      assert.equal(outcome.source, 'model', `expected the model plan, got ${outcome.fallbackReason ?? outcome.source}`);
      assert.equal(outcome.modelPlanAccepted, true);
      /* Two waits: 200 ms then 400 ms. Slack for the request itself, not for a shorter schedule. */
      assert.ok(elapsed >= 550, `a 429 must wait the configured backoff; elapsed ${elapsed} ms`);
    });
  } finally {
    delete process.env['WORA_PLANNER_RETRY_ATTEMPTS'];
    delete process.env['WORA_PLANNER_RETRY_BACKOFF_MS'];
  }
});

test('a 503 keeps the short default even when the configured backoff is large', async () => {
  process.env['WORA_PLANNER_RETRY_ATTEMPTS'] = '3';
  process.env['WORA_PLANNER_RETRY_BACKOFF_MS'] = '2000';
  try {
    await withProvider(503, 2, async (baseUrl) => {
      const started = Date.now();
      const outcome = await runModelPlanner(plannerInput(baseUrl));
      const elapsed = Date.now() - started;
      assert.equal(outcome.source, 'model', `expected the model plan, got ${outcome.fallbackReason ?? outcome.source}`);
      /* Two waits of 500 ms and 1000 ms. The configured 2 s schedule would be 2 s then 4 s, so the
         ceiling below separates the two rules rather than measuring the machine. */
      assert.ok(elapsed < 3000, `a 503 must not take the rate-limit schedule; elapsed ${elapsed} ms`);
    });
  } finally {
    delete process.env['WORA_PLANNER_RETRY_ATTEMPTS'];
    delete process.env['WORA_PLANNER_RETRY_BACKOFF_MS'];
  }
});
