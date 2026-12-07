/**
 * Cost estimates are per million tokens, the unit providers publish. A 1000x
 * error here is stored in os_ai_usage and read as if it were money.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { estimateCostUsd } = await import('./usage.js');

test('a million Flash input tokens costs the published $0.30, not $300', () => {
  assert.equal(estimateCostUsd('google', 'gemini-2.5-flash', 1_000_000, 0), 0.3);
});

test('a realistic planning call costs cents, not dollars', () => {
  // 15,258 prompt and 433 candidate tokens is what one real planning call used.
  const cost = estimateCostUsd('google', 'gemini-2.5-flash', 15_258, 433);
  assert.ok(cost !== null);
  assert.ok(cost > 0.004 && cost < 0.01, `expected a few tenths of a cent, got ${cost}`);
});

test('an unknown model still records no cost rather than a guess', () => {
  assert.equal(estimateCostUsd('unknown', 'no-such-model', 1000, 1000), null);
});
