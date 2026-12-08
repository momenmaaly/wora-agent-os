/**
 * The hunk count is arithmetic, not intent.
 *
 * patch(1) rejects a diff whose hunk header disagrees with its body as malformed
 * before reading any context line. That error says nothing a re-plan can use, so
 * the counts are recomputed from the body and the body is left alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizePatchHunkCounts } from './code-repair.js';

const BUGGY = `export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted[middle];
}
`;

const WRONG_COUNTS = `--- a/src/median.mjs
+++ b/src/median.mjs
@@ -1,9 +1,9 @@
 export function median(values) {
   const sorted = [...values].sort((a, b) => a - b);
   const middle = Math.floor(sorted.length / 2);
-  return sorted[middle];
+  if (sorted.length % 2 === 1) return sorted[middle];
+  return (sorted[middle - 1] + sorted[middle]) / 2;
 }
`;

function repo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wora-patch-counts-'));
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'median.mjs'), BUGGY);
  return root;
}

function apply(dir: string, patch: string): { code: number; out: string } {
  try {
    const out = execFileSync('patch', ['-p1', '--batch', '--forward'], { cwd: dir, input: patch, encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, out };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failure.status ?? 1, out: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

test('a hunk whose header miscounts its body is malformed until the counts are recomputed', () => {
  const before = apply(repo(), WRONG_COUNTS);
  assert.notEqual(before.code, 0, 'patch(1) must reject the miscounted diff');
  assert.match(before.out, /malformed patch/u);

  const normalized = normalizePatchHunkCounts(WRONG_COUNTS);
  assert.equal(normalized.rewritten, 1, 'exactly one header was rewritten');
  assert.match(normalized.patch, /@@ -1,5 \+1,6 @@/u, 'the counts now match the five old lines and six new ones');

  const dir = repo();
  const after = apply(dir, normalized.patch);
  assert.equal(after.code, 0, `the normalized patch must apply: ${after.out}`);
  assert.match(readFileSync(path.join(dir, 'src', 'median.mjs'), 'utf8'), /sorted\[middle - 1\]/u, 'the fix reached the file');
});

test('a correct patch is left exactly as written', () => {
  const correct = WRONG_COUNTS.replace('@@ -1,9 +1,9 @@', '@@ -1,5 +1,6 @@');
  const normalized = normalizePatchHunkCounts(correct);
  assert.equal(normalized.rewritten, 0);
  assert.equal(normalized.patch, correct);
});
