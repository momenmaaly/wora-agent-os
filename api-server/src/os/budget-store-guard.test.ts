/**
 * A budget reading must not be printed from a store the block is not using.
 *
 * Block 57 printed `missionsToday 0` and `allowed: true` from an empty database that SQLite created at
 * `<cwd>/data/wora-os.db` because the block's own process had no WORA_OS_DB, while its children read the real store
 * and found 48 missions. The guard exists so that a reading from the wrong store is reported as unusable rather than
 * as an unspent budget.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-budget-guard-'));
const OPENED = path.join(TMP, 'opened', 'wora-os.db');
const OTHER = path.join(TMP, 'block', 'wora-os.db');
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_OS_DB'] = OPENED;

const { getOsDb, newId, nowIso } = await import('./db.js');
const { openedStorePath, readBlockBudget } = await import('./store-identity.js');

test('a reading from a store the block is not using is refused, not reported as allowed', () => {
  /* The opened store is the empty default one. The block store is a different path. This is the block-57 shape. */
  assert.equal(openedStorePath(), OPENED, 'the handle is attached to the path the environment named');
  const refused = readBlockBudget(OTHER, 'window');
  assert.equal(refused.ok, false, 'a mismatched store must not produce a budget reading');
  assert.ok(!('snapshot' in refused), 'no snapshot is returned at all, so nothing can print allowed:true from it');
  assert.match((refused as { reason: string }).reason, /the budget cannot be read from a store the block does not use/u);
  assert.equal((refused as { openedStore: string }).openedStore, OPENED, 'the reason names the store that was actually opened');
});

test('a reading from the store the block is using is returned, including a zeroed one', () => {
  /* Emptiness is not the fault: a genuinely fresh block store with nothing spent is allowed, and this is what keeps
     the guard from refusing every first block. */
  const ok = readBlockBudget(OPENED, 'window');
  assert.equal(ok.ok, true, 'the same store the block intends is readable');
  if (ok.ok) {
    assert.equal(ok.openedStore, OPENED);
    assert.equal(ok.snapshot.usage.missionsToday, 0);
    assert.equal(ok.snapshot.allowed, true, 'an empty store the block is really using is an unspent budget');
  }
});

test('the count in the intended store is what a reader would have seen', async () => {
  process.env['WORA_OS_DB'] = OTHER;
  const { resetOsDbForTests } = await import('./db.js');
  resetOsDbForTests();
  const db = getOsDb();
  const now = nowIso();
  for (let i = 0; i < 48; i += 1) {
    db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, created_at, updated_at)
      VALUES (?, 'window', ?, 'created', 'mission-runtime', ?, ?)`).run(newId('msn'), `guard mission ${i}`, now, now);
  }
  assert.equal(readBlockBudget(OTHER, 'window').ok, true);
  const reading = readBlockBudget(OTHER, 'window');
  if (reading.ok) assert.equal(reading.snapshot.usage.missionsToday, 48, 'the store that holds 48 missions reads 48');
  process.env['WORA_OS_DB'] = OPENED;
  resetOsDbForTests();
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
