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

test('a non-repair objective may write a new source file, and a non-source write is never refused', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  assert.deepEqual(repairPlanViolations('Create a small node module that formats dates.', [
    { tool: 'cloud.write_file', toolInput: { path: 'src/dates.mjs', content: 'export const f = () => 1;' } },
  ]), [], 'a build objective is not a repair');

  assert.deepEqual(repairPlanViolations(OBJECTIVE, [
    { tool: 'cloud.write_file', toolInput: { path: 'notes/report.md', content: 'what I changed' } },
  ]), [], 'a report is not a source fix');
});

test('a repair plan may write a new file outside the repo alongside the repair', async () => {
  const { repairPlanViolations } = await import('./repair-plan-guard.js');
  const violations = repairPlanViolations(OBJECTIVE, [
    { tool: 'code.repair', toolInput: { repoPath: 'fixture-add', defect: 'add subtracts', patch: 'p', testPath: 'test/add.test.mjs' } },
    { tool: 'cloud.write_file', toolInput: { path: 'notes/summary.md', content: 'summary' } },
  ]);
  assert.deepEqual(violations, []);
});
