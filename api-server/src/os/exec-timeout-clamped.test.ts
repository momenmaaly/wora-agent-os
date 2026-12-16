/**
 * A declared limit is applied, not asserted.
 *
 * Three times now a limit existed, a caller exceeded it, and the system failed the work
 * instead of applying the limit it already had: a session default that was not the one in use,
 * a plan that asked for longer than 120000 ms and died as "Invalid input for cloud.exec:
 * timeoutMs: Too big" with the code.repair behind it never run. These hold the rule at the
 * point of use - the number this returns is the one handed to the runtime.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOUD_EXEC_MAX_TIMEOUT_MS, CLOUD_EXEC_MIN_TIMEOUT_MS, CLOUD_EXEC_DEFAULT_TIMEOUT_MS } from '../runtime/providers.js';
import { execTimeout } from '../runtime/tools.js';

test('a timeout above the declared maximum is clamped to it, not refused', () => {
  const outcome = execTimeout(CLOUD_EXEC_MAX_TIMEOUT_MS * 3);
  assert.equal(outcome.usedMs, CLOUD_EXEC_MAX_TIMEOUT_MS);
  assert.equal(outcome.clamped, true);
  assert.equal(outcome.requestedMs, CLOUD_EXEC_MAX_TIMEOUT_MS * 3, 'the request is reported, not forgotten');
});

test('a timeout below the declared minimum is raised to it', () => {
  const outcome = execTimeout(1);
  assert.equal(outcome.usedMs, CLOUD_EXEC_MIN_TIMEOUT_MS);
  assert.equal(outcome.clamped, true);
});

test('no timeout means the declared default, and nothing is called clamped', () => {
  const outcome = execTimeout(undefined);
  assert.equal(outcome.usedMs, CLOUD_EXEC_DEFAULT_TIMEOUT_MS);
  assert.equal(outcome.clamped, false);
  assert.equal(outcome.requestedMs, null);
});

test('a request inside the limits is used as asked', () => {
  const outcome = execTimeout(CLOUD_EXEC_MAX_TIMEOUT_MS - 1);
  assert.equal(outcome.usedMs, CLOUD_EXEC_MAX_TIMEOUT_MS - 1);
  assert.equal(outcome.clamped, false);
});

test('the tool schema accepts a longer request so the clamp is what decides, not validation', async () => {
  const { getTool } = await import('./tools.js');
  const tool = getTool('cloud.exec');
  assert.ok(tool, 'cloud.exec is not registered');
  const parsed = (tool!.schema as { safeParse: (value: unknown) => { success: boolean } }).safeParse({ command: 'npx tsx --test src/os/x.test.ts', timeoutMs: CLOUD_EXEC_MAX_TIMEOUT_MS * 5 });
  assert.equal(parsed.success, true, 'a longer request must reach the clamp rather than fail validation');
});
