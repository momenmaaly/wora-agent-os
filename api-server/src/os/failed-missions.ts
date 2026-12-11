/**
 * Why a mission failed, as a line a stranger can read.
 *
 * The block prints this into a public workflow log, so it carries structure and
 * never prose: a mission objective and a task detail are text a person wrote, and
 * once he writes a request to the bot that text is his own words. The store keeps
 * all of it, sealed and private, and a diagnosis that needs the words is done
 * there, not here.
 *
 * What survives is everything a reader needs to know what happened: which mission,
 * what state it is in, which task, which tool, what the task and its runs ended as,
 * and whether a failed attempt was later completed by another one.
 */
import { getOsDb } from './db.js';

export interface FailedMissionTask {
  id: string;
  tool: string;
  status: string;
  runCount: number;
  runs: Array<{ status: string; attempt: number }>;
  failedThenCompleted: boolean;
}

export interface FailedMission {
  id: string;
  status: string;
  updatedAt: string;
  taskCount: number;
  tasks: FailedMissionTask[];
}

export interface FailedMissionsReport {
  workspaceId: string;
  hours: number;
  count: number;
  missions: FailedMission[];
}

interface MissionRow { id: string; status: string; updated_at: string }
interface TaskRow { id: string; tool: string | null; status: string }
interface RunRow { status: string; attempt: number }

export function failedMissionsReport(workspaceId: string, hours: number, now: Date = new Date()): FailedMissionsReport {
  const db = getOsDb();
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const missions = db.prepare(
    `SELECT id, status, updated_at FROM os_missions
      WHERE workspace_id = ? AND status = 'failed' AND updated_at >= ?
      ORDER BY updated_at DESC LIMIT 50`,
  ).all(workspaceId, since) as unknown as MissionRow[];
  const tasksFor = db.prepare('SELECT id, tool, status FROM os_tasks WHERE mission_id = ? ORDER BY order_index');
  const runsFor = db.prepare('SELECT status, attempt FROM os_runs WHERE task_id = ? ORDER BY started_at');

  const report: FailedMission[] = missions.map((mission) => {
    const tasks = tasksFor.all(mission.id) as unknown as TaskRow[];
    return {
      id: mission.id,
      status: mission.status,
      updatedAt: mission.updated_at,
      taskCount: tasks.length,
      tasks: tasks.map((task) => {
        const runs = runsFor.all(task.id) as unknown as RunRow[];
        return {
          id: task.id,
          tool: task.tool ?? '',
          status: task.status,
          runCount: runs.length,
          runs: runs.map((run) => ({ status: run.status, attempt: run.attempt })),
          /* The question that matters for the accounting defect: did an attempt
             fail and a later one complete the same task? */
          failedThenCompleted: runs.some((run) => run.status === 'failed') && runs.some((run) => run.status === 'completed'),
        };
      }),
    };
  });
  return { workspaceId, hours, count: report.length, missions: report };
}
