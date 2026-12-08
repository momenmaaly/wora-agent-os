import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anchorExecToRepository, namedRepositories } from './plan-working-directory.js';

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
