/**
 * The one failure the belief reader is allowed to absorb.
 *
 * The reader runs inside the drain, on the path every mission takes, so a store that has not applied migration 34
 * must fall back to the default route rather than fail the tick. Every other failure must propagate: a reader that
 * swallows a real error returns the default and looks exactly like a belief that has not been taught yet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-belief-read-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

const { getOsDb } = await import('./db.js');
const { readMeasuredBelief } = await import('./belief.js');

test('a store without the belief table returns the default, and a real query error still throws', () => {
  const db = getOsDb();
  db.exec('DROP TABLE IF EXISTS belief_measured');
  assert.equal(readMeasuredBelief('belief-read-ws', 'research|hit'), null, 'a missing table must fall back to the default');

  /* The same table name with the wrong shape is not a missing table: it is a bug, and it must not be absorbed. */
  db.exec('CREATE TABLE belief_measured (workspace_id TEXT NOT NULL)');
  assert.throws(() => readMeasuredBelief('belief-read-ws', 'research|hit'), /no such column|SQLITE/iu,
    'a malformed belief table must propagate rather than look like an empty one');
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
