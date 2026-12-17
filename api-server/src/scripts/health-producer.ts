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
import path from 'node:path';
import { getActiveMasterMission, addBacklogItem } from '../os/mission-runtime.js';
import { prepareRepoCopy, repoRootFor } from '../os/health-repo-copy.js';
import { measureHealth, recordHealth, type Runner } from '../os/health-producer.js';
import { workspacePath } from '../os/workspace.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? 'window').trim() || 'window';
const commit = (process.env['WORA_BLOCK_COMMIT'] ?? '').trim() || 'unknown';
const apiDir = process.cwd();
// Asked of git, not counted in `..`: on the runner the checkout is one level deeper.
const repoRoot = repoRootFor(apiDir);
const budgetMs = Math.max(60_000, Number(process.env['WORA_HEALTH_BUDGET_MS'] ?? '2700000') || 2_700_000);
const startedAt = Date.now();

const run: Runner = (command, args, options) => {
  const result = spawnSync(command, args, { cwd: options.cwd, encoding: 'utf8', timeout: options.timeoutMs, maxBuffer: 64 * 1024 * 1024, env: options.env ?? process.env });
  const timedOut = Boolean(result.error && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
  return { code: timedOut ? 124 : (typeof result.status === 'number' ? result.status : 1), output: `${result.stdout ?? ''}${result.stderr ?? ''}`, timedOut };
};

/**
 * The repository copy a filed item points at. A mission cannot repair the checkout the
 * block itself runs in, so it gets a copy of the committed tree with its own branch and
 * the installed dependencies linked in, which is what makes the suite runnable there.
 */
function prepareCopy(): string {
  const workspace = workspacePath(workspaceId);
  const dest = prepareRepoCopy({
    repoRoot,
    dest: path.join(workspace, 'repo', 'wora-agent-os'),
    dependencies: [{ from: path.join(repoRoot, 'api-server', 'node_modules'), to: path.join('api-server', 'node_modules') }],
  });
  return path.relative(workspace, dest);
}

const repoDir = prepareCopy();
const remaining = Math.max(60_000, budgetMs - (Date.now() - startedAt));
// Measured first, with no store open: the checks block for minutes and a writer lease
// held across them expires, because its heartbeat cannot fire while the loop is blocked.
const measured = measureHealth({
  workspaceId, commit, apiDir, repoDir, run,
  typecheckTimeoutMs: Math.min(600_000, remaining),
  suiteTimeoutMs: Math.min(2_400_000, remaining),
  buildTimeoutMs: Math.min(600_000, remaining),
  retestTimeoutMs: 300_000,
});

const master = getActiveMasterMission(workspaceId);
const report = recordHealth({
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
}, measured);

console.log(`HEALTH ${JSON.stringify({ ...report, repoDir, masterId: master?.id ?? null, elapsedMs: Date.now() - startedAt })}`);
/* One line per category, all four every time, with the files in each. The count above is the sum of
   these lines, and a reader can check that without opening the store. On 17 December the payload
   printed 24 failures, named two flaky files and one order-dependent file, and the five files that
   had entered the count were inside a bucket that printed a number and no names. */
for (const category of report.categories) console.log(`HEALTH_CATEGORY ${JSON.stringify(category)}`);
console.log(`HEALTH_DELTA ${JSON.stringify(report.delta)}`);
for (const item of report.filedList) console.log(`HEALTH_FILED ${JSON.stringify(item)}`);
for (const item of report.notFiled) console.log(`HEALTH_NOT_FILED ${JSON.stringify(item)}`);
if (!master) console.log('HEALTH_NOT_FILED {"why":"no active master mission in this workspace, so nothing could be filed"}');
