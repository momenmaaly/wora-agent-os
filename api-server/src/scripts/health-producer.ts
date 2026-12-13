/**
 * The block's own checks, run as a producer: typecheck, the suite, the build.
 *
 * A failure that happens twice on the same commit becomes a backlog item whose
 * objective we wrote; a failure that does not happen twice is recorded as flaky and
 * never filed. Nothing from the repository's own text reaches a mission input: the
 * objective names the file, the failure class and the fingerprint, and the mission
 * runs the file to see the failure for itself.
 *
 * It prints one HEALTH line and, for anything it could not file, a HEALTH_NOT_FILED
 * line. A check that fails is the producer working, not the producer breaking, so the
 * exit code stays zero unless the producer itself could not run.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { getActiveMasterMission, addBacklogItem } from '../os/mission-runtime.js';
import { produceHealth, type Runner } from '../os/health-producer.js';
import { workspacePath } from '../os/workspace.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? 'window').trim() || 'window';
const commit = (process.env['WORA_BLOCK_COMMIT'] ?? '').trim() || 'unknown';
const apiDir = process.cwd();
const repoRoot = path.resolve(apiDir, '..', '..');
const budgetMs = Math.max(60_000, Number(process.env['WORA_HEALTH_BUDGET_MS'] ?? '2700000') || 2_700_000);
const startedAt = Date.now();

const run: Runner = (command, args, options) => {
  const result = spawnSync(command, args, { cwd: options.cwd, encoding: 'utf8', timeout: options.timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const timedOut = Boolean(result.error && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
  return { code: timedOut ? 124 : (typeof result.status === 'number' ? result.status : 1), output: `${result.stdout ?? ''}${result.stderr ?? ''}`, timedOut };
};

/**
 * The repository copy a filed item points at. A mission cannot repair the checkout the
 * block itself runs in, so it gets a copy with its own branch and the installed
 * dependencies linked in, which is what makes the suite runnable there.
 */
function prepareRepoCopy(): string {
  const dest = path.join(workspacePath(workspaceId), 'repo', 'wora-agent-os');
  mkdirSync(dest, { recursive: true });
  cpSync(repoRoot, dest, {
    recursive: true,
    filter: (source) => !/(?:^|\/)(?:\.git|node_modules|data|dist)(?:\/|$)/u.test(source.slice(repoRoot.length)),
  });
  const dependencies = path.join(repoRoot, 'api-server', 'node_modules');
  if (existsSync(dependencies)) {
    try { symlinkSync(dependencies, path.join(dest, 'api-server', 'node_modules'), 'dir'); } catch { /* already linked */ }
  }
  spawnSync('git', ['init', '-q', '-b', 'fix/health'], { cwd: dest, timeout: 30_000 });
  spawnSync('git', ['add', '-A'], { cwd: dest, timeout: 120_000 });
  spawnSync('git', ['-c', 'user.email=health@wora', '-c', 'user.name=health', 'commit', '-qm', 'repository copy for a health mission'], { cwd: dest, timeout: 120_000 });
  return path.relative(workspacePath(workspaceId), dest);
}

const repoDir = prepareRepoCopy();
const master = getActiveMasterMission(workspaceId);
const remaining = Math.max(60_000, budgetMs - (Date.now() - startedAt));
const report = produceHealth({
  workspaceId, commit, apiDir, repoDir, run,
  typecheckTimeoutMs: Math.min(600_000, remaining),
  suiteTimeoutMs: Math.min(2_400_000, remaining),
  buildTimeoutMs: Math.min(600_000, remaining),
  retestTimeoutMs: 300_000,
  file: (failure, objective, title) => {
    if (!master) return null;
    const item = addBacklogItem(workspaceId, master.id, {
      title, objective, kind: 'engineering', requiresModel: true, priority: 120,
    }, 'health-producer');
    return item.id;
  },
});

console.log(`HEALTH ${JSON.stringify({ ...report, repoDir, masterId: master?.id ?? null, elapsedMs: Date.now() - startedAt })}`);
for (const item of report.notFiled) console.log(`HEALTH_NOT_FILED ${JSON.stringify(item)}`);
if (!master) console.log('HEALTH_NOT_FILED {"why":"no active master mission in this workspace, so nothing could be filed"}');
