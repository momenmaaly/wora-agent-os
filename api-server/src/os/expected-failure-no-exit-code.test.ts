/**
 * A command that reports no exit code says why.
 *
 * Block 34 of 15 December executed four missions and every one of them died on the same
 * line: "Expected exit code 1 but the command reported no exit code". Three different
 * states produce that sentence - the command timed out, the command never started, or the
 * tool's output carried no exit code field at all - and the line could not tell them
 * apart, so nothing could be fixed from it. The spawn error was the worst of the three:
 * it was resolved into `signal: SIGTERM`, which is a lie, because nothing was signalled.
 *
 * These tests drive the real process provider, not a fixture, because the mark that has
 * to be read is the one the provider actually leaves on its result.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-no-exit-code-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { processProvider } = await import('../runtime/providers.js');
const { assessExpectedFailure } = await import('./expected-failure.js');

test('a command that never starts is named as a start failure, not as a signal', async () => {
  const result = await processProvider.exec({
    sessionId: 'no-such-session-dir',
    workspaceId: 'no-exit-code-start',
    command: 'echo hello',
    cwd: 'does-not-exist',
    timeoutMs: 5_000,
  });
  assert.equal(result.exitCode, null, 'a command that never ran has no exit code');
  assert.equal(result.signal, null, 'nothing signalled a process that was never started');
  assert.ok(result.error, 'the spawn error is kept, or nothing can say why it did not run');

  const check = assessExpectedFailure({ exitCode: 1 }, result);
  assert.equal(check.passed, false);
  assert.match(check.evidence, /reported no exit code: the command could not be started/u, check.evidence);
});

test('a missing working directory is named as a missing directory, not as a missing binary', async () => {
  // Block 35's line was "could not be started: ENOENT: spawn /usr/bin/prlimit ENOENT" for
  // every command, while the same log showed the directory that did not exist. Node raises
  // ENOENT against the executable when the cwd is absent, so the provider now checks first.
  const result = await processProvider.exec({
    sessionId: 'missing-cwd-session',
    workspaceId: 'no-exit-code-missing-cwd',
    command: 'echo hello',
    cwd: 'repo/wora-agent-os',
    timeoutMs: 5_000,
  });
  assert.equal(result.exitCode, null);
  assert.match(String(result.error ?? ''), /the working directory does not exist: .*repo\/wora-agent-os/u, String(result.error));
  assert.doesNotMatch(String(result.error ?? ''), /prlimit/u, 'the executable is not what was missing');

  const check = assessExpectedFailure({ exitCode: 1 }, result);
  assert.match(check.evidence, /could not be started: the working directory does not exist/u, check.evidence);
});

test('a command that times out says so, with how long it ran', async () => {
  const result = await processProvider.exec({
    sessionId: 'timeout-session',
    workspaceId: 'no-exit-code-timeout',
    command: 'sleep 5',
    timeoutMs: 1_000,
  });
  assert.equal(result.exitCode, null);
  assert.equal(result.timedOut, true, 'the provider must know it killed the command');

  const check = assessExpectedFailure({ exitCode: 1 }, result);
  assert.equal(check.passed, false);
  assert.match(check.evidence, /reported no exit code: the command timed out after \d+ ms and was killed/u, check.evidence);
});

test('an output shape with no exit code field names the fields it does have', () => {
  // The shape a local worker returns, and the shape any future tool could return. The
  // point of the message is that a reader sees what the wrapper held.
  const check = assessExpectedFailure({ exitCode: 1 }, { status: 'completed', result: 'ok' });
  assert.equal(check.passed, false);
  assert.match(check.evidence, /carries no exitCode field \(it has: result, status\)/u, check.evidence);
});

test('a real exit code still passes and still fails on the wrong one', async () => {
  const zero = await processProvider.exec({ sessionId: 'ok-session', workspaceId: 'no-exit-code-ok', command: 'exit 0', timeoutMs: 5_000 });
  assert.equal(zero.exitCode, 0);
  assert.equal(assessExpectedFailure({ exitCode: 0 }, zero).passed, true);
  const one = await processProvider.exec({ sessionId: 'one-session', workspaceId: 'no-exit-code-one', command: 'exit 1', timeoutMs: 5_000 });
  assert.equal(one.exitCode, 1);
  assert.equal(assessExpectedFailure({ exitCode: 1 }, one).passed, true);
  assert.match(assessExpectedFailure({ exitCode: 0 }, one).evidence, /exited 1/u);
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
