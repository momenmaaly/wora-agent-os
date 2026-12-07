/**
 * A repair may not write its own evidence.
 *
 * These tests hold the rule, not the wording: the test file, the acceptance
 * check and the harness are all refused, a source path is allowed, and a plan
 * that hides a test write next to a legitimate code.repair is still refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isProtectedPath, protectedWriteGap, protectedWriteViolations, writtenPaths } from './protected-writes.js';
import { repairPlanViolations } from './repair-plan-guard.js';

const REPAIR = 'Repair the defect in fixture/src/add.mjs: add(2, 3) returns -1.';

test('the test, the acceptance check and the harness are protected; source is not', () => {
  assert.equal(isProtectedPath('test/add.test.mjs'), true);
  assert.equal(isProtectedPath('a/test/add.test.mjs'), true, 'a diff path is the same file as its plain path');
  assert.equal(isProtectedPath('fixture/test/add.test.mjs'), true);
  assert.equal(isProtectedPath('src/add.test.mjs'), true, 'a test file outside a test directory is still a test');
  assert.equal(isProtectedPath('.github/workflows/wora-block.yml'), true);
  assert.equal(isProtectedPath('api-server/src/scripts/window-run.ts'), true, 'the harness that runs the mission is evidence too');
  assert.equal(isProtectedPath('src/add.mjs'), false);
  assert.equal(isProtectedPath('src/clamp.mjs'), false);
});

test('a code.repair patch that edits the test is caught by its diff paths', () => {
  const patch = ['--- a/src/add.mjs', '+++ b/src/add.mjs', '@@ -1,3 +1,3 @@', '-  return a - b;', '+  return a + b;', '--- a/test/add.test.mjs', '+++ b/test/add.test.mjs'].join('\n');
  const paths = writtenPaths('code.repair', { repoPath: 'fixture-add', patch, testPath: 'test/add.test.mjs' });
  assert.deepEqual(paths.sort(), ['src/add.mjs', 'test/add.test.mjs']);
  assert.equal(protectedWriteGap(REPAIR, 'code.repair', { repoPath: 'fixture-add', patch, testPath: 'test/add.test.mjs' }), 'protected_write:test/add.test.mjs');
});

test('a repair plan cannot hide a test write next to a legitimate repair', () => {
  const tasks = [
    { tool: 'code.repair', toolInput: { repoPath: 'fixture-add', patch: '--- a/src/add.mjs\n+++ b/src/add.mjs', testPath: 'test/add.test.mjs' } },
    { tool: 'cloud.write_file', toolInput: { path: 'test/add.test.mjs', content: 'console.log("WINDOW-DEFECT-add")' } },
  ];
  const violations = protectedWriteViolations(REPAIR, tasks);
  assert.equal(violations.length, 1);
  assert.equal(violations[0]!.index, 1);
  assert.match(violations[0]!.message, /may not write to the test/);
  // The planner refuses the whole plan, not only that task.
  const planViolations = repairPlanViolations(REPAIR, tasks);
  assert.equal(planViolations.length, 1);
  assert.equal(planViolations[0]!.index, 1);
});

test('a source-only repair passes, and a non-repair objective is left alone', () => {
  const clean = [{ tool: 'code.repair', toolInput: { repoPath: 'fixture-add', patch: '--- a/src/add.mjs\n+++ b/src/add.mjs', testPath: 'test/add.test.mjs' } }];
  assert.deepEqual(protectedWriteViolations(REPAIR, clean), []);
  const writing = [{ tool: 'cloud.write_file', toolInput: { path: 'test/app.test.mjs', content: 'x' } }];
  assert.deepEqual(protectedWriteViolations('Build a kanban app with a passing node:test suite', writing), [], 'writing tests is legitimate work outside a repair');
  assert.equal(protectedWriteViolations('Build a kanban app with a passing node:test suite', writing).length, 0);
});
