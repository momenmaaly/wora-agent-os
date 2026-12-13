/**
 * File one mission into the durable backlog, and read it back.
 *
 * The backlog is the only place a mission exists before a runner picks it up, so a
 * filing that is not readable from the store afterwards did not happen. This module
 * therefore does the write and the read in one place, and refuses rather than report
 * an id it could not read back.
 *
 * It will not invent a master mission: an empty store is a finding about the store,
 * not an invitation to create a parent for the item.
 */
import { getOsDb } from './db.js';
import { addBacklogItem, getActiveMasterMission, type BacklogItem, type BacklogKind, type BacklogStatus } from './mission-runtime.js';

export interface FileMissionInput {
  workspaceId: string;
  title: string;
  objective: string;
  priority?: number;
  kind?: BacklogKind;
  track?: string | null;
  requiresModel?: boolean;
  status?: BacklogStatus;
  maxAttempts?: number;
  actor?: string;
}

export interface FiledMission {
  item: BacklogItem;
  masterId: string;
  /** Read back from the store after the insert. This is what "it persisted" means. */
  persisted: { id: string; title: string; objectiveChars: number; priority: number; status: string; kind: string; track: string | null };
}

export function fileMission(input: FileMissionInput): FiledMission {
  if (!input.workspaceId.trim()) throw new Error('a filing needs a workspace id');
  if (!input.title.trim()) throw new Error('a filing needs a title');
  if (!input.objective.trim()) throw new Error('a filing needs an objective');

  const master = getActiveMasterMission(input.workspaceId);
  if (!master) throw new Error(`no active master mission in workspace ${input.workspaceId}: nothing to file under, and this will not create one`);

  const item = addBacklogItem(input.workspaceId, master.id, {
    title: input.title,
    objective: input.objective,
    ...(input.kind ? { kind: input.kind } : {}),
    track: input.track ?? null,
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
    ...(input.requiresModel !== undefined ? { requiresModel: input.requiresModel } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.maxAttempts !== undefined ? { maxAttempts: input.maxAttempts } : {}),
  }, input.actor ?? 'file-mission');

  const row = getOsDb()
    .prepare('SELECT id, title, objective, priority, status, kind, track FROM os_master_mission_backlog WHERE id = ?')
    .get(item.id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`filed item ${item.id} could not be read back from the store: the write did not persist`);

  return {
    item,
    masterId: master.id,
    persisted: {
      id: String(row['id']),
      title: String(row['title']),
      objectiveChars: String(row['objective'] ?? '').length,
      priority: Number(row['priority']),
      status: String(row['status']),
      kind: String(row['kind']),
      track: (row['track'] as string | null) ?? null,
    },
  };
}
