/**
 * A sandbox that caps address space cannot run Node's WebAssembly.
 *
 * The process provider capped address space with `prlimit --as=6GB`. V8 reserves a large
 * virtual region for the WebAssembly cage, so under that cap any Node process that
 * instantiates WASM dies with "RangeError: WebAssembly.instantiate(): Out of memory:
 * Cannot allocate Wasm memory for new instance". Node's test runner reports that as a
 * failing test, and the process exits 1.
 *
 * cloud.verify_artifact is the fail-then-pass proof: it runs a command with the artifact
 * moved aside, where it must fail, and again with it in place, where it must pass. With
 * the address-space cap the second run exited 1 whatever the patch did, so no repair
 * could ever prove out - the drive reported "without it the command exited 1 (expected
 * non-zero), with it the command exited 1 (expected 0)" on a patch that had applied
 * cleanly and passed its targeted test.
 *
 * The limit is resident memory now. This drives the real provider, because the limit that
 * has to hold is the one the provider actually applies to the child.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-runtime-memory-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { processProvider } = await import('../runtime/providers.js');

test('a command that allocates WebAssembly memory runs inside the sandbox', async () => {
  const result = await processProvider.exec({
    sessionId: 'wasm-session',
    workspaceId: 'runtime-memory-limit',
    command: "node -e 'const memory = new WebAssembly.Memory({ initial: 1 }); console.log(\"wasm \" + memory.buffer.byteLength)'",
    timeoutMs: 30_000,
  });
  assert.equal(result.exitCode, 0, `a WebAssembly allocation must not hit the sandbox limit: ${result.stderr.slice(-600)}`);
  assert.match(result.stdout, /wasm 65536/u, `the allocation ran: ${result.stdout}`);
  assert.doesNotMatch(result.stderr, /Cannot allocate Wasm memory/u, 'the limit is resident memory, not address space');
});
