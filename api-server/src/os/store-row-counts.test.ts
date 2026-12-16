/**
 * The row-count reader says what the store holds, and it cannot change it.
 *
 * It exists because "did anything outside the drain write here" could only be answered by a
 * count the queue view happened to print. It opens the store read-only, so it can never take a
 * writer lease on the database it is describing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'store-row-counts.ts');

function run(dbPath: string): { code: number; out: string } {
  try {
    const out = execFileSync('npx', ['tsx', SCRIPT], { encoding: 'utf8', env: { ...process.env, WORA_OS_DB: dbPath }, timeout: 60_000 });
    return { code: 0, out };
  } catch (error) {
    const caught = error as { status?: number; stdout?: string; stderr?: string };
    return { code: typeof caught.status === 'number' ? caught.status : 1, out: `${caught.stdout ?? ''}${caught.stderr ?? ''}` };
  }
}

test('every table is counted, and the reader leaves the store exactly as it found it', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-row-counts-'));
  const dbPath = path.join(dir, 'wora-os.db');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE alpha (id TEXT); CREATE TABLE beta (id TEXT);');
    db.exec("INSERT INTO alpha VALUES ('a'), ('b'); INSERT INTO beta VALUES ('c');");
    db.close();
    const result = run(dbPath);
    assert.equal(result.code, 0, result.out.slice(-500));
    const line = result.out.split('\n').find((row) => row.startsWith('STORE_ROW_COUNTS '));
    assert.ok(line, `no STORE_ROW_COUNTS line: ${result.out.slice(-500)}`);
    const parsed = JSON.parse(line!.slice('STORE_ROW_COUNTS '.length)) as { tables: number; rows: Record<string, number>; failed: unknown[] };
    // The count of tables is a field of its own; it must not read zero while rows is full.
    assert.equal(parsed.tables, 2);
    assert.equal(parsed.rows['alpha'], 2);
    assert.equal(parsed.rows['beta'], 1);
    assert.deepEqual(parsed.failed, []);
    // Read-only: the file is unchanged by having been read, and a second read sees the same rows.
    const again = run(dbPath);
    assert.match(again.out, /"alpha":2/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a missing store is named rather than reported as zero rows', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-row-counts-missing-'));
  try {
    const result = run(path.join(dir, 'not-there.db'));
    assert.match(result.out, /STORE_ROW_COUNTS_UNAVAILABLE/u);
    assert.match(result.out, /does not exist/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
