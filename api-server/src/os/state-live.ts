/**
 * The live state the office page reads: `state/live.json`.
 *
 * Written from the store the run read back, not from what the run meant to do,
 * so the page shows what the run actually saw. Every status here is one of the
 * store's own strings. The one rule that is not the store's own is the one the
 * mission-verdict fix exists for: a mission whose tasks are all terminal must
 * never be written as running, or this file carries the defect to the page.
 */
import { getOsDb } from './db.js';
import { readQueue, OPEN_STATUSES } from './queue-block.js';

export interface LiveTask {
  id: string;
  tool: string;
  status: string;
  detail: string;
}

export interface LiveMission {
  id: string;
  objective: string;
  status: string;
  updatedAt: string;
  tasks: LiveTask[];
}

export interface LiveAgent {
  name: string;
  status: string;
  doing: string | null;
}

export interface LiveState {
  writtenAt: string;
  runId: string;
  missions: LiveMission[];
  queue: { depth: number; front: { id: string; title: string; status: string } | null };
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
    'SELECT id, objective, status, updated_at FROM os_missions WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ?',
  ).all(workspaceId, limit) as Array<{ id: string; objective: string; status: string; updated_at: string }>;
  const taskStatement = db.prepare('SELECT id, tool, specialization, status, detail FROM os_tasks WHERE mission_id = ? ORDER BY order_index ASC');

  const missions: LiveMission[] = missionRows.map((mission) => {
    const tasks = (taskStatement.all(mission.id) as Array<{ id: string; tool: string | null; specialization: string; status: string; detail: string }>)
      .map((task) => ({ id: task.id, tool: task.tool ?? task.specialization, status: task.status, detail: task.detail }));
    /* Only a running mission is corrected: paused and cancelled missions are
       decisions of their own and finalizeMission leaves them alone. */
    const settled = mission.status === 'running' ? settledMissionStatus(tasks) : null;
    return { id: mission.id, objective: mission.objective, status: settled ?? mission.status, updatedAt: mission.updated_at, tasks };
  });

  const queue = readQueue(workspaceId);
  const depth = queue.items.filter((item) => OPEN_STATUSES.has(item.status)).length;
  const next = queue.items.find((item) => item.status === 'ready' || item.status === 'pending') ?? null;

  const agentRows = db.prepare('SELECT id, name, status FROM os_agents WHERE workspace_id = ? ORDER BY name ASC').all(workspaceId) as Array<{ id: string; name: string; status: string }>;
  const doingStatement = db.prepare("SELECT title FROM os_tasks WHERE workspace_id = ? AND agent_id = ? AND status = 'running' ORDER BY updated_at DESC LIMIT 1");
  const agents: LiveAgent[] = agentRows.map((agent) => ({
    name: agent.name,
    status: agent.status,
    doing: (doingStatement.get(workspaceId, agent.id) as { title?: string } | undefined)?.title ?? null,
  }));

  return {
    writtenAt: options.writtenAt,
    runId: options.runId,
    missions,
    queue: { depth, front: next ? { id: next.id, title: next.title, status: next.status } : null },
    agents,
  };
}
