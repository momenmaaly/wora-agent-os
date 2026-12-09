/**
 * The evidence record is written by the run that executed the mission, so the check
 * that counts is the one made against the store afterwards. These pin that check.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-evidence-'));
const SCRIPT = path.join(import.meta.dirname, 'assert-evidence.mjs');
after(() => rmSync(TMP, { recursive: true, force: true }));

const CONTENT = '# report\n\none line\n';

function store(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE os_missions (id TEXT PRIMARY KEY, status TEXT, outcome_status TEXT, artifact_id TEXT);
    CREATE TABLE os_master_mission_backlog (id TEXT PRIMARY KEY, status TEXT, mission_id TEXT);
    CREATE TABLE os_artifacts (id TEXT PRIMARY KEY, mission_id TEXT, name TEXT, content TEXT);
  `);
  db.prepare('INSERT INTO os_missions (id, status, outcome_status, artifact_id) VALUES (?,?,?,?)').run('msn_one', 'completed', 'partially_verified', 'art_one');
  db.prepare('INSERT INTO os_master_mission_backlog (id, status, mission_id) VALUES (?,?,?)').run('bkl_one', 'completed', 'msn_one');
  db.prepare('INSERT INTO os_artifacts (id, mission_id, name, content) VALUES (?,?,?,?)').run('art_one', 'msn_one', 'mission-msn_one.md', CONTENT);
  db.close();
}

function record(dir, overrides = {}) {
  mkdirSync(dir, { recursive: true });
  const body = {
    version: 1, workspaceId: 'window', missionId: 'msn_one', backlogId: 'bkl_one', masterId: 'mmn_one',
    objective: 'Summarize the queued item', missionStatus: 'completed', outcomeStatus: 'partially_verified',
    outcomeGap: ['adaptive-branch-gap: no executable branch'],
    tasks: [{ id: 'tsk_one', title: 'Analyze', status: 'completed', tool: null }],
    runs: [{ id: 'run_one', taskId: 'tsk_one', status: 'completed' }],
    artifact: { id: 'art_one', name: 'mission-msn_one.md', kind: 'report', sha256: createHash('sha256').update(CONTENT).digest('hex'), bytes: CONTENT.length },
    verifications: [{ id: 'ver_one', result: 'passed' }],
    generatedAt: '2026-12-09T00:00:00.000Z',
    ...overrides,
  };
  writeFileSync(path.join(dir, 'evidence-msn_one.json'), JSON.stringify(body));
  return dir;
}

function run(dir, restored) {
  const result = spawnSync(process.execPath, [SCRIPT, dir, restored], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('a record that matches the restored store passes', () => {
  const dir = path.join(TMP, 'ok');
  const db = path.join(TMP, 'ok.db');
  store(db);
  record(dir);
  const result = run(dir, db);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /EVIDENCE-OK records=1 missions=msn_one/u);
});

test('an artifact whose bytes differ from the record fails', () => {
  const dir = path.join(TMP, 'sha');
  const db = path.join(TMP, 'sha.db');
  store(db);
  record(dir, { artifact: { id: 'art_one', name: 'mission-msn_one.md', kind: 'report', sha256: 'b'.repeat(64), bytes: CONTENT.length } });
  const result = run(dir, db);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /artifact bytes differ/u);
});

test('a partially_verified record with no gap named fails', () => {
  const dir = path.join(TMP, 'gap');
  const db = path.join(TMP, 'gap.db');
  store(db);
  record(dir, { outcomeGap: [] });
  const result = run(dir, db);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /does not say what part was not verified/u);
});

test('a record naming a mission the store does not have fails', () => {
  const dir = path.join(TMP, 'missing');
  const db = path.join(TMP, 'missing.db');
  store(db);
  record(dir, { missionId: 'msn_absent' });
  const result = run(dir, db);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /no such mission/u);
});

test('an empty evidence directory fails instead of passing quietly', () => {
  const dir = path.join(TMP, 'empty');
  const db = path.join(TMP, 'empty.db');
  store(db);
  mkdirSync(dir, { recursive: true });
  const result = run(dir, db);
  assert.equal(result.status, 4, result.stderr || result.stdout);
  assert.match(result.stderr, /no evidence records/u);
});

/* Stage 5: the failure path and the gate path, checked against the store. */
function failedStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE os_missions (id TEXT PRIMARY KEY, status TEXT, outcome_status TEXT, artifact_id TEXT);
    CREATE TABLE os_master_mission_backlog (id TEXT PRIMARY KEY, status TEXT, mission_id TEXT);
    CREATE TABLE os_artifacts (id TEXT PRIMARY KEY, mission_id TEXT, name TEXT, content TEXT);
    CREATE TABLE os_runs (id TEXT PRIMARY KEY, mission_id TEXT, status TEXT);
    CREATE TABLE os_approvals (id TEXT PRIMARY KEY, mission_id TEXT, status TEXT, payload_digest TEXT);
  `);
  db.prepare('INSERT INTO os_missions VALUES (?,?,?,?)').run('msn_one', 'failed', 'unverified', null);
  db.prepare('INSERT INTO os_master_mission_backlog VALUES (?,?,?)').run('bkl_one', 'failed', 'msn_one');
  db.prepare('INSERT INTO os_runs VALUES (?,?,?)').run('run_two', 'msn_one', 'failed');
  db.close();
}

const failureRecord = (overrides = {}) => record(path.join(TMP, 'failed'), {
  missionStatus: 'failed', outcomeStatus: 'unverified', artifact: null,
  tasks: [{ id: 'tsk_one', title: 'Analyze', status: 'failed', tool: null }],
  runs: [{ id: 'run_two', taskId: 'tsk_one', status: 'failed', attempt: 2 }],
  failure: { reason: 'Review failed: the output did not answer the objective', attempts: 2, maxAttempts: 2, lastRunId: 'run_two', lastRunStatus: 'failed', failedTaskId: 'tsk_one' },
  ...overrides,
});

test('a failed mission with a reason passes against a store that agrees', () => {
  const db = path.join(TMP, 'failed.db');
  failedStore(db);
  const result = run(failureRecord(), db);
  assert.equal(result.status, 0, result.stderr);
});

test('a failed mission with an empty reason fails the check', () => {
  const db = path.join(TMP, 'failed-empty.db');
  failedStore(db);
  const result = run(failureRecord({ failure: { reason: '  ', attempts: 2, maxAttempts: 2, lastRunId: 'run_two', lastRunStatus: 'failed', failedTaskId: 'tsk_one' } }), db);
  assert.equal(result.status, 4);
  assert.match(result.stderr, /does not say why/u);
});

test('a completed mission with no artifact fails the check', () => {
  const db = path.join(TMP, 'ok2.db');
  store(db);
  const result = run(record(path.join(TMP, 'noart'), { artifact: null }), db);
  assert.equal(result.status, 4);
  assert.match(result.stderr, /names no artifact/u);
});
