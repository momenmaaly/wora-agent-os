import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anchorArtifactToRepository, anchorExecToRepository, anchorTaskInput, namedRepositories } from './plan-working-directory.js';

function workspace(...repositories: string[]): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wora-anchor-'));
  for (const name of repositories) {
    mkdirSync(path.join(root, name), { recursive: true });
    writeFileSync(path.join(root, name, 'package.json'), '{}');
  }
  return root;
}

test('an exec task planned at the workspace root runs in the repository the objective names', () => {
  const root = workspace('mri');
  const plan = [{ tool: 'cloud.exec', toolInput: { command: 'npm test' } }, { tool: 'code.repair', toolInput: { repoPath: 'mri' } }, { tool: 'cloud.exec', toolInput: { command: 'npm test', cwd: '.' } }];
  const { tasks, anchored } = anchorExecToRepository(root, 'Fix the alias default in the mri repository', plan);
  assert.equal(tasks[0]!.toolInput!['cwd'], 'mri');
  assert.equal(tasks[2]!.toolInput!['cwd'], 'mri');
  assert.equal(tasks[1]!.toolInput!['cwd'], undefined, 'only cloud.exec is anchored');
  assert.deepEqual(anchored.map((a) => a.index), [0, 2]);
  rmSync(root, { recursive: true, force: true });
});

test('a working directory the model chose is never overridden', () => {
  const root = workspace('mri', 'other');
  const { tasks, anchored } = anchorExecToRepository(root, 'Fix mri', [{ tool: 'cloud.exec', toolInput: { command: 'npm test', cwd: 'other' } }]);
  assert.equal(tasks[0]!.toolInput!['cwd'], 'other');
  assert.equal(anchored.length, 0);
  rmSync(root, { recursive: true, force: true });
});

test('nothing is anchored when the objective names no repository, or more than one', () => {
  const root = workspace('mri', 'sade');
  const plan = [{ tool: 'cloud.exec', toolInput: { command: 'npm test' } }];
  assert.equal(anchorExecToRepository(root, 'Make the tests pass', plan).anchored.length, 0);
  assert.equal(anchorExecToRepository(root, 'Compare mri and sade', plan).anchored.length, 0);
  assert.deepEqual(namedRepositories(root, 'a submission is not mri-like'), [], 'a longer name that merely contains it does not match');
  rmSync(root, { recursive: true, force: true });
});

test('a verify_artifact artifact that exists only inside the named repository runs in that repository', () => {
  const root = workspace('mri');
  mkdirSync(path.join(root, 'mri', 'lib'), { recursive: true });
  writeFileSync(path.join(root, 'mri', 'lib', 'index.js'), 'module.exports = 1;\n');
  const plan: Array<{ tool: string; toolInput: Record<string, unknown> }> = [{ tool: 'cloud.verify_artifact', toolInput: { path: 'lib/index.js', command: 'npm test lib/index.js' } }];
  const { tasks, anchored } = anchorArtifactToRepository(root, 'Fix the defect in the mri repository', plan);
  assert.equal(tasks[0]!.toolInput!['cwd'], 'mri', 'the command runs where the package.json is');
  assert.equal(tasks[0]!.toolInput!['path'], 'lib/index.js', 'and the path stays relative to that directory, so the two agree');
  assert.equal(tasks[0]!.toolInput!['command'], 'npm test lib/index.js', 'a command that named the repository prefix is rewritten to the directory it now runs in');
  const prefixed: Array<{ tool: string; toolInput: Record<string, unknown> }> = [{ tool: 'cloud.verify_artifact', toolInput: { path: 'lib/index.js', command: 'node --test test/index.js && grep -c add mri/lib/index.js' } }];
  assert.equal(anchorArtifactToRepository(root, 'Fix the defect in the mri repository', prefixed).tasks[0]!.toolInput!['command'], 'node --test test/index.js && grep -c add lib/index.js');
  const elsewhere: Array<{ tool: string; toolInput: Record<string, unknown> }> = [{ tool: 'cloud.verify_artifact', toolInput: { path: 'lib/index.js', command: 'node --test test/index.js && cat mri/lib/index.js' } }];
  assert.equal(anchorArtifactToRepository(root, 'Fix the defect in the mri repository', elsewhere).tasks[0]!.toolInput!['command'], 'node --test test/index.js && cat lib/index.js');
  assert.deepEqual(anchored, [{ index: 0, cwd: 'mri' }]);
  rmSync(root, { recursive: true, force: true });
});

test('a verify_artifact artifact that is where the tool looks, or nowhere, is left alone', () => {
  const root = workspace('mri');
  mkdirSync(path.join(root, 'mri'), { recursive: true });
  writeFileSync(path.join(root, 'report.md'), 'x\n');
  const atRoot: Array<{ tool: string; toolInput: Record<string, unknown> }> = [{ tool: 'cloud.verify_artifact', toolInput: { path: 'report.md', command: 'cat report.md' } }];
  assert.equal(anchorArtifactToRepository(root, 'Fix mri', atRoot).anchored.length, 0);
  const missing: Array<{ tool: string; toolInput: Record<string, unknown> }> = [{ tool: 'cloud.verify_artifact', toolInput: { path: 'nope.js', command: 'node --test nope.js' } }];
  assert.equal(anchorArtifactToRepository(root, 'Fix mri', missing).anchored.length, 0, 'a path in neither place is the plan\'s own error, not ours to invent');
  const chosen: Array<{ tool: string; toolInput: Record<string, unknown> }> = [{ tool: 'cloud.verify_artifact', toolInput: { path: 'lib/index.js', command: 'npm test lib/index.js', cwd: 'other' } }];
  assert.equal(anchorArtifactToRepository(root, 'Fix mri', chosen).anchored.length, 0, 'a directory the model chose is never overridden');
  assert.equal(anchorArtifactToRepository(root, 'Fix mri', [{ tool: 'cloud.exec', toolInput: { path: 'lib/index.js' } }]).anchored.length, 0, 'only verify_artifact is anchored');
  rmSync(root, { recursive: true, force: true });
});

test('a re-planned task input is anchored the same way as a planned one', () => {
  const root = workspace('mri');
  mkdirSync(path.join(root, 'mri', 'lib'), { recursive: true });
  writeFileSync(path.join(root, 'mri', 'lib', 'index.js'), 'module.exports = 1;\n');
  const verify = anchorTaskInput(root, 'Fix the defect in the mri repository', 'cloud.verify_artifact', { path: 'lib/index.js', command: 'npm test lib/index.js' });
  assert.equal(verify.anchored, true);
  assert.equal(verify.input['cwd'], 'mri');
  assert.equal(verify.input['path'], 'lib/index.js');
  const exec = anchorTaskInput(root, 'Fix the defect in the mri repository', 'cloud.exec', { command: 'npm test', cwd: '.' });
  assert.equal(exec.input['cwd'], 'mri');
  const untouched = anchorTaskInput(root, 'Fix the defect in the mri repository', 'text.extract_summary', { text: 'x' });
  assert.equal(untouched.anchored, false);
  assert.deepEqual(untouched.input, { text: 'x' });
  rmSync(root, { recursive: true, force: true });
});
