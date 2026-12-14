/**
 * The diff the loop builds from a returned file has to apply to exactly that file.
 *
 * Every author patch now travels as a file: the model returns the corrected module and the
 * pipeline derives the unified diff from it, so this builder is on the path of every patch
 * that reaches the repository. A hunk it gets wrong would either fail to apply or apply
 * something other than what was returned.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { unifiedDiffFromFiles } = await import('./unified-diff.js');

/** Apply the diff to the preimage in a scratch repo and return what the file became. */
function apply(pathInRepo: string, before: string, diff: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-udiff-'));
  try {
    const target = path.join(dir, pathInRepo);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, before);
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    git(['init', '-q']);
    git(['add', '.']);
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base']);
    writeFileSync(path.join(dir, 'change.patch'), diff);
    git(['apply', 'change.patch']);
    return readFileSync(target, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a one-line change is one hunk with one line added and one removed', () => {
  const before = 'a\nb\nc\n';
  const result = unifiedDiffFromFiles('src/x.ts', before, 'a\nB\nc\n');
  assert.equal(result.identical, false);
  assert.equal(result.added, 1);
  assert.equal(result.removed, 1);
  assert.equal(result.diff.split('\n').filter((line) => line.startsWith('@@')).length, 1);
  assert.match(result.diff, /^--- a\/src\/x\.ts$/mu);
  assert.match(result.diff, /^\+\+\+ b\/src\/x\.ts$/mu);
  assert.equal(apply('src/x.ts', before, result.diff), 'a\nB\nc\n');
});

test('changes far apart become separate hunks, and the result still applies', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
  const before = `${lines.join('\n')}\n`;
  const after = [...lines];
  after[2] = 'line 2 changed';
  after[35] = 'line 35 changed';
  const result = unifiedDiffFromFiles('src/x.ts', before, `${after.join('\n')}\n`);
  assert.equal(result.added, 2);
  assert.equal(result.removed, 2);
  assert.equal(result.diff.split('\n').filter((line) => line.startsWith('@@')).length, 2);
  assert.equal(apply('src/x.ts', before, result.diff), `${after.join('\n')}\n`);
});

test('an unchanged file produces no diff at all', () => {
  const text = 'a\nb\nc\n';
  const result = unifiedDiffFromFiles('src/x.ts', text, text);
  assert.equal(result.identical, true);
  assert.equal(result.diff, '');
  assert.equal(result.added, 0);
  assert.equal(result.removed, 0);
});

test('a large returned file with one edit applies to exactly that file', () => {
  const lines = Array.from({ length: 900 }, (_, i) => `export const v${i} = ${i};`);
  const before = `${lines.join('\n')}\n`;
  const after = before.replace('export const v450 = 450;', 'export const v450 = 451;');
  const result = unifiedDiffFromFiles('src/big.ts', before, after);
  assert.equal(result.added, 1);
  assert.equal(result.removed, 1);
  assert.equal(apply('src/big.ts', before, result.diff), after);
});
