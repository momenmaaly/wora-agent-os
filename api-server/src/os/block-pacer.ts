import type { DatabaseSync } from 'node:sqlite';

/**
 * The block pacer: when a block is due, and who owns the boundary.
 *
 * Two workflows use this. The block workflow asks `isBlockDue` at its first step and
 * exits in seconds when the answer is no, so a cron fire that arrives early costs
 * nothing. The pacer workflow claims the next boundary, sleeps until it, and dispatches
 * the block. The claim is keyed on the boundary itself, so two pacers cannot both own
 * one boundary: the second insert changes no row and that pacer exits.
 *
 * Why the boundary is the gate and not "the block ended": blocks end in minutes, so a
 * pacer that dispatched at every block's end would run twelve blocks inside an hour.
 * That is a loop, not a soak. Measured on 10 December 2026, the hourly cron produced
 * four scheduled starts in 41 slots, with gaps of 9h34m, 15h51m, 13h43m and 14h32m
 * between block starts, which is why a second, self-driven mechanism is wanted at all.
 */
export const BOUNDARY_HOURS = 6;

export const PACER_SCHEMA = `
CREATE TABLE IF NOT EXISTS os_block_starts (
  block_start_at TEXT PRIMARY KEY,
  recorded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS os_block_boundaries (
  boundary_at TEXT PRIMARY KEY,
  claimed_at TEXT NOT NULL,
  claimed_by_run INTEGER,
  dispatched_run INTEGER,
  note TEXT
)`;

export function ensurePacerTables(db: DatabaseSync): void {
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
  /** The start of the last block that ran, or null when none is recorded. */
  lastBlockStartAt: string | null;
  now: Date;
  dueAfterHours?: number;
}

export interface DueVerdict {
  due: boolean;
  reason: string;
}

/**
 * Is a block due now? An unreadable or future timestamp is never due, and neither is a
 * store with no recorded block start: absence is not a due block.
 */
export function isBlockDue(input: DueInput): DueVerdict {
  const boundary = input.dueAfterHours ?? BOUNDARY_HOURS;
  if (!Number.isFinite(boundary) || boundary <= 0) {
    return { due: false, reason: `the boundary of ${String(boundary)} hours is not a usable number, so nothing runs` };
  }
  if (!input.lastBlockStartAt) {
    return { due: false, reason: 'no block start is recorded yet, so nothing shows that a boundary has passed' };
  }
  const hours = hoursBetween(input.lastBlockStartAt, input.now.toISOString());
  if (hours === null) {
    return { due: false, reason: `the recorded block start (${input.lastBlockStartAt}) cannot be read as a time` };
  }
  if (hours < 0) {
    return { due: false, reason: `the recorded block start (${input.lastBlockStartAt}) is in the future` };
  }
  const rounded = hours.toFixed(2);
  if (hours >= boundary) {
    return { due: true, reason: `${rounded} hours have passed since the last block start, at or past the ${boundary}-hour boundary` };
  }
  return { due: false, reason: `${rounded} hours since the last block start is before the ${boundary}-hour boundary` };
}

/** The start of the last block that ran, or null. */
export function lastBlockStart(db: DatabaseSync): string | null {
  ensurePacerTables(db);
  const row = db.prepare('SELECT MAX(block_start_at) AS at FROM os_block_starts').get() as { at: string | null } | undefined;
  return row?.at ?? null;
}

/**
 * Record a block start. Called only when a block has decided it is due, so the gate
 * always measures from the previous block rather than from itself.
 */
export function recordBlockStart(db: DatabaseSync, blockStartAt: string, now: Date): void {
  ensurePacerTables(db);
  if (hoursBetween(blockStartAt, now.toISOString()) === null) {
    throw new Error(`block start is not a time: ${blockStartAt}`);
  }
  db.prepare('INSERT OR IGNORE INTO os_block_starts (block_start_at, recorded_at) VALUES (?, ?)')
    .run(blockStartAt, now.toISOString());
}

/** The boundary that follows a block start: start plus the boundary, in ISO form. */
export function nextBoundary(lastBlockStartAt: string, boundaryHours: number = BOUNDARY_HOURS): string | null {
  const at = Date.parse(lastBlockStartAt);
  if (!Number.isFinite(at) || !Number.isFinite(boundaryHours) || boundaryHours <= 0) return null;
  return new Date(at + boundaryHours * 3_600_000).toISOString();
}

/**
 * The instant the pacer dispatches: the boundary plus a margin.
 *
 * The gate treats the boundary as inclusive; the pacer dispatches just after it. The
 * two rules then never depend on agreeing about the same instant to the second, so a
 * clock that disagrees by a second cannot make the pacer start a block the gate
 * immediately refuses.
 */
export const DISPATCH_MARGIN_SECONDS = 60;

export function dispatchAt(boundaryAt: string, marginSeconds: number = DISPATCH_MARGIN_SECONDS): string | null {
  const at = Date.parse(boundaryAt);
  if (!Number.isFinite(at) || !Number.isFinite(marginSeconds) || marginSeconds < 0) return null;
  return new Date(at + marginSeconds * 1000).toISOString();
}

export interface ClaimInput {
  boundaryAt: string;
  now: Date;
  claimedByRun: number;
}

export interface ClaimResult {
  claimed: boolean;
  reason: string;
}

/**
 * Claim one boundary. The insert is the claim: the primary key is the boundary, so the
 * first pacer to insert owns it and every other pacer's insert changes no row.
 */
export function claimBoundary(db: DatabaseSync, input: ClaimInput): ClaimResult {
  ensurePacerTables(db);
  if (!Number.isFinite(Date.parse(input.boundaryAt))) {
    return { claimed: false, reason: `the boundary (${input.boundaryAt}) is not a time, so nothing is claimed` };
  }
  const insert = db.prepare('INSERT OR IGNORE INTO os_block_boundaries (boundary_at, claimed_at, claimed_by_run) VALUES (?, ?, ?)')
    .run(input.boundaryAt, input.now.toISOString(), input.claimedByRun);
  if (Number(insert.changes) !== 1) {
    const owner = db.prepare('SELECT claimed_by_run, claimed_at FROM os_block_boundaries WHERE boundary_at = ?').get(input.boundaryAt) as { claimed_by_run: number | null; claimed_at: string } | undefined;
    return { claimed: false, reason: `the boundary ${input.boundaryAt} is already owned by run ${owner?.claimed_by_run ?? 'unknown'} since ${owner?.claimed_at ?? 'an unrecorded time'}` };
  }
  return { claimed: true, reason: `claimed the boundary ${input.boundaryAt}` };
}

/** Record the run a pacer dispatched for its boundary, once the API accepted it. */
export function recordBoundaryDispatch(db: DatabaseSync, boundaryAt: string, dispatchedRun: number | null, note: string): void {
  ensurePacerTables(db);
  db.prepare('UPDATE os_block_boundaries SET dispatched_run = ?, note = ? WHERE boundary_at = ?')
    .run(dispatchedRun, note, boundaryAt);
}

/**
 * Give a claim back, so a fresh pacer can take the same boundary.
 *
 * One runner job cannot sleep a whole six-hour boundary, so a pacer that reaches its
 * sleep cap before the boundary hands the boundary on: it releases the claim and
 * dispatches a new pacer, which recomputes the same boundary and takes it. Only the
 * run that owns the claim may release it, and only while it has dispatched nothing.
 */
export function releaseBoundaryClaim(db: DatabaseSync, boundaryAt: string, runId: number): boolean {
  ensurePacerTables(db);
  const del = db.prepare(
    'DELETE FROM os_block_boundaries WHERE boundary_at = ? AND claimed_by_run = ? AND dispatched_run IS NULL',
  ).run(boundaryAt, runId);
  return Number(del.changes) === 1;
}
