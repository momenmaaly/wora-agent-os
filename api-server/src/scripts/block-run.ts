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
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  blockStopReason, closeBlock, countVerdicts, describeBlockDone, nextDefect, openBlock,
  parseBlockState, recordMission, type BlockMissionRow, type BlockState,
} from '../os/block-state.js';

const selfTest = process.argv.includes('--self-test');
const DIR = process.env['WORA_BLOCK_DIR'] ?? path.join(os.tmpdir(), 'wora-block');
const DB = path.join(DIR, 'wora-os.db');
const STATE_FILE = path.join(DIR, 'block-state.json');
const BUDGET_MINUTES = Number(process.env['WORA_BLOCK_MINUTES'] ?? '330') || 330;
const MAX_MISSIONS = Math.max(1, Number(process.env['WORA_BLOCK_MAX_MISSIONS'] ?? '24') || 24);
const CHECKPOINT_MS = Math.max(30, Number(process.env['WORA_BLOCK_CHECKPOINT_SECONDS'] ?? '300') || 300) * 1000;
const BLOCK_INDEX = Math.max(1, Number(process.env['WORA_BLOCK_INDEX'] ?? '1') || 1);
const COMMIT = (process.env['WORA_BLOCK_COMMIT'] ?? '').trim() || 'unknown';
const CHECKPOINT_CMD = (process.env['WORA_BLOCK_CHECKPOINT_CMD'] ?? '').trim();
// Read from the fixture, never kept as a second copy here.
const DEFECTS = JSON.parse(execFileSync('npx', ['tsx', 'src/scripts/window-run.ts', '--list-defects'], { encoding: 'utf8' }).trim()) as string[];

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

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let state = openBlock(loadState(), BLOCK_INDEX, startedAt, COMMIT);
  console.log(`block ${BLOCK_INDEX} starts at ${startedAt} on ${COMMIT}; restored from ${state.restoredFrom ?? 'nothing'}`);
  for (const line of describeBlockDone(state)) console.log(line);
  state = checkpoint(state, `block-${BLOCK_INDEX}-start`);

  const timer = setInterval(() => {
    state = checkpoint(state, `block-${BLOCK_INDEX}-interval-${state.checkpoints + 1}`);
  }, CHECKPOINT_MS);
  timer.unref?.();

  const ran: BlockMissionRow[] = [];
  const attempted = new Set<string>();
  let stopReason = 'budget';
  try {
    for (;;) {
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
    passed: counts.passed,
    stalled: counts.stalled,
    degraded: counts.degraded,
    missions: ran,
    checkpoints: state.checkpoints,
    checkpointFailures: state.checkpointFailures,
    totalAcrossBlocks: total,
    defectsDone: Object.keys(state.done),
  };
  const text = JSON.stringify(summary, null, 2);
  // The summary file is the record and it is uploaded with the run; the log says
  // what happened in one bounded line instead of echoing mission rows.
  console.log(`block ${BLOCK_INDEX} summary: ${counts.passed} passed, ${counts.stalled} stalled, ${counts.degraded} degraded, ${state.checkpoints} checkpoints; written to ${process.env['WORA_BLOCK_SUMMARY'] ?? 'stdout only'}`);
  if (process.env['WORA_BLOCK_SUMMARY']) writeFileSync(process.env['WORA_BLOCK_SUMMARY'], `${text}\n`);
  console.log(`BLOCK_RESULT ${JSON.stringify({ block: BLOCK_INDEX, commit: COMMIT, passed: counts.passed, stalled: counts.stalled, degraded: counts.degraded, stopReason, checkpoints: state.checkpoints, checkpointFailures: state.checkpointFailures })}`);
  // A block that could not checkpoint is a block whose work is not safe; say so
  // in the exit code so the workflow fails visibly instead of reporting green.
  if (state.checkpointFailures > 0) process.exitCode = 1;
}

await main();
