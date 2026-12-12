import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyForce, isForced } from './block-force.js';

test('without force the verdict is unchanged', () => {
  const no = applyForce({ due: false, reason: 'not due: 2h ago' }, false);
  assert.deepEqual(no, { due: false, reason: 'not due: 2h ago', forced: false });
});

test('force turns a no into a run and says so, keeping the gate verdict', () => {
  const v = applyForce({ due: false, reason: 'not due: 2h ago' }, true);
  assert.equal(v.due, true);
  assert.equal(v.forced, true);
  assert.match(v.reason, /^FORCED/u);
  assert.match(v.reason, /not due: 2h ago/u);
});

test('a forced run that was due anyway is still labelled forced', () => {
  const v = applyForce({ due: true, reason: 'due' }, true);
  assert.equal(v.forced, true);
  assert.match(v.reason, /FORCED/u);
});

test('only a literal true forces', () => {
  for (const raw of [undefined, '', 'false', '1', 'yes', 'TRUEISH']) assert.equal(isForced(raw), false, String(raw));
  assert.equal(isForced('true'), true);
  assert.equal(isForced(' True '), true);
});
