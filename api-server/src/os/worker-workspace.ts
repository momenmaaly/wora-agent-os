/**
 * WORA OS — does this worker poll a workspace anything actually writes to?
 *
 * The worker takes its workspace from WORA_OS_WORKSPACE_ID, while the API
 * derives its own from the signed-in session as `wora-<userId>`. When those
 * disagree the failure is silent: missions are queued in one workspace, the
 * worker polls another, nothing errors, and the queue simply never drains.
 *
 * A workspace with no rows at all is normal on a first boot — the owner has not
 * signed in yet — so an empty database is allowed. A database that already
 * contains workspaces, none of which is the configured one, is a
 * misconfiguration and should stop the worker instead of letting it idle.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export interface WorkerWorkspaceCheck {
  workspaceId: string;
  /** Workspaces that already have rows in this database. */
  knownWorkspaces: string[];
  /** The configured workspace already has rows. */
  exists: boolean;
  /** The database has workspaces, and none of them is the configured one. */
  fatal: boolean;
  reason: string;
}

/** Workspace IDs that own at least one role, agent or mission row. */
function knownWorkspaces(db: DatabaseSync): string[] {
  const rows = db.prepare(`
    SELECT workspace_id FROM os_workspace_roles
    UNION SELECT workspace_id FROM os_agents
    UNION SELECT workspace_id FROM os_missions
  `).all() as Array<{ workspace_id?: string }>;
  return [...new Set(rows.map((row) => String(row.workspace_id ?? '').trim()).filter(Boolean))].sort();
}

export function inspectWorkerWorkspace(input: {
  dbPath?: string;
  workspaceId: string;
  allowForeign?: boolean;
}): WorkerWorkspaceCheck {
  const workspaceId = input.workspaceId.trim();
  const dbPath = (input.dbPath ?? process.env['WORA_OS_DB'] ?? '').trim();
  if (!workspaceId) {
    return { workspaceId, knownWorkspaces: [], exists: false, fatal: true, reason: 'WORA_OS_WORKSPACE_ID is empty' };
  }
  if (!dbPath || dbPath === ':memory:' || !existsSync(dbPath)) {
    // The worker refuses :memory: before this point; a missing file is a fresh install.
    return { workspaceId, knownWorkspaces: [], exists: false, fatal: false, reason: 'database file does not exist yet' };
  }
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const known = knownWorkspaces(db);
    if (known.includes(workspaceId)) {
      return { workspaceId, knownWorkspaces: known, exists: true, fatal: false, reason: 'workspace has records' };
    }
    if (known.length === 0) {
      return { workspaceId, knownWorkspaces: known, exists: false, fatal: false, reason: 'database has no workspaces yet' };
    }
    const fatal = input.allowForeign !== true;
    return {
      workspaceId,
      knownWorkspaces: known,
      exists: false,
      fatal,
      reason: `database has workspaces [${known.join(', ')}] but none is "${workspaceId}"`,
    };
  } catch (error) {
    return {
      workspaceId,
      knownWorkspaces: [],
      exists: false,
      fatal: false,
      reason: `could not read the workspace list: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    db?.close();
  }
}
