/**
 * WORA OS — an executor must not read its output before the pipes are closed.
 *
 * Both executors resolved on 'exit' and then read their stdout buffers. Exit
 * fires when the direct child is gone, not when the output is complete: a
 * background writer still holding the pipe loses everything it writes after
 * that moment, and under load even a short `printf` can be read as empty (the
 * cloud mission test saw `stdout: ''` with `exitCode: 0`). They resolve on
 * 'close' now, which is the event that means "no more output is coming".
 *
 * The command below writes one line from the shell and one from a background
 * writer that outlives it, so the difference is deterministic rather than a
 * race: 'exit' sees only the first line, 'close' sees both.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-output-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { executeLocalShell } = await import('./local-executor.js');
const { processProvider } = await import('../runtime/providers.js');

const SPLIT = '( sleep 0.2; printf LATE ) & printf EARLY';

test('the sandbox shell waits for the pipe to close, not just for the child to exit', async () => {
  const out = await executeLocalShell(process.env['WORA_WORKSPACE']!, { command: SPLIT });
  assert.equal(out.stdout, 'EARLYLATE', `captured ${JSON.stringify(out.stdout)}`);
});

test('the cloud process provider waits for the pipe to close too', async () => {
  const result = await processProvider.exec({ sessionId: 'capture-session', workspaceId: 'capture-ws', command: SPLIT, timeoutMs: 30_000 });
  assert.equal(result.stdout, 'EARLYLATE', `captured ${JSON.stringify(result.stdout)}`);
});

test('a command that leaves a background writer behind still returns in bounded time', async () => {
  const started = Date.now();
  const out = await executeLocalShell(process.env['WORA_WORKSPACE']!, { command: '( sleep 0.3; printf LATE ) & printf EARLY', timeoutMs: 30_000 });
  assert.equal(out.stdout, 'EARLYLATE');
  assert.ok(Date.now() - started < 5_000, 'the executor did not hang on the background writer');
});
