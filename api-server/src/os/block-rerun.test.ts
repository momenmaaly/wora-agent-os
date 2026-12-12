/**
 * A deliberate re-run must not rewrite history.
 *
 * Once every fixture defect has passed, `nextDefect` never returns one again, so a
 * forced block has nothing to run. A dispatch can name a defect to re-run anyway,
 * to exercise a changed repair path. The whole value of that is that it is
 * non-destructive: the recorded verdict stays whatever it was, and a rerun that
 * fails is visible in the run's own log and summary without turning a passed
 * defect into a failed one in the store.
 *
 * The process test seeds a state where every defect is passed, then runs a real
 * `block-run.ts` with the rerun named. It fails if the rerun is recorded into the
 * block state (the seeded `done` entry, or the block's mission list, would change),
 * if a passed defect is skipped instead of re-run, or if an unknown name runs
 * anything at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doneFingerprint, resolveRerun } from './block-rerun.js';

const SERVER_DIR = path.join(import.meta.dirname, '..', '..');
const DEFECTS = JSON.parse(execFileSync('npx', ['tsx', 'src/scripts/window-run.ts', '--list-defects'], {
  cwd: SERVER_DIR, encoding: 'utf8',
}).trim()) as string[];

interface BlockRun { status: number | null; stdout: string; stderr: string }

function runBlock(dir: string, env: Record<string, string> = {}): Promise<BlockRun> {
  return new Promise((resolve) => {
    const child = spawn('npx', ['tsx', 'src/scripts/block-run.ts', '--self-test'], {
      cwd: SERVER_DIR,
      env: {
        PATH: process.env['PATH'] ?? '',
        WORA_BLOCK_DIR: dir,
        WORA_BLOCK_MAX_MISSIONS: '1',
        WORA_BLOCK_MINUTES: '1',
        WORA_BLOCK_INDEX: '1',
        WORA_BLOCK_COMMIT: 'rerun-test',
        WORA_BLOCK_SUMMARY: path.join(dir, 'summary.json'),
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

/** A state in which every defect has already passed, the way a forced block finds it. */
function seedAllPassed(dir: string): Record<string, { verdict: string; block: number; missionId: string }> {
  const done = Object.fromEntries(DEFECTS.map((defect, index) => [defect, { verdict: 'passed', block: 1, missionId: `seeded-${index}-${defect}` }]));
  writeFileSync(path.join(dir, 'block-state.json'), `${JSON.stringify({ schema: 1, done, blocks: [], checkpoints: 0, checkpointFailures: 0, restoredFrom: null }, null, 2)}\n`);
  return done;
}

function stateDone(dir: string): Record<string, { verdict: string; block: number; missionId: string }> {
  return (JSON.parse(readFileSync(path.join(dir, 'block-state.json'), 'utf8')) as { done: Record<string, { verdict: string; block: number; missionId: string }> }).done;
}

function summary(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(dir, 'summary.json'), 'utf8')) as Record<string, unknown>;
}

test('an unset or blank name means an ordinary block', () => {
  assert.deepEqual(resolveRerun(undefined, DEFECTS), { kind: 'none' });
  assert.deepEqual(resolveRerun('   ', DEFECTS), { kind: 'none' });
});

test('a known defect is accepted and an unknown one is refused, not guessed at', () => {
  assert.deepEqual(resolveRerun(DEFECTS[0], DEFECTS), { kind: 'run', defect: DEFECTS[0] });
  assert.deepEqual(resolveRerun(` ${DEFECTS[0]} `, DEFECTS), { kind: 'run', defect: DEFECTS[0] });
  const refused = resolveRerun('not-a-defect', DEFECTS);
  assert.equal(refused.kind, 'refused');
});

test('the fingerprint sees a changed verdict', () => {
  const before = { add: { verdict: 'passed', block: 1, missionId: 'a' } };
  const after = { add: { verdict: 'passed', block: 1, missionId: 'b' } };
  assert.notEqual(doneFingerprint(before), doneFingerprint(after));
});

test('a rerun of a passed defect runs it and records nothing', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-rerun-'));
  try {
    const seeded = seedAllPassed(dir);
    const defect = DEFECTS[0] as string;
    const run = await runBlock(dir, { WORA_BLOCK_RERUN_DEFECT: defect });
    assert.equal(run.status, 0, run.stderr || run.stdout.slice(-2000));
    assert.match(run.stdout, new RegExp(`RERUN defect=${defect} verdict=`, 'u'), `the rerun ran: ${run.stdout.slice(-2000)}`);

    // Non-destructive: the recorded verdict and its mission id are the seeded ones,
    // and the rerun is not a mission of this block.
    assert.deepEqual(stateDone(dir), seeded, 'the block state kept every recorded verdict');
    assert.deepEqual(summary(dir)['missions'], [], 'the rerun is not counted as a mission of the block');
    assert.equal(summary(dir)['passed'], 0, 'the rerun is not in the passed count');

    const rerun = summary(dir)['rerun'] as { defect: string; verdict: string; recordedBefore: string } | null;
    assert.ok(rerun, 'the summary carries the rerun');
    assert.equal(rerun.defect, defect);
    assert.equal(rerun.recordedBefore, 'passed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an unknown defect name is refused and runs nothing', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-rerun-bad-'));
  try {
    const seeded = seedAllPassed(dir);
    const run = await runBlock(dir, { WORA_BLOCK_RERUN_DEFECT: 'not-a-defect' });
    assert.equal(run.status, 0, run.stderr || run.stdout.slice(-2000));
    assert.match(run.stdout, /RERUN refused:/u, run.stdout.slice(-2000));
    assert.doesNotMatch(run.stdout, /--- block 1: RERUN of defect/u, 'no mission ran');
    assert.deepEqual(stateDone(dir), seeded);
    assert.equal(summary(dir)['rerun'], null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a rerun of a defect that has not passed leaves it unpassed', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-rerun-unpassed-'));
  try {
    const seeded = seedAllPassed(dir);
    const defect = DEFECTS[0] as string;
    const degraded = { ...seeded, [defect]: { verdict: 'degraded', block: 1, missionId: 'seeded-degraded' } };
    writeFileSync(path.join(dir, 'block-state.json'), `${JSON.stringify({ schema: 1, done: degraded, blocks: [], checkpoints: 0, checkpointFailures: 0, restoredFrom: null }, null, 2)}\n`);

    const run = await runBlock(dir, { WORA_BLOCK_RERUN_DEFECT: defect });
    assert.equal(run.status, 0, run.stderr || run.stdout.slice(-2000));
    assert.match(run.stdout, new RegExp(`RERUN defect=${defect} verdict=`, 'u'), `the rerun ran: ${run.stdout.slice(-2000)}`);
    assert.match(run.stdout, new RegExp(`recorded_verdict_after=degraded`, 'u'), run.stdout.slice(-2000));

    // The rerun passed, and the recorded verdict is still the degraded one it was:
    // a rerun is evidence for a human, never a verdict in the store.
    assert.deepEqual(stateDone(dir), degraded, 'the recorded verdict was not rewritten by a passing rerun');
    assert.deepEqual(summary(dir)['missions'], [], 'the rerun is not counted as a mission of the block');
    assert.equal(summary(dir)['passed'], 0, 'the rerun is not in the passed count');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a block with no rerun named prints no RERUN line and records its mission', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-rerun-none-'));
  try {
    const run = await runBlock(dir);
    assert.equal(run.status, 0, run.stderr || run.stdout.slice(-2000));
    assert.doesNotMatch(run.stdout, /RERUN/u, 'an ordinary block says nothing about reruns');
    const done = stateDone(dir);
    assert.deepEqual(Object.keys(done), [DEFECTS[0]], 'the ordinary loop still ran and recorded one defect');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
