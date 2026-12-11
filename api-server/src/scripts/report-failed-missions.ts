/**
 * WORA OS — why a mission failed, read from the store the block already holds.
 *
 * A mission recorded failed with no record of what its tasks did is the reason the
 * planner failures went a day without a cause. This prints the record: for every
 * mission the workspace recorded failed inside the window, its id and status, and
 * for each task its id, tool, status and detail, with the run history that shows
 * whether a failed attempt later succeeded.
 *
 * Read-only, additive, and printed after the block's checkpoint so the store it
 * reads is the one that just ran. No behaviour change: nothing here writes.
 */
import { getOsDb } from '../os/db.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;
const hours = Math.max(1, Number(process.env['WORA_FAILED_MISSION_HOURS'] ?? '24') || 24);

interface MissionRow { id: string; status: string; updated_at: string; objective: string }
interface TaskRow { id: string; tool: string | null; status: string; detail: string }
interface RunRow { task_id: string; status: string; issues: string; attempt: number; started_at: string }

if (!workspaceId) {
  console.log('FAILED_MISSIONS report=no reason=no workspace id, so there is nothing to read');
  process.exitCode = 1;
} else {
  const db = getOsDb();
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const missions = db.prepare(
    `SELECT id, status, updated_at, objective FROM os_missions
      WHERE workspace_id = ? AND status = 'failed' AND updated_at >= ?
      ORDER BY updated_at DESC LIMIT 50`,
  ).all(workspaceId, since) as unknown as MissionRow[];
  const tasksFor = db.prepare('SELECT id, tool, status, detail FROM os_tasks WHERE mission_id = ? ORDER BY order_index');
  const runsFor = db.prepare('SELECT task_id, status, issues, attempt, started_at FROM os_runs WHERE task_id = ? ORDER BY started_at');

  const report = missions.map((mission) => {
    const tasks = tasksFor.all(mission.id) as unknown as TaskRow[];
    return {
      id: mission.id,
      status: mission.status,
      updatedAt: mission.updated_at,
      // The objective, truncated: it is what tells a reader which mission this was
      // without needing the store open in front of them.
      objective: mission.objective.slice(0, 160),
      tasks: tasks.map((task) => {
        const runs = runsFor.all(task.id) as unknown as RunRow[];
        return {
          id: task.id,
          tool: task.tool ?? '',
          status: task.status,
          detail: task.detail.slice(0, 300),
          runs: runs.map((run) => ({ status: run.status, attempt: run.attempt, issues: run.issues.slice(0, 300) })),
          // The question that matters for the accounting defect: did an attempt
          // fail and a later one complete the same task?
          failedThenCompleted: runs.some((run) => run.status === 'failed') && runs.some((run) => run.status === 'completed'),
        };
      }),
    };
  });
  console.log(`FAILED_MISSIONS ${JSON.stringify({ workspaceId, hours, count: report.length, missions: report })}`);
}
