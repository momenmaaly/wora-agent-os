/**
 * The checkpoint has to be compared from the destination. A read-back that only
 * checks integrity passes on a database that is missing the run's newest writes,
 * which is what happened on 9 December 2026 when those writes were still in the
 * write-ahead log. These tests pin the comparison itself.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-assert-'));
const SCRIPT = path.join(import.meta.dirname, 'assert-checkpoint.mjs');
after(() => rmSync(TMP, { recursive: true, force: true }));

function store(file, { items = [], missions = [] } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE os_master_mission_backlog (id TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE os_missions (id TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE os_tasks (id TEXT PRIMARY KEY);
    CREATE TABLE os_runs (id TEXT PRIMARY KEY);
    CREATE TABLE os_audit (id TEXT PRIMARY KEY);
    CREATE TABLE os_handoffs (id TEXT PRIMARY KEY);
  `);
  for (const id of items) db.prepare('INSERT INTO os_master_mission_backlog (id, status) VALUES (?, ?)').run(id, 'ready');
  for (const id of missions) db.prepare('INSERT INTO os_missions (id, status) VALUES (?, ?)').run(id, 'completed');
  db.close();
}

function summary(file, { items = [], missions = [] } = {}) {
  writeFileSync(file, JSON.stringify({
    mode: 'seed',
    before: { items: [], missions: [] },
    after: { items: items.map((id) => ({ id, status: 'ready' })), missions: missions.map((id) => ({ id, status: 'completed' })) },
  }));
}

function run(restored, local, report) {
  const result = spawnSync(process.execPath, [SCRIPT, restored, local, report], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('a checkpoint that carries the run\'s item passes', () => {
  const dir = path.join(TMP, 'carried');
  const local = path.join(dir, 'local.db');
  const restored = path.join(dir, 'restored.db');
  store(local, { items: ['bkl_one'], missions: ['msn_one'] });
  store(restored, { items: ['bkl_one'], missions: ['msn_one'] });
  summary(path.join(dir, 'queue-summary.json'), { items: ['bkl_one'], missions: ['msn_one'] });
  const result = run(restored, local, path.join(dir, 'queue-summary.json'));
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /CHECKPOINT-OK items=1 missions=1/u);
});

test('a checkpoint missing the item the run reported fails, and names it', () => {
  const dir = path.join(TMP, 'lost-item');
  const local = path.join(dir, 'local.db');
  const restored = path.join(dir, 'restored.db');
  store(local, { items: ['bkl_one'] });
  store(restored, { items: [] });
  summary(path.join(dir, 'queue-summary.json'), { items: ['bkl_one'] });
  const result = run(restored, local, path.join(dir, 'queue-summary.json'));
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /bkl_one/u);
});

test('a restored store with no backlog table at all fails rather than passing quietly', () => {
  const dir = path.join(TMP, 'no-table');
  const local = path.join(dir, 'local.db');
  const restored = path.join(dir, 'restored.db');
  store(local, { items: ['bkl_one'] });
  mkdirSync(path.dirname(restored), { recursive: true });
  const db = new DatabaseSync(restored);
  db.exec('CREATE TABLE unrelated (id TEXT)');
  db.close();
  summary(path.join(dir, 'queue-summary.json'), { items: ['bkl_one'] });
  const result = run(restored, local, path.join(dir, 'queue-summary.json'));
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /no os_master_mission_backlog table/u);
});

test('a restored store whose row counts differ fails even when the named ids are present', () => {
  const dir = path.join(TMP, 'extra-row');
  const local = path.join(dir, 'local.db');
  const restored = path.join(dir, 'restored.db');
  store(local, { items: ['bkl_one'] });
  store(restored, { items: ['bkl_one', 'bkl_extra'] });
  summary(path.join(dir, 'queue-summary.json'), { items: ['bkl_one'] });
  const result = run(restored, local, path.join(dir, 'queue-summary.json'));
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /os_master_mission_backlog: the run's database has 1, the restored copy has 2/u);
});

test('the table counts are compared but not printed unless asked for', () => {
  const dir = path.join(TMP, 'quiet');
  const local = path.join(dir, 'local.db');
  const restored = path.join(dir, 'restored.db');
  store(local, { items: ['bkl_one'] });
  store(restored, { items: ['bkl_one'] });
  summary(path.join(dir, 'queue-summary.json'), { items: ['bkl_one'] });
  const quiet = run(restored, local, path.join(dir, 'queue-summary.json'));
  assert.equal(quiet.status, 0, quiet.stderr || quiet.stdout);
  assert.doesNotMatch(quiet.stdout, /counts=/u, 'row counts must not be published by default');
  const loud = spawnSync(process.execPath, [SCRIPT, restored, local, path.join(dir, 'queue-summary.json'), '--show-counts'], { encoding: 'utf8' });
  assert.equal(loud.status, 0, loud.stderr || loud.stdout);
  assert.match(loud.stdout, /counts=\{"os_master_mission_backlog":1/u);
});

test('a missing argument fails instead of comparing nothing', () => {
  const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(result.status, 4);
  assert.match(result.stderr, /usage/u);
});
