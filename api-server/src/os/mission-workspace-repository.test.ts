/**
 * The repository exists in the mission workspace before a plan is allowed to name it.
 *
 * Block 35 executed eight items and repaired nothing. Five of them were model-planned with
 * a named sourcePath and a `cwd` of `repo/wora-agent-os`, and all five died at task one:
 * "the command could not be started: ENOENT". The directory they were pointed at did not
 * exist, because the only thing that ever built it is the health producer, and it runs at
 * the end of a block while the drain runs at the start. A planner that correctly names the
 * repository is not a planner that can make it appear.
 *
 * This drives the real provisioning against a real git repository, because the thing that
 * has to be true is that a directory exists with the tracked files in it and a git history
 * a repair can apply a diff to.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-mission-repo-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

/** A repository with a tracked file, which is all the copy has to carry. */
function makeRepository(name: string): string {
  const root = path.join(TMP, name);
  mkdirSync(path.join(root, 'api-server'), { recursive: true });
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  writeFileSync(path.join(root, 'api-server', 'index.ts'), 'export const value = 1;\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'fixture'], { cwd: root });
  return root;
}

const { missionWorkspaceRepository } = await import('./health-repo-copy.js');

after(() => { rmSync(TMP, { recursive: true, force: true }); });

test('the repository the plan names exists in the workspace, with its tracked files and a history', () => {
  const repoRoot = makeRepository('wora-agent-os');
  const relative = missionWorkspaceRepository({ workspaceId: 'ws-copy', apiDir: repoRoot, commit: 'HEAD' });
  assert.equal(relative, path.join('repo', 'wora-agent-os'), 'the copy lands at the path an objective names');

  const copy = path.join(process.env['WORA_WORKSPACE']!, 'ws-copy', relative);
  assert.ok(existsSync(copy), `the workspace repository must exist at ${copy}`);
  assert.equal(readFileSync(path.join(copy, 'package.json'), 'utf8'), JSON.stringify({ name: 'wora-agent-os', version: '1.0.0' }));
  assert.ok(existsSync(path.join(copy, 'api-server', 'index.ts')), 'tracked files come across');
  // code.repair applies a unified diff in this directory, so it has to be a repository.
  assert.equal(execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: copy, encoding: 'utf8' }).trim(), 'true');
});

test('preparing it twice leaves one copy rather than a copy inside the copy', () => {
  const repoRoot = makeRepository('wora-agent-os-twice');
  const first = missionWorkspaceRepository({ workspaceId: 'ws-twice', apiDir: repoRoot });
  const second = missionWorkspaceRepository({ workspaceId: 'ws-twice', apiDir: repoRoot });
  assert.equal(first, second);
  const copy = path.join(process.env['WORA_WORKSPACE']!, 'ws-twice', second);
  assert.ok(existsSync(path.join(copy, 'package.json')));
  assert.ok(!existsSync(path.join(copy, path.basename(first), path.basename(second))), 'the second run must not nest a copy inside the first');
});

test('the block prepares the repository before it drains the queue', async () => {
  // The order is the whole fix: a copy made after the drain is a copy the missions never
  // saw. The block script runs top-level code and cannot be imported, so its two call sites
  // are pinned the way the generator-before-drain order is pinned.
  const source = readFileSync(new URL('../scripts/block-run.ts', import.meta.url), 'utf8');
  const repo = source.indexOf('src/scripts/prepare-workspace-repo.ts');
  const drain = source.indexOf('const queueRun = selfTest ? null : runQueueDrain(startedAtMs);');
  assert.ok(repo > 0, 'block-run.ts must prepare the workspace repository');
  assert.ok(drain > 0, 'block-run.ts must still call the drain');
  assert.ok(repo < drain, 'the repository has to exist before the drain plans anything against it');
});
