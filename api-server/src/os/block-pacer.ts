import type { DatabaseSync } from 'node:sqlite';

/**
 * The block pacer: the one place that decides whether a block is due, and claims
 * the right to dispatch it in the same statement that records the claim.
 *
 * It exists because the hourly cron cannot be relied on. Between 8 and 10 December
 * 2026 wora-block.yml recorded four scheduled starts in 41 hourly slots, with gaps
 * of 9h34m, 15h51m, 13h43m and 14h32m between block starts. A block that ends can
 * therefore not assume the next slot will arrive.
 *
 * The rule is deliberately not "dispatch the next block because this one ended":
 * a block that finishes in minutes would then start another immediately, and the
 * twelve blocks of a soak would run inside an hour. The gate is the six-hour
 * boundary, and nothing else.
 */
export const PACER_ID = 'pacer';

/** The pacer's single row. One table, one row, so the claim is one statement. */
export const PACER_SCHEMA = `
CREATE TABLE IF NOT EXISTS os_block_pacer (
  id TEXT PRIMARY KEY,
  last_block_start_at TEXT NOT NULL,
  last_dispatch_at TEXT,
  dispatched_run INTEGER,
  dispatched_by_run INTEGER,
  updated_at TEXT NOT NULL
)`;

export function ensurePacerTable(db: DatabaseSync): void {
  db.exec(PACER_SCHEMA);
}

/** Hours between two ISO timestamps, or null when either cannot be read. */
export function hoursBetween(earlier: string, later: string): number | null {
  const a = Date.parse(earlier);
  const b = Date.parse(later);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return (b - a) / 3_600_000;
}

export interface DueInput {
  /** The start of the last block this pacer knows about, or null when none is recorded. */
  lastBlockStartAt: string | null;
  now: Date;
  /** The boundary in hours. Six is the soak boundary: four blocks a day. */
  dueAfterHours: number;
}

export interface DueVerdict {
  due: boolean;
  reason: string;
}

/**
 * Is a block due now? An unreadable or future timestamp is never due: a pacer that
 * cannot read its own record dispatches nothing rather than guessing.
 */
export function isBlockDue(input: DueInput): DueVerdict {
  const boundary = input.dueAfterHours;
  if (!Number.isFinite(boundary) || boundary <= 0) {
    return { due: false, reason: `the boundary of ${String(boundary)} hours is not a usable number, so nothing is dispatched` };
  }
  if (!input.lastBlockStartAt) {
    // An empty store is not the same as a due block. With no recorded history the
    // pacer cannot know whether a boundary has passed, so it records one and
    // dispatches nothing rather than starting a chain on the strength of absence.
    return { due: false, reason: 'no block start is recorded yet, so this run records one and dispatches nothing' };
  }
  const hours = hoursBetween(input.lastBlockStartAt, input.now.toISOString());
  if (hours === null) {
    return { due: false, reason: `the recorded block start (${input.lastBlockStartAt}) cannot be read as a time, so nothing is dispatched` };
  }
  if (hours < 0) {
    return { due: false, reason: `the recorded block start (${input.lastBlockStartAt}) is in the future, so nothing is dispatched` };
  }
  const rounded = hours.toFixed(2);
  if (hours >= boundary) {
    return { due: true, reason: `${rounded} hours have passed since the last block start, at or past the ${boundary}-hour boundary` };
  }
  return { due: false, reason: `${rounded} hours since the last block start is before the ${boundary}-hour boundary` };
}

export interface ClaimInput {
  now: Date;
  /** The run that would dispatch, recorded so the chain can be read back later. */
  dispatchedByRun: number;
  dueAfterHours: number;
}

export interface ClaimResult {
  claimed: boolean;
  reason: string;
  lastBlockStartAt: string | null;
}

/**
 * Decide and claim in one place. The decision is read from the row, and the claim
 * is a single conditional UPDATE, so two runs that reach this at the same moment
 * cannot both win: exactly one sees a row change, the other sees none.
 */
export function claimDispatch(db: DatabaseSync, input: ClaimInput): ClaimResult {
  ensurePacerTable(db);
  const now = input.now.toISOString();
  db.prepare('INSERT OR IGNORE INTO os_block_pacer (id, last_block_start_at, updated_at) VALUES (?, ?, ?)')
    .run(PACER_ID, now, now);
  const row = db.prepare('SELECT last_block_start_at FROM os_block_pacer WHERE id = ?').get(PACER_ID) as { last_block_start_at: string } | undefined;
  const lastBlockStartAt = row?.last_block_start_at ?? null;
  const verdict = isBlockDue({ lastBlockStartAt, now: input.now, dueAfterHours: input.dueAfterHours });
  if (!verdict.due) {
    return { claimed: false, reason: verdict.reason, lastBlockStartAt };
  }
  const update = db.prepare(
    'UPDATE os_block_pacer SET last_dispatch_at = ?, dispatched_by_run = ?, updated_at = ? WHERE id = ? AND last_dispatch_at IS NULL',
  ).run(now, input.dispatchedByRun, now, PACER_ID);
  if (Number(update.changes) !== 1) {
    return { claimed: false, reason: 'another run claimed the dispatch first, so this one dispatches nothing', lastBlockStartAt };
  }
  return { claimed: true, reason: verdict.reason, lastBlockStartAt };
}

/** Record the start of the block that just ran, so the next pacer measures from it. */
export function recordBlockStart(db: DatabaseSync, blockStartAt: string, now: Date): void {
  ensurePacerTable(db);
  const at = now.toISOString();
  db.prepare('INSERT OR IGNORE INTO os_block_pacer (id, last_block_start_at, updated_at) VALUES (?, ?, ?)')
    .run(PACER_ID, blockStartAt, at);
  db.prepare('UPDATE os_block_pacer SET last_block_start_at = ?, updated_at = ? WHERE id = ?')
    .run(blockStartAt, at, PACER_ID);
}

/** Record the dispatched run once the API has accepted the dispatch. */
export function recordDispatch(db: DatabaseSync, dispatchedRun: number, now: Date): void {
  db.prepare('UPDATE os_block_pacer SET dispatched_run = ?, updated_at = ? WHERE id = ?')
    .run(dispatchedRun, now.toISOString(), PACER_ID);
}
