/**
 * A refusal on the model route says what the model did.
 *
 * Block 52 routed six repair items to the model and refused all of them. Two refusals named the
 * check that caught the model's plan - an invented source path, an invented output literal - and
 * four said only "nothing in this plan can change source: it plans text.extract_summary". That
 * sentence is true of the deterministic plan the code fell back to, and it says nothing about why
 * the fallback happened, so the block could not tell a model that answered badly from one that was
 * never reached. The route line already says the model was chosen; the refusal has to say what
 * came back.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-refusal-provenance-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { createPlannedMission } = await import('./orchestrator.js');

const WS = 'wora-refusal-provenance-test';
const REPAIR = 'Make one failing check pass in the repository copy at repo/wora-agent-os, and change no test file. '
  + 'The check fails in src/os/example.test.ts (failure class test-assertion, reference abc12345). '
  + 'Acceptance: that test unchanged and green, and the rest of the suite still green. '
  + 'A patch that edits the test file does not count as a fix.';

let status = 500;
let server: Server;
let baseUrl = '';

before(async () => {
  server = createServer((req, res) => {
    req.on('data', () => { /* drain */ });
    req.on('end', () => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'upstream unavailable' } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
  process.env['WORA_PLANNER_BASE_URL'] = `${baseUrl}/v1`;
  process.env['WORA_PLANNER_MODEL'] = 'mock-planner';
  for (const key of ['WORA_PLANNER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY']) delete process.env[key];
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(TEST_WORKSPACE, { recursive: true, force: true });
});

test('a repair refused after the model failed names the failure, not just the fallback plan', async () => {
  status = 500;
  let refusal: (Error & { code?: string }) | null = null;
  try {
    await createPlannedMission({ workspaceId: WS, objective: REPAIR, actor: 'test', requestedBy: 'test' });
  } catch (error) {
    refusal = error as Error & { code?: string };
  }
  assert.ok(refusal, 'the plan must be refused rather than run');
  assert.equal(refusal.code, 'repair_plan_refused');
  assert.match(refusal.message, /the model plan was not used: provider_error/u, `the refusal must name the fallback: ${refusal.message}`);
  assert.match(refusal.message, /HTTP 500/u, 'and the provider error it fell back from');
});

test('the cause is in the first clause, inside the 160 characters the block log keeps', async () => {
  // Block 53 recorded the note at the end of the refusal, and the drain slices a tick's reason
  // to 160 characters - so "the model plan was not used" appeared zero times in the whole log.
  // A cause past the truncation point is the same defect as no cause at all.
  status = 500;
  let refusal: (Error & { code?: string }) | null = null;
  try {
    await createPlannedMission({ workspaceId: WS, objective: REPAIR, actor: 'test', requestedBy: 'test' });
  } catch (error) {
    refusal = error as Error & { code?: string };
  }
  assert.ok(refusal);
  assert.ok(refusal.message.startsWith('the model plan was not used: provider_error'), `the cause must lead: ${refusal.message.slice(0, 200)}`);
  assert.ok(refusal.message.slice(0, 160).includes('provider_error'), 'and it must survive the slice the block log applies');
});
