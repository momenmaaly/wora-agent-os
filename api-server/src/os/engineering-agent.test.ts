import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-engineering-agent-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
const WS = 'engineering-agent-test';
const repo = path.join(process.env['WORA_WORKSPACE']!, WS, 'repo');
mkdirSync(path.join(repo, 'src'), { recursive: true });
mkdirSync(path.join(repo, 'test'), { recursive: true });
writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'agent-repo', scripts: { test: 'node --test', build: 'tsc' }, dependencies: { zod: '^4.0.0' } }));
writeFileSync(path.join(repo, 'src/app.ts'), 'export const answer = 41;\n// TODO: add a measurable benchmark\n');
writeFileSync(path.join(repo, 'test/app.test.ts'), '// test placeholder\n');
writeFileSync(path.join(repo, 'README.md'), '# Agent repo\n');

let server: Server;
let base = '';
let reply = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: reply } }], usage: { prompt_tokens: 50, completion_tokens: 25 } }));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/v1`;
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
  rmSync(TMP, { recursive: true, force: true });
});

test('repository inspection discovers source, tests, manifests and TODO evidence', async () => {
  const { inspectRepository } = await import('./engineering-agent.js');
  const inspection = await inspectRepository({ workspaceId: WS, repoPath: 'repo' });
  assert.equal(inspection.files >= 4, true);
  assert.equal(inspection.sourceFiles >= 2, true);
  assert.equal(inspection.testFiles >= 1, true);
  assert.equal(inspection.docFiles >= 1, true);
  assert.equal(inspection.manifests[0]?.name, 'agent-repo');
  assert.ok(inspection.testCommands.includes('npm run test'));
  assert.ok(inspection.todos.some((todo) => /measurable benchmark/u.test(todo.text)));
  assert.ok(inspection.limitations.length > 0);
});

test('engineering planner accepts a model plan with measurable criteria', async () => {
  reply = JSON.stringify({
    problem: 'The answer is hard-coded and has no measured target.',
    evidence: ['src/app.ts contains the constant 41.', 'A TODO asks for a measurable benchmark.'],
    alternatives: [{ name: 'Add a benchmark', pros: 'Measures the target', cons: 'Requires a fixture' }],
    chosenDesign: 'Add a benchmark script and a targeted test, then change the value in isolation.',
    affectedComponents: ['src/app.ts', 'test/app.test.ts'],
    successCriteria: ['The benchmark reports the answer metric.'],
    regressionTests: ['npm run test'],
    patchPlan: ['Add the failing test.', 'Change the implementation.', 'Run the test and benchmark.'],
    expectedMetric: { name: 'answer', direction: 'increase', minDelta: 1 },
    risks: ['The metric may not represent user value.'],
    researchNeeded: ['Check whether the answer is used by callers.'],
  });
  const { inspectRepository, planEngineering } = await import('./engineering-agent.js');
  const inspection = await inspectRepository({ workspaceId: WS, repoPath: 'repo' });
  const plan = await planEngineering({
    workspaceId: WS, repoPath: 'repo', objective: 'Make the answer measurable', inspection,
    env: { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: base, WORA_PLANNER_MODEL: 'mock', WORA_PLANNER_TIMEOUT_MS: '5000' },
  });
  assert.equal(plan.source, 'model', JSON.stringify(plan));
  assert.equal(plan.expectedMetric?.name, 'answer');
  assert.deepEqual(plan.affectedComponents, ['src/app.ts', 'test/app.test.ts']);
  assert.ok(plan.usage?.inputTokens);
});

test('engineering planner labels an inspection-only fallback when no model exists', async () => {
  const { planEngineering } = await import('./engineering-agent.js');
  const plan = await planEngineering({ workspaceId: WS, repoPath: 'repo', objective: 'Improve the repo', env: {} });
  assert.equal(plan.source, 'deterministic');
  assert.equal(plan.fallbackReason, 'provider_not_configured');
  assert.equal(plan.expectedMetric, null);
  assert.match(plan.chosenDesign, /No design was accepted/u);
});
