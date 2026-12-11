import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  BOUNDARY_HOURS, DISPATCH_MARGIN_SECONDS, PACER_MAX_SLEEP_SECONDS, claimBoundary, dispatchAt, hoursBetween,
  dispatchBoundaryPoll, ensurePacerTables, isBlockDue, lastBlockStart, latestBlockStartRow, nextBoundary, pacerPollSlices, pacerSleepFits, recordBlockStart,
} from './block-pacer.js';

const at = (iso: string): Date => new Date(iso);
const NOW = at('2026-12-10T12:00:00.000Z');
const fresh = (): DatabaseSync => new DatabaseSync(':memory:');

test('no recorded block start is not a due block: absence is not a boundary', () => {
  const verdict = isBlockDue({ lastBlockStartAt: null, now: NOW });
  assert.equal(verdict.due, false);
  assert.match(verdict.reason, /no block start is recorded yet/u);
});

test('a block start inside the boundary is not due, and the reason carries the number', () => {
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T09:30:00.000Z', now: NOW });
  assert.equal(verdict.due, false);
  assert.match(verdict.reason, /2\.50 hours since the last block start is before the 5-hour boundary/u);
});

test('exactly five hours is due: the boundary is inclusive', () => {
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T07:00:00.000Z', now: NOW });
  assert.equal(verdict.due, true);
  assert.match(verdict.reason, /5\.00 hours have passed/u);
});

test('an unreadable or future block start is never due', () => {
  const unreadable = isBlockDue({ lastBlockStartAt: 'not a time', now: NOW });
  assert.equal(unreadable.due, false);
  assert.match(unreadable.reason, /cannot be read as a time/u);
  const future = isBlockDue({ lastBlockStartAt: '2026-12-11T00:00:00.000Z', now: NOW });
  assert.equal(future.due, false);
  assert.match(future.reason, /is in the future/u);
});

test('an unusable boundary runs nothing rather than everything', () => {
  const verdict = isBlockDue({ lastBlockStartAt: null, now: NOW, dueAfterHours: 0 });
  assert.equal(verdict.due, false);
  assert.match(verdict.reason, /not a usable number/u);
});

test('the boundary that follows a block start is exactly five hours later', () => {
  assert.equal(nextBoundary('2026-12-10T06:00:00.000Z'), '2026-12-10T11:00:00.000Z');
  assert.equal(nextBoundary('2026-12-10T06:00:00.000Z', 6), '2026-12-10T12:00:00.000Z');
  assert.equal(nextBoundary('not a time'), null);
  assert.equal(nextBoundary('2026-12-10T06:00:00.000Z', 0), null);
});

test('two pacers cannot both own one boundary, and the loser is told who owns it', () => {
  const db = fresh();
  const first = claimBoundary(db, { boundaryAt: '2026-12-10T12:00:00.000Z', now: NOW, claimedByRun: 111 });
  const second = claimBoundary(db, { boundaryAt: '2026-12-10T12:00:00.000Z', now: NOW, claimedByRun: 222 });
  assert.equal(first.claimed, true, `the first claim should win: ${first.reason}`);
  assert.equal(second.claimed, false, `the second claim must lose: ${second.reason}`);
  assert.match(second.reason, /already owned by run 111/u);
});

test('a different boundary is a different claim, so the next boundary is still available', () => {
  const db = fresh();
  assert.equal(claimBoundary(db, { boundaryAt: '2026-12-10T12:00:00.000Z', now: NOW, claimedByRun: 111 }).claimed, true);
  assert.equal(claimBoundary(db, { boundaryAt: '2026-12-10T18:00:00.000Z', now: NOW, claimedByRun: 222 }).claimed, true);
});

test('the gate measures from the previous block, so a block that records its own start does not make itself due', () => {
  const db = fresh();
  recordBlockStart(db, '2026-12-10T06:00:00.000Z', at('2026-12-10T06:00:05.000Z'));
  assert.equal(lastBlockStart(db), '2026-12-10T06:00:00.000Z');
  assert.equal(isBlockDue({ lastBlockStartAt: lastBlockStart(db), now: at('2026-12-10T06:00:10.000Z') }).due, false);
  assert.equal(isBlockDue({ lastBlockStartAt: lastBlockStart(db), now: NOW }).due, true);
});

test('a block start that is not a time is refused rather than stored', () => {
  const db = fresh();
  assert.throws(() => recordBlockStart(db, 'not a time', NOW), /block start is not a time/u);
  assert.equal(lastBlockStart(db), null);
});

test('a boundary that is not a time is not claimed', () => {
  const db = fresh();
  const claim = claimBoundary(db, { boundaryAt: 'soon', now: NOW, claimedByRun: 1 });
  assert.equal(claim.claimed, false);
  assert.match(claim.reason, /is not a time/u);
});

test('hoursBetween refuses what it cannot read instead of returning a number', () => {
  assert.equal(hoursBetween('not a time', '2026-12-10T12:00:00.000Z'), null);
  assert.equal(hoursBetween('2026-12-10T06:00:00.000Z', '2026-12-10T12:00:00.000Z'), 6);
});

test('the pacer dispatches a minute after the boundary, so the gate is never asked about the same instant twice', () => {
  assert.equal(dispatchAt('2026-12-10T12:00:00.000Z'), '2026-12-10T12:01:00.000Z');
  assert.equal(dispatchAt('2026-12-10T12:00:00.000Z', 0), '2026-12-10T12:00:00.000Z');
  assert.equal(dispatchAt('2026-12-10T12:00:00.000Z', 90), '2026-12-10T12:01:30.000Z');
  assert.equal(dispatchAt('not a time'), null);
  assert.equal(dispatchAt('2026-12-10T12:00:00.000Z', -1), null);
});

test('the dispatch instant is past the boundary, so the gate agrees with the pacer', () => {
  const boundary = nextBoundary('2026-12-10T06:35:00.000Z') as string;
  const at = dispatchAt(boundary) as string;
  assert.equal(boundary, '2026-12-10T11:35:00.000Z');
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T06:35:00.000Z', now: new Date(at) });
  assert.equal(verdict.due, true, `the dispatch instant must be due by the gate rule: ${verdict.reason}`);
});


test('the shipped boundary plus the margin fits strictly inside the sleep cap', () => {
  const verdict = pacerSleepFits({
    boundaryHours: BOUNDARY_HOURS,
    marginSeconds: DISPATCH_MARGIN_SECONDS,
    maxSleepSeconds: PACER_MAX_SLEEP_SECONDS,
  });
  assert.equal(verdict.fits, true, verdict.reason);
  assert.equal(verdict.requiredSleepSeconds, 18_060, 'five hours plus a minute of margin');
  assert.equal(BOUNDARY_HOURS, 5, 'the boundary is five hours: a six-hour boundary cannot be slept inside the cap');
});

test('a boundary that does not fit is refused, and the refusal names both numbers and which one to change', () => {
  const verdict = pacerSleepFits({ boundaryHours: 6, marginSeconds: DISPATCH_MARGIN_SECONDS, maxSleepSeconds: PACER_MAX_SLEEP_SECONDS });
  assert.equal(verdict.fits, false);
  assert.equal(verdict.requiredSleepSeconds, 21_660);
  assert.match(verdict.reason, /21660/);
  assert.match(verdict.reason, /19800/);
  assert.match(verdict.reason, /WORA_BOUNDARY_HOURS/);
  assert.match(verdict.reason, /WORA_PACER_MAX_SLEEP_SECONDS/);
});

test('a boundary that exactly fills the cap is refused: the fit has to be strict', () => {
  const verdict = pacerSleepFits({ boundaryHours: 5.5, marginSeconds: 0, maxSleepSeconds: 19_800 });
  assert.equal(verdict.fits, false);
  assert.match(verdict.reason, /needs 19800 seconds/);
});

test('a seeded start carries its provenance and becomes the start the gate measures from', () => {
  const db = fresh();
  const seeded = '2026-12-10T06:35:17.000Z';
  recordBlockStart(db, seeded, new Date('2026-12-10T11:20:00.000Z'), 'run 48488565729');
  const row = latestBlockStartRow(db);
  assert.equal(row?.block_start_at, seeded);
  assert.equal(row?.source, 'run 48488565729');
  assert.equal(lastBlockStart(db), seeded);
  const before = isBlockDue({ lastBlockStartAt: lastBlockStart(db), now: new Date('2026-12-10T11:30:00.000Z') });
  const after = isBlockDue({ lastBlockStartAt: lastBlockStart(db), now: new Date('2026-12-10T11:36:00.000Z') });
  assert.equal(before.due, false, before.reason);
  assert.equal(after.due, true, after.reason);
});

test('seeding twice writes one row, keeps the first provenance, and cannot move the clock', () => {
  const db = fresh();
  const seeded = '2026-12-10T06:35:17.000Z';
  recordBlockStart(db, seeded, new Date('2026-12-10T11:20:00.000Z'), 'run 48488565729');
  recordBlockStart(db, seeded, new Date('2026-12-10T11:25:00.000Z'), 'a second attempt');
  const rows = db.prepare('SELECT block_start_at, source FROM os_block_starts').all() as Array<{ block_start_at: string; source: string | null }>;
  assert.equal(rows.length, 1, 'one instant is one row');
  assert.equal(rows[0]?.source, 'run 48488565729', 'the first provenance is the one kept');
  assert.equal(lastBlockStart(db), seeded, 'the clock did not move');
});

test('a store written before the provenance column gains it instead of failing', () => {
  const db = fresh();
  db.exec('CREATE TABLE os_block_starts (block_start_at TEXT PRIMARY KEY, recorded_at TEXT NOT NULL)');
  db.prepare('INSERT INTO os_block_starts (block_start_at, recorded_at) VALUES (?, ?)')
    .run('2026-12-09T18:00:00.000Z', '2026-12-09T18:00:05.000Z');
  const old = latestBlockStartRow(db);
  assert.equal(old?.block_start_at, '2026-12-09T18:00:00.000Z');
  assert.equal(old?.source, null, 'an old row has no provenance, and that is said rather than invented');
  recordBlockStart(db, '2026-12-10T06:35:17.000Z', new Date('2026-12-10T11:20:00.000Z'), 'run 48488565729');
  assert.equal(latestBlockStartRow(db)?.source, 'run 48488565729');
});

test('the column migration says whether it added anything, and the second run changes nothing', () => {
  const db = fresh();
  db.exec('CREATE TABLE os_block_starts (block_start_at TEXT PRIMARY KEY, recorded_at TEXT NOT NULL)');
  db.prepare('INSERT INTO os_block_starts (block_start_at, recorded_at) VALUES (?, ?)')
    .run('2026-12-09T18:00:00.000Z', '2026-12-09T18:00:05.000Z');
  assert.equal(ensurePacerTables(db).addedSourceColumn, true, 'an old table gains the column, and says so');
  assert.equal(ensurePacerTables(db).addedSourceColumn, false, 'the second run does nothing and says so');
  const rows = db.prepare('SELECT block_start_at, source FROM os_block_starts').all() as Array<{ block_start_at: string; source: string | null }>;
  assert.equal(rows.length, 1, 'no rebuild, no copy, no extra row');
  assert.equal(rows[0]?.source, null, 'the old row keeps a null source rather than an invented one');
  const created = fresh();
  assert.equal(ensurePacerTables(created).addedSourceColumn, false, 'a new table already has the column');
});

test('the wait to the boundary is cut into slices that add up to it', () => {
  // A five-hour wait in fifteen-minute slices: twenty of them, and the boundary
  // itself does not move.
  const fiveHours = 5 * 60 * 60 * 1000;
  const slices = pacerPollSlices(fiveHours, 900);
  assert.equal(slices.length, 20);
  assert.ok(slices.every((ms) => ms === 900_000), 'every slice is fifteen minutes');
  assert.equal(slices.reduce((sum, ms) => sum + ms, 0), fiveHours, 'the slices add up to the wait');

  // A wait shorter than a slice is one slice, not a slice plus an overshoot.
  assert.deepEqual(pacerPollSlices(7 * 60 * 1000, 900), [420_000]);
  // No wait, no slice, so nothing is dispatched on the way to a boundary already due.
  assert.deepEqual(pacerPollSlices(0, 900), []);
  // A slice below a minute is refused rather than becoming a tight loop.
  assert.deepEqual(pacerPollSlices(120_000, 1), [60_000, 60_000]);
});

test('a boundary that dispatched the block sends no poll, because the group would evict the block', async () => {
  let polled = 0;
  const outcome = await dispatchBoundaryPoll({ blockDispatched: true, dispatchPoll: async () => { polled += 1; return 204; } });
  assert.equal(polled, 0, 'a poll dispatched right after the block cancels the pending block in the store group');
  assert.equal(outcome.dispatched, false);
  assert.equal(outcome.status, null);
});

test('a boundary whose block dispatch was refused still sends its poll, and says whether it landed', async () => {
  let polled = 0;
  const accepted = await dispatchBoundaryPoll({ blockDispatched: false, dispatchPoll: async () => { polled += 1; return 204; } });
  assert.equal(polled, 1);
  assert.equal(accepted.dispatched, true);
  assert.equal(accepted.status, 204);
  const refused = await dispatchBoundaryPoll({ blockDispatched: false, dispatchPoll: async () => 500 });
  assert.equal(refused.dispatched, false);
  assert.equal(refused.status, 500);
});
