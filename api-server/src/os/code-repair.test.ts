import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
const { repairRepository, inspectRepository, validatePatch, readTestCount, readPrePatchRun, regressionPlanFor } = await import('./code-repair.js');
const { workspacePath } = await import('./workspace.js');
const { resetOsDbForTests } = await import('./db.js');
const WS = 'repair-workspace';
const BUG = `export function add(a, b) { return a - b; }\n`;
const FIXED = `export function add(a, b) { return a + b; }\n`;
const TEST = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../calc.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n`;
const PATCH = `--- a/calc.js\n+++ b/calc.js\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a + b; }\n`;

function repo(name: string, branch = 'feature/repair'): string {
  const root = path.join(workspacePath(WS), name);
  mkdirSync(path.join(root, 'test'), { recursive: true });
  writeFileSync(path.join(root, 'calc.js'), BUG);
  writeFileSync(path.join(root, 'test', 'calc.test.mjs'), TEST);
  if (branch) {
    mkdirSync(path.join(root, '.git'), { recursive: true });
    writeFileSync(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  }
  return root;
}

before(() => { mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true }); });
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('inspects an existing repository without following outside paths', () => {
  repo('inspect-me');
  const inventory = inspectRepository(WS, 'inspect-me');
  assert.equal(inventory.branch, 'feature/repair');
  assert.ok(inventory.files.includes('calc.js'));
  assert.ok(inventory.files.includes('test/calc.test.mjs'));
  assert.throws(() => inspectRepository(WS, '../outside'), /escapes|outside|workspace/i);
});

test('reproduces a seeded defect, applies a minimal patch, verifies tests and produces a diff', async () => {
  const root = repo('buggy');
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'buggy', defect: 'add() subtracts instead of adding', patch: PATCH,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.stage, 'complete');
  assert.equal(result.sourceUnchanged, false, 'a completed repair lands in the tree the mission runs against');
  const landed = readFileSync(path.join(root, 'calc.js'), 'utf8');
  assert.notEqual(landed, BUG, 'the proved diff is in the workspace, which is what verify_artifact measures');
  assert.match(landed, /a \+ b/);
  assert.match(result.diff, /a\/calc\.js/);
  assert.match(result.diff, /\+export function add/);
  assert.ok(result.checks.some((check) => check.id === 'defect-reproduced' && check.status === 'passed'));
  assert.ok(result.checks.some((check) => check.id === 'targeted-tests' && check.status === 'passed'));
  assert.ok(result.checks.some((check) => check.id === 'regression-tests' && check.status === 'passed'));
  assert.ok(result.checks.some((check) => check.id === 'workspace-patched' && check.status === 'passed'), 'and it is recorded as applied only after the copy proved it');
});

test('a patch that does not fix the test fails verification and leaves the source untouched', async () => {
  const root = repo('still-broken');
  const badPatch = PATCH.replace('+export function add(a, b) { return a + b; }', '+export function add(a, b) { return a * b; }');
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'still-broken', defect: 'bad patch', patch: badPatch,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /Targeted tests failed/);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), BUG, 'a patch that fails in the isolated copy must never reach the workspace');
  assert.ok(!result.checks.some((check) => check.id === 'workspace-patched'), 'and no workspace apply is even attempted');
  assert.ok(result.checks.some((check) => check.id === 'targeted-tests' && check.status === 'failed'));
});

test('a defect that cannot be reproduced is refused before a patch is applied', async () => {
  const root = repo('already-green');
  writeFileSync(path.join(root, 'calc.js'), FIXED);
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'already-green', defect: 'no defect', patch: PATCH,
    testPath: 'test/calc.test.mjs', actor: 'repair-test',
  });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /not reproduced/);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), FIXED);
});

test('protected branches and protected paths are refused', async () => {
  repo('protected', 'main');
  const protectedBranch = await repairRepository({
    workspaceId: WS, repoPath: 'protected', defect: 'protected', patch: PATCH,
    testPath: 'test/calc.test.mjs', actor: 'repair-test',
  });
  assert.equal(protectedBranch.ok, false);
  assert.match(protectedBranch.error ?? '', /protected branch/);

  repo('unsafe-patch', 'feature/unsafe');
  const unsafe = await repairRepository({
    workspaceId: WS, repoPath: 'unsafe-patch', defect: 'unsafe', patch: `--- a/.env\n+++ b/.env\n@@ -1 +1 @@\n-secret=old\n+secret=new\n`,
    testPath: 'test/calc.test.mjs', actor: 'repair-test',
  });
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.error ?? '', /protected path/);
});

test('a hunk written against content the file does not have is refused, naming the line', async () => {
  const root = repo('invented-context');
  const invented = `--- a/calc.js\n+++ b/calc.js\n@@ -1,2 +1,2 @@\n export function subtract(a, b) { return a - b; }\n-export const version = '1';\n+export const version = '2';\n`;
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'invented-context', defect: 'invented context', patch: invented,
    testPath: 'test/calc.test.mjs', actor: 'repair-test',
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'apply');
  assert.match(result.error ?? '', /Patch refused: calc\.js does not contain/);
  assert.match(result.error ?? '', /hunk 1 was written against content the file does not have/);
  const check = result.checks.find((entry) => entry.id === 'patch-context');
  assert.equal(check?.status, 'failed');
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), BUG, 'a refused patch must not touch the source');
});

test('a diff without the a/ and b/ prefixes applies at -p0 instead of failing on the path', async () => {
  repo('bare-paths');
  const bare = PATCH.replace('--- a/calc.js', '--- calc.js').replace('+++ b/calc.js', '+++ calc.js');
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'bare-paths', defect: 'bare paths', patch: bare,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.stage, 'complete');
  assert.equal(result.evidence['applyPrefix'], '-p0');
  assert.match(result.diff, /\+export function add/);
});

test('a patch that passes the context check but cannot be placed keeps its rejected hunks as evidence', async () => {
  repo('double-hunk');
  const twice = `--- a/calc.js\n+++ b/calc.js\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a + b; }\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a * b; }\n`;
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'double-hunk', defect: 'second hunk cannot be placed', patch: twice,
    testPath: 'test/calc.test.mjs', actor: 'repair-test',
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'apply');
  const apply = result.evidence['apply'] as { rejects?: string[] };
  assert.ok(Array.isArray(apply.rejects) && apply.rejects.length >= 1, 'the rejected hunk must survive the discarded temporary copy');
  // The applier is `git apply` now: it writes no .rej file, so the surviving
  // evidence is the patch section for the file it named.
  assert.match(apply.rejects!.join('\n'), /a \* b|\+\+\+ b\/calc\.js/u);
  assert.match(result.error ?? '', /Patch did not apply cleanly/);
  // The reason has to reach the caller, named by file, not a bare "did not apply".
  assert.match(result.error ?? '', /calc\.js/u);
});

/**
 * Fuzz is the difference between a fix and a patch that landed near the defect.
 * patch(1) ignores up to two mismatched context lines and calls that success, so
 * a hunk whose context does not match the file must be refused, not applied.
 */
test('a hunk that would only apply with fuzz is refused, not applied', async () => {
  const root = path.join(workspacePath(WS), 'fuzzy');
  mkdirSync(path.join(root, 'test'), { recursive: true });
  const multi = 'export function add(a, b) {\n  return a - b;\n}\n';
  writeFileSync(path.join(root, 'calc.js'), multi);
  writeFileSync(path.join(root, 'test', 'calc.test.mjs'), TEST);
  // The first context line names different parameters than the file does.
  // patch(1) skips a mismatched context line with fuzz and reports success.
  const fuzzy = '--- a/calc.js\n+++ b/calc.js\n@@ -1,3 +1,3 @@\n export function add(x, y) {\n-  return a - b;\n+  return a + b;\n }\n';

  const probe = mkdtempSync(path.join(os.tmpdir(), 'wora-fuzz-probe-'));
  const patchWith = (args: string[]): boolean => {
    writeFileSync(path.join(probe, 'calc.js'), multi);
    try {
      execFileSync('patch', args, { cwd: probe, input: fuzzy, stdio: 'pipe' });
      return true;
    } catch { return false; }
  };
  // The flag is what does the work at this layer: the same diff applies by
  // default and is refused with --fuzz=0.
  assert.equal(patchWith(['-p1', '--batch', '--forward']), true, 'patch(1) applies this diff by default, so it is a real fuzz case');
  assert.equal(patchWith(['-p1', '--batch', '--forward', '--fuzz=0']), false, 'and --fuzz=0 refuses it');
  rmSync(probe, { recursive: true, force: true });

  const result = await repairRepository({
    workspaceId: WS, repoPath: 'fuzzy', defect: 'add() subtracts instead of adding', patch: fuzzy,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, false, 'a patch that needs fuzz must not be reported as a repair');
  assert.match(String(result.error), /does not contain|FAILED|fuzz/u, `the refusal must say why: ${result.error}`);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), multi, 'the file must be untouched');
});

/**
 * A context line that differs only in indentation still has to be at the line the
 * hunk names. Models reproduce the code and lose a space; refusing that outright
 * left nine attempts unable to land a correct change, and accepting it with fuzz
 * would have skipped the line entirely.
 */
test('a context line that differs only in whitespace applies in place, and a different line does not', async () => {
  const root = path.join(workspacePath(WS), 'whitespace');
  mkdirSync(path.join(root, 'test'), { recursive: true });
  const multi = 'export function add(a, b) {\n  return a - b;\n}\n';
  writeFileSync(path.join(root, 'calc.js'), multi);
  writeFileSync(path.join(root, 'test', 'calc.test.mjs'), TEST);
  // The context lines carry one space less indentation than the file.
  const loose = '--- a/calc.js\n+++ b/calc.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n return a - b;\n }\n';
  const spaced = '--- a/calc.js\n+++ b/calc.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n- return a - b;\n+  return a + b;\n }\n';
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'whitespace', defect: 'add() subtracts instead of adding', patch: spaced,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, true, `a correct change with a whitespace-only context difference must land: ${result.error}`);
  // The proved change is in the diff and, because it proved, in the tree as well.
  assert.match(result.diff, /\+  return a \+ b;/u, 'the fix is in the produced diff');
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), 'export function add(a, b) {\n  return a + b;\n}\n', 'and applied to the repository once the copy proved it');

  const wrong = path.join(workspacePath(WS), 'wrongline');
  mkdirSync(path.join(wrong, 'test'), { recursive: true });
  writeFileSync(path.join(wrong, 'calc.js'), multi);
  writeFileSync(path.join(wrong, 'test', 'calc.test.mjs'), TEST);
  const other = '--- a/calc.js\n+++ b/calc.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n subtract(a, b);\n-}\n+}\n';
  const refused = await repairRepository({
    workspaceId: WS, repoPath: 'wrongline', defect: 'add() subtracts instead of adding', patch: other,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(refused.ok, false, 'a context line with different content must still be refused');
});

// A repository whose tests need an installed dependency and run through its own
// test script. The old verifier copied the tree without node_modules and ran
// `node --test` on the named path, so a repository like this could never be
// verified whatever the patch was: the dependency was missing in the copy.
function dependencyRepo(name: string): string {
  const root = path.join(workspacePath(WS), name);
  mkdirSync(path.join(root, 'test'), { recursive: true });
  mkdirSync(path.join(root, 'node_modules', 'mini-runner'), { recursive: true });
  mkdirSync(path.join(root, '.git'), { recursive: true });
  writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feature/repair\n');
  writeFileSync(path.join(root, 'node_modules', 'mini-runner', 'index.js'), "exports.check = (ok, message) => { if (!ok) { console.error('FAIL ' + message); process.exit(1); } console.log('ok ' + message); };\n");
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, scripts: { test: 'node test/calc.js' } }));
  writeFileSync(path.join(root, 'calc.js'), 'exports.add = (a, b) => a - b;\n');
  writeFileSync(path.join(root, 'test', 'calc.js'), "const { check } = require('mini-runner');\nconst { add } = require('../calc');\ncheck(add(1, 2) === 3, 'adds');\n");
  return root;
}

test('a repository that needs its dependencies and its own test script can be verified', async () => {
  const root = dependencyRepo('dependency-repo');
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'dependency-repo', defect: 'add() subtracts instead of adding',
    patch: '--- a/calc.js\n+++ b/calc.js\n@@ -1 +1 @@\n-exports.add = (a, b) => a - b;\n+exports.add = (a, b) => a + b;\n',
    testPath: 'test/calc.js', actor: 'repair-test',
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.evidence['dependencies'], 'linked from the source tree');
  assert.match(String((result.evidence['before'] as { output: string }).output), /FAIL adds/, 'the defect was reproduced by the real runner, not by a missing module');
  assert.equal((result.evidence['after'] as { code: number }).code, 0);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), 'exports.add = (a, b) => a + b;\n', 'the proved fix is in the repository');
  assert.ok(existsSync(path.join(root, 'node_modules', 'mini-runner', 'index.js')), 'removing the temporary copy must not remove the source dependencies');
  assert.match(result.diff, /a\/calc\.js/);
  assert.doesNotMatch(result.diff, /node_modules/);
});

test('the repository test script is used when it exists, and the Node runner otherwise', async () => {
  const { testCommandFor } = await import('./code-repair.js');
  const withScript = dependencyRepo('command-with-script');
  assert.deepEqual(testCommandFor(withScript, 'test/calc.js').via, 'package-script');
  const withoutScript = repo('command-without-script');
  assert.equal(testCommandFor(withoutScript, 'test/calc.test.mjs').via, 'node-test');
  writeFileSync(path.join(withoutScript, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.equal(testCommandFor(withoutScript, 'test/calc.test.mjs').via, 'node-test', 'the npm init placeholder is not a test command');
});

test('a diff with a broken hunk header is refused with the line, before anything is applied', () => {
  const issues = validatePatch([
    '--- a/lib/index.js',
    '+++ b/lib/index.js',
    '@@ -1,3 +1,3 @@', // valid
    '-const a = 1;',
    '+const a = 2;',
    '@@ -9,2 9,2 @@', // missing the + on the new side
    '-const b = 1;',
    '+const b = 2;',
    '',
  ].join('\n'));
  assert.equal(issues.length, 1, issues.join('; '));
  assert.match(issues[0]!, /malformed hunk header at line 6/u);
  assert.match(issues[0]!, /@@ -9,2 9,2 @@/u);
});

test('a well-formed diff passes the header check', () => {
  assert.deepEqual(validatePatch('--- a/lib/index.js\n+++ b/lib/index.js\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;\n'), []);
});

test('the test count is read from the runner, and null when it printed none', () => {
  assert.equal(readTestCount('TAP version 13\n1..0\n# tests 0\n# pass 0\n'), 0);
  assert.equal(readTestCount('TAP version 13\n# tests 3\n# pass 3\n'), 3);
  assert.equal(readTestCount('\u2139 tests 2\n\u2139 pass 2\n'), 2);
  assert.equal(readTestCount('all good, nothing to report'), null);
});

test('exit 0 on a path that is not a test is not "the test passes"', () => {
  const fileItself = '# Subtest: src/parse.mjs\nok 1 - src/parse.mjs\n1..1\n# tests 1\n# pass 1\n';
  assert.equal(readPrePatchRun({ code: 0, output: fileItself, testPath: 'src/parse.mjs' }).kind, 'ran-file-itself');
  const specFileItself = '\u2714 src/parse.mjs (29.151624ms)\n\u2139 tests 1\n\u2139 pass 1\n';
  assert.equal(readPrePatchRun({ code: 0, output: specFileItself, testPath: 'src/parse.mjs' }).kind, 'ran-file-itself');
  assert.equal(readPrePatchRun({ code: 0, output: '1..0\n# tests 0\n', testPath: 'test/x.test.mjs' }).kind, 'ran-no-tests');
  assert.equal(readPrePatchRun({ code: 0, output: 'nothing printed', testPath: 'test/x.test.mjs' }).kind, 'no-count');
  const realPass = '# Subtest: adds two numbers\nok 1 - adds two numbers\n1..1\n# tests 1\n# pass 1\n';
  assert.equal(readPrePatchRun({ code: 0, output: realPass, testPath: 'test/calc.test.mjs' }).kind, 'passed');
  assert.equal(readPrePatchRun({ code: 1, output: 'not ok 1 - adds\n# tests 1\n# fail 1\n', testPath: 'test/calc.test.mjs' }).kind, 'failed');
});

test('a testPath that is the source file ends as not reproduced, and nothing is patched', async () => {
  const root = repo('source-path');
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'source-path', defect: 'add() subtracts instead of adding', patch: PATCH,
    testPath: 'calc.js', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, false, 'a path that runs no test cannot reproduce a defect');
  assert.equal(result.stage, 'reproduce');
  assert.match(result.error ?? '', /testPath is not a test/u);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), BUG, 'the source is untouched');
  assert.ok(!result.checks.some((check) => check.id === 'workspace-patched'), 'and no patch is applied');
  const reproduced = result.checks.find((check) => check.id === 'defect-reproduced');
  assert.equal(reproduced?.status, 'failed');
  assert.match(String(reproduced?.evidence), /not a test/u);
});

test('a patch that edits the test it is judged by is refused', async () => {
  const root = repo('test-edit');
  const patch = `--- a/test/calc.test.mjs\n+++ b/test/calc.test.mjs\n@@ -1,3 +1,3 @@\n import test from 'node:test';\n import assert from 'node:assert/strict';\n-import { add } from '../calc.js';\n+import { add } from '../calc.js';\n`;
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'test-edit', defect: 'test edit', patch,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /modifies the test it is judged by/u);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), BUG, 'nothing is applied');
  assert.ok(result.checks.some((check) => check.id === 'test-unchanged' && check.status === 'failed'));
  const honest = await repairRepository({
    workspaceId: WS, repoPath: 'test-edit', defect: 'add() subtracts', patch: PATCH,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'repair-test',
  });
  assert.ok(honest.checks.some((check) => check.id === 'test-unchanged' && check.status === 'passed'));
});

test('the regression width is the module directory, never the one file', () => {
  const fromSource = regressionPlanFor({ testPath: 'src/os/thing.test.ts', sourcePath: 'src/os/thing.ts' });
  assert.equal(fromSource.path, 'src/os');
  assert.equal(fromSource.width, 'module-directory');
  const fromTest = regressionPlanFor({ testPath: 'src/os/thing.test.ts' });
  assert.equal(fromTest.path, 'src/os', 'with no source path the test file names the directory');
  const supplied = regressionPlanFor({ testPath: 'src/os/thing.test.ts', sourcePath: 'src/os/thing.ts', regressionPath: 'src' });
  assert.equal(supplied.width, 'supplied', 'the plan may widen it');
  assert.equal(supplied.path, 'src');
  const atRoot = regressionPlanFor({ testPath: 'thing.test.ts', sourcePath: 'thing.ts' });
  assert.equal(atRoot.width, 'suite', 'a module at the repository root leaves only the suite');
  assert.equal(atRoot.path, '.');
  const missing = regressionPlanFor({ testPath: 'src/gone/thing.test.ts', sourcePath: 'src/gone/thing.ts', exists: () => false });
  assert.equal(missing.width, 'suite', 'a directory that is not in the copy is not claimed as the width');
  assert.match(missing.reason, /not in the copy/u);
});

test('a repair records the regression width, its path and how many tests ran', async () => {
  const root = path.join(workspacePath(WS), 'module-dir');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, '.git'), { recursive: true });
  writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feature/repair\n');
  writeFileSync(path.join(root, 'src', 'calc.js'), BUG);
  writeFileSync(path.join(root, 'src', 'calc.test.mjs'), TEST.replace('../calc.js', './calc.js'));
  const modulePatch = `--- a/src/calc.js\n+++ b/src/calc.js\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a + b; }\n`;
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'module-dir', defect: 'add() subtracts', patch: modulePatch,
    testPath: 'src/calc.test.mjs', sourcePath: 'src/calc.js', actor: 'repair-test',
  });
  assert.equal(result.ok, true, result.error);
  const regression = result.evidence['regression'] as { path: string; width: string; tests: number | null; code: number };
  assert.equal(regression.width, 'module-directory');
  assert.equal(regression.path, 'src');
  assert.equal(regression.code, 0);
  assert.equal(regression.tests, 1, 'the count is in the evidence, so the claim does not need a summary');
  const after = result.evidence['after'] as { mode: string; covered: string; tests: number | null };
  assert.equal(after.mode, 'file-wins', 'the evidence names which runner mode ran the targeted test');
  assert.notEqual(after.covered, 'not-covered', 'and it is never recorded as having run something else instead');
});

test('a regression run that cannot finish inside the budget is refused, not narrowed', async () => {
  const root = repo('too-wide');
  const result = await repairRepository({
    workspaceId: WS, repoPath: 'too-wide', defect: 'add() subtracts', patch: PATCH,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', regressionTimeoutMs: 1, actor: 'repair-test',
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'regression');
  assert.match(String(result.error), /Regression path too wide for the budget, not run to completion/u);
  assert.equal(readFileSync(path.join(root, 'calc.js'), 'utf8'), BUG, 'a refused repair never lands in the tree');
});
