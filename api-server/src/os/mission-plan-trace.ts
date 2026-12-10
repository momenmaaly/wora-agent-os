/**
 * What the plan was, and what each task did.
 *
 * A degraded mission is recorded as a count and nothing else. Block 8 of
 * 2026-12-10 ended with `"reason": "task-completion: 0/2 completed"` and neither
 * the run log nor the uploaded artifact names the two tasks, their tools or their
 * statuses. The same defect on the same commit produced 1/2 five hours earlier, so
 * the count is not even stable across attempts.
 *
 * Four different failures end in that one string: a plan whose tasks cannot be
 * done, a tool that failed, planner input that does not run, and a completion
 * check or fixture that cannot register a correct fix. The per-task rows are what
 * separates them, and until they are printed they exist only in a store that
 * leaves the runner sealed.
 *
 * This module reads those rows and formats them. It is an instrument: it does not
 * plan, run, retry or judge, and it writes nothing.
 */
import { getOsDb, parseJson } from './db.js';

export interface MissionTaskTrace {
  id: string;
  orderIndex: number;
  title: string;
  tool: string | null;
  status: string;
  runStatus: string | null;
  issues: string;
}

const MAX_ISSUES = 400;

export function readMissionTaskTrace(missionId: string, workspaceId: string): MissionTaskTrace[] {
  const db = getOsDb();
  const tasks = db.prepare(
    'SELECT id, order_index, title, tool, status FROM os_tasks WHERE mission_id = ? AND workspace_id = ? ORDER BY order_index ASC',
  ).all(missionId, workspaceId) as Array<{ id: string; order_index: number; title: string; tool: string | null; status: string }>;
  const latestRun = db.prepare(
    'SELECT status, issues FROM os_runs WHERE task_id = ? AND workspace_id = ? ORDER BY COALESCE(finished_at, started_at) DESC LIMIT 1',
  );
  return tasks.map((task) => {
    const run = latestRun.get(task.id, workspaceId) as { status?: string; issues?: string } | undefined;
    const raw = parseJson<string[]>(String(run?.issues ?? '[]'), []);
    const issues = Array.isArray(raw) ? raw.map(String).join('; ') : String(run?.issues ?? '');
    return {
      id: task.id,
      orderIndex: Number(task.order_index),
      title: task.title,
      tool: task.tool ?? null,
      status: task.status,
      runStatus: run?.status ?? null,
      issues: issues.slice(0, MAX_ISSUES),
    };
  });
}

export function formatMissionTaskTrace(missionId: string, rows: readonly MissionTaskTrace[]): string[] {
  if (!rows.length) return [`mission ${missionId} plan: no task rows were found for this mission`];
  const lines = [`mission ${missionId} plan (${rows.length} task${rows.length === 1 ? '' : 's'}):`];
  for (const row of rows) {
    const parts = [`${row.orderIndex + 1}. [${row.status}] ${row.title}`, `tool=${row.tool ?? 'none'}`];
    if (row.runStatus) parts.push(`run=${row.runStatus}`);
    if (row.issues) parts.push(`issues=${row.issues}`);
    lines.push(`  ${parts.join(' | ')}`);
  }
  return lines;
}
