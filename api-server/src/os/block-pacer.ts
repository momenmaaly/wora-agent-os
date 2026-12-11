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
/**
 * The boundary: five hours.
 *
 * Five, not six, because one runner job cannot sleep a six-hour boundary inside its own
 * six-hour limit: the sleep cap is five and a half hours, so a six-hour boundary would
 * end the sleep early and hand the boundary on in a second state transition at the
 * moment the chain is most fragile. `pacerSleepFits` asserts the relationship at startup
 * instead, so a boundary that stops fitting fails in seconds with both numbers named.
 * Five hours is also a tighter bound on the gap than six.
 */
export const BOUNDARY_HOURS = 5;

/** The pacer's sleep cap: five and a half hours, inside the runner's six-hour limit. */
export const PACER_MAX_SLEEP_SECONDS = 19_800;

export const PACER_SCHEMA = `
CREATE TABLE IF NOT EXISTS os_block_starts (
  block_start_at TEXT PRIMARY KEY,
  recorded_at TEXT NOT NULL,
  source TEXT
);
CREATE TABLE IF NOT EXISTS os_block_boundaries (
  boundary_at TEXT PRIMARY KEY,
  claimed_at TEXT NOT NULL,
  claimed_by_run INTEGER,
  dispatched_run INTEGER,
  note TEXT
)`;

export interface PacerTables {
  /** True only when this call added the provenance column to an existing table. */
  addedSourceColumn: boolean;
}

/**
 * Create the pacer's tables if they are missing, and add the provenance column in place
 * if an older store lacks it.
 *
 * The migration is a guarded `ALTER TABLE ... ADD COLUMN` and nothing else: no rebuild,
 * no copy, no backfill. Rows written before the column existed keep a null source, which
 * is correct rather than incomplete, because those rows genuinely have no provenance and
 * inventing one would be worse than an empty field. Calling this twice is a no-op the
 * second time, and the return value says which of the two happened.
 */
export function ensurePacerTables(db: DatabaseSync): PacerTables {
  db.exec(PACER_SCHEMA);
  if (hasColumn(db, 'os_block_starts', 'source')) return { addedSourceColumn: false };
  db.exec('ALTER TABLE os_block_starts ADD COLUMN source TEXT');
  return { addedSourceColumn: true };
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return rows.some((row) => row.name === column);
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

export interface BlockStartRow {
  block_start_at: string;
  recorded_at: string;
  source: string | null;
}

/**
 * The newest block start as the store returns it, provenance included.
 *
 * A write is not the fact: the caller reads the row back and prints what the store
 * holds, so a seed or a gate cannot report a start the store does not have.
 */
export function latestBlockStartRow(db: DatabaseSync): BlockStartRow | null {
  ensurePacerTables(db);
  const row = db.prepare(
    'SELECT block_start_at, recorded_at, source FROM os_block_starts ORDER BY block_start_at DESC LIMIT 1',
  ).get() as BlockStartRow | undefined;
  return row ?? null;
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
export function recordBlockStart(
  db: DatabaseSync,
  blockStartAt: string,
  now: Date,
  source: string | null = null,
): void {
  ensurePacerTables(db);
  if (hoursBetween(blockStartAt, now.toISOString()) === null) {
    throw new Error(`block start is not a time: ${blockStartAt}`);
  }
  /* INSERT OR IGNORE is the idempotence: the start is the key, so a second write of the
     same instant changes no row and cannot move the clock. The source is recorded with
     the row, so a seeded start says where it came from. */
  db.prepare('INSERT OR IGNORE INTO os_block_starts (block_start_at, recorded_at, source) VALUES (?, ?, ?)')
    .run(blockStartAt, now.toISOString(), source);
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

export interface FitInput {
  boundaryHours: number;
  marginSeconds: number;
  maxSleepSeconds: number;
}

export interface FitVerdict {
  fits: boolean;
  requiredSleepSeconds: number;
  reason: string;
}

/**
 * Does the boundary plus the margin fit strictly inside the sleep cap?
 *
 * This is the assertion, not a state machine. A pacer that cannot sleep to its own
 * dispatch instant has no correct thing to do at the cap: dispatching early makes the
 * gate refuse the block, and handing the boundary to another pacer adds a second
 * transition at the worst moment. So the pacer refuses to run at all, in seconds, and
 * names the two numbers and which one to change.
 */
export function pacerSleepFits(input: FitInput): FitVerdict {
  const required = input.boundaryHours * 3_600 + input.marginSeconds;
  if (!Number.isFinite(required) || !Number.isFinite(input.maxSleepSeconds)) {
    return {
      fits: false,
      requiredSleepSeconds: Number.NaN,
      reason: `the boundary (${input.boundaryHours} hours) and the cap (${input.maxSleepSeconds} seconds) cannot be compared as numbers`,
    };
  }
  if (required >= input.maxSleepSeconds) {
    const highestBoundary = Math.floor((input.maxSleepSeconds - input.marginSeconds) / 3_600 * 100) / 100;
    return {
      fits: false,
      requiredSleepSeconds: required,
      reason: `a ${input.boundaryHours}-hour boundary plus the ${input.marginSeconds}-second margin needs ${required} seconds of sleep and the cap is ${input.maxSleepSeconds}: set WORA_BOUNDARY_HOURS to ${highestBoundary} or less, or raise WORA_PACER_MAX_SLEEP_SECONDS above ${required}`,
    };
  }
  return {
    fits: true,
    requiredSleepSeconds: required,
    reason: `${required} seconds of sleep fits inside the ${input.maxSleepSeconds}-second cap`,
  };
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
/**
 * The wait to the boundary, cut into slices.
 *
 * Replies are read by the owner poll, and the poll runs only when something
 * dispatches it. Sleeping to the boundary in one call meant a reply could sit
 * unread for five hours, which is longer than the window it answers. The pacer
 * already holds a runner for the whole wait, so it sleeps in slices and
 * dispatches the poll after each one.
 *
 * The slices sum to the wait, so the boundary itself is unchanged: this changes
 * what happens while waiting, not when the block starts.
 */
/** The default slice between owner-poll dispatches while the pacer waits. */
export const PACER_POLL_SLICE_SECONDS = 900;

export function pacerPollSlices(waitMs: number, sliceSeconds: number = PACER_POLL_SLICE_SECONDS): number[] {
  const total = Math.max(0, Math.floor(waitMs));
  const slice = Math.max(60, Math.floor(sliceSeconds)) * 1000;
  const slices: number[] = [];
  let remaining = total;
  while (remaining > 0) {
    const next = Math.min(remaining, slice);
    slices.push(next);
    remaining -= next;
  }
  return slices;
}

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
 * The boundary's second dispatch, and the one order that survives the store's
 * concurrency group.
 *
 * The group holds a single pending run: a newer dispatch cancels the older pending
 * one, whatever `cancel-in-progress` says, because that setting only protects a run
 * that has already started. So a poll sent one second after the block evicted the
 * block that was still waiting for a runner - runs 48787007875 and 48787069039 were
 * cancelled three seconds after they were created, with no job ever made. The block
 * dispatches the poll itself after its own read-back, so on a dispatched block this
 * poll is both redundant and the thing that kills the block.
 */
export async function dispatchBoundaryPoll(input: {
  blockDispatched: boolean;
  dispatchPoll: () => Promise<number>;
}): Promise<{ dispatched: boolean; status: number | null }> {
  if (input.blockDispatched) return { dispatched: false, status: null };
  const status = await input.dispatchPoll();
  return { dispatched: status === 204, status };
}
