import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-engineering-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const WS = 'wora-engineering-test';
const repo = path.join(process.env['WORA_WORKSPACE']!, WS, 'repo');
mkdirSync(path.join(repo, 'test'), { recursive: true });
writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'candidate-test', type: 'module' }));
writeFileSync(path.join(repo, 'app.mjs'), 'export const greeting = "hello";\n');
writeFileSync(path.join(repo, 'test/app.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greeting } from '../app.mjs';\ntest('greeting', () => assert.equal(greeting, 'hello world'));\n`);

const patch = `--- a/app.mjs\n+++ b/app.mjs\n@@ -1 +1 @@\n-export const greeting = "hello";\n+export const greeting = "hello world";\n`;

test('engineering cycle creates an isolated tested candidate branch without touching the source', { timeout: 60_000 }, async () => {
  const { runEngineeringCycle, listEngineeringCycles } = await import('./engineering.js');
  const before = readFileSync(path.join(repo, 'app.mjs'), 'utf8');
  const cycle = await runEngineeringCycle({
    workspaceId: WS, objective: 'Improve greeting', hypothesis: 'The greeting should name the world',
    repoPath: 'repo', patch, testPath: 'test/app.test.mjs', actor: 'test', runBaselineBenchmark: false,
  });
  assert.equal(cycle.status, 'verified-candidate', JSON.stringify(cycle));
  assert.ok(cycle.branch?.startsWith('wora/improvement-'));
  assert.deepEqual(cycle.changedFiles, ['app.mjs']);
  assert.ok(cycle.candidatePath);
  assert.ok(existsSync(path.join(process.env['WORA_WORKSPACE']!, WS, cycle.candidatePath!)));
  assert.ok(cycle.checks.some((check) => check.id === 'targeted-tests' && check.status === 'passed'));
  assert.ok(cycle.diff.includes('hello world'));
  assert.equal(readFileSync(path.join(repo, 'app.mjs'), 'utf8'), before, 'the source repository must remain untouched');
  assert.equal(listEngineeringCycles('wora-engineering-test').length, 1);
  assert.equal(listEngineeringCycles('wora-engineering-test')[0]?.status, 'verified-candidate');
});

test('engineering cycle rejects a patch that traverses outside the candidate repository', { timeout: 30_000 }, async () => {
  const { runEngineeringCycle } = await import('./engineering.js');
  const bad = `--- a/../escape.txt\n+++ b/../escape.txt\n@@ -1 +1 @@\n-x\n+y\n`;
  const cycle = await runEngineeringCycle({
    workspaceId: WS, objective: 'unsafe', hypothesis: 'unsafe path',
    repoPath: 'repo', patch: bad, testPath: 'test/app.test.mjs', actor: 'test', runBaselineBenchmark: false,
  });
  assert.equal(cycle.status, 'failed');
  assert.match(cycle.evidence['error'] as string, /unsafe|protected|path/iu);
  assert.equal(readFileSync(path.join(repo, 'app.mjs'), 'utf8'), 'export const greeting = "hello";\n');
});


const benchRepo = path.join(process.env['WORA_WORKSPACE']!, WS, 'bench-repo');
mkdirSync(path.join(benchRepo, 'test'), { recursive: true });
writeFileSync(path.join(benchRepo, 'package.json'), JSON.stringify({ name: 'bench-candidate', type: 'module' }));
writeFileSync(path.join(benchRepo, 'app.mjs'), 'export const greeting = "hello";\n');
writeFileSync(path.join(benchRepo, 'bench.mjs'), 'const score = 10;\nconsole.log(JSON.stringify({ score }));\n');
writeFileSync(path.join(benchRepo, 'test/app.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { greeting } from '../app.mjs';\ntest('greeting', () => assert.equal(greeting, 'hello'));\n`);

test('engineering cycle measures a real baseline and candidate metric', { timeout: 60_000 }, async () => {
  const { runEngineeringCycle, listEngineeringCycles } = await import('./engineering.js');
  const benchPatch = `--- a/bench.mjs\n+++ b/bench.mjs\n@@ -1,2 +1,2 @@\n-const score = 10;\n+const score = 20;\n console.log(JSON.stringify({ score }));\n`;
  const cycle = await runEngineeringCycle({
    workspaceId: WS, objective: 'Improve measured score', hypothesis: 'The candidate doubles the benchmark score',
    repoPath: 'bench-repo', patch: benchPatch, testPath: 'test/app.test.mjs', actor: 'test',
    benchmark: { script: 'bench.mjs', metric: 'score', direction: 'increase', minDelta: 5 },
  });
  assert.equal(cycle.status, 'verified-candidate', JSON.stringify(cycle));
  assert.equal(cycle.benchmark?.comparison?.baseline, 10);
  assert.equal(cycle.benchmark?.comparison?.candidate, 20);
  assert.equal(cycle.benchmark?.comparison?.delta, 10);
  assert.equal(cycle.benchmark?.comparison?.passed, true);
  assert.ok(cycle.checks.some((check) => check.id === 'benchmark-delta' && check.status === 'passed'));
  const listed = listEngineeringCycles(WS).find((item) => item.id === cycle.id);
  assert.equal(listed?.benchmark?.comparison?.candidate, 20);
});

test('engineering cycle rejects a candidate that fails its benchmark threshold', { timeout: 60_000 }, async () => {
  const { runEngineeringCycle } = await import('./engineering.js');
  const weakPatch = `--- a/bench.mjs\n+++ b/bench.mjs\n@@ -1,2 +1,2 @@\n-const score = 10;\n+const score = 11;\n console.log(JSON.stringify({ score }));\n`;
  const cycle = await runEngineeringCycle({
    workspaceId: WS, objective: 'Reject an unmeasured improvement', hypothesis: 'A one-point change is not enough',
    repoPath: 'bench-repo', patch: weakPatch, testPath: 'test/app.test.mjs', actor: 'test',
    benchmark: { script: 'bench.mjs', metric: 'score', direction: 'increase', minDelta: 5 },
  });
  assert.equal(cycle.status, 'failed');
  assert.match(String(cycle.evidence['error']), /Benchmark did not meet/u);
});

process.once('beforeExit', () => rmSync(TMP, { recursive: true, force: true }));

const symlinkRepo = path.join(process.env['WORA_WORKSPACE']!, WS, 'symlink-repo');
mkdirSync(path.join(symlinkRepo, 'test'), { recursive: true });
writeFileSync(path.join(symlinkRepo, 'package.json'), JSON.stringify({ name: 'symlink-candidate', type: 'module' }));
writeFileSync(path.join(symlinkRepo, 'app.mjs'), 'export const greeting = "hello";\n');
symlinkSync('app.mjs', path.join(symlinkRepo, 'linked-app.mjs'));

test('engineering cycle rejects candidates containing symlinks before patching', { timeout: 30_000 }, async () => {
  const { runEngineeringCycle } = await import('./engineering.js');
  const cycle = await runEngineeringCycle({
    workspaceId: WS, objective: 'Reject symlink escape', hypothesis: 'A symlink must not be followed',
    repoPath: 'symlink-repo', patch, testPath: 'test/app.test.mjs', actor: 'test', runBaselineBenchmark: false,
  });
  assert.equal(cycle.status, 'failed');
  assert.match(String(cycle.evidence['error']), /symlink/iu);
  assert.equal(readFileSync(path.join(symlinkRepo, 'app.mjs'), 'utf8'), 'export const greeting = "hello";\n');
});

const tsRepo = path.join(process.env['WORA_WORKSPACE']!, WS, 'ts-repo');
mkdirSync(path.join(tsRepo, 'test'), { recursive: true });
writeFileSync(path.join(tsRepo, 'package.json'), JSON.stringify({ name: 'ts-candidate', type: 'module' }));
writeFileSync(path.join(tsRepo, 'app.ts'), 'export const value: number = 1;\n');
writeFileSync(path.join(tsRepo, 'test/app.test.ts'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { value } from '../app.ts';\ntest('typed value', () => assert.equal(value, 2));\n`);
writeFileSync(path.join(tsRepo, 'bench.ts'), `import { value } from './app.ts';\nconsole.log(JSON.stringify({ typedPassing: value === 2 ? 1 : 0 }));\n`);

test('engineering cycle runs real TypeScript tests and benchmarks with tsx', { timeout: 60_000 }, async () => {
  const { runEngineeringCycle } = await import('./engineering.js');
  const tsPatch = `--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-export const value: number = 1;\n+export const value: number = 2;\n`;
  const cycle = await runEngineeringCycle({
    workspaceId: WS, objective: 'Enable TypeScript candidates', hypothesis: 'The candidate can run a typed test and benchmark',
    repoPath: 'ts-repo', patch: tsPatch, testPath: 'test/app.test.ts', testRuntime: 'tsx', actor: 'test',
    benchmark: { script: 'bench.ts', metric: 'typedPassing', direction: 'increase', minDelta: 1, runtime: 'tsx' },
  });
  assert.equal(cycle.status, 'verified-candidate', JSON.stringify(cycle));
  assert.ok(cycle.checks.some((check) => check.id === 'typescript-runtime' && check.status === 'passed'));
  assert.ok(cycle.checks.some((check) => check.id === 'targeted-tests' && check.status === 'passed'));
  assert.equal(cycle.benchmark?.comparison?.baseline, 0);
  assert.equal(cycle.benchmark?.comparison?.candidate, 1);
});
