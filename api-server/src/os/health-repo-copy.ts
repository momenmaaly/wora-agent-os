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

export interface RepoCopyInput {
  repoRoot: string;
  dest: string;
  branch?: string;
  /** Installed dependencies to link in, because a copy of the tree has none. */
  dependencies?: Array<{ from: string; to: string }>;
  /** The commit to copy; HEAD by default. */
  commit?: string;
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
