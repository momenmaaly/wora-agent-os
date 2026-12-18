/**
 * The planner's record must not name a cause it does not have.
 *
 * `runModelPlanner` wraps the provider call, the usage ledger, JSON extraction and plan validation
 * in one try, and its catch recorded every error as `provider_error`. On 18 December a stale store
 * threw inside `validateModelPlan` (which asks the store whether an agent can run the tool), the
 * plan the provider had already returned was discarded, and the record said the provider failed.
 * That was read as a quota problem and a key rotation was ordered for it.
 *
 * The rule now: an error raised by the provider call is the provider's; an error raised after the
 * provider answered is ours, is recorded as `planner_failed`, and carries the error's own name and
 * message so a reader can tell a store failure from a validation bug from a bug of ours.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-planner-error-class-'));
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['NODE_ENV'] = 'test';
const { runModelPlanner } = await import('./planner.js');
const { resetOsDbForTests } = await import('./db.js');
type PlanTask = import('./orchestrator.js').PlanTask;

after(() => { rmSync(TMP, { recursive: true, force: true }); });

const PLAN = JSON.stringify({
  tasks: [{
    title: 'Summarize the notes', objective: 'Summarize the release notes.',
    specialization: 'research', tool: 'text.extract_summary',
    toolInput: { text: 'release notes' }, dependsOn: [], acceptance: ['a summary'],
  }],
  assumptions: [], risks: [],
});

const deterministic = (): PlanTask[] => [{
  title: 'fallback', objective: 'fallback', specialization: 'research', tool: 'text.extract_summary',
  toolInput: { text: 'x' }, dependsOn: [], acceptance: ['a'], detail: 'fallback plan',
}];

async function withPlanServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server: Server = createServer((req, res) => {
    req.on('data', () => { /* drain */ });
    req.on('end', () => {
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

test('a failure after the provider answered is recorded as the planner failing, with its own error', async () => {
  /* A directory where the store file should be: SQLite cannot open it, so the first getOsDb() inside
     the planning path throws. That is a deterministic stand-in for "something in our own path broke".
     Set inside the test, never at module load: a test that poisons WORA_OS_DB for the process breaks
     every other file that shares it. */
  const broken = path.join(TMP, 'not-a-database');
  mkdirSync(broken, { recursive: true });
  process.env['WORA_OS_DB'] = broken;
  resetOsDbForTests();
  await withPlanServer(async (baseUrl) => {
    const outcome = await runModelPlanner({
      objective: 'Summarize the release notes and list their open questions.',
      workspaceId: 'planner-error-class', track: undefined,
      env: {
        WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: baseUrl,
        WORA_PLANNER_MODEL: 'gpt-4o-mini', WORA_PLANNER_RETRY_ATTEMPTS: '1',
      } as NodeJS.ProcessEnv,
      deterministic,
    });
    assert.equal(outcome.fallbackReason, 'planner_failed',
      'the provider answered; the failure was ours and the record must say so');
    assert.notEqual(outcome.fallbackReason, 'provider_error', 'the provider did not fail');
    assert.equal(outcome.validationErrors.length, 1, 'the reason carries one error, not a bare label');
    /* Enough of the original error that a reader can tell what broke: the error's own name and the
       message the store gave, not a generic "something failed". */
    assert.match(outcome.validationErrors[0]!, /: /u, `expected "Name: message", got ${outcome.validationErrors[0]}`);
    assert.ok((outcome.validationErrors[0] ?? '').length > 20, 'the message is carried, not truncated to a label');
  });
  delete process.env['WORA_OS_DB'];
  resetOsDbForTests();
});

test('a provider that cannot be reached is still a provider failure', async () => {
  /* Port 9 refuses every connection: the error comes from the provider call itself, so it stays
     provider_error and keeps its place in the chain. A real store is in place for this one, because
     validation reads it. */
  process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
  resetOsDbForTests();
  const outcome = await runModelPlanner({
    objective: 'Summarize the release notes and list their open questions.',
    workspaceId: 'planner-error-class', track: undefined,
    env: {
      WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: 'http://127.0.0.1:9/v1',
      WORA_PLANNER_MODEL: 'gpt-4o-mini', WORA_PLANNER_RETRY_ATTEMPTS: '1',
    } as NodeJS.ProcessEnv,
    deterministic,
  });
  assert.equal(outcome.fallbackReason, 'provider_error', 'a refused connection is the provider failing');
  /* The provider fallback carries the chain as its errors, naming the provider and its error. */
  assert.ok(outcome.validationErrors.length >= 1, 'the record names the provider that was tried');
  assert.match(outcome.validationErrors[0]!, /openai-compatible/u, `expected the provider named, got ${outcome.validationErrors[0]}`);
});
