import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { normalizeResearchIntervalMs, runResearchOnce, startResearchWorker } = await import('./research-worker.js');

test('the interval is clamped, so no deployment can spin or sleep forever', () => {
  assert.equal(normalizeResearchIntervalMs(undefined), 30_000);
  assert.equal(normalizeResearchIntervalMs('not-a-number'), 30_000);
  assert.equal(normalizeResearchIntervalMs(10), 1_000, 'a sub-second loop would starve the tick');
  assert.equal(normalizeResearchIntervalMs(7_200_000), 3_600_000, 'an hour is the longest wait');
  assert.equal(normalizeResearchIntervalMs('5000'), 5_000);
});

test('a disabled runner starts nothing and resolves immediately', async () => {
  const handle = startResearchWorker({ workspaceId: 'ws-rw-disabled', intervalMs: 1_000, enabled: false });
  const summary = await handle.cycle();
  assert.equal(summary.ran, 0);
  assert.equal(summary.stoppedBy, 'empty');
  handle.stop();
  await handle.done;
});

test('a cycle over an empty workspace reports idle instead of inventing work', async () => {
  const summary = await runResearchOnce({ workspaceId: 'ws-rw-empty', maxJobsPerCycle: 2 });
  assert.equal(summary.enqueued, false);
  assert.equal(summary.ran, 0);
  assert.equal(summary.completed, 0);
  assert.equal(summary.stoppedBy, 'empty');
});

test('stopping the runner ends the loop between cycles', async () => {
  const handle = startResearchWorker({ workspaceId: 'ws-rw-stop', intervalMs: 1_000 });
  handle.stop();
  await handle.done; // must resolve: a loop that cannot be stopped holds the process open
});
