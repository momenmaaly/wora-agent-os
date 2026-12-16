/**
 * Landing is decided by measuring the tree, not by the child's exit code.
 *
 * On 16 December a mission recorded `landed=no` while the defect it had just repaired was
 * gone from its own repository four seconds later: the work happened and the record denied
 * it. An exit code is not evidence about a tree, so these tests hold the record to the tree:
 * both numbers are always present, and a command that fails while changing files is named as
 * a disagreement rather than read as "nothing landed".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { landDiff, diffTargets, landingGap } from './repair-candidates.js';

const BUGGY = 'export function add(a, b) {\n  return a - b;\n}\n';
const FIXED = 'export function add(a, b) {\n  return a + b;\n}\n';

const DIFF = [
  '--- a/src/add.mjs',
  '+++ b/src/add.mjs',
  '@@ -1,3 +1,3 @@',
  ' export function add(a, b) {',
  '-  return a - b;',
  '+  return a + b;',
  ' }',
  '',
].join('\n');

function repoWith(content: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-landing-'));
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'add.mjs'), content);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

test('the paths a diff writes are read from its own headers', () => {
  assert.deepEqual(diffTargets(DIFF), ['src/add.mjs']);
  assert.deepEqual(diffTargets('--- a/one.txt\n+++ b/one.txt\n'), ['one.txt'], 'a bare b/ prefix is stripped');
  assert.deepEqual(diffTargets('--- a/gone.txt\n+++ /dev/null\n'), [], 'a deleted file is not a target that changed');
});

test('a diff that applies is recorded as applied, with the tree measured beside the exit code', async () => {
  const dir = repoWith(BUGGY);
  try {
    const landing = await landDiff(dir, DIFF);
    assert.equal(readFileSync(path.join(dir, 'src', 'add.mjs'), 'utf8'), FIXED, 'the file changed');
    assert.equal(landing.applied, true);
    assert.equal(landing.exitCode, 0, 'the exit code is recorded, not used as the verdict');
    assert.deepEqual(landing.changed, ['src/add.mjs'], 'the tree says which file changed');
    assert.match(landing.detail, /^src\/add\.mjs:[0-9a-f]{12}->[0-9a-f]{12}$/u, 'both hashes are printed');
    assert.equal(landing.disagreement, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a diff that does not apply leaves nothing changed and says so with the tree, not only the stderr', async () => {
  const dir = repoWith('export function add(a, b) {\n  return a + b;\n}\n');
  try {
    const landing = await landDiff(dir, DIFF);
    assert.equal(landing.applied, false);
    assert.notEqual(landing.exitCode, 0);
    assert.deepEqual(landing.changed, [], 'nothing in the tree changed');
    assert.equal(landing.disagreement, null, 'a clean failure is not a disagreement');
    assert.match(landing.detail, /^src\/add\.mjs:[0-9a-f]{12}->[0-9a-f]{12}$/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a landing that failed while changing the tree is reported as a disagreement, not as "nothing landed"', () => {
  // The shape this guards: the command failed and the tree changed anyway. The record must
  // carry both, because either one alone is a statement the other contradicts.
  const gap = landingGap({
    used: true, verified: false,
    record: {
      winner: { id: 'cand1' },
      landing: {
        applied: false, exitCode: 1, targets: ['src/add.mjs'], changed: ['src/add.mjs'],
        detail: 'src/add.mjs:aaaa00000000->bbbb11111111',
        disagreement: 'git apply exited 1 but 1 file(s) changed in the mission repository (src/add.mjs)',
        stderr: 'error: patch failed: src/add.mjs:1',
      },
    },
  });
  assert.match(String(gap), /git apply exited 1 but 1 file\(s\) changed/u);
  assert.match(String(gap), /src\/add\.mjs:aaaa00000000->bbbb11111111/u, 'the measurement travels with the reason');
});
