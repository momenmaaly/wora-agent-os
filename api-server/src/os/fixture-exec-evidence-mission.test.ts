/**
 * End to end through the real orchestrator and the process provider: a fixture
 * reproduce task that fails because the test file is not there. The evidence
 * line has to show the exit code, the stderr, the provider and a listing that
 * says the directory exists and the file does not.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'fxe-mission-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'ws');
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['WORA_CLOUD_PROVIDER'] = 'process';
process.env['WORA_CLOUD_ALLOW_PROCESS_PROVIDER'] = '1';
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['AUTH_SECRET'] = 'test-secret-0123456789abcdef0123456789abcdef';

const { createMission, executeMission } = await import('./orchestrator.js');
const { workspacePath } = await import('./workspace.js');
const { fixtureExecEvidenceLines } = await import('./fixture-exec-evidence.js');
const { ensureSeedAgents } = await import('./registry.js');
after(() => { rmSync(TMP, { recursive: true, force: true }); });

const WS = 'window';

test('a failed fixture reproduce task prints its command, provider, exit code, stderr and listings', async () => {
  ensureSeedAgents(WS);
  const repo = path.join(workspacePath(WS), 'fx-parse');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'parse.mjs'), 'export const parseCount = Number;\n');
  const missionId = createMission({
    workspaceId: WS, objective: 'Reproduce the failing test in fx-parse/src/parse.mjs. The test is test/parse.test.mjs.', actor: WS,
    plan: [{
      title: 'Reproduce', objective: 'run it', specialization: 'software_engineer', tool: 'cloud.exec',
      toolInput: { command: 'node --test test/parse.test.mjs', cwd: 'fx-parse', expect: { exitCode: 1, outputIncludes: 'WINDOW-DEFECT-parse' } },
      dependsOn: [], acceptance: ['fails'], detail: 'x',
    }] as never,
    planProvenance: { source: 'model', provider: 'self-test', model: 'self-test' } as never,
  });
  await executeMission(missionId, WS);
  const lines = fixtureExecEvidenceLines({ workspaceId: WS, missionId, repoName: 'fx-parse' });
  if (process.env['FXE_SHOW']) console.log(lines.join('\n'));
  assert.ok(lines.length >= 1, 'a failed cloud.exec prints evidence');
  const text = lines.join('\n');
  assert.match(text, /^FIXTURE_EXEC_EVIDENCE \{/u);
  assert.match(text, /"provider":"process"/u);
  assert.match(text, /"cwd":"fx-parse"/u);
  assert.match(text, /"cwdExists":true/u, 'the directory exists in the mission workspace and the line must say so');
  assert.match(text, /"exitCode":1/u);
  assert.match(text, /parse\.test\.mjs/u, 'the stderr or stdout names the missing test file');
  assert.match(text, /"lsCwd":"[^"]*src/u);
  assert.doesNotMatch(String(JSON.parse(lines[0]!.replace('FIXTURE_EXEC_EVIDENCE ', ''))['lsCwd']), /\btest\b/u);
});
