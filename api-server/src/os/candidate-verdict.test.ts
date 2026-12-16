/**
 * A lane's verdict, and the cases that must not be read as a pass.
 *
 * The wave is only as good as this decision: a candidate that "passed" because the target
 * never failed in the first place, or because the suite never ran, would be a repair that
 * proves nothing and would be chosen over one that does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateVerdict } from './candidate-verdict.js';

const run = (code: number | null, failed: string[] = [], passed: string[] = [], note?: string) => ({ code, failed, passed, ...(note ? { note } : {}) });
const TARGET = 'adds two numbers';

test('a candidate that turns the target red to green with no regression is a pass', () => {
  const verdict = candidateVerdict({
    before: run(1, [TARGET], ['other test']),
    after: run(0, [], [TARGET, 'other test']),
    suite: run(0, [], ['other test', 'third test']),
    target: TARGET,
  });
  assert.equal(verdict.ok, true, verdict.reason);
  assert.equal(verdict.targetRedBefore, true);
  assert.equal(verdict.targetGreenAfter, true);
  assert.deepEqual(verdict.regressions, []);
  assert.match(verdict.reason, /red to green/u);
});

test('a target that never failed before the patch proves nothing', () => {
  const verdict = candidateVerdict({
    before: run(0, [], [TARGET]),
    after: run(0, [], [TARGET]),
    suite: run(0, [], [TARGET]),
    target: TARGET,
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.targetRedBefore, false);
  assert.match(verdict.reason, /did not fail before the patch/u);
});

test('a suite that never ran cannot rule out a regression', () => {
  const verdict = candidateVerdict({
    before: run(1, [TARGET], ['other']),
    after: run(0, [], [TARGET]),
    suite: run(null, [], [], 'timed out after 600 s'),
    target: TARGET,
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /suite did not run/u);
});

test('a test that passed before and fails after is named as a regression', () => {
  const verdict = candidateVerdict({
    before: run(1, [TARGET], ['other', 'third']),
    after: run(0, [], [TARGET]),
    suite: run(1, ['third'], ['other']),
    target: TARGET,
  });
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.regressions, ['third']);
  assert.match(verdict.reason, /passed before the patch and fail after/u);
});

test('the runner\'s own lines give the names a verdict compares', async () => {
  const { parseTapNames } = await import('./candidate-verdict.js');
  const tap = [
    'TAP version 13',
    'ok 1 - a thing that works',
    'not ok 2 - a thing that does not',
    '  ---',
    "  location: '/repo/src/os/x.test.ts:1:1'",
    '  ...',
    'ok 3 - another thing that works',
    '1..3',
  ].join('\n');
  assert.deepEqual(parseTapNames(tap), {
    failed: ['a thing that does not'],
    passed: ['a thing that works', 'another thing that works'],
  });
});
