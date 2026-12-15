/**
 * A repair of a TypeScript test is run with a runner that can run it.
 *
 * code.repair reproduces the defect, applies the diff, and then runs the targeted test in
 * the copy. It chose `node --test <path>` for any repository without a declared test
 * script, and node cannot resolve a './lib.js' import to the './lib.ts' file beside it:
 * every repair of this repository's tests died at stage 'test' with ERR_MODULE_NOT_FOUND,
 * with a correct patch applied, every time. An end-to-end drive of one backlog item found
 * it; the same drive completed - stage 'complete', a real unified diff - once the runner
 * matched the file.
 *
 * The tests below run the command testCommandFor actually returns, in a directory shaped
 * like a repair copy (node_modules symlinked beside the sources), because the thing that
 * has to be true is that a TypeScript test runs there - and that a failing one still
 * reports its failure, so that a green cannot come from a runner that stopped checking.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-tsx-runner-'));
process.env['NODE_ENV'] = 'test';

// A node --test child started from inside a node:test process reports to its parent and
// exits 0 with no output; the context variable is what does that. A repair runs in the
// server process, which is not one, so the child here must not inherit it either.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));

const { testCommandFor } = await import('./code-repair.js');

/** A directory shaped like a repair copy: a package with sources, dependencies beside it. */
function copyWithTypeScriptTest(name: string, assertion: string): { root: string; testPath: string } {
  const root = path.join(TMP, name);
  const api = path.join(root, 'api-server');
  mkdirSync(path.join(api, 'src'), { recursive: true });
  // The repair copy symlinks dependencies rather than copying them, which is what makes
  // `npx tsx` resolvable from the copy.
  const dependencies = path.resolve(process.cwd(), 'node_modules');
  try { symlinkSync(dependencies, path.join(api, 'node_modules'), 'dir'); } catch { /* already there */ }
  writeFileSync(path.join(api, 'src', 'lib.ts'), 'export const value = 1;\n');
  writeFileSync(path.join(api, 'src', 'thing.test.ts'), `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { value } from './lib.js';\n\ntest('reads the value through a .js specifier', () => {\n  ${assertion}\n});\n`);
  return { root, testPath: 'api-server/src/thing.test.ts' };
}

function run(command: { command: string; args: string[] }, cwd: string): { code: number; output: string } {
  try {
    const stdout = execFileSync(command.command, command.args, { cwd, encoding: 'utf8', timeout: 120_000, env: childEnv });
    return { code: 0, output: String(stdout) };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, output: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

/**
 * The runner's counts, in either reporter. Node prints TAP (`# pass 1`) when it is not
 * attached to a terminal and the spec reporter (`ℹ pass 1`) when it is - and the CI shard
 * that runs these files redirects the child to a log, where it printed spec. The claim
 * being checked is the count, not the reporter, so both are read.
 */
function counts(output: string): { pass: number; fail: number } {
  const clean = output.replace(/\u001b\[[0-9;]*m/gu, '');
  const read = (label: string): number => {
    const found = clean.match(new RegExp(`^(?:#|ℹ) ${label} (\\d+)$`, 'mu'));
    return found ? Number(found[1]) : -1;
  };
  return { pass: read('pass'), fail: read('fail') };
}

after(() => { rmSync(TMP, { recursive: true, force: true }); });

test('a TypeScript test is run by a runner that can resolve its imports', () => {
  const { root, testPath } = copyWithTypeScriptTest('tsx-repair', 'assert.equal(value, 1);');
  const command = testCommandFor(root, testPath);
  assert.equal(command.via, 'node-test');
  const result = run(command, root);
  assert.equal(result.code, 0, `the targeted test must run in a repair copy: ${result.output.slice(-800)}`);
  assert.equal(counts(result.output).pass, 1, `the test itself must have run: ${result.output.slice(-800)}`);
  assert.equal(counts(result.output).fail, 0, `nothing failed: ${result.output.slice(-800)}`);
  assert.doesNotMatch(result.output, /ERR_MODULE_NOT_FOUND/u, 'node --test cannot resolve a .js specifier to a .ts file');
});

test('a failing TypeScript test still reports its failure through that runner', () => {
  const { root, testPath } = copyWithTypeScriptTest('tsx-failing', 'assert.equal(value, 2);');
  const command = testCommandFor(root, testPath);
  const result = run(command, root);
  assert.notEqual(result.code, 0, `a failing assertion must not come back green: ${result.output.slice(-800)}`);
  assert.equal(counts(result.output).fail, 1, `the runner must report the failing test: ${result.output.slice(-800)}`);
  assert.doesNotMatch(result.output, /ERR_MODULE_NOT_FOUND/u, 'the failure must be the assertion, not a module resolution error');
});

test('a declared test script still wins over the file extension', () => {
  const { root } = copyWithTypeScriptTest('tsx-declared', 'assert.equal(value, 1);');
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'declared', scripts: { test: 'node -e "process.exit(0)"' } }));
  const command = testCommandFor(root, 'api-server/src/thing.test.ts');
  assert.equal(command.via, 'package-script', 'a repository that declares how its tests run is still obeyed');
});

test('a JavaScript test is still run by node itself', () => {
  const { root } = copyWithTypeScriptTest('tsx-js', 'assert.equal(value, 1);');
  writeFileSync(path.join(root, 'thing.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('adds', () => { assert.equal(1 + 1, 2); });\n");
  const command = testCommandFor(root, 'thing.test.mjs');
  assert.equal(command.command, process.execPath, 'nothing about a .mjs test needs tsx');
  assert.equal(run(command, root).code, 0);
});
