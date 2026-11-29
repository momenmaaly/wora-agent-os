import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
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

process.once('beforeExit', () => rmSync(TMP, { recursive: true, force: true }));
