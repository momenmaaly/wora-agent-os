/**
 * WORA OS — the mission path runs a repair as several candidates, and the ledger
 * it writes is what the next mission's re-plan reads.
 *
 * These two properties only mean anything if the production entry point does
 * them, so this test drives `executeMission` with a real `code.repair` task on a
 * real repository, a real provider (a local server that answers like one), and
 * the real database. What it holds:
 *   - three candidates are drawn and run, exactly one verifies, and both losers
 *     are recorded with the reason each one lost;
 *   - the winner is the mission's result and the source repository is untouched,
 *     because a losing candidate never leaves a change behind;
 *   - a repair that failed is in the ledger after its mission is over, and the
 *     next mission's re-plan is handed that earlier reason and patch.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-parallel-repair-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });
// This file is the control. The repair path now shows the candidate the file it repairs
// (repair-candidates file mode); this test drives the older blind diff request, which
// stays available behind the mode precisely so the same defect can be run both ways and
// the difference shown rather than asserted.
process.env['WORA_REPAIR_AUTHOR_MODE'] = 'diff';

const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { ensureSeedAgents } = await import('./registry.js');
const { setExecutionLimits } = await import('./task-queue.js');
const { attemptsForMission } = await import('./attempt-ledger.js');
const { peakConcurrency } = await import('./parallel-candidates.js');
const { workspacePath } = await import('./workspace.js');

const WS = 'wora-parallel-repair';
const REPO = 'fixture-repo';

const SOURCE = 'export function add(a, b) {\n  return a - b;\n}\n';
const FIXING_PATCH = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a + b;\n }\n';
const WRONG_VALUE_PATCH = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return b - a;\n }\n';
const NO_OP_PATCH = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a - b; // the model only added a comment\n }\n';
const STALE_CONTEXT_PATCH = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a * b;\n+  return a + b;\n }\n';

let server: Server;
let baseUrl = '';
let draws = 0;
/** When set, the fake model answers like the real one did: the patch and nothing else. */
let modelOmitsBaseFields = false;

/** Four distinct wrong patches and one correct one, so five candidates survive the
 * identical-candidate collapse and exactly one can verify. */
const WRONG_ADD_COMMENT = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a - b; // one\n }\n';
const WRONG_MULTIPLY = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a * b;\n }\n';
const DRAW_PATCHES = [WRONG_VALUE_PATCH, FIXING_PATCH, STALE_CONTEXT_PATCH, WRONG_ADD_COMMENT, WRONG_MULTIPLY];

before(async () => {
  server = createServer((request, response) => {
    request.resume();
    const patch = DRAW_PATCHES[draws % DRAW_PATCHES.length] ?? WRONG_VALUE_PATCH;
    draws += 1;
    const input = modelOmitsBaseFields ? { patch } : { repoPath: REPO, defect: 'add returns the difference, not the sum', patch, testPath: 'test/add.test.js' };
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ input, rationale: `candidate ${draws} from the fake model` }) }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
    }));
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', () => resolve()); });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address && typeof address === 'object' ? address.port : 0}`;
});

after(() => {
  server?.close();
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

function buildFixture(): string {
  const repo = path.join(workspacePath(WS), REPO);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  mkdirSync(path.join(repo, 'test'), { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'wora-repair-fixture', private: true, type: 'module' }, null, 2));
  writeFileSync(path.join(repo, 'src', 'add.js'), SOURCE);
  writeFileSync(path.join(repo, 'test', 'add.test.js'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add } from '../src/add.js';",
    '',
    "test('add returns the sum', () => {",
    '  assert.equal(add(2, 3), 5);',
    '});',
    '',
  ].join('\n'));
  return repo;
}

function repairMission(objective: string, patch: string): string {
  ensureSeedAgents(WS);
  const missionId = createMission({ workspaceId: WS, objective, actor: 'test' });
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
  const ts = nowIso();
  db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?, 'software_engineer', 'planned', NULL, '[]', ?, 'code.repair', ?, 'parallel repair fixture', ?, ?)`)
    .run(newId('tsk'), missionId, WS, 'Repair the add function', 'Repair add so its test passes',
      JSON.stringify(['The repair completes and its tests pass']),
      JSON.stringify({ repoPath: REPO, defect: 'add returns the difference, not the sum', patch, testPath: 'test/add.test.js' }),
      ts, ts);
  return missionId;
}

function withProvider(): void {
  process.env['WORA_PLANNER_PROVIDER'] = 'google';
  process.env['WORA_PLANNER_BASE_URL'] = baseUrl;
  process.env['GEMINI_API_KEY'] = 'test-key';
  process.env['WORA_PLANNER_RETRY_ATTEMPTS'] = '1';
  process.env['WORA_PLANNER_RETRY_BACKOFF_MS'] = '1';
  process.env['WORA_PLANNER_TIMEOUT_MS'] = '20000';
  process.env['WORA_REPAIR_CANDIDATES'] = '3';
  // Three drawn candidates and the plan's own repair, all started at once.
  process.env['WORA_REPAIR_CONCURRENCY'] = '4';
}

function withoutProvider(): void {
  delete process.env['WORA_PLANNER_PROVIDER'];
  delete process.env['WORA_PLANNER_BASE_URL'];
  delete process.env['GEMINI_API_KEY'];
}

function evidenceOf(missionId: string): Array<Record<string, unknown>> {
  const row = getOsDb().prepare('SELECT evidence FROM os_runs WHERE mission_id = ? ORDER BY started_at DESC LIMIT 1').get(missionId) as { evidence?: string } | undefined;
  return JSON.parse(row?.evidence ?? '[]') as Array<Record<string, unknown>>;
}

test('a mission runs three candidate repairs, keeps the one that proved itself, and records the losers', { timeout: 180_000 }, async () => {
  withProvider();
  draws = 0;
  const repo = buildFixture();
  setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
  const missionId = repairMission('Repair the add function so its test passes', NO_OP_PATCH);

  await executeMission(missionId, 'test');

  const candidates = evidenceOf(missionId)[0]?.['candidates'] as Record<string, unknown> | undefined;
  assert.ok(candidates, 'the mission records what the candidates did');
  assert.equal(candidates['considered'], 4, `three draws and the plan's own repair reached the tool: ${JSON.stringify(candidates).slice(0, 800)}`);
  assert.ok(candidates['winner'], 'one candidate verified');
  const rows = candidates['candidates'] as Array<{ id: string; ok: boolean; reason: string; stage: string | null }>;
  assert.equal(rows.length, 4);
  assert.equal(rows.filter((row) => row.ok).length, 1, 'exactly one candidate verified');
  const losers = rows.filter((row) => !row.ok);
  assert.equal(losers.length, 3);
  assert.ok(losers.every((row) => row.reason.trim().length > 0), 'every loser kept the reason it lost');
  // Each candidate runs in its own copy of the repository, so nothing queues
  // behind one shared path and the run actually reaches more than one at a time.
  assert.ok(!losers.some((row) => /not run: an earlier candidate/u.test(row.reason)),
    `every candidate ran: ${JSON.stringify(losers.map((row) => row.reason)).slice(0, 400)}`);
  const isolation = candidates['isolation'] as { kind?: string; copies?: number } | undefined;
  assert.equal(isolation?.kind, 'per-candidate-copy');
  assert.equal(isolation?.copies, 4);
  const measured = Number(candidates['maxConcurrency']);
  // Recomputed from the candidates' own start and finish times rather than read
  // back: a stored number that no longer follows from the intervals is not a
  // measurement, it is a constant.
  const recomputed = peakConcurrency(candidates['candidates'] as Array<{ startedAt?: number; finishedAt?: number }>);
  assert.equal(measured, recomputed, `the stored peak ${measured} is the peak of the recorded intervals ${recomputed}`);
  assert.ok(recomputed >= 2, `measured max concurrency: ${recomputed}`);
  assert.equal((candidates['landing'] as { applied?: boolean } | undefined)?.applied, true,
    `the winner's diff landed in the mission repository: ${JSON.stringify(candidates['landing'])}`);

  const detail = getMissionDetail(WS, missionId)!;
  assert.equal(detail.tasks[0]?.status, 'completed', JSON.stringify(detail.tasks[0]));

  // `code.repair` verifies in its own copy and then lands the proved diff in the
  // repository the mission runs against: the winning candidate is the only change
  // in the tree, and no losing candidate left anything behind.
  assert.match(readFileSync(path.join(repo, 'src', 'add.js'), 'utf8'), /return a \+ b;/u);

  const ledger = attemptsForMission(getOsDb(), missionId);
  assert.equal(ledger.length, 1, 'one attempt row for the task');
  assert.equal(ledger[0]?.verdict, 'converged');
});

test('a model that returns only its patch still fields at least two candidates that run, each with its own record', { timeout: 180_000 }, async () => {
  withProvider();
  modelOmitsBaseFields = true;
  try {
    draws = 0;
    const repo = buildFixture();
    setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
    const missionId = repairMission('Repair the add function so its test passes', NO_OP_PATCH);
    await executeMission(missionId, 'test');

    const candidates = evidenceOf(missionId)[0]?.['candidates'] as Record<string, unknown> | undefined;
    assert.ok(candidates, 'the mission records what the candidates did');
    assert.equal(candidates['skipped'], undefined, `the fan-out ran and was not skipped: ${JSON.stringify(candidates).slice(0, 600)}`);
    assert.deepEqual(candidates['dropped'], [], 'no drawn candidate was refused for a missing field');
    const rows = candidates['candidates'] as Array<{ id: string; ok: boolean; reason: string; stage: string | null; startedAt: number | null }>;
    assert.equal(rows.length, 4, 'the plan\'s own repair and three drawn candidates');
    assert.ok(rows.some((row) => row.id === 'planned'), 'the plan\'s own repair is one of the contenders');
    const ran = rows.filter((row) => row.startedAt !== null);
    assert.ok(ran.length >= 2, `more than one candidate actually ran: ${ran.length}`);
    assert.ok(Number(candidates['maxConcurrency']) >= 2, `they ran at the same time: ${candidates['maxConcurrency']}`);
    assert.equal(rows.filter((row) => row.ok).length, 1, 'exactly one verified');
    assert.ok(rows.filter((row) => !row.ok).every((row) => row.reason.trim().length > 0), 'every loser kept its reason');
    const winner = candidates['winner'] as { id?: string } | null;
    assert.ok(winner?.id);
    assert.match(String(candidates['winnerWhy']), new RegExp(`^${winner!.id} was the first to verify`, 'u'));
    assert.match(readFileSync(path.join(repo, 'src', 'add.js'), 'utf8'), /return a \+ b;/u);
    assert.equal(getMissionDetail(WS, missionId)!.tasks[0]?.status, 'completed');
  } finally { modelOmitsBaseFields = false; }
});

test('when the plan\'s own repair passes and a drawn candidate passes too, the record says which won and why', { timeout: 180_000 }, async () => {
  withProvider();
  draws = 0;
  // Every draw is a different patch that also fixes the defect.
  const alsoFixing = (n: number): string => `--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a + b; // draw ${n}\n }\n`;
  DRAW_PATCHES.splice(0, DRAW_PATCHES.length, alsoFixing(1), alsoFixing(2), alsoFixing(3));
  try {
    const repo = buildFixture();
    setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
    const missionId = repairMission('Repair the add function so its test passes', FIXING_PATCH);
    await executeMission(missionId, 'test');
    const candidates = evidenceOf(missionId)[0]?.['candidates'] as Record<string, unknown>;
    const rows = candidates['candidates'] as Array<{ id: string; ok: boolean }>;
    assert.ok(rows.filter((row) => row.ok).length >= 2, `more than one contender verified: ${JSON.stringify(rows)}`);
    const winner = candidates['winner'] as { id: string };
    assert.ok(rows.some((row) => row.id === winner.id && row.ok), 'the winner is one of the verified contenders');
    const why = String(candidates['winnerWhy']);
    assert.match(why, new RegExp(`^${winner.id} was the first to verify`, 'u'));
    if (winner.id !== 'planned') assert.match(why, /the plan's own repair also verified/u, 'a drawn candidate won over a plan repair that also passed, and the record says so');
    assert.equal((candidates['landing'] as { applied?: boolean }).applied, true);
    assert.match(readFileSync(path.join(repo, 'src', 'add.js'), 'utf8'), /return a \+ b;/u);
  } finally {
    DRAW_PATCHES.splice(0, DRAW_PATCHES.length, WRONG_VALUE_PATCH, FIXING_PATCH, STALE_CONTEXT_PATCH, WRONG_ADD_COMMENT, WRONG_MULTIPLY);
  }
});

test('a failed repair is in the ledger afterwards, and the next mission re-plans with it', { timeout: 180_000 }, async () => {
  withoutProvider();
  buildFixture();

  setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
  const first = repairMission('Repair the add function so its test passes', STALE_CONTEXT_PATCH);
  await executeMission(first, 'test');

  const firstLedger = attemptsForMission(getOsDb(), first);
  assert.equal(firstLedger.length, 1);
  assert.equal(firstLedger[0]?.defectType, 'patch-does-not-apply', `reason: ${firstLedger[0]?.rawFailureReason ?? ''}`);
  assert.match(firstLedger[0]?.rawFailureReason ?? '', /Patch refused|did not apply/u);
  assert.equal(firstLedger[0]?.diff, STALE_CONTEXT_PATCH, 'the patch that failed is kept with the record');

  setExecutionLimits(WS, { maxAttempts: 2 }, 'test');
  const second = repairMission('Repair the add function so its test passes', STALE_CONTEXT_PATCH);
  await executeMission(second, 'test');

  assert.equal(attemptsForMission(getOsDb(), second).length, 2, 'both attempts are recorded, not just the last');

  const record = getOsDb().prepare(
    "SELECT payload FROM os_decision_records WHERE mission_id = ? AND kind = 'task-input-replan-skipped' ORDER BY created_at DESC LIMIT 1",
  ).get(second) as { payload?: string } | undefined;
  assert.ok(record, 'the second mission asked for a re-plan and recorded why it could not apply one');
  const payload = JSON.parse(record.payload ?? '{}') as { previousFailure?: string[] };
  const previousFailure = payload.previousFailure ?? [];
  assert.ok(previousFailure.some((line) => line.includes(first)), `the re-plan was handed the earlier mission's failure, got ${JSON.stringify(previousFailure).slice(0, 400)}`);
  assert.ok(previousFailure.some((line) => /patch that failed/u.test(line)), 'and the patch that already lost');
});

test('a failure the vocabulary cannot name still reaches the next mission re-plan', { timeout: 180_000 }, async () => {
  withoutProvider();
  buildFixture();

  // A patch that applies cleanly and then fails its tests: the tool's reason for
  // that matches none of the six defect rules, which is the case a real mission
  // hit. It must still be handed to the next mission's re-plan.
  setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
  const first = repairMission('Repair the add function so its test passes', WRONG_VALUE_PATCH);
  await executeMission(first, 'test');

  const firstLedger = attemptsForMission(getOsDb(), first);
  assert.equal(firstLedger.length, 1);
  assert.equal(firstLedger[0]?.defectType, 'unknown', `the wording matched no rule: ${firstLedger[0]?.rawFailureReason ?? ''}`);

  setExecutionLimits(WS, { maxAttempts: 2 }, 'test');
  const second = repairMission('Repair the add function so its test passes', WRONG_VALUE_PATCH);
  await executeMission(second, 'test');

  const record = getOsDb().prepare(
    "SELECT payload FROM os_decision_records WHERE mission_id = ? AND kind = 'task-input-replan-skipped' ORDER BY created_at DESC LIMIT 1",
  ).get(second) as { payload?: string } | undefined;
  assert.ok(record, 'the second mission asked for a re-plan and recorded what it was handed');
  const previousFailure = (JSON.parse(record.payload ?? '{}') as { previousFailure?: string[] }).previousFailure ?? [];
  assert.ok(previousFailure.some((line) => line.includes(first)),
    `the re-plan was handed the earlier mission's unrecognised failure, got ${JSON.stringify(previousFailure).slice(0, 500)}`);
});

test('a winner whose diff cannot land leaves the mission unverified', { timeout: 180_000 }, async () => {
  withProvider();
  draws = 0;
  const repo = buildFixture();
  setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
  const missionId = repairMission('Repair the add function so its test passes', NO_OP_PATCH);

  // The candidates prove themselves in their own copies. Once those copies exist,
  // the mission's own tree is changed underneath them, so the winner's proved diff
  // can no longer be applied to it. This is the verifier's forced failure: the copy
  // is fixed, the tree is not, and the mission must not come out verified.
  const watch = setInterval(() => {
    const root = path.join(workspacePath(WS), '.candidates');
    if (!existsSync(root)) return;
    const runs = readdirSync(root);
    if (!runs.length) return;
    writeFileSync(path.join(repo, 'src', 'add.js'), 'export function add(a, b) {\n  return a * b;\n}\n');
    clearInterval(watch);
  }, 5);
  try {
    await executeMission(missionId, 'test');
  } finally {
    clearInterval(watch);
  }

  const candidates = evidenceOf(missionId)[0]?.['candidates'] as Record<string, unknown> | undefined;
  const landing = candidates?.['landing'] as { applied?: boolean; stderr?: string } | undefined;
  assert.equal(landing?.applied, false, `the forced landing failure happened: ${JSON.stringify(candidates)}`);
  assert.match(landing?.stderr ?? '', /does not apply|patch failed/u);

  const mission = getOsDb().prepare('SELECT status, outcome_status FROM os_missions WHERE id = ?').get(missionId) as { status: string; outcome_status: string | null };
  assert.notEqual(mission.outcome_status, 'verified', 'a mission whose tree was never fixed is not verified');
  const detail = getMissionDetail(WS, missionId)!;
  assert.notEqual(detail.tasks[0]?.status, 'completed', 'and its task is not completed');
});

test('the concurrency ladder: a measured rung at each level', { timeout: 300_000 }, async () => {
  withProvider();
  const rungs = [3, 5];
  for (const level of rungs) {
    draws = 0;
    process.env['WORA_REPAIR_CANDIDATES'] = String(level);
    process.env['WORA_REPAIR_CONCURRENCY'] = String(level);
    buildFixture();
    setExecutionLimits(WS, { maxAttempts: 1 }, 'test');
    const rssBefore = process.memoryUsage().rss;
    const started = Date.now();
    const missionId = repairMission('Repair the add function so its test passes', NO_OP_PATCH);
    await executeMission(missionId, 'test');
    const wallMs = Date.now() - started;
    const rssAfter = process.memoryUsage().rss;
    const candidates = evidenceOf(missionId)[0]?.['candidates'] as Record<string, unknown> | undefined;
    const rows = (candidates?.['candidates'] ?? []) as Array<{ ok: boolean; reason: string; startedAt: number; finishedAt: number }>;
    const ledger = attemptsForMission(getOsDb(), missionId);
    const landing = candidates?.['landing'] as { applied?: boolean } | undefined;
    const measured = Number(candidates?.['maxConcurrency']);
    // eslint-disable-next-line no-console
    console.log(`LADDER level=${level} considered=${String(candidates?.['considered'])} measured=${measured} wallMs=${wallMs} rssDeltaMB=${Math.round((rssAfter - rssBefore) / 1e6)} verified=${rows.filter((r) => r.ok).length} failed=${rows.filter((r) => !r.ok).length} landing=${String(landing?.applied)} ledgerRows=${ledger.length}`);
    assert.equal(rows.filter((row) => row.ok).length, 1, `exactly one candidate verified at level ${level}`);
    assert.equal(landing?.applied, true, `the winner landed at level ${level}`);
    assert.ok(measured >= 2, `measured concurrency at level ${level}: ${measured}`);
    assert.equal(ledger.length, 1, 'one attempt row per task, whatever the candidate count');
  }
  delete process.env['WORA_REPAIR_CANDIDATES'];
  delete process.env['WORA_REPAIR_CONCURRENCY'];
});
