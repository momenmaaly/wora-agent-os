#!/usr/bin/env node
/**
 * Read-only inspection of the queue store, for evidence taken from the store rather
 * than from a run's own claims.
 *
 * Prints one JSON object on stdout and one compact line, so a workflow can both read
 * the counts and keep the whole state in the log. It never writes: the database is
 * opened read-only, so running it cannot change the thing it is measuring.
 *
 * Usage: store-inspect.mjs [label]
 * Env:   WORA_OS_DB, WORA_OS_WORKSPACE_ID
 */
import { DatabaseSync } from 'node:sqlite';

const label = process.argv[2] ?? 'store';
const dbPath = process.env['WORA_OS_DB'] ?? '';
const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? '';
if (!dbPath) { console.error('WORA_OS_DB is required'); process.exit(2); }
if (!workspaceId) { console.error('WORA_OS_WORKSPACE_ID is required'); process.exit(2); }

const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  const items = db.prepare(`SELECT id, title, status, mission_id, attempts, max_attempts, priority, created_at, updated_at
    FROM os_master_mission_backlog WHERE workspace_id = ? ORDER BY created_at, id`).all(workspaceId);
  const missions = db.prepare(`SELECT id, status, outcome_status, created_at, updated_at
    FROM os_missions WHERE workspace_id = ? ORDER BY created_at, id`).all(workspaceId);
  const approvals = db.prepare(`SELECT id, mission_id, status, tool_id, action_class
    FROM os_approvals WHERE workspace_id = ? ORDER BY created_at, id`).all(workspaceId);

  const byStatus = {};
  for (const item of items) byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;

  const state = {
    label,
    workspaceId,
    dbPath,
    inspectedAt: new Date().toISOString(),
    counts: { items: items.length, byStatus, missions: missions.length, approvals: approvals.length },
    items,
    missions,
    approvals,
  };
  console.log(JSON.stringify(state, null, 2));
  console.log(`STORE-STATE ${label} items=${items.length} missions=${missions.length} approvals=${approvals.length} `
    + `byStatus=${Object.entries(byStatus).map(([k, v]) => `${k}:${v}`).join(',') || 'none'}`);
} finally {
  db.close();
}
