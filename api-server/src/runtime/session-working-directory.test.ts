/**
 * cloud.verify_artifact has to look where the commands run.
 *
 * A session row's workspace_dir is a per-session scratch directory, but the
 * process provider runs commands in the mission workspace and reports that as
 * metadata.workspaceDir. Resolving the artifact against the scratch directory
 * made verify_artifact report "Artifact not found in the session: lib/index.js"
 * for a file that was sitting in the workspace, so a mission whose repair had
 * verified could never prove it. That is the path this file pins.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-session-dir-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['WORA_CLOUD_PROVIDER'] = 'process';
process.env['WORA_CLOUD_ALLOW_PROCESS_PROVIDER'] = '1';
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['NODE_ENV'] = 'test';

const { createComputerSession, sessionWorkingDirectory, stopComputerSession } = await import('./cloud.js');
const { workspacePath } = await import('../os/workspace.js');
const { runTool } = await import('../os/tools.js');

const WS = 'session-dir-test';
after(() => { rmSync(TMP, { recursive: true, force: true }); });

test('a session reports the directory its commands run in, not the scratch directory', async () => {
  const session = await createComputerSession({ workspaceId: WS, actor: 'test' });
  assert.notEqual(session.workspaceDir, workspacePath(WS), 'the row and the provider disagree by design');
  assert.equal(sessionWorkingDirectory(session), workspacePath(WS));
  await stopComputerSession({ workspaceId: WS, actor: 'test', sessionId: session.id });
});

test('verify_artifact proves a file that lives in the workspace', async () => {
  const repo = path.join(workspacePath(WS), 'mri');
  mkdirSync(path.join(repo, 'lib'), { recursive: true });
  writeFileSync(path.join(repo, 'lib', 'index.js'), 'exports.add = (a, b) => a + b;\n');
  writeFileSync(path.join(repo, 'check.js'), "const { add } = require('./lib/index.js');\nif (add(1, 2) !== 3) process.exit(1);\n");
  const session = await createComputerSession({ workspaceId: WS, actor: 'test' });
  const result = await runTool('cloud.verify_artifact', {
    sessionId: session.id, path: 'mri/lib/index.js', command: 'node -e "require(\'./mri/lib/index.js\')"',
  }, { workspaceId: WS, actor: 'test', requestedBy: 'test', permissions: new Set(['runtime:execute']) });
  assert.equal(result.ok, true, String(result.error));
  const output = result.output as { proof?: { beforeExitCode?: number; afterExitCode?: number; beforeFailed?: boolean; afterPassed?: boolean } };
  assert.equal(output.proof?.beforeFailed, true, 'without the artifact the command must fail');
  assert.equal(output.proof?.afterPassed, true, 'with the artifact it must pass');
  assert.notEqual(output.proof?.beforeExitCode, output.proof?.afterExitCode);
  assert.ok(existsSync(path.join(repo, 'lib', 'index.js')), 'the artifact is put back after the before run');
  await stopComputerSession({ workspaceId: WS, actor: 'test', sessionId: session.id });
});

test('verify_artifact runs its command in the directory it was given, and the path is relative to it', async () => {
  const repo = path.join(workspacePath(WS), 'repo-with-manifest');
  mkdirSync(path.join(repo, 'lib'), { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'repo-with-manifest', scripts: { test: 'node -e "require(\'./lib/index.js\')"' } }));
  writeFileSync(path.join(repo, 'lib', 'index.js'), 'module.exports = 1;\n');
  const session = await createComputerSession({ workspaceId: WS, actor: 'test' });
  const anchored = await runTool('cloud.verify_artifact', {
    sessionId: session.id, path: 'lib/index.js', cwd: 'repo-with-manifest', command: 'npm test lib/index.js',
  }, { workspaceId: WS, actor: 'test', requestedBy: 'test', permissions: new Set(['runtime:execute']) });
  assert.equal(anchored.ok, true, String(anchored.error));
  const atRoot = await runTool('cloud.verify_artifact', {
    sessionId: session.id, path: 'lib/index.js', command: 'npm test lib/index.js',
  }, { workspaceId: WS, actor: 'test', requestedBy: 'test', permissions: new Set(['runtime:execute']) });
  assert.equal(atRoot.ok, false, 'without the directory the same command cannot run: that is the plan error the anchoring prevents');
  assert.match(String(atRoot.error), /Artifact not found in the session/u);
  await stopComputerSession({ workspaceId: WS, actor: 'test', sessionId: session.id });
});

function repoWithScript(name: string, script: string): string {
  const repo = path.join(workspacePath(WS), name);
  mkdirSync(path.join(repo, 'lib'), { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name, scripts: { test: script } }));
  writeFileSync(path.join(repo, 'lib', 'index.js'), 'module.exports = 1;\n');
  return repo;
}

test('verify_artifact accepts the repository declared test script when the runner takes no file argument', async () => {
  // tape, jest and mocha style: the test command selects its own files, so a
  // command that names the artifact path cannot run at all. The pair is what
  // proves the artifact matters, not the string.
  const repo = repoWithScript('tape-style', 'node test/run.js');
  mkdirSync(path.join(repo, 'test'), { recursive: true });
  writeFileSync(path.join(repo, 'test', 'run.js'), "require('../lib/index.js');\nconsole.log('ok');\n");
  const session = await createComputerSession({ workspaceId: WS, actor: 'test' });
  const result = await runTool('cloud.verify_artifact', {
    sessionId: session.id, path: 'lib/index.js', cwd: 'tape-style', command: 'npm test',
  }, { workspaceId: WS, actor: 'test', requestedBy: 'test', permissions: new Set(['runtime:execute']) });
  assert.equal(result.ok, true, String(result.error));
  const proof = (result.output as { proof?: { beforeExitCode?: number; afterExitCode?: number } }).proof;
  assert.notEqual(proof?.beforeExitCode, 0, 'without the artifact the declared test script fails');
  assert.equal(proof?.afterExitCode, 0, 'and with it the same command passes');
  await stopComputerSession({ workspaceId: WS, actor: 'test', sessionId: session.id });
});

test('verify_artifact still rejects a declared test script that ignores the artifact', async () => {
  repoWithScript('ignores-artifact', "node -e \"process.exit(0)\"");
  const session = await createComputerSession({ workspaceId: WS, actor: 'test' });
  const result = await runTool('cloud.verify_artifact', {
    sessionId: session.id, path: 'lib/index.js', cwd: 'ignores-artifact', command: 'npm test',
  }, { workspaceId: WS, actor: 'test', requestedBy: 'test', permissions: new Set(['runtime:execute']) });
  assert.equal(result.ok, false, 'a command that exits zero with and without the artifact proves nothing');
  assert.match(String(result.error), /did not prove out/u);
  assert.match(String(result.error), /without it the command exited 0 \(expected non-zero\)/u);
  await stopComputerSession({ workspaceId: WS, actor: 'test', sessionId: session.id });
});

test('verify_artifact rejects a command that is neither the declared script nor names the artifact', async () => {
  repoWithScript('plain', 'node test/run.js');
  const session = await createComputerSession({ workspaceId: WS, actor: 'test' });
  const result = await runTool('cloud.verify_artifact', {
    sessionId: session.id, path: 'lib/index.js', cwd: 'plain', command: 'true',
  }, { workspaceId: WS, actor: 'test', requestedBy: 'test', permissions: new Set(['runtime:execute']) });
  assert.equal(result.ok, false);
  assert.match(String(result.error), /declared test script/u);
  await stopComputerSession({ workspaceId: WS, actor: 'test', sessionId: session.id });
});
