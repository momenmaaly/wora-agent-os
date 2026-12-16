/**
 * The merge rule, applied rather than asserted.
 *
 * It was a sentence in a working agreement and it was broken by a deadline inside an hour.
 * These tests are the mechanical form: a run in flight blocks the merge, and the refusal names
 * the run it waited on, so the next attempt knows what to wait for instead of arguing with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeDecision } from './merge-guard.js';

const done = { name: 'WORA CI', status: 'completed', head_sha: 'abc1234' };

test('a merge is allowed only when neither main workflow is running', () => {
  assert.equal(mergeDecision([done, { name: 'WORA os tests', status: 'completed', head_sha: 'abc1234' }]).allowed, true);
  const queued = mergeDecision([done, { name: 'WORA os tests', status: 'queued', head_sha: 'abc1234' }]);
  assert.equal(queued.allowed, false);
  assert.match(queued.reason, /WORA os tests queued on abc1234/u, 'the refusal names what it waited on');
  const running = mergeDecision([{ name: 'WORA CI', status: 'in_progress', head_sha: 'def5678' }]);
  assert.equal(running.allowed, false);
  assert.match(running.reason, /WORA CI in_progress on def5678/u);
});

test('other workflows and older commits do not block a merge', () => {
  // A pacer or an owner-poll is not a check on the tree.
  assert.equal(mergeDecision([{ name: 'Wora pacer', status: 'in_progress', head_sha: 'abc1234' }]).allowed, true);
  // A run on an older commit has already been superseded by the tree being merged into.
  assert.equal(mergeDecision([{ name: 'WORA CI', status: 'in_progress', head_sha: 'old9999' }], 'abc1234').allowed, true);
});
