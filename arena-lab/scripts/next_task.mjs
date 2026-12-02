#!/usr/bin/env node
// Minimal durable task selector: reads STATE.json, prints the next actionable
// task, and can mark one complete. This is the concrete mechanism behind the
// "choose your own next task" claim in the assessment — it is a real program,
// not a description of one.
//
//   node scripts/next_task.mjs            # what should I do next?
//   node scripts/next_task.mjs --list     # full board
//   node scripts/next_task.mjs --complete <id>
//   node scripts/next_task.mjs --blocked  # why nothing is actionable

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const statePath = join(here, '..', 'STATE.json');
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);

const byId = new Map(state.tasks.map((t) => [t.id, t]));
const isDone = (id) => byId.get(id)?.status === 'done';

function actionable() {
  return state.tasks
    .filter((t) => t.status === 'todo')
    .filter((t) => (t.depends_on ?? []).every(isDone))
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
}

function blocked() {
  return state.tasks
    .filter((t) => t.status === 'todo')
    .filter((t) => !(t.depends_on ?? []).every(isDone))
    .map((t) => ({
      id: t.id,
      waiting_on: (t.depends_on ?? []).filter((d) => !isDone(d)),
    }));
}

if (args[0] === '--list') {
  for (const t of [...state.tasks].sort((a, b) => b.priority - a.priority)) {
    const deps = (t.depends_on ?? []).join(',') || '-';
    console.log(`${t.status.padEnd(8)} p${String(t.priority).padEnd(3)} ${t.id.padEnd(18)} deps=${deps}`);
  }
  process.exit(0);
}

if (args[0] === '--blocked') {
  const b = blocked();
  if (b.length === 0) console.log('nothing blocked');
  for (const t of b) console.log(`${t.id} waiting on: ${t.waiting_on.join(', ')}`);
  process.exit(0);
}

if (args[0] === '--complete') {
  const id = args[1];
  const task = byId.get(id);
  if (!task) {
    console.error(`unknown task: ${id}`);
    process.exit(2);
  }
  task.status = 'done';
  task.completed_utc = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  state.updated_utc = task.completed_utc;
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
  console.log(`completed ${id} at ${task.completed_utc}`);
  process.exit(0);
}

const ready = actionable();
if (ready.length === 0) {
  console.log('no actionable task; blocked work:');
  for (const t of blocked()) console.log(`  ${t.id} waiting on ${t.waiting_on.join(', ')}`);
  process.exit(1);
}
const next = ready[0];
console.log(`NEXT: ${next.id} (priority ${next.priority})`);
console.log(`  ${next.title}`);
if (next.evidence?.length) console.log(`  expected evidence: ${next.evidence.join(', ')}`);
console.log(`  ${ready.length - 1} other actionable task(s): ${ready.slice(1).map((t) => t.id).join(', ') || 'none'}`);
