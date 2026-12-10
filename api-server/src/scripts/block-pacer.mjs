#!/usr/bin/env node
/**
 * The block pacer's command line: decide whether a block is due, and dispatch one
 * if it is.
 *
 * Run at the end of a real block. It does three things and no more:
 *   1. claims the right to dispatch, and records the claim, in one statement;
 *   2. if the claim was won, dispatches wora-block.yml once, on main;
 *   3. records the start of the block that just ran, so the next pacer measures
 *      from it rather than from this moment.
 *
 * It never loops and it dispatches at most one run. A store it cannot read is a
 * reason to dispatch nothing, printed as such.
 *
 * Usage: node src/scripts/block-pacer.mjs
 * Env:   WORA_OS_DB, WORA_OS_WORKSPACE_ID, WORA_OS_ROLE, WORA_WORKSPACE,
 *        BLOCK_START (this block's start), GITHUB_RUN_ID, GITHUB_TOKEN,
 *        GITHUB_REPOSITORY, GITHUB_API_URL, WORA_PACER_DUE_AFTER_HOURS (default 6),
 *        WORA_PACER_DRY_RUN=1 to decide without dispatching.
 */
import { DatabaseSync } from 'node:sqlite';
import { claimDispatch, recordBlockStart, recordDispatch } from '../os/block-pacer.js';

const dbPath = process.env['WORA_OS_DB'] ?? '';
const blockStart = process.env['BLOCK_START'] ?? '';
const runId = Number(process.env['GITHUB_RUN_ID'] ?? '0') || 0;
const dueAfterHours = Number(process.env['WORA_PACER_DUE_AFTER_HOURS'] ?? '6') || 6;
const dryRun = process.env['WORA_PACER_DRY_RUN'] === '1';
const api = (process.env['GITHUB_API_URL'] || 'https://api.github.com').replace(/\/$/u, '');
const repo = process.env['GITHUB_REPOSITORY'] ?? '';
const token = process.env['GITHUB_TOKEN'] ?? '';

if (!dbPath) { console.error('WORA_OS_DB is required'); process.exit(2); }
if (!blockStart) { console.error('BLOCK_START is required'); process.exit(2); }
if (!Number.isFinite(Date.parse(blockStart))) { console.error(`BLOCK_START is not a time: ${blockStart}`); process.exit(2); }

const now = new Date();
let db;
try {
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.prepare('SELECT 1').get();
} catch (err) {
  console.log(`PACER dispatch=no reason=the store could not be read: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(0);
}

const claim = claimDispatch(db, { now, dispatchedByRun: runId, dueAfterHours });
console.log(`PACER due=${claim.claimed ? 'yes' : 'no'} last_block_start=${claim.lastBlockStartAt ?? 'none'} reason=${claim.reason}`);
if (!claim.claimed) {
  recordBlockStart(db, blockStart, now);
  console.log('PACER dispatched=nothing');
  db.close();
  process.exit(0);
}

if (dryRun) {
  console.log('PACER dispatched=nothing reason=WORA_PACER_DRY_RUN is set, so the claim was taken and no dispatch was sent');
  recordBlockStart(db, blockStart, now);
  db.close();
  process.exit(0);
}
if (!repo || !token) {
  console.log('PACER dispatched=nothing reason=GITHUB_REPOSITORY or GITHUB_TOKEN is not set, so the claim was taken and no dispatch was sent');
  recordBlockStart(db, blockStart, now);
  db.close();
  process.exit(0);
}

const body = JSON.stringify({ ref: 'main', inputs: { minutes: '330', missions: '24', mode: 'auto', dispatched_by: String(runId) } });
const res = await fetch(`${api}/repos/${repo}/actions/workflows/wora-block.yml/dispatches`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'content-type': 'application/json',
  },
  body,
});
const text = await res.text();
console.log(`PACER_DISPATCH status=${res.status} body=${text || '(empty)'}`);
if (res.status === 204) {
  recordDispatch(db, runId, now);
  console.log(`PACER dispatched=one by_run=${runId} at=${now.toISOString()}`);
} else {
  console.log('PACER dispatched=nothing reason=the API refused the dispatch');
}
recordBlockStart(db, blockStart, now);
db.close();
