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
 * past the boundary and dispatches two workflows on main: wora-block.yml, and
 * wora-owner-inbox.yml so the owner's inbox is read at the same instant. The inbox
 * rides this boundary because the boundary is the mechanism that actually fires; its
 * own cron stays in place as a fallback and is not relied on.
 *
 * Before any of that it refuses to run when the boundary plus the margin does not fit
 * strictly inside the sleep cap, naming both numbers. A misconfigured boundary then
 * fails in seconds instead of sleeping for hours and discovering the problem at the
 * moment it has to dispatch.
 *
 * Usage: node src/scripts/block-pacer.mjs
 * Env:   WORA_OS_DB, GITHUB_RUN_ID, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL,
 *        WORA_BOUNDARY_HOURS (default 5), WORA_PACER_MAX_SLEEP_SECONDS (default 19800,
 *        five and a half hours, so the job stays inside the runner's six-hour limit),
 *        WORA_PACER_DRY_RUN=1 to claim without sleeping or dispatching,
 *        WORA_PACER_POLL_SLICE_SECONDS (default 900) is how often the owner poll is
 *        dispatched while the pacer waits, because a reply is only read when
 *        something starts the poll and the boundary is hours away.
 */
import { DatabaseSync } from 'node:sqlite';
import {
  BOUNDARY_HOURS, DISPATCH_MARGIN_SECONDS, PACER_MAX_SLEEP_SECONDS, claimBoundary, dispatchAt, lastBlockStart,
  dispatchBoundaryPoll, nextBoundary, pacerPollSlices, pacerSleepFits, recordBoundaryDispatch,
} from '../os/block-pacer.js';

const dbPath = process.env['WORA_OS_DB'] ?? '';
const runId = Number(process.env['GITHUB_RUN_ID'] ?? '0') || 0;
const boundaryHours = Number(process.env['WORA_BOUNDARY_HOURS'] ?? String(BOUNDARY_HOURS)) || BOUNDARY_HOURS;
const maxSleep = Number(process.env['WORA_PACER_MAX_SLEEP_SECONDS'] ?? String(PACER_MAX_SLEEP_SECONDS)) || PACER_MAX_SLEEP_SECONDS;
const dryRun = process.env['WORA_PACER_DRY_RUN'] === '1';
const api = (process.env['GITHUB_API_URL'] || 'https://api.github.com').replace(/\/$/u, '');
const repo = process.env['GITHUB_REPOSITORY'] ?? '';
const token = process.env['GITHUB_TOKEN'] ?? '';

if (!dbPath) { console.error('WORA_OS_DB is required'); process.exit(2); }

// The assertion first, before the store is opened and before anything is claimed: a
// boundary that cannot be slept to is a configuration failure and must fail here.
const fit = pacerSleepFits({ boundaryHours, marginSeconds: DISPATCH_MARGIN_SECONDS, maxSleepSeconds: maxSleep });
if (!fit.fits) {
  console.log(`PACER dispatch=no reason=${fit.reason}`);
  console.error(`::error::${fit.reason}`);
  process.exit(2);
}
console.log(`PACER config boundary_hours=${boundaryHours} margin_seconds=${DISPATCH_MARGIN_SECONDS} required_sleep_seconds=${fit.requiredSleepSeconds} cap_seconds=${maxSleep} fits=yes`);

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
// Sleep in slices and dispatch the owner poll after each one: a reply he sends is
// only read when something starts the poll, and the boundary is hours away. A
// refused dispatch is a line in the log and never a reason to miss the boundary,
// which is what this process exists for.
const pollSliceSeconds = Math.max(60, Number(process.env['WORA_PACER_POLL_SLICE_SECONDS'] ?? '900') || 900);
const slices = pacerPollSlices(sleepMs, pollSliceSeconds);
let remainingMs = sleepMs;
for (const sliceMs of slices) {
  await new Promise((resolve) => setTimeout(resolve, sliceMs));
  remainingMs -= sliceMs;
  if (!repo || !token) break;
  try {
    const pollRes = await fetch(`${api}/repos/${repo}/actions/workflows/wora-owner-inbox.yml/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    console.log(`PACER_POLL_TICK status=${pollRes.status} remaining_seconds=${Math.round(remainingMs / 1000)}`);
  } catch (err) {
    console.log(`PACER_POLL_TICK status=none remaining_seconds=${Math.round(remainingMs / 1000)} error=${err instanceof Error ? err.message : String(err)}`);
  }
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

// The owner's inbox is dispatched on the same boundary and with the same token,
// because the boundary that works is this one and the cron is the thing that does
// not fire. The poll's own workflow keeps concurrency group wora-state-store, the
// group the block holds: the two share one database in one release asset, so the
// poll queues behind the block instead of writing a second copy of the store that
// would erase the block's. It is a queue and not a separate group on purpose.
//
// But only when this run did not just dispatch the block. The group holds one
// pending run and a newer dispatch cancels the older pending one, so a poll sent
// here, one second after the block, evicted the block this run had just queued:
// runs 48787007875 and 48787069039 were both cancelled three seconds after they
// were created, with no job. The block dispatches the poll itself after its own
// read-back, so on a dispatched block this poll is both redundant and the thing
// that kills it.
const blockDispatched = res.status === 204;
if (blockDispatched) {
  console.log('PACER_POLL_DISPATCH skipped=block-dispatched reason=the block dispatches the poll after its read-back, and a poll here would evict the pending block');
}
const pollOutcome = await dispatchBoundaryPoll({
  blockDispatched,
  dispatchPoll: async () => {
    const pollRes = await fetch(`${api}/repos/${repo}/actions/workflows/wora-owner-inbox.yml/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    const pollText = await pollRes.text();
    console.log(`PACER_POLL_DISPATCH status=${pollRes.status} body=${pollText || '(empty)'}`);
    return pollRes.status;
  },
});
db.close();
if (!blockDispatched && !pollOutcome.dispatched) {
  console.log('::error::the owner-inbox poll was not dispatched at this boundary, so the inbox is not read');
  process.exit(1);
}
