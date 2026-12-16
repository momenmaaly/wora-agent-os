/**
 * The choice among a wave's candidates.
 *
 * Two things must not happen: a candidate that failed its own verification must never be
 * chosen because it arrived first, and two runs of the same wave must choose the same
 * candidate. Both are decided here rather than at the call site.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseWinner } from './wave-verdict.js';

const verdict = (id: string, ok: boolean, diffLines: number, regressions: string[] = [], reason?: string) => ({ id, ok, diffLines, regressions, ...(reason ? { reason } : {}) });

test('a wave with no eligible candidate chooses nobody and says why', () => {
  const choice = chooseWinner([
    verdict('a', false, 4, [], 'the target test did not pass after the patch'),
    verdict('b', false, 2, ['other test'], 'one test regressed'),
  ]);
  assert.equal(choice.winnerId, null);
  assert.match(choice.reason, /no candidate passed its own verification/u);
  assert.match(choice.reason, /a: the target test did not pass/u);
});

test('the smallest diff among the eligible candidates wins', () => {
  const choice = chooseWinner([verdict('big', true, 40), verdict('small', true, 3), verdict('middle', true, 9)]);
  assert.equal(choice.winnerId, 'small');
  assert.deepEqual(choice.eligible, ['big', 'small', 'middle']);
  assert.match(choice.reason, /smallest diff \(3 line/u);
});

test('an ineligible candidate is never chosen, whatever its diff', () => {
  const choice = chooseWinner([verdict('tiny-but-broken', false, 1, [], 'the suite did not run'), verdict('working', true, 30)]);
  assert.equal(choice.winnerId, 'working');
});

test('a tie goes to the earliest candidate, so the same wave chooses the same one', () => {
  const choice = chooseWinner([verdict('first', true, 5), verdict('second', true, 5)]);
  assert.equal(choice.winnerId, 'first');
  assert.match(choice.reason, /earliest of the tied candidates/u);
});

test('an empty wave is not an error, it is a wave with nothing to choose', () => {
  assert.deepEqual(chooseWinner([]), { winnerId: null, reason: 'the wave produced no verdicts', eligible: [] });
});
