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
 *
 * One exception, and it is narrow: for a mission on a built-in fixture defect the
 * task's issue text is printed again, because those issues are ours and technical
 * and a diagnosis needs them. A mission that came from a request he wrote never
 * gets its text printed, whichever way it is identified.
 */
import { getOsDb } from './db.js';
import { DEFECTS } from './fixture-defects.js';

export interface FailedMissionTask {
  id: string;
  tool: string;
  status: string;
  runCount: number;
  runs: Array<{ status: string; attempt: number; issues?: string }>;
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

interface MissionRow { id: string; status: string; updated_at: string; objective: string }

/**
 * True only for a mission the block created from its own fixture list. The objective
 * is checked against the defect list in the repository, and the owner-request track
 * is excluded outright so a request of his can never be mistaken for a fixture.
 */
export function isFixtureMission(objective: string, track: string | null): boolean {
  if (track === 'owner-request') return false;
  const text = objective.replace(/\s+/gu, ' ');
  /* The objective the block hands the planner is the defect's own text with the
     repository name substituted in, so it is matched on the two things that survive
     that substitution: the module path and the failing test's name. */
  return DEFECTS.some((defect) => text.includes(`test/${defect.module}.test.mjs`));
}
interface TaskRow { id: string; tool: string | null; status: string }
interface RunRow { status: string; attempt: number; issues?: string }

export function failedMissionsReport(workspaceId: string, hours: number, now: Date = new Date()): FailedMissionsReport {
  const db = getOsDb();
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const missions = db.prepare(
    `SELECT m.id, m.status, m.updated_at, m.objective,
            (SELECT b.track FROM os_master_mission_backlog b WHERE b.mission_id = m.id AND b.workspace_id = m.workspace_id LIMIT 1) AS track
       FROM os_missions m
      WHERE m.workspace_id = ? AND m.status = 'failed' AND m.updated_at >= ?
      ORDER BY m.updated_at DESC LIMIT 50`,
  ).all(workspaceId, since) as unknown as Array<MissionRow & { track?: string | null }>;
  const tasksFor = db.prepare('SELECT id, tool, status FROM os_tasks WHERE mission_id = ? ORDER BY order_index');
  const runsFor = db.prepare('SELECT status, attempt, issues FROM os_runs WHERE task_id = ? ORDER BY started_at');

  const report: FailedMission[] = missions.map((mission) => {
    const fixture = isFixtureMission(mission.objective, mission.track ?? null);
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
          runs: runs.map((run) => ({
            status: run.status,
            attempt: run.attempt,
            ...(fixture ? { issues: String(run.issues ?? '').slice(0, 300) } : {}),
          })),
          /* The question that matters for the accounting defect: did an attempt
             fail and a later one complete the same task? */
          failedThenCompleted: runs.some((run) => run.status === 'failed') && runs.some((run) => run.status === 'completed'),
        };
      }),
    };
  });
  return { workspaceId, hours, count: report.length, missions: report };
}
