/**
 * The objective the owner wrote, in his own words, held as the master mission.
 *
 * It lives here rather than in a message so the system carries it: every block reads
 * the same row, and the generator derives work from it instead of from a prompt sent
 * that day. It is written once per workspace: a block that finds the row already
 * carrying this text does not write a new version of it.
 */
import { getOsDb } from './db.js';

export const LAB_MASTER_KEY = 'wora-global-lab';
export const LAB_MASTER_TITLE = 'Wora Global: a research laboratory that improves itself';

export const LAB_OBJECTIVE = [
  'Act as a complete research laboratory that improves itself. Discover something new every day. Build your own algorithms rather than only applying known ones. Acquire the knowledge you need yourself, from the world, at speed. You are responsible for building Wora Global, for launching it, and for marketing it, and for everything in it. No limits are placed on what you may think about or propose, including a new programming language, a new way of thinking, or new science, if that is what the work requires. One bound holds over all of it: nothing counts as discovered, fixed or achieved until a judge outside your control says so.',
].join('\n');

export interface LabMaster { id: string; created: boolean; changed: boolean; version: number }

/** Register the master mission if it is absent or carrying a different text. */
export function ensureLabMasterMission(workspaceId: string, register: (input: { key: string; title: string; objective: string }) => { id: string; version: number }, actor = 'owner-objective'): LabMaster {
  const existing = getOsDb().prepare('SELECT id, objective, version FROM os_master_missions WHERE workspace_id = ? AND mission_key = ?').get(workspaceId, LAB_MASTER_KEY) as { id?: string; objective?: string; version?: number } | undefined;
  if (existing?.id && String(existing.objective ?? '').trim() === LAB_OBJECTIVE.trim()) {
    return { id: String(existing.id), created: false, changed: false, version: Number(existing.version ?? 1) };
  }
  const registered = register({ key: LAB_MASTER_KEY, title: LAB_MASTER_TITLE, objective: LAB_OBJECTIVE });
  return { id: registered.id, created: !existing?.id, changed: Boolean(existing?.id), version: registered.version };
}
