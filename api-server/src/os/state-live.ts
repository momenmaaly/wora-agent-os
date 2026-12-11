/**
 * The live state the office page reads: `state/live.json`.
 *
 * Written from the store the run read back, not from what the run meant to do,
 * so the page shows what the run actually saw. Every status here is one of the
 * store's own strings. The one rule that is not the store's own is the one the
 * mission-verdict fix exists for: a mission whose tasks are all terminal must
 * never be written as running, or this file carries the defect to the page.
 *
 * This file is published: the repository is public, so anything in it is readable
 * by anyone, and a commit keeps it in history. So it carries structure, never
 * prose. A mission objective, a task detail and a task title are all text a person
 * wrote or a planner derived from it - once he writes a request to the bot, that
 * is his own words - so none of them appear here. The store keeps them.
 */
import { getOsDb } from './db.js';
import { readQueue, OPEN_STATUSES } from './queue-block.js';

export interface LiveTask {
  id: string;
  tool: string;
  status: string;
}

export interface LiveMission {
  id: string;
  status: string;
  updatedAt: string;
  taskCount: number;
  tasks: LiveTask[];
}

export interface LiveAgent {
  name: string;
  status: string;
}

export interface LiveState {
  writtenAt: string;
  runId: string;
  missions: LiveMission[];
  queue: { depth: number };
  agents: LiveAgent[];
}

/** Statuses a task never leaves. */
export const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed', 'cancelled', 'blocked']);

/**
 * The status a mission must carry once every one of its tasks is terminal, or
 * null while any task can still move. Mirrors finalizeMission's rule, so the
 * file and the store agree instead of the file inventing a vocabulary.
 */
export function settledMissionStatus(tasks: Array<{ status: string; detail: string }>): string | null {
  if (!tasks.length) return null;
  if (tasks.some((task) => !TERMINAL_TASK_STATUSES.has(task.status))) return null;
  if (tasks.every((task) => task.status === 'completed')) return 'completed';
  if (tasks.some((task) => task.status === 'blocked' && task.detail.startsWith('awaiting_approval:'))) return 'awaiting_approval';
  return 'failed';
}

/**
 * Read the state a page should show. The database is whatever WORA_OS_DB points
 * at, which in the block is the copy it just read back from the store.
 */
export function buildLiveState(
  workspaceId: string,
  options: { runId: string; writtenAt: string; missionLimit?: number },
): LiveState {
  const db = getOsDb();
  const limit = options.missionLimit ?? 12;
  const missionRows = db.prepare(
    'SELECT id, status, updated_at FROM os_missions WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ?',
  ).all(workspaceId, limit) as Array<{ id: string; status: string; updated_at: string }>;
  const taskStatement = db.prepare('SELECT id, tool, specialization, status, detail FROM os_tasks WHERE mission_id = ? ORDER BY order_index ASC');

  const missions: LiveMission[] = missionRows.map((mission) => {
    const rows = taskStatement.all(mission.id) as Array<{ id: string; tool: string | null; specialization: string; status: string; detail: string }>;
    /* The settle rule reads status and detail; the file carries neither the detail
       nor anything else he or the planner wrote. */
    const settled = mission.status === 'running' ? settledMissionStatus(rows) : null;
    const tasks: LiveTask[] = rows.map((task) => ({ id: task.id, tool: task.tool ?? task.specialization, status: task.status }));
    return { id: mission.id, status: settled ?? mission.status, updatedAt: mission.updated_at, taskCount: tasks.length, tasks };
  });

  const queue = readQueue(workspaceId);
  const depth = queue.items.filter((item) => OPEN_STATUSES.has(item.status)).length;

  /* A name and a status: the task each agent is doing is a title, and a title is
     planner text derived from the objective, so it stays in the store. */
  const agentRows = db.prepare('SELECT name, status FROM os_agents WHERE workspace_id = ? ORDER BY name ASC').all(workspaceId) as Array<{ name: string; status: string }>;
  const agents: LiveAgent[] = agentRows.map((agent) => ({ name: agent.name, status: agent.status }));

  return {
    writtenAt: options.writtenAt,
    runId: options.runId,
    missions,
    queue: { depth },
    agents,
  };
}
