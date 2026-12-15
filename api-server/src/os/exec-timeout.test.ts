/**
 * A command's time limit is declared, recorded, and still a kill.
 *
 * Block 49551230789 died on a default nobody could see: the model planned
 * `npx tsx --test src/os/queue-failure-path.test.ts` with no timeoutMs, the provider killed
 * it at its implicit 30 s, the exec task reported "the command timed out after 30017 ms and
 * was killed", and both code.repair tasks behind it were blocked having never run. This
 * repository's own test files take longer than 30 s to run.
 *
 * The limit is a named default now (CLOUD_EXEC_DEFAULT_TIMEOUT_MS) and the value actually
 * used is written onto every exec result. The tests below are the honesty check on that:
 * raising the number must not turn the kill off. A command that hangs is still killed, a
 * command given a limit that fits finishes, and a command given no limit records the
 * default it ran under.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-exec-timeout-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { processProvider, CLOUD_EXEC_DEFAULT_TIMEOUT_MS } = await import('../runtime/providers.js');

test('a command that hangs is still killed, and the result says under what limit', async () => {
  const started = Date.now();
  const result = await processProvider.exec({
    sessionId: 'timeout-hang', workspaceId: 'exec-timeout-hang',
    command: 'sleep 30', timeoutMs: 1_500,
  });
  const elapsed = Date.now() - started;
  assert.equal(result.timedOut, true, 'a command that never ends is killed, not waited on');
  assert.equal(result.exitCode, null, 'a killed command has no exit code');
  assert.equal(result.timeoutMs, 1_500, 'the result records the limit it actually ran under');
  assert.ok(elapsed < 10_000, `the kill is the limit, not the shell: ${elapsed} ms`);
});

test('a slow command finishes when the declared limit fits it', async () => {
  const result = await processProvider.exec({
    sessionId: 'timeout-slow', workspaceId: 'exec-timeout-slow',
    command: 'sleep 3; echo done', timeoutMs: 15_000,
  });
  assert.equal(result.timedOut, false, 'three seconds inside a fifteen-second limit is not a timeout');
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /done/u);
  assert.equal(result.timeoutMs, 15_000);
});

test('a command with no declared limit records the named default it ran under', async () => {
  const result = await processProvider.exec({
    sessionId: 'timeout-default', workspaceId: 'exec-timeout-default', command: 'echo hi',
  });
  assert.equal(result.timeoutMs, CLOUD_EXEC_DEFAULT_TIMEOUT_MS, 'the default is one named value, not an implicit 30 s');
  // The value has to fit this repository's own work, not just be recorded. A single test
  // file here takes longer than 30 s under tsx, which is what killed block 49551230789, so
  // a default below two minutes puts that wall straight back.
  assert.ok(CLOUD_EXEC_DEFAULT_TIMEOUT_MS >= 120_000, `the default must fit this repository's suite, got ${CLOUD_EXEC_DEFAULT_TIMEOUT_MS} ms`);
  assert.equal(result.exitCode, 0);
});
