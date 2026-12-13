import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFECTS } from './fixture-defects.js';
import { checkFixture, harnessLines, type FixtureRun } from './fixture-harness.js';

const parse = DEFECTS.find((defect) => defect.id === 'parse')!;

test('a healthy fixture fails on the buggy source with the marker and passes on the fixed source', () => {
  const check = checkFixture(parse, (which) => (which === 'buggy'
    ? { code: 1, output: `not ok 1\n${parse.marker}\n` }
    : { code: 0, output: 'ok 1\n' }));
  assert.deepEqual(check, { id: 'parse', ok: true, buggy: 'fails', fixed: 'passes' });
});

test('a fixture whose test stopped detecting the bug is not ok, and says which way it broke', () => {
  const passingOnBuggy = checkFixture(parse, (which) => (which === 'buggy' ? { code: 0, output: parse.marker } : { code: 0, output: '' }));
  assert.equal(passingOnBuggy.ok, false);
  assert.equal(passingOnBuggy.buggy, 'passes');
  const noMarker: FixtureRun = { code: 1, output: 'SyntaxError: does not provide an export named parse' };
  const brokenImport = checkFixture(parse, (which) => (which === 'buggy' ? noMarker : { code: 0, output: '' }));
  assert.equal(brokenImport.buggy, 'no-marker');
  const fixedFails = checkFixture(parse, (which) => (which === 'buggy' ? { code: 1, output: parse.marker } : { code: 1, output: 'not ok' }));
  assert.equal(fixedFails.fixed, 'fails');
  assert.equal(fixedFails.ok, false);
});

test('the summary names the broken fixtures instead of a quiet zero', () => {
  const lines = harnessLines([
    { id: 'add', ok: true, buggy: 'fails', fixed: 'passes' },
    { id: 'parse', ok: false, buggy: 'passes', fixed: 'passes' },
  ]);
  const summary = JSON.parse(lines[lines.length - 1]!.slice('FIXTURE_HARNESS_SUMMARY '.length)) as { checked: number; ok: number; broken: string[] };
  assert.deepEqual(summary, { checked: 2, ok: 1, broken: ['parse'] });
});
