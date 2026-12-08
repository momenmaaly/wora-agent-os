/**
 * WORA OS — the attempt ledger survives the block that wrote it.
 *
 * The point of the ledger is that a failure is still readable after the mission
 * that produced it is gone, in another mission and another block, keyed by the
 * kind of defect rather than by the file or the repository. These tests hold the
 * three things that make that true: the row is written, it outlives its mission,
 * and a rejection never enters the defect vocabulary.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-attempt-ledger-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { recordAttempt, priorAttemptsOfType, attemptsForMission, priorAttemptBrief, attemptBrief, ledgerSummary } = await import('./attempt-ledger.js');
const { classifyDefect } = await import('./defect-type.js');

const WS = 'wora-attempt-ledger';

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function missionRow(workspaceId: string): string {
  const id = newId('msn');
  const ts = nowIso();
  getOsDb().prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, created_at, updated_at)
    VALUES (?, ?, 'Repair the add function', 'running', 'test', ?, ?)`).run(id, workspaceId, ts, ts);
  return id;
}

test('an attempt written in one mission is readable from another', () => {
  const db = getOsDb();
  const first = missionRow(WS);
  recordAttempt(db, {
    workspaceId: WS, missionId: first, attempt: 2, tool: 'code.repair', block: '7',
    rawFailureReason: 'expected add(2, 3) to be 5 but got -1: edge case at the boundary',
    diff: '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n-  return a - b;\n+  return b - a;',
    verdict: 'failed', repo: 'fixture-repo',
  });
  const second = missionRow(WS);
  const rows = priorAttemptsOfType(db, 'missing-edge-guard', { workspaceId: WS, excludeMission: second });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.mission, first);
  assert.equal(rows[0]?.attempt, 2);
  assert.equal(rows[0]?.block, '7');
  assert.match(rows[0]?.diff ?? '', /return b - a/u);
  assert.equal(rows[0]?.verdict, 'failed');
});

test('the ledger outlives the mission row that produced it', () => {
  const db = getOsDb();
  const workspace = `${WS}-orphan`;
  const doomed = missionRow(workspace);
  recordAttempt(db, {
    workspaceId: workspace, missionId: doomed, attempt: 1, tool: 'code.repair',
    rawFailureReason: 'Cannot find module ./helper', verdict: 'stalled',
  });
  db.prepare('DELETE FROM os_missions WHERE id = ?').run(doomed);
  const rows = attemptsForMission(db, doomed);
  assert.equal(rows.length, 1, 'os_runs would be gone with the mission; the ledger is not');
  assert.equal(rows[0]?.defectType, 'runtime-dependency-absent');
});

test('the ledger survives a process stop and a restart from the file', () => {
  const file = path.join(TMP, 'restart.db');
  const previous = process.env['WORA_OS_DB'];
  const workspace = `${WS}-restart`;
  try {
    resetOsDbForTests();
    process.env['WORA_OS_DB'] = file;
    const before = getOsDb();
    recordAttempt(before, {
      workspaceId: workspace, missionId: 'msn_restart_a', attempt: 1, tool: 'code.repair',
      rawFailureReason: 'Patch refused: the file does not contain the removed line',
      diff: '--- a/x.ts\n+++ b/x.ts', verdict: 'stalled',
    });
    // The process stops here: the connection is closed and the singleton dropped.
    resetOsDbForTests();
    const after = getOsDb();
    assert.notEqual(after, before, 'a new connection to the same file, not the old handle');
    const rows = attemptsForMission(after, 'msn_restart_a');
    assert.equal(rows.length, 1, 'the attempt is still there after the restart');
    assert.equal(rows[0]?.defectType, 'patch-does-not-apply');
    assert.match(rows[0]?.diff ?? '', /b\/x\.ts/u);
  } finally {
    resetOsDbForTests();
    if (previous === undefined) delete process.env['WORA_OS_DB']; else process.env['WORA_OS_DB'] = previous;
  }
});

test('a rejection is a verdict, never a defect type', () => {
  const db = getOsDb();
  const mission = missionRow(WS);
  const record = recordAttempt(db, {
    workspaceId: WS, missionId: mission, attempt: 1, tool: 'code.repair',
    rawFailureReason: 'patch edits a test file: test/add.test.js', verdict: 'rejected', gateCode: 'protected-write',
  });
  assert.equal(record.defectType, null);
  assert.equal(record.gateCode, 'protected-write');
  // A refusal must not appear as an attempt at a defect, so it is not counted
  // under any type and cannot be read back as one.
  const rows = priorAttemptsOfType(db, 'unknown', { workspaceId: WS, excludeMission: mission });
  assert.equal(rows.filter((row) => row.mission === mission).length, 0);
  const summary = ledgerSummary(attemptsForMission(db, mission));
  assert.equal(summary.rejected, 1);
});

test('the brief a re-plan reads carries the earlier reason and the patch that lost', () => {
  const db = getOsDb();
  const workspace = `${WS}-brief`;
  const earlier = missionRow(workspace);
  recordAttempt(db, {
    workspaceId: workspace, missionId: earlier, attempt: 1, tool: 'code.repair', block: '3',
    rawFailureReason: 'is not a function: helper is undefined at the call site',
    diff: '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,1 +1,1 @@\n-export const add = (a, b) => a + b;\n+export const add = (a, b) => add(a, b);',
    verdict: 'stalled',
  });
  const brief = priorAttemptBrief(db, {
    workspaceId: workspace, failureReason: 'TypeError: add is not a function', excludeMission: 'another-mission',
  });
  assert.equal(brief.length, 1);
  assert.match(brief[0] ?? '', /block 3/u);
  assert.match(brief[0] ?? '', /is not a function/u);
  assert.match(brief[0] ?? '', /patch that failed/u);
  // A failure that does match a type reads only its own kind, and there is none
  // here, so it reads nothing. That is the type key working, not the ledger
  // going silent: an unrecognised failure is handled below.
  assert.deepEqual(priorAttemptBrief(db, { workspaceId: workspace, failureReason: 'Timed out after 60000 ms', excludeMission: 'x' }), []);
});

test('an unreadable failure is recorded as unknown, not guessed into a type', () => {
  const db = getOsDb();
  const mission = missionRow(WS);
  const record = recordAttempt(db, {
    workspaceId: WS, missionId: mission, attempt: 1, tool: 'code.repair',
    rawFailureReason: 'something nobody has seen before', verdict: 'failed',
  });
  assert.equal(record.defectType, 'unknown');
  assert.equal(attemptBrief([record]).length, 1);
});

test('classification is deterministic from what the tool said', () => {
  assert.equal(classifyDefect({ failureReason: 'Cannot find module "./helper"' }), 'runtime-dependency-absent');
  assert.equal(classifyDefect({ failureReason: 'Timed out after 60000 ms' }), 'timeout-under-load');
  assert.equal(classifyDefect({ failureReason: 'expected value to be null, got 3' }), 'missing-edge-guard');
  assert.equal(classifyDefect({ failureReason: 'add is not a function' }), 'interface-mismatch');
  assert.equal(classifyDefect({ failureReason: '' }), 'unknown');
});

test('an unrecognised failure still reaches the re-plan', () => {
  const db = getOsDb();
  const workspace = `${WS}-unknown`;
  const earlier = missionRow(workspace);
  // The wording a real mission produced: it names no cause from the six rules.
  const reason = 'Targeted tests failed after the patch; the temporary copy was discarded';
  const record = recordAttempt(db, {
    workspaceId: workspace, missionId: earlier, attempt: 1, tool: 'code.repair', block: '9',
    rawFailureReason: reason, verdict: 'stalled',
    diff: '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,1 +1,1 @@\n-export const add = (a, b) => a + b;\n+export const add = (a, b) => a - b;',
  });
  assert.equal(record.defectType, 'unknown', 'this wording matches none of the six rules');
  const brief = priorAttemptBrief(db, {
    workspaceId: workspace, failureReason: reason, excludeMission: 'a-later-mission',
  });
  assert.ok(brief.length >= 1, 'a failure the vocabulary cannot name is still memory');
  assert.match(brief.join('\n'), /temporary copy was discarded/u);
});

test('an unrecognised failure reads the most recent attempts when none of its own kind exist', () => {
  const db = getOsDb();
  const workspace = `${WS}-unknown-fallback`;
  const earlier = missionRow(workspace);
  recordAttempt(db, {
    workspaceId: workspace, missionId: earlier, attempt: 3, tool: 'code.repair', block: '4',
    rawFailureReason: 'Patch refused: the hunk does not match the file', verdict: 'stalled',
  });
  const brief = priorAttemptBrief(db, {
    workspaceId: workspace, failureReason: 'the verifier came back with nothing usable', excludeMission: 'a-later-mission',
  });
  assert.ok(brief.length >= 2, 'the recent attempt is handed over with a note that no type matched');
  assert.match(brief[0] ?? '', /no defect type matched/u);
  assert.match(brief.join('\n'), /hunk does not match the file/u);
  // A failure that does match a type still reads only its own kind.
  assert.deepEqual(priorAttemptBrief(db, { workspaceId: workspace, failureReason: 'Timed out after 60000 ms', excludeMission: 'a-later-mission' }), []);
});

test('the same attempt written twice is one row of history, not two', () => {
  const db = getOsDb();
  const workspace = `${WS}-duplicate`;
  const mission = missionRow(workspace);
  const first = recordAttempt(db, {
    workspaceId: workspace, missionId: mission, attempt: 1, tool: 'code.repair', block: '2',
    rawFailureReason: 'Patch refused: the hunk does not match the file',
    diff: '--- a/x.ts\n+++ b/x.ts', verdict: 'stalled',
  });
  // The same event delivered again: a retried write, or a webhook redelivered.
  const second = recordAttempt(db, {
    workspaceId: workspace, missionId: mission, attempt: 1, tool: 'code.repair', block: '2',
    rawFailureReason: 'Patch refused: the hunk does not match the file',
    diff: '--- a/x.ts\n+++ b/x.ts', verdict: 'stalled',
  });
  const rows = attemptsForMission(db, mission);
  assert.equal(rows.length, 1, 'a duplicate write does not add an attempt to the history');
  assert.equal(second.diff, first.diff, 'the stored row is what comes back, not a second one');
  assert.equal(second.defectType, 'patch-does-not-apply');
});

test('a write that dies before it commits leaves no partial attempt', () => {
  const db = getOsDb();
  const workspace = `${WS}-partial`;
  const mission = missionRow(workspace);
  // The process dies between the write and its commit: the row is written inside
  // an open transaction and the transaction is rolled back, as a restart would.
  db.exec('BEGIN IMMEDIATE');
  recordAttempt(db, {
    workspaceId: workspace, missionId: mission, attempt: 1, tool: 'code.repair',
    rawFailureReason: 'Timed out after 60000 ms', verdict: 'failed',
  });
  db.exec('ROLLBACK');
  assert.equal(attemptsForMission(db, mission).length, 0, 'no half-written attempt survives');
  // The database is still usable afterwards: the failed write did not poison it.
  recordAttempt(db, { workspaceId: workspace, missionId: mission, attempt: 2, tool: 'code.repair', rawFailureReason: 'Timed out after 60000 ms', verdict: 'failed' });
  assert.equal(attemptsForMission(db, mission).length, 1);
});

test('the ledger file is private to the account that runs the OS', () => {
  const file = path.join(TMP, 'private', 'wora-os.db');
  const previous = process.env['WORA_OS_DB'];
  try {
    resetOsDbForTests();
    process.env['WORA_OS_DB'] = file;
    const db = getOsDb();
    recordAttempt(db, { workspaceId: `${WS}-private`, missionId: 'msn_private', attempt: 1, tool: 'code.repair', rawFailureReason: 'Timed out after 60000 ms', verdict: 'failed' });
    const fileMode = statSync(file).mode & 0o777;
    const dirMode = statSync(path.dirname(file)).mode & 0o777;
    assert.equal(fileMode, 0o600, `database file mode: ${fileMode.toString(8)}`);
    assert.equal(dirMode, 0o700, `database directory mode: ${dirMode.toString(8)}`);
  } finally {
    resetOsDbForTests();
    if (previous === undefined) delete process.env['WORA_OS_DB']; else process.env['WORA_OS_DB'] = previous;
  }
});

test('a separate process reads the attempts the first one wrote', () => {
  const file = path.join(TMP, 'separate', 'wora-os.db');
  const previous = process.env['WORA_OS_DB'];
  try {
    resetOsDbForTests();
    process.env['WORA_OS_DB'] = file;
    const db = getOsDb();
    recordAttempt(db, {
      workspaceId: `${WS}-separate`, missionId: 'msn_separate', attempt: 4, tool: 'code.repair', block: '11',
      rawFailureReason: 'Patch refused: the hunk does not match the file',
      diff: '--- a/y.ts\n+++ b/y.ts', verdict: 'stalled',
    });
    resetOsDbForTests();

    // A genuinely different process: its own node, its own module graph, its own
    // handle on the file. Nothing about the first process survives except the row.
    const child = path.join(TMP, 'read-ledger.mts');
    writeFileSync(child, [
      // Absolute, resolved from this test file rather than from the working
      // directory, so the test runs the same from the repo root or from api-server.
      `import { getOsDb } from ${JSON.stringify(path.join(path.dirname(new URL(import.meta.url).pathname), 'db.ts'))};`,
      'const db = getOsDb();',
      "const row = db.prepare('SELECT count(*) AS n, max(diff) AS diff, max(defect_type) AS type FROM os_attempts WHERE mission_id = ?').get(process.argv[2]) as { n: number; diff: string | null; type: string | null };",
      'console.log(JSON.stringify({ n: Number(row.n), diff: row.diff, type: row.type }));',
      '',
    ].join('\n'));
    const printed = execFileSync('npx', ['tsx', child, 'msn_separate'], {
      encoding: 'utf8', env: { ...process.env, WORA_OS_DB: file }, cwd: process.cwd(), timeout: 60_000,
    }).trim().split('\n').pop() ?? '{}';
    const seen = JSON.parse(printed) as { n: number; diff: string | null; type: string | null };
    assert.equal(seen.n, 1, 'the second process sees the attempt');
    assert.equal(seen.type, 'patch-does-not-apply');
    assert.match(seen.diff ?? '', /b\/y\.ts/u);
  } finally {
    resetOsDbForTests();
    if (previous === undefined) delete process.env['WORA_OS_DB']; else process.env['WORA_OS_DB'] = previous;
  }
});

test('deleting the mission and its workspace leaves the attempt history in place', () => {
  const db = getOsDb();
  const workspace = `${WS}-keep`;
  const mission = missionRow(workspace);
  recordAttempt(db, { workspaceId: workspace, missionId: mission, attempt: 1, tool: 'code.repair', rawFailureReason: 'Timed out after 60000 ms', verdict: 'failed' });
  // Everything the attempt describes is removed: the run record, its tasks, the
  // mission row and the workspace directory the mission worked in.
  db.prepare('DELETE FROM os_runs WHERE mission_id = ?').run(mission);
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(mission);
  db.prepare('DELETE FROM os_missions WHERE id = ?').run(mission);
  rmSync(path.join(process.env['WORA_WORKSPACE'] ?? TMP, workspace), { recursive: true, force: true });
  assert.equal(attemptsForMission(db, mission).length, 1, 'the history is not deleted with the things it describes');
});

test('two repair tasks in one mission each keep their own attempt 1', () => {
  const db = getOsDb();
  const workspace = `${WS}-two-tasks`;
  const mission = missionRow(workspace);
  const first = recordAttempt(db, {
    workspaceId: workspace, missionId: mission, taskId: 'tsk_a', attempt: 1, tool: 'code.repair',
    rawFailureReason: 'Patch refused: the hunk does not match the file', diff: '--- a/A', verdict: 'stalled',
  });
  const second = recordAttempt(db, {
    workspaceId: workspace, missionId: mission, taskId: 'tsk_b', attempt: 1, tool: 'code.repair',
    rawFailureReason: 'Patch refused: the hunk does not match the file', diff: '--- a/B', verdict: 'stalled',
  });
  const rows = attemptsForMission(db, mission);
  assert.equal(rows.length, 2, 'the second task is not collapsed into the first');
  assert.equal(first.diff, '--- a/A');
  assert.equal(second.diff, '--- a/B', 'the second write returns its own row, not the first task row');
});
