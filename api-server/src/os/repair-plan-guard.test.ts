/**
 * A repair objective cannot be planned as a hand-written patch.
 *
 * Tonight's real model plan reproduced the defect, then wrote its fix with
 * cloud.write_file, ran the test, and failed. A file write is not a patch: it
 * leaves no diff artifact, so convergence can never see what changed or prove
 * the change fixed the defect. The planner refuses that plan before it runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const OBJECTIVE = 'Repair the defect in fixture-add/src/add.mjs: add(2, 3) returns -1. The failing test is test/add.test.mjs.';

test('a repair planned with a source write and no code.repair is refused, and the message says what to do', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [
    { tool: 'cloud.exec', toolInput: { command: 'node --test test/add.test.mjs' } },
    { tool: 'cloud.write_file', toolInput: { path: 'fixture-add/src/add.mjs', content: 'export function add(a, b) { return a + b; }' } },
  ]);
  assert.equal(violations.length, 1);
  assert.equal(violations[0]?.index, 1);
  assert.match(violations[0]?.message ?? '', /code\.repair/u);
  assert.match(violations[0]?.message ?? '', /unified diff/u);
});

test('the same plan is accepted once the fix is a code.repair', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [
    { tool: 'cloud.exec', toolInput: { command: 'node --test test/add.test.mjs' } },
    { tool: 'code.repair', toolInput: { repoPath: 'fixture-add', defect: 'add subtracts', patch: '--- a/x\n+++ b/x', testPath: 'test/add.test.mjs' } },
  ]);
  assert.deepEqual(violations, []);
});

test('a non-repair objective may write a new source file', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  assert.deepEqual(repairPlanViolations('Create a small node module that formats dates.', [
    { tool: 'cloud.write_file', toolInput: { path: 'src/dates.mjs', content: 'export const f = () => 1;' } },
  ]), [], 'a build objective is not a repair');
});

test('a repair planned as a report is refused, because nothing in it can change source', async () => {
  // This used to be accepted: the old rule only looked at source writes, so a repair that
  // wrote a report passed. It cannot repair anything either, and the positive requirement
  // refuses it for that reason rather than for the file it chose.
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [
    { tool: 'cloud.write_file', toolInput: { path: 'notes/report.md', content: 'what I changed' } },
  ]);
  assert.equal(violations.length, 1);
  assert.match(violations[0]?.message ?? '', /nothing in this plan can change source/u);
});

test('a repair plan may write a new file outside the repo alongside the repair', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [
    { tool: 'code.repair', toolInput: { repoPath: 'fixture-add', defect: 'add subtracts', patch: 'p', testPath: 'test/add.test.mjs' } },
    { tool: 'cloud.write_file', toolInput: { path: 'notes/summary.md', content: 'summary' } },
  ]);
  assert.deepEqual(violations, []);
});

test('a repair objective planned as something that cannot change source is refused, and the tool it chose is named', async () => {
  // This is the shape block 30 ran: a repair objective, and a one-task plan that creates
  // an agent. Nothing in it could ever repair anything, and every gate let it through.
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [
    { tool: 'agents.create', toolInput: { name: 'Generalist Agent', specialization: 'generalist' } },
  ]);
  assert.equal(violations.length, 1);
  assert.match(violations[0]?.message ?? '', /nothing in this plan can change source/u);
  assert.match(violations[0]?.message ?? '', /it plans agents\.create/u);
  assert.match(violations[0]?.message ?? '', /at least one task whose tool can modify a file/u);
  assert.match(violations[0]?.message ?? '', /code\.repair/u);
});

test('a repair objective with no executable tool at all is refused the same way', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [{ tool: null }]);
  assert.equal(violations.length, 1);
  assert.match(violations[0]?.message ?? '', /it plans \(no tool\)/u);
});

test('a non-repair objective is untouched by the positive requirement', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  assert.deepEqual(repairPlanViolations('Create a persistent agent that answers support questions.', [
    { tool: 'agents.create', toolInput: { name: 'Support Agent' } },
  ]), [], 'creating an agent is the right plan for a non-repair objective');
});

/**
 * A repair plan may not assert output it has never seen.
 *
 * On 16 December three repair plans put a cloud.exec first with
 * expect.outputIncludes "test-assertion" - a literal the model invented about a test run it
 * had not made. The command ran, printed real output, and the task failed on the invented
 * predicate, so code.repair behind it never ran and the failure looked like the work.
 */
test('an acceptance that asserts a literal in output the plan has not seen is refused, naming the task', async () => {
  const { inventedAcceptanceViolations } = await import('./repair-plan-guard.js');
  const tasks = [
    { tool: 'cloud.exec', toolInput: { command: 'npx tsx --test src/os/x.test.ts', expect: { exitCode: 1, outputIncludes: 'test-assertion' } } },
    { tool: 'code.repair', toolInput: { repoPath: 'repo', patch: '--- a/x\n+++ b/x\n', testPath: 'src/os/x.test.ts', sourcePath: 'src/os/x.ts' } },
  ];
  const violations = inventedAcceptanceViolations('repair the failing test', tasks);
  assert.equal(violations.length, 1, JSON.stringify(violations));
  assert.equal(violations[0]?.index, 0);
  assert.match(violations[0]!.message, /asserts output the plan has not seen/u);
  assert.match(violations[0]!.message, /test-assertion/u);
});

test('an acceptance that asserts only an exit code is allowed', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const tasks = [
    { tool: 'cloud.exec', toolInput: { command: 'npx tsx --test src/os/x.test.ts', expect: { exitCode: 1 } } },
    { tool: 'code.repair', toolInput: { repoPath: 'repo', patch: '--- a/x\n+++ b/x\n', testPath: 'src/os/x.test.ts', sourcePath: 'src/os/x.ts' } },
  ];
  assert.deepEqual(repairPlanViolations('repair the failing test', tasks), []);
});

test('there is no escape hatch: a literal in the objective is still a guess about output', async () => {
  const { inventedAcceptanceViolations } = await import('./repair-plan-guard.js');
  const tasks = [
    { tool: 'cloud.exec', toolInput: { command: 'node --test test/math.test.mjs', expect: { exitCode: 1, outputIncludes: 'EXPECTED-FAILURE-MATH' } } },
    { tool: 'code.repair', toolInput: { repoPath: 'repo', patch: '--- a/x\n+++ b/x\n', testPath: 'test/math.test.mjs', sourcePath: 'src/math.mjs' } },
  ];
  // On 16 December the literal "test-assertion" appeared in the objective because it is the
  // finding's kind, and a plan asserting it passed the guard and then failed on output that
  // never contained it. Appearing in the objective is not evidence about a command's output.
  assert.equal(inventedAcceptanceViolations('repair the add() defect; the failing run printed EXPECTED-FAILURE-MATH', tasks).length, 1);
  assert.equal(inventedAcceptanceViolations('repair the add() defect', tasks).length, 1);
});
