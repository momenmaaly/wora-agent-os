/**
 * One checkpointed block of the day.
 *
 * A GitHub-hosted runner keeps nothing when the job ends, so Wora's day is cut
 * into blocks (00/06/12/18 UTC). Each block restores the database and the block
 * state from the last checkpoint, runs missions until its own budget runs out,
 * and snapshots both files every few minutes so a killed runner loses at most
 * the checkpoint interval. The block ends by printing the three counts and the
 * commit it ran on.
 *
 * Usage:
 *   npx tsx src/scripts/block-run.ts
 *   npx tsx src/scripts/block-run.ts --self-test
 *
 * Environment:
 *   WORA_BLOCK_DIR               where wora-os.db and block-state.json live
 *   WORA_BLOCK_MINUTES           the block's own budget (default 330)
 *   WORA_BLOCK_MAX_MISSIONS      a guard against a runaway loop (default 24); the
 *                                time budget, not this number, is what normally stops a block
 *   WORA_BLOCK_CHECKPOINT_SECONDS checkpoint interval (default 300)
 *   WORA_BLOCK_CHECKPOINT_CMD    command run after each snapshot, e.g. the release upload
 *   WORA_BLOCK_INDEX             which block this is (1-based)
 *   WORA_BLOCK_COMMIT            the commit this block runs on
 *   WORA_BLOCK_SUMMARY           write the block summary here as JSON
 *   WORA_BLOCK_RESTORED_FROM     what the restore step reported, recorded as-is
 *   WORA_OS_WORKSPACE_ID         the workspace whose queue this block drains first
 *
 * A block drains os_master_mission_backlog before anything else, in a short-lived
 * child that holds the store's writer lease on its own. The fixture loop is the
 * liveness check for a queue with nothing takeable in it, and it never stands in
 * for a drain that failed.
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doneFingerprint, resolveRerun } from '../os/block-rerun.js';
import {
  blockQueueDecision, blockStopReason, closeBlock, countVerdicts, describeBlockDone, describeBudgetArithmetic,
  nextDefect, openBlock, parseBlockState, recordMission, recordQueueRun,
  type BlockMissionRow, type BlockQueueRun, type BlockState, type BlockStopReason,
} from '../os/block-state.js';

import { drainBudgetFor } from '../os/drain-budget.js';
import { readBlockBudget } from '../os/store-identity.js';
import { childEnv } from '../os/child-env.js';

const selfTest = process.argv.includes('--self-test');
/** The block's own reading of the daily mission counter, kept so the drain's can be compared to it. */
let budgetReading: { workspaceId: string; missionsToday: number; maxMissionsPerDay: number } | null = null;
const DIR = process.env['WORA_BLOCK_DIR'] ?? path.join(os.tmpdir(), 'wora-block');
const DB = path.join(DIR, 'wora-os.db');
/* This process reads the budget itself, and the budget reader opens whatever WORA_OS_DB names. Every child this
   script spawns is given WORA_OS_DB=DB explicitly; without this line the parent was the one process in the block
   reading the default store at <cwd>/data/wora-os.db, which SQLite created empty, and it printed every counter at
   zero with allowed:true beside a drain that read 48 missions from the real store. The assignment cannot help if an
   imported module opened the store before this line ran, which is why the reading below also refuses a store that
   is not this one rather than trusting the environment. */
process.env['WORA_OS_DB'] = process.env['WORA_OS_DB']?.trim() || DB;
const STATE_FILE = path.join(DIR, 'block-state.json');
const BUDGET_MINUTES = Number(process.env['WORA_BLOCK_MINUTES'] ?? '330') || 330;
const MAX_MISSIONS = Math.max(1, Number(process.env['WORA_BLOCK_MAX_MISSIONS'] ?? '24') || 24);
const CHECKPOINT_MS = Math.max(30, Number(process.env['WORA_BLOCK_CHECKPOINT_SECONDS'] ?? '300') || 300) * 1000;
const BLOCK_INDEX = Math.max(1, Number(process.env['WORA_BLOCK_INDEX'] ?? '1') || 1);
const COMMIT = (process.env['WORA_BLOCK_COMMIT'] ?? '').trim() || 'unknown';
const CHECKPOINT_CMD = (process.env['WORA_BLOCK_CHECKPOINT_CMD'] ?? '').trim();
// The producer runs the repository's own typecheck, suite and build, so it is given its
// own budget rather than the block's: a block that spent its whole budget on checks
// would have nothing left for the work the checks find.
const HEALTH_BUDGET_MS = Math.max(120_000, Number(process.env['WORA_HEALTH_BUDGET_MS'] ?? '2700000') || 2_700_000);
// Read from the fixture, never kept as a second copy here.
const DEFECTS = JSON.parse(execFileSync('npx', ['tsx', 'src/scripts/window-run.ts', '--list-defects'], { encoding: 'utf8' }).trim()) as string[];

/* The drain's budget is derived from the block's own deadline, not capped at two minutes:
   see os/drain-budget.ts. Block 49551230789 spent 141592 ms of a 120000 ms budget on two
   missions and stopped with 30 items open, in a block with five and a half hours left. */
/* Twelve, not three. Three was chosen when the queue was expected to be short; on
   14 December it was not. Block 29 executed the three oldest items - all of them filed by
   earlier blocks and blocked for hours - spent its whole cap on them, and never reached
   the three items its own generator had just filed, while the drain had used 0.01 of its
   2-minute budget. A block that files work it never looks at is the defect the owner
   named. The budget still bounds the drain: twelve ticks cannot run past it, and a drain
   that stops on the budget says so. */
/* A hundred, which cannot bind in a normal block. This is a backstop against a loop that does
   not terminate - a tool that returns instantly and re-queues its own item - not a decision
   about which items a block looks at. The budget is the bound that decides how long a block
   runs, and block 53 showed the difference: 12 ticks spent 0.098% of a four-and-a-half-hour
   budget and left 47 of 59 open items unlooked at. The 14 December raise from 3 to 12 was the
   right instinct on the wrong lever: a block that files work it never looks at is a defect, and
   the answer is to look at more, not to cap how much it looks at. If this number ever binds,
   the drain is not terminating and that is a defect to fix, not a cap to raise. */
const DRAIN_MAX_TICKS = 100;

mkdirSync(DIR, { recursive: true });

function loadState(): BlockState {
  const text = existsSync(STATE_FILE) ? readFileSync(STATE_FILE, 'utf8') : null;
  const state = parseBlockState(text);
  return { ...state, restoredFrom: process.env['WORA_BLOCK_RESTORED_FROM'] ?? state.restoredFrom ?? null };
}

function saveState(state: BlockState): void {
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * The snapshot a killed runner must not be able to lose. The state file is
 * written first: if the upload dies halfway, the next block still knows which
 * missions were already counted.
 */
function checkpoint(state: BlockState, label: string): BlockState {
  saveState(state);
  if (!CHECKPOINT_CMD) return { ...state, checkpoints: state.checkpoints + 1 };
  try {
    execSync(CHECKPOINT_CMD, {
      stdio: 'inherit',
      env: { ...process.env, WORA_CHECKPOINT_LABEL: label, WORA_BLOCK_DB: DB, WORA_BLOCK_STATE_FILE: STATE_FILE },
    });
    console.log(`checkpoint ${state.checkpoints + 1} (${label}) stored`);
    return { ...state, checkpoints: state.checkpoints + 1 };
  } catch (error) {
    // A failed checkpoint must not end the block; it must be visible.
    console.error(`checkpoint ${label} failed: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
    return { ...state, checkpoints: state.checkpoints + 1, checkpointFailures: state.checkpointFailures + 1 };
  }
}

interface ChildRow { missionId?: string; id?: string; verdict?: string; status?: string; reason?: string; defect?: string }

function readRows(summaryPath: string): ChildRow[] {
  try {
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8')) as { rows?: ChildRow[] };
    return Array.isArray(summary.rows) ? summary.rows : [];
  } catch { return []; }
}

function runOne(defect: string): { row: ChildRow | null; crash: string | null } {
  const summaryPath = path.join(DIR, `child-${defect}-${Date.now()}.json`);
  const args = ['tsx', 'src/scripts/window-run.ts'];
  if (selfTest) args.push('--self-test');
  try {
    execFileSync('npx', args, {
      stdio: 'inherit',
      env: {
        ...process.env,
        WORA_WINDOW_DB: DB,
        WORA_WINDOW_MISSIONS: '1',
        WORA_WINDOW_DEFECT: defect,
        WORA_WINDOW_SUMMARY: summaryPath,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : String(error);
    const rows = existsSync(summaryPath) ? readRows(summaryPath) : [];
    if (rows.length) return { row: rows[0] ?? null, crash: message };
    return { row: null, crash: message };
  }
  const rows = readRows(summaryPath);
  return { row: rows[0] ?? null, crash: rows.length ? null : 'the mission run wrote no row' };
}

/**
 * A child script that prints labelled lines and exits with its own code. The block
 * runs the fixture harness and the health producer this way so a crash in either is a
 * recorded fact rather than an exception that takes the block down.
 */
function runChildScript(script: string, env: Record<string, string>, timeoutMs: number): { code: number; output: string } {
  try {
    const output = execFileSync('npx', ['tsx', script], { encoding: 'utf8', timeout: timeoutMs, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, output };
  } catch (error) {
    const caught = error as { status?: number; stdout?: string; stderr?: string; message?: string };
    const output = `${caught.stdout ?? ''}${caught.stderr ?? ''}`;
    return { code: typeof caught.status === 'number' ? caught.status : 1, output: output.trim() ? output : String(caught.message ?? 'the child script failed') };
  }
}

function labelled<T>(output: string, prefix: string): T | null {
  const line = output.split('\n').reverse().find((row) => row.startsWith(prefix));
  if (!line) return null;
  try { return JSON.parse(line.slice(prefix.length)) as T; } catch { return null; }
}

/**
 * Run the queue step. It is a child process, so the writer lease is held only for
 * the length of the drain and is free again before the first fixture mission needs
 * it. Every way this can go wrong becomes a recorded failure: a non-zero exit, a
 * missing line, a line that will not parse.
 */
function runQueueDrain(blockStartedAtMs: number): BlockQueueRun {
  const startedAtMs = Date.now();
  const budget = drainBudgetFor({
    blockMinutes: BUDGET_MINUTES, startedAtMs: blockStartedAtMs, nowMs: startedAtMs,
    healthBudgetMs: HEALTH_BUDGET_MS, checkpointMs: CHECKPOINT_MS,
  });
  console.log(`QUEUE_BUDGET ${JSON.stringify({ budgetMs: budget.budgetMs, remainingMs: budget.remainingMs, reserveMs: budget.reserveMs, floored: budget.floored, reason: budget.reason })}`);
  const env = {
    ...process.env,
    WORA_BLOCK_DB: DB,
    WORA_QUEUE_MAX_TICKS: String(DRAIN_MAX_TICKS),
    WORA_QUEUE_BUDGET_MS: String(budget.budgetMs),
  };
  const failed = (failure: string): BlockQueueRun => ({
    ok: false, executed: 0, items: [], drained: false, openAfter: 0, itemsBefore: 0,
    failure, budgetMs: budget.budgetMs, spentMs: Date.now() - startedAtMs,
  });
  let output = '';
  try {
    output = execFileSync('npx', ['tsx', 'src/scripts/block-queue-drain.ts'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
    if (output.trim()) process.stdout.write(output);
  } catch (error) {
    const caught = error as { stdout?: string; stderr?: string; message?: string };
    if (caught.stdout?.trim()) process.stdout.write(caught.stdout);
    if (caught.stderr?.trim()) process.stderr.write(caught.stderr);
    const stdout = String(caught.stdout ?? '');
    const line = stdout.split('\n').reverse().find((row) => row.startsWith('QUEUE_DRAIN_FAILED '));
    const reason = line ? (JSON.parse(line.slice('QUEUE_DRAIN_FAILED '.length)) as { failure?: string }).failure : undefined;
    /* The drain exits non-zero when its own budget reading contradicts the one printed
       above it. That is a fault in the reading, not a spent budget, so the block stops on
       it with the drain's own words rather than reporting a queue it could not drain. */
    const disagreement = stdout.split('\n').reverse().find((row) => row.startsWith('QUEUE_BUDGET_DISAGREEMENT '));
    if (disagreement) {
      const parsed = JSON.parse(disagreement.slice('QUEUE_BUDGET_DISAGREEMENT '.length)) as { fault?: string };
      return failed(`budget disagreement: ${String(parsed.fault ?? 'the two readings disagree').slice(0, 260)}`);
    }
    return failed((reason ?? caught.message ?? 'the drain child failed').slice(0, 300));
  }
  /* The two readings of the daily mission counter are compared on every drain, not only when a
     refusal happens. Block 45 printed "missionsToday 0" in BUDGET and "missionsToday 24" in the
     queue view, same workspace, same store, seconds apart, and nothing faulted because nothing
     was refused. Two readings of one counter that disagree are the fault, whatever the queue
     did afterwards, so both are printed with the store each one came from. */
  const viewLine = output.split('\n').reverse().find((row) => row.startsWith('QUEUE_BUDGET_VIEW '));
  if (viewLine && budgetReading) {
    try {
      const view = JSON.parse(viewLine.slice('QUEUE_BUDGET_VIEW '.length)) as { missionsToday?: number; maxMissionsPerDay?: number; dbPath?: string };
      if (typeof view.missionsToday === 'number' && view.missionsToday !== budgetReading.missionsToday) {
        console.log(`BUDGET_READING_DISAGREEMENT ${JSON.stringify({
          block: { workspaceId: budgetReading.workspaceId, dbPath: DB, missionsToday: budgetReading.missionsToday, maxMissionsPerDay: budgetReading.maxMissionsPerDay },
          queueView: { dbPath: view.dbPath ?? null, missionsToday: view.missionsToday, maxMissionsPerDay: view.maxMissionsPerDay ?? null },
          note: 'two readings of the daily mission counter in one block, both taken before the drain ran',
        })}`);
      }
    } catch { /* an unparseable view line is the drain's own fault to report */ }
  }
  const line = output.split('\n').reverse().find((row) => row.startsWith('QUEUE_DRAIN '));
  if (!line) return failed('the drain child printed no QUEUE_DRAIN line');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(line.slice('QUEUE_DRAIN '.length)) as Record<string, unknown>;
  } catch {
    return failed('the QUEUE_DRAIN line did not parse');
  }
  // One entry per executed mission: who wrote its plan, and with which tools. A block
  // whose plans were the deterministic fallback is a different result from one whose plans
  // were model-authored, and the summary has to be able to say which.
  const plans = output.split('\n')
    .filter((row) => row.startsWith('MISSION_PLAN '))
    .map((row) => {
      try { return JSON.parse(row.slice('MISSION_PLAN '.length)) as Record<string, unknown>; } catch { return null; }
    })
    .filter((entry): entry is Record<string, unknown> => entry !== null);
  return {
    ok: true,
    executed: Number(parsed['executed'] ?? 0) || 0,
    items: Array.isArray(parsed['items']) ? (parsed['items'] as unknown[]).map(String) : [],
    plans,
    drained: Boolean(parsed['drained']),
    openAfter: Number(parsed['openAfter'] ?? 0) || 0,
    itemsBefore: Number(parsed['itemsBefore'] ?? 0) || 0,
    failure: null,
    budgetMs: budget.budgetMs,
    spentMs: Number(parsed['spentMs'] ?? Date.now() - startedAtMs) || Date.now() - startedAtMs,
  };
}

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let state = openBlock(loadState(), BLOCK_INDEX, startedAt, COMMIT);
  console.log(`block ${BLOCK_INDEX} starts at ${startedAt} on ${COMMIT}; restored from ${state.restoredFrom ?? 'nothing'}`);
  for (const line of describeBlockDone(state)) console.log(line);
  state = checkpoint(state, `block-${BLOCK_INDEX}-start`);

  /* The generator runs before the drain, in the same block. With the drain first,
     every item the generator filed waited for the next block: five hours per item,
     which turns a self-generating loop into a five-hour-per-item loop. Now a block
     files its own work and can execute one item from that same work before it ends.
     The cap of MAX_FILED_PER_BLOCK lives inside the generator and the drain's own
     guards are untouched. The health producer still runs later in the block, so the
     generator reads the previous block's findings: one block of lag either way. */
  let researchResult: unknown = null;
  let researchOk = false;
  if (!selfTest) {
    const researchRun = runChildScript('src/scripts/research-generator.ts', { WORA_OS_DB: DB }, 600_000);
    if (researchRun.output.trim()) process.stdout.write(`${researchRun.output.trim()}\n`);
    researchResult = labelled(researchRun.output, 'RESEARCH_GENERATOR ');
    researchOk = researchRun.code === 0 && researchResult !== null;
    if (!researchOk) console.log(`research generator: NOT OK (exit ${researchRun.code})`);
  }
  /* The repository the missions work in, before anything is planned. The health producer
     has always built this copy, but it runs at the end of the block; the drain runs at the
     start, so block 35's five model plans pointed their commands at a directory that did
     not exist yet and died at task one with a spawn ENOENT. A planner that correctly names
     the repository is not a planner that can make it appear. */
  if (!selfTest) {
    const repoRun = runChildScript('src/scripts/prepare-workspace-repo.ts', { WORA_OS_DB: DB }, 600_000);
    if (repoRun.output.trim()) process.stdout.write(`${repoRun.output.trim()}\n`);
    if (repoRun.code !== 0) console.log('repository copy: NOT OK — missions will have no repository to work in this block');
  }
  /* The queue next: a block's job is the work that is waiting, including the work it
     just filed. The fixture loop below is a liveness check for a queue with nothing
     takeable in it. */
  /* Four caps, four measurements, printed on every block whether or not one of them fired.
     A line that only appears when a cap blocks cannot say which cap would have fired first,
     and the only evidence we had for which one binds was arithmetic on mission counts.
     Measurements only: no verdict, no interpretation. */
  if (!selfTest) {
    const budgetWorkspace = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
    try {
      if (!budgetWorkspace) throw new Error('WORA_OS_WORKSPACE_ID is not set, so no workspace usage could be read');
      /* The reading is taken only from the store this block uses. A reading from any other store is reported as
         unavailable, never as a zeroed budget: an empty store the block is not using is not an unspent budget, and
         a guard that cannot tell "nothing has happened" from "I cannot see what has happened" is the defect. */
      const reading = readBlockBudget(DB, budgetWorkspace);
      if (!reading.ok) {
        console.log(`BUDGET_UNAVAILABLE ${JSON.stringify({
          workspaceId: budgetWorkspace, intendedDbPath: DB, openedDbPath: reading.openedStore,
          error: reading.reason.slice(0, 300),
        })}`);
        return undefined;
      }
      const budget = reading.snapshot;
      budgetReading = { workspaceId: budgetWorkspace, missionsToday: budget.usage.missionsToday, maxMissionsPerDay: budget.limits.maxMissionsPerDay };
      console.log(`BUDGET ${JSON.stringify({
        workspaceId: budgetWorkspace,
        /* The store this reading came from, read from the handle that produced it rather than from the path the
           block meant to use. Those were different in block 57 and the line looked correct anyway. */
        dbPath: reading.openedStore, intendedDbPath: DB,
        missionsToday: budget.usage.missionsToday, maxMissionsPerDay: budget.limits.maxMissionsPerDay,
        taskRunsToday: budget.usage.taskRunsToday, maxTaskRunsPerDay: budget.limits.maxMissionsPerDay * budget.limits.maxTaskRunsPerMission,
        aiTokensToday: budget.usage.aiTokensToday, maxAiTokensPerDay: budget.limits.maxAiTokensPerDay,
        costUsdToday: budget.usage.costUsdToday, maxCostUsdPerDay: budget.limits.maxCostUsdPerDay,
        researchRuntimeMinutesToday: budget.usage.researchRuntimeMinutesToday, maxResearchRuntimeMinutesPerDay: budget.limits.maxResearchRuntimeMinutesPerDay,
        allowed: budget.allowed,
      })}`);
    } catch (error) {
      console.log(`BUDGET_UNAVAILABLE ${JSON.stringify({ workspaceId: budgetWorkspace || null, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })}`);
    }
  }
  const queueRun = selfTest ? null : runQueueDrain(startedAtMs);
  if (queueRun) state = recordQueueRun(state, queueRun);
  state = checkpoint(state, `block-${BLOCK_INDEX}-queue`);
  const decision = blockQueueDecision(queueRun);
  console.log(describeBudgetArithmetic({ budgetMinutes: BUDGET_MINUTES, startedAtMs, nowMs: Date.now(), queue: queueRun }));
  if (decision === 'run-fixtures') {
    const what = queueRun ? (queueRun.executed ? `${queueRun.executed} item(s) drained first` : 'nothing takeable') : 'step skipped (self-test)';
    console.log(`queue: ${what}; running the fixture loop as a liveness check`);
  } else if (decision === 'queue-failed') {
    console.log(`queue: the drain failed (${queueRun?.failure ?? 'no reason recorded'}); no fixture runs in this slot`);
  } else {
    console.log(`queue: ${queueRun?.openAfter ?? 0} item(s) still open after the drain; the block's budget stays on the queue`);
  }
  // 'budget' is this script's own initial value, not a reason the clock returns:
  // it is what the summary says if the loop never reached a stop decision at all.
  let stopReason: BlockStopReason | 'budget' = decision === 'queue-failed'
    ? 'queue failed'
    : decision === 'queue-still-has-work' ? 'queue still has work' : 'budget';

  const timer = setInterval(() => {
    state = checkpoint(state, `block-${BLOCK_INDEX}-interval-${state.checkpoints + 1}`);
  }, CHECKPOINT_MS);
  timer.unref?.();

  const ran: BlockMissionRow[] = [];
  const attempted = new Set<string>();
  let harnessResult: unknown = null;
  let harnessOk = false;
  let healthResult: unknown = null;
  let healthOk = false;
  const rerun = resolveRerun(process.env['WORA_BLOCK_RERUN_DEFECT'], DEFECTS);
  let rerunOutcome: { defect: string; missionId: string; verdict: string; status: string; recordedBefore: string } | null = null;
  // A named rerun is the only run of that defect in this block: the loop skips it, so
  // one dispatch means one mission, not a recorded run plus an unrecorded one.
  if (rerun.kind === 'run') attempted.add(rerun.defect);
  try {
    if (decision === 'run-fixtures') for (;;) {
      // A defect that failed inside this block is left for the next block, not
      // retried immediately: one block should not spend itself on one fixture.
      const defect = nextDefect(state, DEFECTS.filter((id) => !attempted.has(id)));
      // The clock decides first; the mission cap is only a runaway guard, and the
      // pool running dry ends the block honestly.
      const stop = blockStopReason({
        missionsRun: ran.length, maxMissions: MAX_MISSIONS,
        startedAtMs, budgetMinutes: BUDGET_MINUTES, nowMs: Date.now(), nextDefect: defect,
      });
      if (stop || !defect) { stopReason = stop ?? 'every defect has run or passed'; break; }
      attempted.add(defect);

      console.log(`--- block ${BLOCK_INDEX}: mission for defect "${defect}" (${ran.length + 1}/${MAX_MISSIONS})`);
      let result = runOne(defect);
      // A crashed run is retried once inside the same block; after that it is
      // recorded, named, and left for a human rather than looping forever.
      if (!result.row) {
        console.log(`defect "${defect}" crashed: ${result.crash}; retrying once`);
        result = runOne(defect);
      }
      const at = new Date().toISOString();
      const row: Omit<BlockMissionRow, 'defect'> = result.row
        ? {
          missionId: String(result.row.missionId ?? result.row.id ?? 'unknown'),
          verdict: (result.row.verdict ?? 'stalled') as BlockMissionRow['verdict'],
          status: String(result.row.status ?? 'unknown'),
          reason: String(result.row.reason ?? 'no reason recorded'),
          at,
        }
        : { missionId: 'unknown', verdict: 'stalled', status: 'crashed', reason: `the mission run crashed: ${result.crash}`, at };
      state = recordMission(state, defect, row);
      ran.push({ defect, ...row });
      // The verdict and the status, not the reason: a run log stays readable by
      // any signed-in account for 90 days, and the reason quotes mission output.
      console.log(`defect "${defect}": ${row.verdict} (${row.status})`);
      state = checkpoint(state, `block-${BLOCK_INDEX}-after-${defect}`);
    }
    // A deliberate re-run of one defect, for a dispatch that names it. It runs even when
    // the defect is recorded passed, and it records nothing: the block state is checked
    // before and after, and a rerun that changed a recorded verdict stops the block.
    if (rerun.kind === 'refused') console.log(`RERUN refused: ${rerun.reason}`);
    else if (rerun.kind === 'run' && decision !== 'run-fixtures') console.log(`RERUN skipped: the queue decision was "${decision}", so no fixture runs in this slot`);
    else if (rerun.kind === 'run') {
      const before = doneFingerprint(state.done);
      const recordedBefore = state.done[rerun.defect]?.verdict ?? 'none';
      console.log(`--- block ${BLOCK_INDEX}: RERUN of defect "${rerun.defect}" (recorded verdict: ${recordedBefore}; this run is not recorded)`);
      const result = runOne(rerun.defect);
      rerunOutcome = result.row
        ? { defect: rerun.defect, missionId: String(result.row.missionId ?? result.row.id ?? 'unknown'), verdict: String(result.row.verdict ?? 'stalled'), status: String(result.row.status ?? 'unknown'), recordedBefore }
        : { defect: rerun.defect, missionId: 'unknown', verdict: 'crashed', status: 'crashed', recordedBefore };
      // The verdict and status only, as for every defect: a reason quotes mission output.
      console.log(`RERUN defect=${rerunOutcome.defect} verdict=${rerunOutcome.verdict} status=${rerunOutcome.status} missionId=${rerunOutcome.missionId} recorded_verdict_before=${recordedBefore} recorded_verdict_after=${state.done[rerun.defect]?.verdict ?? 'none'}`);
      if (doneFingerprint(state.done) !== before) throw new Error('a rerun changed a recorded verdict; that must never happen');
    }
    // The harness and the producer run on every block, whether or not there was any
    // work: a block with nothing to file still has to notice that one of the five
    // fixtures broke, or that the tree it runs on went red.
    // In self-test mode there is no planner and no tree to measure: the block is proving
    // the mission path, so the harness and the producer are skipped and said to be
    // skipped rather than run against a fixture workspace.
    if (selfTest) {
      console.log('harness and health producer: skipped (self-test block)');
    } else {
    const harnessRun = runChildScript('src/scripts/fixture-harness.ts', { WORA_OS_DB: DB }, 300_000);
    if (harnessRun.output.trim()) process.stdout.write(`${harnessRun.output.trim()}\n`);
    harnessResult = labelled(harnessRun.output, 'FIXTURE_HARNESS_SUMMARY ');
    harnessOk = harnessRun.code === 0 && harnessResult !== null;
    if (!harnessOk) console.log(`fixture harness: NOT OK (exit ${harnessRun.code}); a fixture no longer proves its own defect`);
    const healthRun = runChildScript('src/scripts/health-producer.ts', { WORA_OS_DB: DB, WORA_HEALTH_BUDGET_MS: String(HEALTH_BUDGET_MS) }, HEALTH_BUDGET_MS + 300_000);
    if (healthRun.output.trim()) process.stdout.write(`${healthRun.output.trim()}\n`);
    healthResult = labelled(healthRun.output, 'HEALTH ');
    healthOk = healthRun.code === 0 && healthResult !== null;
    if (!healthOk) console.log(`health producer: NOT OK (exit ${healthRun.code}); the checks themselves did not run`);
    // The research generator has already run, before the drain: what it files is capped
    // at what one drain can finish, and the drain is what picks it up in this same block.
    }
    /* What the store holds, per table, at the end of the block: the answer to "did anything
       outside the drain write here", read from inside the store and printed into the log.
       Read-only, so it cannot take a writer lease on the database it is describing. */
    try {
      const countsRun = runChildScript('src/scripts/store-row-counts.ts', { WORA_OS_DB: DB }, 60_000);
      if (countsRun.output.trim()) process.stdout.write(`${countsRun.output.trim()}\n`);
    } catch (error) {
      console.log(`STORE_ROW_COUNTS_UNAVAILABLE ${JSON.stringify({ reason: error instanceof Error ? error.message.slice(0, 200) : String(error) })}`);
    }
  } finally {
    clearInterval(timer);
    state = closeBlock(state, new Date().toISOString());
    state = checkpoint(state, `block-${BLOCK_INDEX}-end`);
  }

  const counts = countVerdicts(ran);
  const total = countVerdicts(Object.entries(state.done).map(([defect, entry]) => ({
    defect, missionId: entry.missionId, verdict: entry.verdict, status: '', reason: '', at: '',
  })));
  const summary = {
    block: BLOCK_INDEX,
    commit: COMMIT,
    selfTest,
    restoredFrom: state.restoredFrom,
    startedAt,
    finishedAt: state.blocks[state.blocks.length - 1]?.finishedAt ?? null,
    stopReason,
    queue: queueRun ? {
      ok: queueRun.ok, executed: queueRun.executed, items: queueRun.items, drained: queueRun.drained,
      // Attempts and items are different numbers: five items retried once each is ten
      // executions and five items of work. Both are recorded, so nobody has to infer one
      // from the other.
      distinctItems: new Set(queueRun.items).size,
      plans: queueRun.plans,
      openAfter: queueRun.openAfter, itemsBefore: queueRun.itemsBefore, failure: queueRun.failure,
      budgetMs: queueRun.budgetMs, spentMs: queueRun.spentMs,
    } : null,
    passed: counts.passed,
    stalled: counts.stalled,
    degraded: counts.degraded,
    missions: ran,
    checkpoints: state.checkpoints,
    checkpointFailures: state.checkpointFailures,
    totalAcrossBlocks: total,
    defectsDone: Object.keys(state.done),
    // Not part of the counts above and not recorded in the state: what a deliberate rerun saw.
    rerun: rerunOutcome,
    // Every block, work or no work: the five fixtures as a harness, and the tree's own
    // checks as the source of new work.
    harness: { ok: harnessOk, summary: harnessResult },
    health: { ok: healthOk, report: healthResult },
    research: { ok: researchOk, report: researchResult },
  };
  const text = JSON.stringify(summary, null, 2);
  // The summary file is the record and it is uploaded with the run; the log says
  // what happened in one bounded line instead of echoing mission rows.
  // Fixture missions and queued work are counted apart, always: a fixture is a
  // self-test, and a total that mixes them says the block did work it did not do.
  const fixtureMissions = counts.passed + counts.stalled + counts.degraded;
  const queueLine = queueRun
    ? `${queueRun.ok ? `queue executed ${queueRun.executed} item(s)${queueRun.items.length ? ` (${queueRun.items.join(', ')})` : ''}` : `queue FAILED: ${queueRun.failure ?? 'no reason recorded'}`}, ${queueRun.openAfter} open after`
    : 'queue step skipped (self-test)';
  console.log(`block ${BLOCK_INDEX} summary: ${fixtureMissions} fixture mission(s) - ${counts.passed} passed, ${counts.stalled} stalled, ${counts.degraded} degraded; ${queueLine}; ${state.checkpoints} checkpoints; written to ${process.env['WORA_BLOCK_SUMMARY'] ?? 'stdout only'}`);
  if (process.env['WORA_BLOCK_SUMMARY']) writeFileSync(process.env['WORA_BLOCK_SUMMARY'], `${text}\n`);
  console.log(`BLOCK_RESULT ${JSON.stringify({ block: BLOCK_INDEX, commit: COMMIT, passed: counts.passed, stalled: counts.stalled, degraded: counts.degraded, fixtureMissions, queueExecuted: queueRun?.executed ?? 0, queueItems: queueRun?.items ?? [], queueOpenAfter: queueRun?.openAfter ?? null, queueOk: queueRun ? queueRun.ok : null, queueFailure: queueRun?.failure ?? null, stopReason, checkpoints: state.checkpoints, checkpointFailures: state.checkpointFailures, rerun: rerunOutcome })}`);
  // A block that could not checkpoint is a block whose work is not safe; say so
  // in the exit code so the workflow fails visibly instead of reporting green.
  if (state.checkpointFailures > 0) process.exitCode = 1;
  // A block whose queue step failed is a block that did not do the work it exists
  // to do. It fails visibly instead of reporting a green fixture run.
  if (queueRun && !queueRun.ok) process.exitCode = 1;
  // A block whose harness or producer did not run is a block that cannot say the tree
  // is what it claims; say so in the exit code instead of reporting green.
  if (!selfTest && !harnessOk) process.exitCode = 1;
  if (!selfTest && !healthOk) process.exitCode = 1;
  if (!selfTest && !researchOk) process.exitCode = 1;
}

await main();
