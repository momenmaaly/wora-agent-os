/**
 * File one mission into the restored store, from a dispatch.
 *
 * The caller restores the sealed store and checkpoints it afterwards; this only
 * writes the item and reads it back. A filing that cannot be read back exits non-zero,
 * because an id printed without a row behind it is the failure this exists to catch.
 *
 * Environment:
 *   WORA_OS_DB              the restored store (file-backed; :memory: is refused)
 *   WORA_OS_WORKSPACE_ID    the workspace whose backlog receives the item
 *   WORA_MISSION_TITLE      the item's title
 *   WORA_MISSION_OBJECTIVE  the item's objective, which carries its acceptance criteria
 *   WORA_MISSION_PRIORITY   default 200: above the generic 100 the queue seeds at
 *   WORA_MISSION_KIND       research | engineering | verification | operations | recovery
 *   WORA_MISSION_TRACK      default generic
 *   WORA_MISSION_REQUIRES_MODEL  1 by default
 */
import { fileMission } from '../os/mission-filing.js';

const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? '';
if (!workspaceId) { console.error('WORA_OS_WORKSPACE_ID is required'); process.exit(2); }
if (process.env['WORA_OS_DB'] === ':memory:') {
  console.error('a filing needs the file-backed store the workflow restored; :memory: cannot be checkpointed');
  process.exit(2);
}
const title = process.env['WORA_MISSION_TITLE'] ?? '';
const objective = process.env['WORA_MISSION_OBJECTIVE'] ?? '';
const priority = Number(process.env['WORA_MISSION_PRIORITY'] ?? '200');
const kind = (process.env['WORA_MISSION_KIND'] ?? 'research') as 'research' | 'engineering' | 'verification' | 'operations' | 'recovery';
const track = process.env['WORA_MISSION_TRACK'] ?? 'generic';
const requiresModel = (process.env['WORA_MISSION_REQUIRES_MODEL'] ?? '1') !== '0';

try {
  const filed = fileMission({ workspaceId, title, objective, priority, kind, track, requiresModel, status: 'ready', actor: 'file-mission' });
  console.log(`MISSION_FILED id=${filed.persisted.id} master=${filed.masterId} priority=${filed.persisted.priority} status=${filed.persisted.status} kind=${filed.persisted.kind} track=${filed.persisted.track} objectiveChars=${filed.persisted.objectiveChars}`);
  console.log(`MISSION_PERSISTED id=${filed.persisted.id} title="${filed.persisted.title}"`);
} catch (error) {
  console.error(`MISSION_NOT_FILED ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
