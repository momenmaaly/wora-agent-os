/**
 * WORA OS — worker workspace guard tests.
 *
 * The case that matters is the silent one: the database already has workspaces
 * and none of them is the one this worker was told to poll.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';

import { inspectWorkerWorkspace } from './worker-workspace.js';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-worker-workspace-'));

function seededDb(name: string, workspaces: string[]): string {
  const file = path.join(TMP, name);
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE os_workspace_roles (workspace_id TEXT, user_id TEXT);
           CREATE TABLE os_agents (id TEXT, workspace_id TEXT);
           CREATE TABLE os_missions (id TEXT, workspace_id TEXT);`);
  for (const workspaceId of workspaces) {
    db.prepare('INSERT INTO os_workspace_roles (workspace_id, user_id) VALUES (?, ?)').run(workspaceId, 'owner');
  }
  db.close();
  return file;
}

test.after(() => rmSync(TMP, { recursive: true, force: true }));

test('a workspace with records is accepted', () => {
  const dbPath = seededDb('known.db', ['wora-owner']);
  const check = inspectWorkerWorkspace({ dbPath, workspaceId: 'wora-owner' });
  assert.equal(check.exists, true);
  assert.equal(check.fatal, false);
  assert.deepEqual(check.knownWorkspaces, ['wora-owner']);
});

test('an empty database is allowed, because the owner has not signed in yet', () => {
  const dbPath = seededDb('empty.db', []);
  const check = inspectWorkerWorkspace({ dbPath, workspaceId: 'wora-owner' });
  assert.equal(check.exists, false);
  assert.equal(check.fatal, false);
  assert.match(check.reason, /no workspaces yet/);
});

test('a database with other workspaces but not this one is fatal', () => {
  const dbPath = seededDb('mismatch.db', ['wora-alice', 'wora-bob']);
  const check = inspectWorkerWorkspace({ dbPath, workspaceId: 'wora-owner' });
  assert.equal(check.exists, false);
  assert.equal(check.fatal, true);
  assert.deepEqual(check.knownWorkspaces, ['wora-alice', 'wora-bob']);
  assert.match(check.reason, /none is "wora-owner"/);
});

test('an explicit override downgrades the mismatch to a warning', () => {
  const dbPath = seededDb('override.db', ['wora-alice']);
  const check = inspectWorkerWorkspace({ dbPath, workspaceId: 'wora-owner', allowForeign: true });
  assert.equal(check.fatal, false);
  assert.equal(check.exists, false);
});

test('a missing database file is not an error', () => {
  const check = inspectWorkerWorkspace({ dbPath: path.join(TMP, 'nope.db'), workspaceId: 'wora-owner' });
  assert.equal(check.fatal, false);
  assert.match(check.reason, /does not exist yet/);
});

test('an empty workspace id is fatal', () => {
  const check = inspectWorkerWorkspace({ dbPath: path.join(TMP, 'nope.db'), workspaceId: '   ' });
  assert.equal(check.fatal, true);
});
