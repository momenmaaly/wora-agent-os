#!/usr/bin/env node
/**
 * The block gate: is a block due right now?
 *
 * Run as the first step of a block. It reads the store, asks the pacer's rule, and
 * writes `due=true` or `due=false` to GITHUB_OUTPUT so the rest of the job can be
 * skipped. When it is due it records this block's start, so the next gate measures
 * from this block rather than from itself. A store it cannot read is a printed reason
 * and `due=false`: a gate that cannot read its own record does not let work start.
 *
 * Usage: node src/scripts/block-gate.mjs
 * Env:   WORA_FORCE_BLOCK ('true' skips the due check and is recorded as FORCED), WORA_OS_DB, BLOCK_START, GITHUB_OUTPUT, WORA_BOUNDARY_HOURS (default 5)
 */
import { appendFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { applyForce, isForced } from '../os/block-force.js';
import { isBlockDue, lastBlockStart, recordBlockStart } from '../os/block-pacer.js';

const dbPath = process.env['WORA_OS_DB'] ?? '';
const blockStart = process.env['BLOCK_START'] ?? '';
const out = process.env['GITHUB_OUTPUT'] ?? '';
const boundaryHours = Number(process.env['WORA_BOUNDARY_HOURS'] ?? '5') || 5;

const emit = (due, reason) => {
  console.log(`GATE due=${due ? 'yes' : 'no'} reason=${reason}`);
  if (out) appendFileSync(out, `due=${due ? 'true' : 'false'}\nreason=${reason.replace(/\n/gu, ' ')}\n`);
};

if (!dbPath) { console.error('WORA_OS_DB is required'); process.exit(2); }
if (!blockStart || !Number.isFinite(Date.parse(blockStart))) { console.error(`BLOCK_START is required and must be a time, got: ${blockStart || '(empty)'}`); process.exit(2); }

const now = new Date();
let db;
try {
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.prepare('SELECT 1').get();
} catch (err) {
  emit(false, `the store could not be read: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(0);
}

// A forced run still reads the store (an unreadable store stopped us above) and still
// computes the gate's own verdict, which is printed with the FORCED label.
const verdict = applyForce(isBlockDue({ lastBlockStartAt: lastBlockStart(db), now, dueAfterHours: boundaryHours }), isForced(process.env['WORA_FORCE_BLOCK']));
if (verdict.due) recordBlockStart(db, blockStart, now);
if (verdict.forced) console.log('BLOCK FORCED: this run was started deliberately by a dispatch, not by the pacer or the cron');
emit(verdict.due, verdict.reason);
db.close();
