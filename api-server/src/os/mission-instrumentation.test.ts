/**
 * Two things the record must carry before a failure can be called a cause.
 *
 * A cloud.exec timeout with no command in it is not a diagnosis: on 16 December two tasks died
 * on "timed out after 120015 ms" and "exited with unknown" and nothing recorded what ran, in
 * which directory, for how long, or what it printed. And a plan may hand code.repair a path
 * that is not in the tree - one plan named REPAIR_NOTE.txt - which spends the mission and is
 * refused at apply with nothing to show for it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { describeCommandRun } = await import('./expected-failure.js');
const { missingSourcePaths, planRefusalMessage } = await import('./orchestrator.js');
const { workspacePath } = await import('./workspace.js');

test('a failed command carries what ran, where, how long and what it printed', () => {
  const line = describeCommandRun(
    { command: 'npx tsx --test src/os/selection.test.ts', cwd: 'api-server' },
    { timedOut: true, durationMs: 120015, stdout: 'first line\nnot ok 3 - the check\n# fail 1\n' },
  );
  assert.match(line, /npx tsx --test src\/os\/selection\.test\.ts/u, 'the command is in the record');
  assert.match(line, /cwd api-server/u, 'so is the directory, because right command in the wrong place is a different fault');
  assert.match(line, /120015 ms/u);
  assert.match(line, /timed out and was killed/u);
  assert.match(line, /# fail 1/u, 'and the last lines of output, which say which check died');
  // A run that recorded nothing still says so rather than going quiet.
  assert.match(describeCommandRun(undefined, undefined), /no command was recorded/u);
});

test('a source path the plan invented is found against the copy before the mission exists', () => {
  const root = path.join(workspacePath('ws-invented-path'), 'repo');
  mkdirSync(path.join(root, 'api-server', 'src', 'os'), { recursive: true });
  writeFileSync(path.join(root, 'api-server', 'src', 'os', 'real.ts'), 'export {};\n');
  try {
    const tasks = (sourcePath: string) => [{ tool: 'code.repair', toolInput: { repoPath: 'repo', sourcePath, testPath: 'api-server/src/os/x.test.ts', patch: 'x' } }];
    assert.deepEqual(missingSourcePaths(tasks('api-server/src/os/real.ts'), 'ws-invented-path'), [], 'a real file passes');
    const invented = missingSourcePaths(tasks('REPAIR_NOTE.txt'), 'ws-invented-path');
    assert.equal(invented.length, 1);
    assert.match(invented[0]!.reason, /no such file in the repository copy/u);
    const escape = missingSourcePaths(tasks('../../../../etc/passwd'), 'ws-invented-path');
    assert.match(escape[0]!.reason, /resolves outside the repository copy/u);
    // A plan that names no source path is not a violation: the objective tells it to look first.
    assert.deepEqual(missingSourcePaths([{ tool: 'code.repair', toolInput: { repoPath: 'repo' } }], 'ws-invented-path'), []);
    assert.deepEqual(missingSourcePaths([{ tool: 'cloud.exec', toolInput: { command: 'ls' } }], 'ws-invented-path'), []);
  } finally { rmSync(path.join(workspacePath('ws-invented-path')), { recursive: true, force: true }); }
});

test('a refused plan says where the plan came from, not only what it lacked', () => {
  const violations = [{ message: 'this objective is a repair, and nothing in this plan can change source: it plans text.extract_summary.' }];
  const deterministic = planRefusalMessage(violations, {
    source: 'deterministic', provider: null, model: null, fallbackReason: 'provider_not_configured', validationErrors: [],
  });
  assert.match(deterministic, /plan came from the deterministic planner/u, 'the reader is told no model was asked');
  assert.match(deterministic, /fallback provider_not_configured/u, 'and why');
  const model = planRefusalMessage(violations, {
    source: 'model', provider: 'google', model: 'gemini-2.5-flash', fallbackReason: 'unsafe_plan_rejected',
    validationErrors: ['tasks.0: nothing can change source'], providerChain: [{ provider: 'google', model: 'gemini-2.5-flash', error: 'HTTP 429' }],
  });
  assert.match(model, /plan came from the model via google\/gemini-2\.5-flash/u);
  assert.match(model, /HTTP 429/u, 'the provider chain is in the refusal');
});
