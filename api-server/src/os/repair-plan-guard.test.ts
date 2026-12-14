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
