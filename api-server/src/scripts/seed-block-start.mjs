#!/usr/bin/env node
/**
 * Seed the block clock, once, with its provenance.
 *
 * The gate refuses to start a block when the store records no block start, because
 * absence is not a boundary. That is the right rule for a fresh store, and it is why a
 * store that predates the gate can never start its own clock: no block may run, so no
 * start is ever written. This script is the one deliberate exception. It records an
 * instant and the run it came from, both typed by a person, and then the gate measures
 * from it like any other start.
 *
 * It never overwrites: the start timestamp is the primary key and the insert ignores a
 * duplicate, so running it twice is a no-op that prints the row the store already had.
 *
 * Usage: node src/scripts/seed-block-start.mjs <ISO instant> <source, e.g. run 48488565729>
 * Env:   WORA_OS_DB
 */
import { DatabaseSync } from 'node:sqlite';
import { ensurePacerTables, latestBlockStartRow, recordBlockStart } from '../os/block-pacer.js';

const iso = (process.argv[2] ?? '').trim();
const source = (process.argv[3] ?? '').trim();
const dbPath = process.env['WORA_OS_DB'] ?? '';

if (!dbPath) { console.error('WORA_OS_DB is required'); process.exit(2); }
if (!iso || !Number.isFinite(Date.parse(iso))) {
  console.error(`an ISO instant is required, got: ${iso || '(empty)'}`);
  process.exit(2);
}
if (!source) {
  console.error('a source is required: a seeded start without provenance is a number nobody can check later');
  process.exit(2);
}

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout = 5000;');

// Say what the schema did, so a reader can tell an old store from a new one.
const tables = ensurePacerTables(db);
console.log(`SEED schema source_column=${tables.addedSourceColumn ? 'added to an existing table' : 'already present, nothing changed'}`);

const before = latestBlockStartRow(db);
if (before) {
  console.log(`SEED skipped reason=a block start is already recorded (${before.block_start_at} from ${before.source ?? 'an unrecorded source'}), so nothing was written`);
  db.close();
  process.exit(0);
}

recordBlockStart(db, iso, new Date(), source);

// Read it back from the store rather than reporting the write: the write is not the fact.
const after = latestBlockStartRow(db);
db.close();

if (!after) {
  console.log('SEED recorded=no reason=the store returned no block start after the write');
  process.exit(1);
}
console.log(`SEED recorded=${after.block_start_at === iso ? 'yes' : 'no'} block_start_at=${after.block_start_at} recorded_at=${after.recorded_at} source=${after.source ?? '(none)'}`);
