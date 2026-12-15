/**
 * The repository copy the block's missions work in, made before anything is planned.
 *
 * Its own child process, like the drain and the research generator: `git archive` of the
 * checkout plus a commit in the copy takes long enough that doing it while the block holds
 * the writer lease would expire the lease's heartbeat. The block reads one line from here.
 *
 * Usage: npx tsx src/scripts/prepare-workspace-repo.ts
 * Environment:
 *   WORA_OS_WORKSPACE_ID   the workspace whose repository copy is prepared
 *   WORA_BLOCK_COMMIT      the commit the block runs on
 */
import { missionWorkspaceRepository } from '../os/health-repo-copy.js';

const startedAt = Date.now();
const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? 'window').trim() || 'window';
const commit = (process.env['WORA_BLOCK_COMMIT'] ?? '').trim() || 'unknown';

try {
  const repoDir = missionWorkspaceRepository({ workspaceId, apiDir: process.cwd(), commit });
  console.log(`REPO_COPY ${JSON.stringify({ workspaceId, repoDir, commit, ok: true, elapsedMs: Date.now() - startedAt })}`);
} catch (error) {
  // Loud and non-zero: a block whose missions have no repository to work in must say so
  // here, rather than letting every repair mission fail at its first command.
  console.log(`REPO_COPY ${JSON.stringify({ workspaceId, commit, ok: false, failure: (error instanceof Error ? error.message : String(error)).slice(0, 500), elapsedMs: Date.now() - startedAt })}`);
  process.exit(1);
}
