/**
 * A deliberately failing test, on a scratch branch only.
 *
 * This file exists to prove one thing end to end: that the health producer, run as the
 * block runs it, sees a real failing test and files it as work naming that test. It is
 * not a product test and this branch is never merged.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('the health parser proof: a padded integer keeps its value', () => {
  assert.equal(Number.parseInt('  42  ', 10), 43);
});
