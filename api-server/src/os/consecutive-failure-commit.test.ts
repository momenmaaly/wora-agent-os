/**
 * The consecutive-failure breaker measures the commit that is running.
 *
 * Block 32 of 14 December executed nothing and could not have executed anything. Ten
 * failed missions left by an older build sat at the top of the mission history, the
 * breaker read them as 10/10, and it refused the drain before the drain could select an
 * item - so nothing autonomous could ever run again to clear the streak. That is a latch,
 * not a breaker. The counter now walks the same history and stops counting at the first
 * failure recorded on a different commit, because a failure of code that is no longer
 * here says nothing about the code under test. What it skipped is reported, not dropped.
 *
 * The two halves are tested separately and on purpose: the gate (what the tick consults
 * before it looks at the queue) and the line (what a reader has without the sealed store).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-streak-commit-'));
const DB = path.join(TMP, 'wora-os.db');
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB;
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const HEAD = 'head-sha-under-test';
const OLDER = 'older-sha-from-a-build-that-is-gone';
let clock = 0;

// What the block passes as WORA_BLOCK_COMMIT, here as WORA_GIT_COMMIT: the commit the
// running code says it is. Without it every failure would read as stale, which is the
// failure mode this whole file is about.
process.env['WORA_GIT_COMMIT'] = HEAD;

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { registerMasterMission, getActiveMasterMission, addBacklogItem } = await import('./mission-runtime.js');
const { executionBudgetSnapshot, consecutiveFailureStreak, setExecutionBudget } = await import('./execution-budget.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

/** Ten failures is what block 30 left behind, so ten is the number the fixtures use. */
function failedAutonomousMissions(workspaceId: string, count: number, commit: string): string[] {
  const db = getOsDb();
  const ids: string[] = [];
  const insert = db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, commit_sha, created_at, updated_at)
    VALUES (?, ?, ?, 'failed', 'mission-runtime', ?, ?, ?)`);
  for (let index = 0; index < count; index += 1) {
    const id = newId('msn');
    // One clock for the file: the walk reads newest first, so the last call's rows must be
    // the newest, or a test about a mixed streak would be reading its own fixture backwards.
    clock += 1;
    const ts = new Date(Date.UTC(2026, 11, 14, 10, 0, clock)).toISOString();
    insert.run(id, workspaceId, `failed fixture ${index}`, commit, ts, ts);
    ids.push(id);
  }
  return ids;
}

function master(workspaceId: string, key: string): string {
  registerMasterMission(workspaceId, {
    key, title: 'Streak workspace', objective: 'Hold a queue while the breaker is read',
    objectives: [{ title: 'Waiting', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  const active = getActiveMasterMission(workspaceId);
  assert.ok(active, 'the master mission must exist before a queue can be read');
  return active!.id;
}

test('ten failures recorded at the running commit still shut the breaker', () => {
  const ws = 'streak-at-head';
  setExecutionBudget(ws, { maxConsecutiveFailures: 10 }, 'test');
  failedAutonomousMissions(ws, 10, HEAD);

  const streak = consecutiveFailureStreak(ws, { headCommit: HEAD });
  assert.equal(streak.counted, 10, 'failures from the running commit are the ones that count');
  assert.equal(streak.discarded, 0, 'nothing is discarded when every failure came from this commit');
  assert.equal(streak.boundary, null, 'there is no boundary to name when the streak is all live');
  assert.equal(streak.limit, 10);

  const budget = executionBudgetSnapshot(ws);
  assert.equal(budget.allowed, false, 'ten failures at the running commit must still refuse the drain');
  assert.match(String(budget.stopReason), /consecutive failure limit reached \(10\/10\)/u);
  assert.equal(budget.usage.consecutiveFailures, 10);
  assert.equal(budget.usage.consecutiveFailuresStale, 0);
});

test('ten failures recorded at an older commit do not shut it, and the streak says why', () => {
  const ws = 'streak-at-older';
  setExecutionBudget(ws, { maxConsecutiveFailures: 10 }, 'test');
  failedAutonomousMissions(ws, 10, OLDER);

  const streak = consecutiveFailureStreak(ws, { headCommit: HEAD });
  assert.equal(streak.counted, 0, 'a failure from an older commit is not evidence about this one');
  assert.equal(streak.discarded, 10, 'the discarded failures are reported, not dropped');
  assert.equal(streak.boundary?.commit, OLDER, 'the commit the count stopped at is named');
  assert.ok(streak.boundary?.missionId, 'the mission the count stopped at is named');

  const budget = executionBudgetSnapshot(ws);
  assert.equal(budget.allowed, true, `ten failures from older code must not latch the loop shut: ${budget.stopReason}`);
  assert.equal(budget.usage.consecutiveFailures, 0);
  assert.equal(budget.usage.consecutiveFailuresStale, 10);
  assert.equal(budget.usage.commitBoundary?.commit, OLDER);
});

test('a streak that starts at this commit counts only its own failures', () => {
  const ws = 'streak-mixed';
  setExecutionBudget(ws, { maxConsecutiveFailures: 10 }, 'test');
  const older = failedAutonomousMissions(ws, 7, OLDER);
  failedAutonomousMissions(ws, 3, HEAD);

  const streak = consecutiveFailureStreak(ws, { headCommit: HEAD });
  assert.equal(streak.counted, 3, 'three of the ten were produced by the running commit');
  assert.equal(streak.discarded, 7, 'the seven older ones are discarded as stale');
  assert.equal(streak.boundary?.missionId, older[older.length - 1], 'the boundary is the newest older failure, the first one the count reached');
  assert.equal(executionBudgetSnapshot(ws).allowed, true, 'three live failures are below the limit of ten');
});

/** The child gets a store and nothing else: no planner, so what it does is the breaker's doing. */
function drainLine(workspaceId: string): { line: Record<string, unknown>; output: string } {
  resetOsDbForTests();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WORA_BLOCK_DB: DB,
    WORA_OS_DB: DB,
    WORA_OS_WORKSPACE_ID: workspaceId,
    WORA_QUEUE_MAX_TICKS: '12',
    WORA_QUEUE_BUDGET_MS: '5000',
    WORA_GIT_COMMIT: HEAD,
  };
  for (const key of Object.keys(env)) {
    if (/^(WORA_PLANNER_|GEMINI_API_KEY$|GROQ_API_KEY$|OPENAI_API_KEY$|ANTHROPIC_API_KEY$)/u.test(key)) delete env[key];
  }
  const child = spawnSync('npx', ['tsx', 'src/scripts/block-queue-drain.ts'], {
    encoding: 'utf8', cwd: process.cwd(), timeout: 120_000, env,
  });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  const line = output.split('\n').reverse().find((row) => row.startsWith('QUEUE_DRAIN '));
  assert.ok(line, `the drain printed no QUEUE_DRAIN line: ${output.slice(-1500)}`);
  return { line: JSON.parse(line!.slice('QUEUE_DRAIN '.length)) as Record<string, unknown>, output };
}

test('the drain line carries the counted streak when the breaker is shut', () => {
  const ws = 'streak-line-shut';
  const masterId = master(ws, 'line-shut');
  addBacklogItem(ws, masterId, {
    title: 'Waiting work', objective: 'Summarise the word queue, nothing else.',
    kind: 'engineering', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 1,
  }, 'test');
  failedAutonomousMissions(ws, 10, HEAD);

  const { line } = drainLine(ws);
  const streak = line['streak'] as { headCommit: string; counted: number; discarded: number; limit: number; boundary: unknown; why: string };
  assert.equal(streak.headCommit, HEAD, 'the line names the commit the count was made against');
  assert.equal(streak.counted, 10);
  assert.equal(streak.discarded, 0);
  assert.equal(streak.limit, 10);
  assert.equal(streak.boundary, null);
  assert.match(streak.why, /reached the limit of 10/u, streak.why);

  assert.equal(line['executed'], 0, 'a shut breaker executes nothing');
  const ticks = line['ticks'] as Array<{ action: string; reason: string }>;
  assert.ok(ticks.length > 0, 'the drain must have ticked against a queue with an open item');
  assert.ok(ticks.every((tick) => tick.action === 'blocked' && /execution budget stop: .*consecutive failure limit reached \(10\/10\)/u.test(tick.reason)),
    `every tick must be the breaker, not a selection result: ${JSON.stringify(ticks.slice(0, 3))}`);
});

test('the drain line names the failures it discarded, and the breaker is not the reason it stopped', () => {
  const ws = 'streak-line-stale';
  const masterId = master(ws, 'line-stale');
  // One item that is open and not takeable: an item already running with no mission is
  // in the queue but is not what the next tick would claim, so the drain reads the queue
  // without executing anything and the streak it prints is the one it read.
  addBacklogItem(ws, masterId, {
    title: 'Already running', objective: 'An item that is running is open but not takeable.',
    kind: 'engineering', priority: 100, requiresModel: false, status: 'running', maxAttempts: 1,
  }, 'test');
  failedAutonomousMissions(ws, 10, OLDER);

  const { line } = drainLine(ws);
  const streak = line['streak'] as { headCommit: string; counted: number; discarded: number; limit: number; boundary: { commit: string } | null; why: string };
  assert.equal(streak.headCommit, HEAD);
  assert.equal(streak.counted, 0, 'no failure in this store was produced by the running commit');
  assert.equal(streak.discarded, 10, 'the ten older failures are named as discarded');
  assert.equal(streak.boundary?.commit, OLDER, 'the commit the count stopped at is in the line');
  assert.match(streak.why, /discarded 10 consecutive failure\(s\) recorded at older-sha/u, streak.why);
  assert.match(streak.why, /do not arm the breaker/u, streak.why);

  assert.equal(line['executed'], 0);
  const ticks = line['ticks'] as Array<{ action: string; reason: string }>;
  assert.ok(ticks.every((tick) => !/execution budget stop/u.test(tick.reason)),
    `the breaker must not be what stopped this drain: ${JSON.stringify(ticks.slice(0, 3))}`);
});
