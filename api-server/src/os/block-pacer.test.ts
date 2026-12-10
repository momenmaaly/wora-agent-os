import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  claimBoundary, dispatchAt, hoursBetween, isBlockDue, lastBlockStart, nextBoundary, recordBlockStart,
  recordBoundaryDispatch, releaseBoundaryClaim,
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
  assert.match(verdict.reason, /2\.50 hours since the last block start is before the 6-hour boundary/u);
});

test('exactly six hours is due: the boundary is inclusive', () => {
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T06:00:00.000Z', now: NOW });
  assert.equal(verdict.due, true);
  assert.match(verdict.reason, /6\.00 hours have passed/u);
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

test('the boundary that follows a block start is exactly six hours later', () => {
  assert.equal(nextBoundary('2026-12-10T06:00:00.000Z'), '2026-12-10T12:00:00.000Z');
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
  assert.equal(boundary, '2026-12-10T12:35:00.000Z');
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T06:35:00.000Z', now: new Date(at) });
  assert.equal(verdict.due, true, `the dispatch instant must be due by the gate rule: ${verdict.reason}`);
});

test('a pacer that reaches its sleep cap gives the boundary back, so the next pacer can take it', () => {
  const db = new DatabaseSync(':memory:');
  const boundary = nextBoundary('2026-12-10T06:35:00.000Z') as string;
  assert.equal(claimBoundary(db, { boundaryAt: boundary, now: new Date('2026-12-10T06:36:00.000Z'), claimedByRun: 100 }).claimed, true);
  assert.equal(releaseBoundaryClaim(db, boundary, 100), true);
  assert.equal(claimBoundary(db, { boundaryAt: boundary, now: new Date('2026-12-10T11:06:00.000Z'), claimedByRun: 200 }).claimed, true);
  db.close();
});

test('only the run that owns a boundary may release it, and not once it has dispatched', () => {
  const db = new DatabaseSync(':memory:');
  const boundary = nextBoundary('2026-12-10T06:35:00.000Z') as string;
  claimBoundary(db, { boundaryAt: boundary, now: new Date('2026-12-10T06:36:00.000Z'), claimedByRun: 100 });
  assert.equal(releaseBoundaryClaim(db, boundary, 999), false, 'a run that does not own the claim must not release it');
  recordBoundaryDispatch(db, boundary, 100, 'dispatched');
  assert.equal(releaseBoundaryClaim(db, boundary, 100), false, 'a pacer that already dispatched must not release the claim');
  db.close();
});
