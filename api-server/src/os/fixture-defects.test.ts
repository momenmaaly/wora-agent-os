/**
 * Every fixture defect has to be reproducible at all.
 *
 * The parse defect's test imported { parse } from a module that exports parseCount.
 * The import failed with a SyntaxError before the test body ran, so the marker
 * never printed and no mission on that defect could ever have passed, whatever
 * the planner did. Every failure on it since 9 December measured the fixture and
 * not Wora. This is the check that would have caught it on the first day.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFECTS, fixtureProblems, fixtureTestSource, type Defect } from './fixture-defects.js';

test('every defect imports a name that its buggy and its fixed source both export', () => {
  const problems = DEFECTS.flatMap((defect) => fixtureProblems(defect));
  assert.deepEqual(problems, []);
});

test('a defect added with a mismatched name fails loudly', () => {
  const mismatched: Defect = { ...DEFECTS[0]!, id: 'mismatch', module: 'mismatch', exportName: undefined, buggy: 'export function other() {}\n', fixed: 'export function other() {}\n', testBody: 'other();' };
  const problems = fixtureProblems(mismatched);
  assert.equal(problems.length >= 2, true);
  assert.match(problems.join('\n'), /imports "mismatch" but the buggy source does not export it/u);
  assert.match(problems.join('\n'), /imports "mismatch" but the fixed source does not export it/u);
});

test('the marker line in the generated test is unchanged', () => {
  for (const defect of DEFECTS) {
    assert.ok(fixtureTestSource(defect).includes(`  console.log('${defect.marker}');\n`), defect.id);
    assert.equal(defect.marker, `WINDOW-DEFECT-${defect.id}`);
  }
});

// A node --test child started from inside a node:test process reports to its parent
// and exits 0 with no output; the context variable is what does that.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));

test('run for real: each buggy fixture prints its marker and exits 1, each fixed one passes', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fixture-defects-'));
  try {
    for (const defect of DEFECTS) {
      const repo = path.join(root, defect.id);
      mkdirSync(path.join(repo, 'src'), { recursive: true });
      mkdirSync(path.join(repo, 'test'), { recursive: true });
      writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: defect.id, type: 'module', private: true }));
      writeFileSync(path.join(repo, 'test', `${defect.module}.test.mjs`), fixtureTestSource(defect));
      const run = (source: string): { code: number; out: string } => {
        writeFileSync(path.join(repo, 'src', `${defect.module}.mjs`), source);
        try { return { code: 0, out: execFileSync('node', ['--test', `test/${defect.module}.test.mjs`], { cwd: repo, encoding: 'utf8', stdio: 'pipe', env: childEnv }) }; }
        catch (error) { const e = error as { status?: number; stdout?: string; stderr?: string }; return { code: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
      };
      const buggy = run(defect.buggy);
      assert.equal(buggy.code, 1, `${defect.id}: the buggy source must fail the test\n${buggy.out}`);
      assert.ok(buggy.out.includes(defect.marker), `${defect.id}: the failing run must print ${defect.marker}\n${buggy.out}`);
      const fixed = run(defect.fixed);
      assert.equal(fixed.code, 0, `${defect.id}: the fixed source must pass\n${fixed.out}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
