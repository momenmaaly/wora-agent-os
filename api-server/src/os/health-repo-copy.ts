/**
 * The repository copy a health mission repairs, built from what git has committed.
 *
 * A plain tree copy cannot do this job: the mission workspace lives inside the checkout
 * (`api-server/data/workspace/<id>`), so copying the repository into it means copying a
 * directory into itself, and node refuses it outright. `git archive` writes exactly the
 * tracked files and cannot recurse, which is also the right content for a mission: the
 * committed tree, not whatever a previous run left on disk.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { workspacePath } from './workspace.js';

/**
 * The repository root that contains a working directory, asked of git rather than
 * counted in `..` segments. A runner checks the repository out one directory deeper
 * than a local clone does, so `../../` from api-server landed on the parent of the
 * repository there and `git archive` failed with "not a git repository".
 */
export function repoRootFor(dir: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', timeout: 30_000 }).trim();
  } catch {
    return path.resolve(dir, '..');
  }
}

export interface RepoCopyInput {
  repoRoot: string;
  dest: string;
  branch?: string;
  /** Installed dependencies to link in, because a copy of the tree has none. */
  dependencies?: Array<{ from: string; to: string }>;
  /** The commit to copy; HEAD by default. */
  commit?: string;
}

/**
 * The repository the block's missions work in, at the one path everything agrees on.
 *
 * The health producer has always built this copy for itself, and it runs at the END of a
 * block. The drain runs at the START, so every repair mission planned in between pointed
 * its commands at `repo/<name>` inside the workspace and found nothing there: block 35's
 * five model plans all died at task one with "the command could not be started: ENOENT",
 * and the directory named in the log did not exist. Provisioning it here, before the drain,
 * is what makes the planner's instruction true.
 *
 * Returns the copy's path relative to the workspace, which is the form an objective uses.
 */
export function missionWorkspaceRepository(input: { workspaceId: string; apiDir: string; commit?: string }): string {
  const repoRoot = repoRootFor(input.apiDir);
  const workspace = workspacePath(input.workspaceId);
  const dest = path.join(workspace, 'repo', path.basename(repoRoot));
  prepareRepoCopy({
    repoRoot,
    dest,
    ...(input.commit && input.commit !== 'unknown' ? { commit: input.commit } : {}),
    dependencies: [{ from: path.join(repoRoot, 'api-server', 'node_modules'), to: path.join('api-server', 'node_modules') }],
  });
  return path.relative(workspace, dest);
}

export function prepareRepoCopy(input: RepoCopyInput): string {
  const dest = input.dest;
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const tarPath = path.join(os.tmpdir(), `wora-repo-copy-${process.pid}-${Date.now()}.tar`);
  try {
    execFileSync('git', ['-C', input.repoRoot, 'archive', '--format=tar', '-o', tarPath, input.commit ?? 'HEAD'], { timeout: 120_000 });
    execFileSync('tar', ['-xf', tarPath, '-C', dest], { timeout: 120_000 });
  } finally {
    rmSync(tarPath, { force: true });
  }
  for (const link of input.dependencies ?? []) {
    if (!existsSync(link.from)) continue;
    try { symlinkSync(link.from, path.join(dest, link.to), 'dir'); } catch { /* already there */ }
  }
  execFileSync('git', ['init', '-q', '-b', input.branch ?? 'fix/health'], { cwd: dest, timeout: 30_000 });
  execFileSync('git', ['add', '-A'], { cwd: dest, timeout: 120_000 });
  execFileSync('git', ['-c', 'user.email=health@wora', '-c', 'user.name=health', 'commit', '-qm', 'repository copy for a health mission'], { cwd: dest, timeout: 120_000 });
  return dest;
}
