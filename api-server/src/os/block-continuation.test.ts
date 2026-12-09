/**
 * Two blocks, two processes, no scheduler.
 *
 * A runner keeps nothing when a job ends, so the block workflow's whole claim is
 * that a later block restores what an earlier one left and continues from it
 * instead of starting over. That claim does not depend on GitHub's scheduler
 * firing, and this test proves it the way it happens in production: two separate
 * `block-run.ts` processes against one state directory, the second one told
 * nothing except where the state came from.
 *
 * It fails if `loadState` stops reading the state file: the second block would
 * print "already done: none" and run the first block's defect again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SERVER_DIR = path.join(import.meta.dirname, '..', '..');

interface BlockRun {
  status: number | null;
  stdout: string;
  stderr: string;
  defect: string | null;
  alreadyDone: string | null;
  result: Record<string, unknown> | null;
}

/** One block as its own process, the way the workflow runs it. */
function runBlock(dir: string, index: number, env: Record<string, string> = {}): Promise<BlockRun> {
  return new Promise((resolve) => {
    const child = spawn('npx', ['tsx', 'src/scripts/block-run.ts', '--self-test'], {
      cwd: SERVER_DIR,
      env: {
        PATH: process.env['PATH'] ?? '',
        WORA_BLOCK_DIR: dir,
        WORA_BLOCK_MAX_MISSIONS: '1',
        WORA_BLOCK_MINUTES: '1',
        WORA_BLOCK_INDEX: String(index),
        WORA_BLOCK_COMMIT: 'continuation-test',
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => {
      const defect = /--- block \d+: mission for defect "([^"]+)"/u.exec(stdout)?.[1] ?? null;
      const alreadyDone = /already done: (.*)$/mu.exec(stdout)?.[1]?.trim() ?? null;
      const line = stdout.split('\n').find((entry) => entry.startsWith('BLOCK_RESULT '));
      resolve({ status, stdout, stderr, defect, alreadyDone, result: line ? JSON.parse(line.slice('BLOCK_RESULT '.length)) : null });
    });
  });
}

test('a second block in a fresh process restores the first and continues from it', { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-continuation-'));
  try {
    const first = await runBlock(dir, 1);
    assert.equal(first.status, 0, first.stderr || first.stdout.slice(-2000));
    assert.ok(first.defect, `the first block ran a mission: ${first.stdout.slice(-2000)}`);
    assert.equal(first.alreadyDone, 'none', 'nothing was done before the first block');

    const restoredFrom = 'release wora-state @ 2026-12-09T01:06Z';
    const second = await runBlock(dir, 2, { WORA_BLOCK_RESTORED_FROM: restoredFrom });
    assert.equal(second.status, 0, second.stderr || second.stdout.slice(-2000));

    // The proof: the second process knew what the first had finished, without
    // being told anything but where the state came from.
    assert.equal(second.alreadyDone, first.defect, 'the second block saw the first block\'s finished defect');
    assert.ok(second.defect, 'and it ran a mission of its own');
    assert.notEqual(second.defect, first.defect, 'it did not run the defect the first block already proved');

    const state = JSON.parse(readFileSync(path.join(dir, 'block-state.json'), 'utf8')) as {
      done: Record<string, unknown>;
      blocks: Array<{ block: number; missions: Array<{ defect: string }> }>;
      restoredFrom: string | null;
    };
    assert.deepEqual(Object.keys(state.done).sort(), [first.defect, second.defect].sort(), 'both defects are recorded as done');
    assert.equal(state.blocks.length, 2, 'both blocks are in the record');
    assert.deepEqual(state.blocks.map((block) => block.block), [1, 2], 'in the order they ran');
    assert.equal(state.restoredFrom, restoredFrom, 'the restore the workflow reported is recorded as given');
    assert.equal(existsSync(path.join(dir, 'wora-os.db')), true, 'the database the blocks share is still there');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
