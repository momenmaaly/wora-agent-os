/**
 * WORA OS — owner mission retry policy tests.
 *
 * The cap and the backoff are the only thing standing between one broken
 * mission and a worker that retries it forever. These tests pin the decision
 * boundaries rather than the worker loop itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ownerRetryDecision, ownerRetryPolicy } from './retry-policy.js';

const POLICY = { maxFailedRuns: 6, baseMs: 60_000, maxMs: 60 * 60_000 };
const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

test('a mission with no failures runs immediately', () => {
  const decision = ownerRetryDecision({ failedRuns: 0, lastFinishedAt: null, policy: POLICY, nowMs: NOW });
  assert.equal(decision.allowed, true);
  assert.equal(decision.exhausted, false);
});

test('the first retry waits one base interval', () => {
  const waiting = ownerRetryDecision({ failedRuns: 1, lastFinishedAt: ago(30_000), policy: POLICY, nowMs: NOW });
  assert.equal(waiting.allowed, false);
  assert.equal(waiting.exhausted, false);
  assert.equal(waiting.nextAttemptAt, ago(-30_000), 'one minute after the last finished run');

  const ready = ownerRetryDecision({ failedRuns: 1, lastFinishedAt: ago(60_001), policy: POLICY, nowMs: NOW });
  assert.equal(ready.allowed, true);
});

test('the delay doubles with each failure and then stops growing', () => {
  const ROOMY = { maxFailedRuns: 100, baseMs: 60_000, maxMs: 60 * 60_000 };
  const delayFor = (failedRuns: number) => {
    const decision = ownerRetryDecision({ failedRuns, lastFinishedAt: ago(0), policy: ROOMY, nowMs: NOW });
    assert.ok(decision.nextAttemptAt, 'a bounded retry always reports when it is due');
    return Date.parse(decision.nextAttemptAt) - NOW;
  };
  assert.equal(delayFor(1), 60_000);
  assert.equal(delayFor(2), 120_000);
  assert.equal(delayFor(3), 240_000);
  assert.equal(delayFor(5), 960_000);
  assert.equal(delayFor(7), ROOMY.maxMs, 'the ceiling holds once the exponent exceeds it');
  assert.equal(delayFor(40), ROOMY.maxMs, 'and keeps holding for later failures');
});

test('the cap stops retries and reports why', () => {
  const decision = ownerRetryDecision({ failedRuns: 6, lastFinishedAt: ago(0), policy: POLICY, nowMs: NOW });
  assert.equal(decision.allowed, false);
  assert.equal(decision.exhausted, true);
  assert.equal(decision.nextAttemptAt, null);
  assert.match(decision.reason, /cap of 6/);
});

test('a mission without a finished run is not blocked by backoff', () => {
  const decision = ownerRetryDecision({ failedRuns: 2, lastFinishedAt: null, policy: POLICY, nowMs: NOW });
  assert.equal(decision.allowed, true);
  assert.equal(decision.exhausted, false);
});

test('the policy has its own cap, independent of the autonomous run budget, and honours overrides', () => {
  const byDefault = ownerRetryPolicy({});
  assert.equal(byDefault.maxFailedRuns, 5);
  assert.equal(byDefault.baseMs, 60_000);
  assert.equal(byDefault.maxMs, 60 * 60_000);

  const overridden = ownerRetryPolicy({
    WORA_OWNER_MISSION_MAX_FAILED_RUNS: '3',
    WORA_OWNER_MISSION_RETRY_BASE_MS: '5000',
    WORA_OWNER_MISSION_RETRY_MAX_MS: '60000',
  });
  assert.equal(overridden.maxFailedRuns, 3);
  assert.equal(overridden.baseMs, 5_000);
  assert.equal(overridden.maxMs, 60_000);

  const invalid = ownerRetryPolicy({ WORA_OWNER_MISSION_MAX_FAILED_RUNS: '-4' });
  assert.equal(invalid.maxFailedRuns, 5, 'an invalid override falls back to the default cap');
});

test('one failed run does not exhaust an owner mission even when the autonomous budget is 1', () => {
  const policy = ownerRetryPolicy({});
  const decision = ownerRetryDecision({ failedRuns: 1, lastFinishedAt: null, policy });
  assert.equal(decision.exhausted, false);
  assert.equal(decision.allowed, true);
});
