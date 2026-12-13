#!/usr/bin/env node
/**
 * Assert that the checkpoint a run just wrote contains the state the run reported.
 *
 * The read-back step already proves the bytes are the bytes: it downloads the asset
 * again, opens it with the keyring and runs SQLite's own integrity check. That says
 * nothing about whether the run's writes made it in. On 9 December 2026 a seed run
 * uploaded a database whose newest rows were still in the write-ahead log; the
 * read-back passed, every step went green, and the next run restored an empty queue.
 *
 * So this compares from the destination, not from the process that wrote it:
 *   - every backlog item id the run's summary lists is in the restored store
 *   - every mission id it lists is in the restored store
 *   - the restored store's row counts match the local database's, table for table
 *
 * Usage: assert-checkpoint.mjs <restored.db> <local.db> <queue-summary.json>
 *
 * Exit: 0 when everything matches, 4 when anything does not, with each miss named.
 */
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const TABLES = ['os_master_mission_backlog', 'os_missions', 'os_tasks', 'os_runs', 'os_audit', 'os_handoffs'];
const EXIT_FAILED = 4;

function die(message) {
  console.error(`assert-checkpoint: ${message}`);
  process.exit(EXIT_FAILED);
}

const args = process.argv.slice(2);
const showCounts = args.includes('--show-counts');
const [restoredPath, localPath, summaryPath] = args.filter((arg) => !arg.startsWith('--'));
if (!restoredPath || !localPath || !summaryPath) {
  die('usage: assert-checkpoint.mjs <restored.db> <local.db> <queue-summary.json>');
}
for (const file of [restoredPath, localPath, summaryPath]) {
  if (!existsSync(file)) die(`${file} does not exist, so nothing can be compared`);
}

const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
const expectedItems = ((summary.after && summary.after.items) || []).map((item) => item.id);
/* The research generator files items after the drain has already printed its snapshot,
   so nothing else in the summary names them. They are the work a block produces for
   itself, and blocks 25 and 26 lost exactly this work while every step reported green.
   The block summary carries them under research.report.filedIds; assert each one. */
const researchFiled = (((summary.research || {}).report || {}).filedIds || []).filter((id) => typeof id === 'string' && id);
const expectedMissions = ((summary.after && summary.after.missions) || []).map((mission) => mission.id);

function open(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  const ids = (table) => {
    try { return db.prepare(`SELECT id FROM ${table}`).all().map((row) => String(row.id)); } catch { return null; }
  };
  const count = (table) => {
    try { return Number(Object.values(db.prepare(`SELECT count(*) AS n FROM ${table}`).get())[0]); } catch { return null; }
  };
  return { db, ids, count };
}

const restored = open(restoredPath);
const local = open(localPath);
const problems = [];

const backlogIds = restored.ids('os_master_mission_backlog');
if (backlogIds === null) {
  problems.push('the restored store has no os_master_mission_backlog table at all');
} else {
  const present = new Set(backlogIds);
  for (const id of expectedItems) {
    if (!present.has(id)) problems.push(`backlog item ${id} was reported by the run and is not in the restored store`);
  }
  for (const id of researchFiled) {
    if (!present.has(id)) problems.push(`research item ${id} was filed by the generator and is not in the restored store`);
  }
}

const missionIds = restored.ids('os_missions');
if (missionIds === null) {
  if (expectedMissions.length) problems.push('the restored store has no os_missions table at all');
} else {
  const present = new Set(missionIds);
  for (const id of expectedMissions) {
    if (!present.has(id)) problems.push(`mission ${id} was reported by the run and is not in the restored store`);
  }
}

const counts = {};
for (const table of TABLES) {
  const here = restored.count(table);
  const there = local.count(table);
  counts[table] = here;
  if (here !== there) problems.push(`${table}: the run's database has ${there}, the restored copy has ${here}`);
}

restored.db.close();
local.db.close();

if (problems.length) {
  for (const problem of problems) console.error(`assert-checkpoint: ${problem}`);
  die(`${problems.length} difference(s) between what the run reported and what the checkpoint contains`);
}

// The table counts are compared but not published: a run log and its summary are
// readable by any signed-in account for 90 days, and how many missions and audit
// rows a store holds is operational detail. --show-counts exists for a local
// reading, not for the workflow.
console.log(`CHECKPOINT-OK items=${expectedItems.length} missions=${expectedMissions.length} researchFiled=${researchFiled.length}`
  + (showCounts ? ` counts=${JSON.stringify(counts)}` : ''));
