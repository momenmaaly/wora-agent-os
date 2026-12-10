#!/usr/bin/env node
/**
 * The pacer: sleep until the next boundary, then start one block.
 *
 * It does nothing else. Its whole job is a sleep and one API call, so the runner's
 * six-hour limit can never kill a block's work through it: the block runs in its own
 * job, dispatched from here.
 *
 * The boundary is the claim key. It reads the last block start from the store, adds
 * the boundary, and tries to claim that instant. If another pacer already owns it, this
 * one prints who owns it and exits in seconds. If it owns it, it sleeps until a minute
 * past the boundary and dispatches wora-block.yml once, on main. When the sleep cap
 * arrives first, it releases the claim and dispatches another pacer for the same
 * boundary, so a six-hour boundary still fits inside a six-hour job.
 *
 * Usage: node src/scripts/block-pacer.mjs
 * Env:   WORA_OS_DB, GITHUB_RUN_ID, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL,
 *        WORA_BOUNDARY_HOURS (default 6), WORA_PACER_MAX_SLEEP_SECONDS (default 19800,
 *        five and a half hours, so the job stays inside the runner's six-hour limit),
 *        WORA_PACER_DRY_RUN=1 to claim without sleeping or dispatching.
 */
import { DatabaseSync } from 'node:sqlite';
import {
  claimBoundary, dispatchAt, lastBlockStart, nextBoundary, recordBoundaryDispatch, releaseBoundaryClaim,
} from '../os/block-pacer.js';

const dbPath = process.env['WORA_OS_DB'] ?? '';
const runId = Number(process.env['GITHUB_RUN_ID'] ?? '0') || 0;
const boundaryHours = Number(process.env['WORA_BOUNDARY_HOURS'] ?? '6') || 6;
const maxSleep = Number(process.env['WORA_PACER_MAX_SLEEP_SECONDS'] ?? '19800') || 19800;
const dryRun = process.env['WORA_PACER_DRY_RUN'] === '1';
const api = (process.env['GITHUB_API_URL'] || 'https://api.github.com').replace(/\/$/u, '');
const repo = process.env['GITHUB_REPOSITORY'] ?? '';
const token = process.env['GITHUB_TOKEN'] ?? '';

if (!dbPath) { console.error('WORA_OS_DB is required'); process.exit(2); }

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

const last = lastBlockStart(db);
if (!last) {
  console.log('PACER dispatch=no reason=no block start is recorded, so there is no boundary to pace from');
  db.close();
  process.exit(0);
}
const boundary = nextBoundary(last, boundaryHours);
if (!boundary) {
  console.log(`PACER dispatch=no reason=the boundary could not be computed from ${last} at ${boundaryHours} hours`);
  db.close();
  process.exit(0);
}

const claim = claimBoundary(db, { boundaryAt: boundary, now, claimedByRun: runId });
console.log(`PACER boundary=${boundary} last_block_start=${last} claimed=${claim.claimed ? 'yes' : 'no'} reason=${claim.reason}`);
if (!claim.claimed) {
  db.close();
  process.exit(0);
}

// The boundary is the claim; the dispatch happens a margin after it.
const fireAt = dispatchAt(boundary);
if (!fireAt) {
  console.log(`PACER dispatch=no reason=the dispatch instant could not be computed from ${boundary}`);
  recordBoundaryDispatch(db, boundary, null, 'no dispatch instant');
  db.close();
  process.exit(0);
}
const waitMs = Date.parse(fireAt) - now.getTime();
const sleepMs = Math.max(0, Math.min(waitMs, maxSleep * 1000));
console.log(`PACER boundary=${boundary} fire_at=${fireAt} waiting_seconds=${Math.round(sleepMs / 1000)} until_fire_in_seconds=${Math.round(waitMs / 1000)} cap_seconds=${maxSleep}`);
if (dryRun) {
  console.log('PACER dispatch=no reason=WORA_PACER_DRY_RUN is set, so the boundary was claimed and nothing was sent');
  recordBoundaryDispatch(db, boundary, null, 'dry run');
  db.close();
  process.exit(0);
}
if (sleepMs > 0) await new Promise((resolve) => setTimeout(resolve, sleepMs));

// One job cannot sleep a whole boundary inside the runner's six-hour limit. When the
// cap ended the sleep rather than the boundary, hand the boundary to a fresh pacer:
// release the claim, then dispatch, so the new pacer recomputes the same boundary and
// takes it. The chain of hops always ends at the boundary, never past it.
const remainingMs = Date.parse(fireAt) - Date.now();
if (remainingMs > 0) {
  const released = releaseBoundaryClaim(db, boundary, runId);
  console.log(`PACER_CAP remaining_seconds=${Math.round(remainingMs / 1000)} released_claim=${released ? 'yes' : 'no'}`);
  if (!released) {
    console.log('PACER dispatch=no reason=another run owns this boundary now, so this one hands nothing on');
    db.close();
    process.exit(0);
  }
  if (!repo || !token) {
    console.log('PACER dispatch=no reason=GITHUB_REPOSITORY or GITHUB_TOKEN is not set');
    db.close();
    process.exit(0);
  }
  const handoff = await fetch(`${api}/repos/${repo}/actions/workflows/wora-pacer.yml/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', inputs: { dispatched_by: String(runId) } }),
  });
  const handoffText = await handoff.text();
  console.log(`PACER_HANDOFF status=${handoff.status} body=${handoffText || '(empty)'}`);
  db.close();
  process.exit(0);
}

if (!repo || !token) {
  console.log('PACER dispatch=no reason=GITHUB_REPOSITORY or GITHUB_TOKEN is not set');
  recordBoundaryDispatch(db, boundary, null, 'no credential');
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
  recordBoundaryDispatch(db, boundary, runId, 'dispatched');
  console.log(`PACER dispatch=one boundary=${boundary} by_run=${runId}`);
} else {
  recordBoundaryDispatch(db, boundary, null, `the API refused the dispatch: HTTP ${res.status}`);
  console.log('PACER dispatch=no reason=the API refused the dispatch');
}
db.close();
