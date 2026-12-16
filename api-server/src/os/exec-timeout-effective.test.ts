/**
 * The limit is verified where it is used, not where it is declared.
 *
 * The first fix for the 30-second kill changed the provider's default and asserted the
 * constant was two minutes. The block still died at 30 s, because the runtime session
 * carried its own DEFAULT_LIMITS.timeoutMs = 30_000 and execComputer applied it as a cap:
 * Math.min(input.timeoutMs ?? session.limits.timeoutMs, session.limits.timeoutMs). The
 * declared value was never reached, and the test passed against the wrong number.
 *
 * So these tests read the effective value out of a real result at the point of use. They go
 * through execComputer, the function cloud.exec calls, on a real session - not the provider,
 * and not the constant.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-exec-effective-'));
process.env['NODE_ENV'] = 'test';
/* Its own store, the way every other test that opens the OS database has one. Without this
   the session was created against the shared database and the writer lease was a race with
   whatever else the shard was running: on 16 December three of these tests failed on
   "SQLite writer lease is held by ...:6992" and read as a broken exec limit. */
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createComputerSession, execComputer, stopComputerSession } = await import('../runtime/cloud.js');
const { CLOUD_EXEC_DEFAULT_TIMEOUT_MS } = await import('../runtime/providers.js');

const WORKSPACE = 'exec-effective';
let sessionId = '';
async function session(): Promise<string> {
  if (!sessionId) sessionId = (await createComputerSession({ workspaceId: WORKSPACE, actor: 'test' })).id;
  return sessionId;
}
after(async () => {
  if (sessionId) { try { await stopComputerSession({ workspaceId: WORKSPACE, actor: 'test', sessionId }); } catch { /* gone */ } }
  rmSync(TMP, { recursive: true, force: true });
});

test('a command with no declared limit reports the effective limit it ran under', async () => {
  const result = await execComputer({ workspaceId: WORKSPACE, actor: 'test', sessionId: await session(), command: 'echo hi' });
  assert.equal(result.exitCode, 0);
  assert.equal(result.timeoutMs, CLOUD_EXEC_DEFAULT_TIMEOUT_MS, 'the session must not cap the command below the declared limit');
});

test('a command that runs past thirty seconds completes', async () => {
  // The whole point: 32 s is longer than the 30 s the session used to cap at, and short
  // enough to keep the suite honest. A timeout that only exists in a constant cannot make
  // this pass.
  const started = Date.now();
  const result = await execComputer({ workspaceId: WORKSPACE, actor: 'test', sessionId: await session(), command: 'sleep 32; echo finished' });
  const elapsed = Date.now() - started;
  assert.equal(result.timedOut, false, 'a 32-second command inside a two-minute limit is not a timeout');
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /finished/u);
  assert.ok(elapsed >= 30_000, `the command really did run past thirty seconds: ${elapsed} ms`);
  assert.equal(result.timeoutMs, CLOUD_EXEC_DEFAULT_TIMEOUT_MS);
});

test('a declared limit under the default still kills a command that overruns it', async () => {
  const result = await execComputer({ workspaceId: WORKSPACE, actor: 'test', sessionId: await session(), command: 'sleep 30', timeoutMs: 2_000 });
  assert.equal(result.timedOut, true, 'the kill is still a kill at the point of use');
  assert.equal(result.timeoutMs, 2_000);
  assert.equal(result.exitCode, null);
});
