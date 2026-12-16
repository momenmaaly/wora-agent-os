/**
 * The store a block restores is not the store a test creates.
 *
 * Every test in this suite builds its own database, so the baseline schema in CREATE
 * TABLE is always present and a column added there looks like it works. Production does
 * not create the store: the block restores a sealed copy written by whatever build ran
 * before, and runVersionedMigrations only runs a migration whose version is above PRAGMA
 * user_version. Block 33 of 15 December failed on exactly that - the drain died with
 * "no such column: commit_sha" fourteen milliseconds in, before its first tick, because
 * the column existed in the created store and not in the restored one.
 *
 * So this test starts from a store this build did not create. `fixtures/wora-os-v29.db.gz`
 * is a real database written by commit 03ac27d - the build immediately before the commit
 * column existed - with a master mission, one ready backlog item and ten failed
 * autonomous missions in the shape that build wrote. It is decompressed and opened by the
 * current code, which is the only thing that reproduces the failure.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-restored-store-'));
const DB = path.join(TMP, 'wora-os.db');
const FIXTURE = new URL('./fixtures/wora-os-v29.db.gz', import.meta.url);

writeFileSync(DB, gunzipSync(readFileSync(FIXTURE)));

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB;
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
// What the block passes as WORA_BLOCK_COMMIT: the commit the running code says it is.
process.env['WORA_GIT_COMMIT'] = 'commit-that-is-running-now';

after(() => { rmSync(TMP, { recursive: true, force: true }); });

function columnsOf(file: string, table: string): string[] {
  const db = new DatabaseSync(file);
  try {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);
  } finally {
    db.close();
  }
}

function versionOf(file: string): number {
  const db = new DatabaseSync(file);
  try {
    return Number((db.prepare('PRAGMA user_version').get() as { user_version?: number }).user_version ?? 0);
  } finally {
    db.close();
  }
}

test('the fixture really is a store from before the commit column existed', () => {
  // If someone regenerates the fixture with this build, the rest of this file would pass
  // and prove nothing. This is the assertion that keeps the test honest.
  assert.equal(versionOf(DB), 29, 'the fixture must be a version-29 store');
  assert.ok(!columnsOf(DB, 'os_missions').includes('commit_sha'), 'the fixture must not already have the column');
  const db = new DatabaseSync(DB);
  try {
    const failed = Number((db.prepare("SELECT COUNT(*) AS n FROM os_missions WHERE status = 'failed' AND requested_by = 'mission-runtime'").get() as { n: number }).n);
    assert.equal(failed, 10, 'the fixture carries the ten failures block 30 left behind');
  } finally {
    db.close();
  }
});

test('opening a restored store adds the commit column and the streak query works', async () => {
  const { getOsDb, resetOsDbForTests } = await import('./db.js');
  const { consecutiveFailureStreak, executionBudgetSnapshot } = await import('./execution-budget.js');
  const { migrationStatus } = await import('./migrations.js');

  const db = getOsDb();
  try {
    assert.equal(Number((db.prepare('PRAGMA user_version').get() as { user_version?: number }).user_version ?? 0), 33, 'the restored store must be migrated to this build');
    assert.ok(columnsOf(DB, 'os_missions').includes('commit_sha'), 'the restored store must gain the commit column');
    assert.ok(migrationStatus(db).applied.some((migration) => migration.version === 30 && migration.name === 'mission-commit-sha'), 'the column arrives as a recorded migration, not as a side effect');

    // The exact query that killed block 33, run against the store it killed it on.
    const streak = consecutiveFailureStreak('window');
    assert.equal(streak.counted, 0, 'the ten failures carry no commit, so none of them is evidence about this build');
    assert.equal(streak.discarded, 10, 'they are reported as discarded rather than dropped');
    assert.equal(streak.boundary?.commit, 'unknown', 'the boundary names an unrecorded commit');
    assert.equal(executionBudgetSnapshot('window').allowed, true, 'and the breaker is not armed by them');

    // The store's work survives the migration.
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM os_missions').get() as { n: number }).n), 10);
    assert.equal(Number((db.prepare("SELECT COUNT(*) AS n FROM os_master_mission_backlog WHERE status = 'ready'").get() as { n: number }).n), 1, 'the ready item the block was going to run is still there');
  } finally {
    resetOsDbForTests();
  }
});
