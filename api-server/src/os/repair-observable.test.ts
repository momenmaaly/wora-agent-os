/**
 * A plan may assert only what it was handed as an observable.
 *
 * The rule exists because a plan that asserts a string it has never seen fails on a predicate
 * nobody could satisfy, and that is indistinguishable from failing on the work. It was written
 * with no escape hatch after a plan asserted the word "test-assertion", which the objective
 * contained as the failure class. Then the mission window crashed: its objective tells the
 * planner the fixture's own marker in a sentence, the model asserted it, and the guard refused
 * with a message claiming the objective did not contain the literal - which was false.
 *
 * The criterion now is not "is the literal in the objective". It is "is the literal the value
 * the caller handed over as observable". Prose cannot tell the two apart, a field can, and the
 * message says which of the three cases it is instead of asserting a fact it did not check.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env['WORA_OS_DB'] = ':memory:';
const TMP = path.join(os.tmpdir(), `wora-repair-observable-${process.pid}`);
process.env['WORA_WORKSPACE'] = TMP;
mkdirSync(TMP, { recursive: true });

const { inventedAcceptanceViolations } = await import('./repair-plan-guard.js');

const REPAIR = 'Repair the defect in fixture/src/add.mjs so add(2, 3) returns 5. A patch that edits the test file does not count as a fix.';
const task = (outputIncludes: string) => ([{
  tool: 'cloud.exec',
  toolInput: { command: 'node --test test/add.test.mjs', expect: { exitCode: 1, outputIncludes } },
}]);

test('the printed line the caller handed over is allowed, on an exact match', () => {
  const violations = inventedAcceptanceViolations(REPAIR, task('WINDOW-DEFECT-add'), { printedLine: 'WINDOW-DEFECT-add' });
  assert.deepEqual(violations, [], 'an observable the caller handed over is not a guess');
});

test('a different literal is refused, and the message names the observable it was given', () => {
  const [violation] = inventedAcceptanceViolations(REPAIR, task('add() failed'), { printedLine: 'WINDOW-DEFECT-add' });
  assert.ok(violation);
  assert.match(violation.message, /the observable handed to this plan is "WINDOW-DEFECT-add"/u);
  assert.doesNotMatch(violation.message, /nothing in the objective or in the observable/u, 'it must not claim the literal is absent when it was given a different one');
});

test('a literal that only appears in the objective prose is refused, and the message says so', () => {
  const objective = `${REPAIR} The failing test prints the line WINDOW-DEFECT-add before it fails.`;
  const [violation] = inventedAcceptanceViolations(objective, task('WINDOW-DEFECT-add'));
  assert.ok(violation, 'prose is not an observable');
  assert.match(violation.message, /appears in the objective only as prose/u);
});

test('a literal that appears nowhere says so, and that is the only case that does', () => {
  const [violation] = inventedAcceptanceViolations(REPAIR, task('test-assertion'));
  assert.ok(violation);
  assert.match(violation.message, /nothing in the objective or in the observable handed to this plan contains that literal/u);
});

test('an exit code is still a fact a plan may assert', () => {
  const violations = inventedAcceptanceViolations(REPAIR, [{
    tool: 'cloud.exec',
    toolInput: { command: 'node --test test/add.test.mjs', expect: { exitCode: 1 } },
  }]);
  assert.deepEqual(violations, []);
});

/* ─── The wiring: the field reaches the planner and the guard compares against it ─── */

let planBody: unknown = {};
let server: Server;

before(async () => {
  server = createServer((req, res) => {
    req.on('data', () => { /* drain */ });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(planBody) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
  process.env['WORA_PLANNER_BASE_URL'] = `${base}/v1`;
  process.env['WORA_PLANNER_MODEL'] = 'mock-planner';
  for (const key of ['WORA_PLANNER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY']) delete process.env[key];
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(TMP, { recursive: true, force: true });
});

const modelPlan = (outputIncludes: string) => ({
  tasks: [{
    title: 'Reproduce the add() defect',
    objective: 'Run the failing test and record the failure it produces.',
    specialization: 'software_engineer',
    tool: 'cloud.exec',
    toolInput: { command: 'node --test test/add.test.mjs', expect: { exitCode: 1, outputIncludes } },
    dependsOn: [], acceptance: ['the test fails before the patch'], detail: 'Expected failure.',
  }, {
    title: 'Repair add()',
    objective: 'Change the function to add instead of subtract.',
    specialization: 'software_engineer',
    tool: 'code.repair',
    toolInput: { repoPath: 'repo', defect: 'add() subtracts', patch: '--- a/src/add.mjs\n+++ b/src/add.mjs\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a + b;\n }\n', testPath: 'test/add.test.mjs' },
    dependsOn: [0], acceptance: ['the test passes after the patch'], detail: 'One-line fix.',
  }],
});

test('a model plan that asserts the handed observable becomes a mission', async () => {
  const { createPlannedMission } = await import('./orchestrator.js');
  planBody = modelPlan('WINDOW-DEFECT-add');
  const created = await createPlannedMission({
    workspaceId: 'observable-ok', objective: REPAIR, actor: 'test', requestedBy: 'test',
    observable: { printedLine: 'WINDOW-DEFECT-add' },
  });
  assert.ok(created.missionId, 'the plan the window needs must be able to become a mission');
});

test('the same model plan asserting something else is refused, naming the observable', async () => {
  const { createPlannedMission } = await import('./orchestrator.js');
  planBody = modelPlan('add() failed as expected');
  let refusal: (Error & { code?: string }) | null = null;
  try {
    await createPlannedMission({
      workspaceId: 'observable-mismatch', objective: REPAIR, actor: 'test', requestedBy: 'test',
      observable: { printedLine: 'WINDOW-DEFECT-add' },
    });
  } catch (error) {
    refusal = error as Error & { code?: string };
  }
  assert.ok(refusal, 'a literal the caller did not hand over is still refused');
  assert.equal(refusal.code, 'repair_plan_refused');
  assert.match(refusal.message, /the observable handed to this plan is "WINDOW-DEFECT-add"/u);
});
