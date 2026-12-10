import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { claimDispatch, hoursBetween, isBlockDue, recordBlockStart } from './block-pacer.js';

const at = (iso: string): Date => new Date(iso);
const NOW = at('2026-12-10T12:00:00.000Z');
const fresh = (): DatabaseSync => new DatabaseSync(':memory:');

test('an empty record dispatches nothing: an empty store is not a due block', () => {
  const verdict = isBlockDue({ lastBlockStartAt: null, now: NOW, dueAfterHours: 6 });
  assert.equal(verdict.due, false);
  assert.match(verdict.reason, /no block start is recorded yet/u);
});

test('a block start inside the boundary is not due, and the reason carries the number', () => {
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T09:30:00.000Z', now: NOW, dueAfterHours: 6 });
  assert.equal(verdict.due, false);
  assert.match(verdict.reason, /2\.50 hours since the last block start is before the 6-hour boundary/u);
});

test('exactly six hours is due: the boundary is inclusive', () => {
  const verdict = isBlockDue({ lastBlockStartAt: '2026-12-10T06:00:00.000Z', now: NOW, dueAfterHours: 6 });
  assert.equal(verdict.due, true);
  assert.match(verdict.reason, /6\.00 hours have passed/u);
});

test('an unreadable or future block start is never due, so a pacer that cannot read its record dispatches nothing', () => {
  const unreadable = isBlockDue({ lastBlockStartAt: 'not a time', now: NOW, dueAfterHours: 6 });
  assert.equal(unreadable.due, false);
  assert.match(unreadable.reason, /cannot be read as a time/u);
  const future = isBlockDue({ lastBlockStartAt: '2026-12-11T00:00:00.000Z', now: NOW, dueAfterHours: 6 });
  assert.equal(future.due, false);
  assert.match(future.reason, /is in the future/u);
});

test('an unusable boundary dispatches nothing rather than dispatching every run', () => {
  const verdict = isBlockDue({ lastBlockStartAt: null, now: NOW, dueAfterHours: 0 });
  assert.equal(verdict.due, false);
  assert.match(verdict.reason, /not a usable number/u);
});

test('two runs reaching the pacer at the same moment cannot both claim the dispatch', () => {
  const db = fresh();
  recordBlockStart(db, '2026-12-10T05:00:00.000Z', at('2026-12-10T05:00:00.000Z'));
  const first = claimDispatch(db, { now: NOW, dispatchedByRun: 111, dueAfterHours: 6 });
  const second = claimDispatch(db, { now: NOW, dispatchedByRun: 222, dueAfterHours: 6 });
  assert.equal(first.claimed, true, `the first claim should win: ${first.reason}`);
  assert.equal(second.claimed, false, `the second claim must lose: ${second.reason}`);
  assert.match(second.reason, /another run claimed the dispatch first/u);
});

test('a block that ran minutes ago leaves nothing to dispatch, and the boundary still holds afterwards', () => {
  const db = fresh();
  recordBlockStart(db, '2026-12-10T11:55:00.000Z', at('2026-12-10T11:55:00.000Z'));
  const claim = claimDispatch(db, { now: NOW, dispatchedByRun: 333, dueAfterHours: 6 });
  assert.equal(claim.claimed, false);
  assert.match(claim.reason, /0\.08 hours since the last block start is before the 6-hour boundary/u);
  const row = db.prepare('SELECT last_dispatch_at, dispatched_by_run FROM os_block_pacer WHERE id = ?').get('pacer') as { last_dispatch_at: string | null; dispatched_by_run: number | null };
  assert.equal(row.last_dispatch_at, null, 'a run that does not dispatch must not record a dispatch');
  assert.equal(row.dispatched_by_run, null, 'a run that does not dispatch must not name itself as the dispatcher');
});

test('hoursBetween refuses what it cannot read instead of returning a number', () => {
  assert.equal(hoursBetween('not a time', '2026-12-10T12:00:00.000Z'), null);
  assert.equal(hoursBetween('2026-12-10T06:00:00.000Z', '2026-12-10T12:00:00.000Z'), 6);
});
