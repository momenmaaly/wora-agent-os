/**
 * The copy a health mission repairs. The bug this exists for: the mission workspace
 * lives inside the checkout, so a tree copy of the repository into it is a copy into
 * itself, which node refuses with ERR_FS_CP_EINVAL - and that is exactly how the first
 * real block failed. git archive cannot recurse, so this copies what git committed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareRepoCopy, repoRootFor } from './health-repo-copy.js';

test('a repository is copied into a directory inside itself without recursing', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wora-copy-'));
  try {
    const repo = path.join(root, 'repo');
    mkdirSync(path.join(repo, 'src'), { recursive: true });
    writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(path.join(repo, '.gitignore'), 'data/\nnode_modules/\n');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
    // Untracked, and inside the repository: what a previous run would leave behind.
    mkdirSync(path.join(repo, 'data', 'workspace', 'window', 'repo'), { recursive: true });
    writeFileSync(path.join(repo, 'data', 'workspace', 'window', 'repo', 'leftover.txt'), 'x');

    const dest = path.join(repo, 'data', 'workspace', 'window', 'repo', 'wora-agent-os');
    prepareRepoCopy({ repoRoot: repo, dest });

    assert.equal(readFileSync(path.join(dest, 'src', 'a.ts'), 'utf8'), 'export const a = 1;\n');
    assert.equal(existsSync(path.join(dest, 'data')), false, 'the workspace inside the repository is not copied into itself');
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dest, encoding: 'utf8' }).trim();
    assert.equal(branch, 'fix/health');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('dependencies are linked in when they exist, and skipped when they do not', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wora-copy-'));
  try {
    const repo = path.join(root, 'repo');
    mkdirSync(path.join(repo, 'api-server', 'node_modules'), { recursive: true });
    writeFileSync(path.join(repo, 'api-server', 'index.ts'), 'x\n');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
    const dest = path.join(root, 'copy');
    prepareRepoCopy({
      repoRoot: repo, dest,
      dependencies: [
        { from: path.join(repo, 'api-server', 'node_modules'), to: path.join('api-server', 'node_modules') },
        { from: path.join(repo, 'nowhere'), to: 'nowhere' },
      ],
    });
    assert.equal(existsSync(path.join(dest, 'api-server', 'node_modules')), true);
    assert.equal(existsSync(path.join(dest, 'nowhere')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the repository root is asked of git, not counted in parent directories', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wora-root-'));
  try {
    const repo = path.join(root, 'outer', 'wora-agent-os');
    mkdirSync(path.join(repo, 'api-server'), { recursive: true });
    writeFileSync(path.join(repo, 'api-server', 'index.ts'), 'x\n');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: repo });
    assert.equal(repoRootFor(path.join(repo, 'api-server')), repo);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
