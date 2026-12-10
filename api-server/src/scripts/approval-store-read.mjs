#!/usr/bin/env node
/**
 * Read approvals, and the items parked behind them, straight out of a store file.
 *
 * Read-only on purpose. This opens the file with SQLite's own read-only flag, so it
 * cannot migrate, expire, retire or write anything. The app's open path
 * (`getOsDb`) runs versioned migrations, and two of those migrations
 * (`migrations.ts` versions 15 and 17, via `applyApprovalExpiryGuard`) expire every
 * pending approval whose time has passed. A report built on that path could destroy
 * the rows it was built to describe.
 *
 * Usage: node src/scripts/approval-store-read.mjs <db-file> [--now <iso>]
 *
 * A pending row cannot be written with a past expiry: the schema refuses it with
 * triggers (`os_approvals_pending_expiry_required` and its UPDATE twin, created in
 * `migrations.ts`). A row becomes stale only because time passes, so --now exists
 * to read the same file as of a later moment and show that state.
 * Output: one JSON document on stdout. No key, no token, no filesystem path.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const file = process.argv[2];
if (!file) { console.error('usage: approval-store-read.mjs <db-file>'); process.exit(2); }
if (!existsSync(file)) { console.error('there is no database at that path'); process.exit(2); }

const db = new DatabaseSync(file, { readOnly: true });
const has = (name) => Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
if (!has('os_approvals')) {
  console.log(JSON.stringify({ error: 'the store has no os_approvals table', tables: db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name) }, null, 2));
  process.exit(3);
}

/* The clock is the wall clock unless a caller moves it, which exists so the stale
   state can be demonstrated on a store whose rows are still inside their window.
   The effective time is printed as read_at, so a moved clock cannot be mistaken
   for a real reading. */
const nowFlag = process.argv.indexOf('--now');
const now = nowFlag > 0 && process.argv[nowFlag + 1] ? new Date(String(process.argv[nowFlag + 1])) : new Date();
if (Number.isNaN(now.getTime())) { console.error('--now needs an ISO timestamp'); process.exit(2); }
const iso = now.toISOString();
const at = (value) => {
  if (value === null || value === undefined) return null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
};

/* The two expiry paths leave different notes, so they can be told apart instead of
   guessed at: the sweep writes one sentence, the migration guard writes another. */
const expiryPath = (row) => {
  if (row.status !== 'expired') return null;
  const note = String(row.decision_note ?? '');
  if (/migration/u.test(note)) return 'migration-guard';
  if (/expired without a decision/iu.test(note)) return 'sweep';
  if (row.decided_by === 'system:approval-expiry') return 'sweep';
  if (row.decided_by === 'system:approval-expiry-migration') return 'migration-guard';
  return 'unknown';
};

const rows = db.prepare(`
  SELECT a.id, a.workspace_id, a.status, a.tool_id, a.action_class, a.action_summary, a.target, a.amount_usd,
         a.created_at, a.expires_at, a.decided_by, a.decided_at, a.decision_note, a.consumed_at,
         a.mission_id, a.task_id,
         b.id AS backlog_id, b.status AS backlog_status, b.title AS backlog_title,
         m.status AS mission_status, m.outcome_status AS mission_outcome
  FROM os_approvals a
  LEFT JOIN os_master_mission_backlog b ON b.mission_id = a.mission_id AND b.workspace_id = a.workspace_id
  LEFT JOIN os_missions m ON m.id = a.mission_id
  ORDER BY a.created_at
`).all().map((row) => {
  const expiry = at(row.expires_at);
  const decidable = row.status === 'pending' && expiry !== null && expiry > now.getTime();
  const expiryState = row.status !== 'pending'
    ? row.status
    : expiry === null ? 'pending_no_expiry'
      : decidable ? 'decidable' : 'expired_not_retired';
  return {
    ...row,
    expiry_state: expiryState,
    minutes_left: decidable ? Math.round(((expiry ?? 0) - now.getTime()) / 60_000) : null,
    expiry_path: expiryPath(row),
  };
});

/* Whether anything was ever announced, and when: the marker the tick keeps. */
let attentionMarker = null;
if (has('os_settings')) {
  const row = db.prepare("SELECT workspace_id, value, updated_at FROM os_settings WHERE key = 'approval.attention'").get();
  attentionMarker = row ? { workspace_id: row.workspace_id, value: row.value, updated_at: row.updated_at } : null;
}

const countBy = (key) => rows.reduce((acc, row) => ({ ...acc, [String(row[key])]: (acc[String(row[key])] ?? 0) + 1 }), {});
console.log(JSON.stringify({
  read_at: iso,
  approvals: rows.length,
  by_status: countBy('status'),
  by_expiry_state: countBy('expiry_state'),
  pending_decidable: rows.filter((row) => row.expiry_state === 'decidable').length,
  pending_expired_not_retired: rows.filter((row) => row.expiry_state === 'expired_not_retired').length,
  attention_marker: attentionMarker,
  rows,
}, null, 2));
