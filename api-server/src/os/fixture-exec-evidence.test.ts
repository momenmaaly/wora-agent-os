import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { buildExecEvidence, buildRepairEvidence } from './fixture-exec-evidence.js';

const ls = (dir: string): string => execFileSync('ls', ['-la', dir], { encoding: 'utf8' });
const task = (input: Record<string, unknown>, status = 'failed', tool = 'cloud.exec') => ({ id: 'tsk_1', tool, status, input });

test('a cwd that does not exist and a cwd that lacks the test file read differently', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fxe-'));
  try {
    mkdirSync(path.join(root, 'repo-a', 'src'), { recursive: true });
    const base = { missionId: 'm', repoName: 'repo-a', workspaceDir: root, sessions: [{ id: 's', provider: 'process' }], execs: [{ sessionId: 's', command: 'node --test test/parse.test.mjs', exitCode: 1, stdout: 'out', stderr: 'Could not find test/parse.test.mjs' }], ls };
    const missing = buildExecEvidence({ ...base, tasks: [task({ command: 'node --test test/parse.test.mjs', cwd: 'repo-b' })] })[0]!;
    assert.equal(missing['cwdExists'], false);
    assert.equal(missing['lsCwd'], '(does not exist)');
    assert.match(String(missing['lsRepo']), /src/u, 'the repository subdirectory is listed even when cwd points elsewhere');
    const present = buildExecEvidence({ ...base, tasks: [task({ command: 'node --test test/parse.test.mjs', cwd: 'repo-a' })] })[0]!;
    assert.equal(present['cwdExists'], true);
    assert.match(String(present['lsCwd']), /src/u);
    assert.doesNotMatch(String(present['lsCwd']), /test\b/u, 'no test dir: the listing shows the file is what is missing');
    assert.equal(present['lsRepo'], '(same as cwd)');
    assert.equal(present['provider'], 'process');
    const attempt = (present['attempts'] as Array<Record<string, unknown>>)[0]!;
    assert.equal(attempt['exitCode'], 1);
    assert.equal(attempt['stderr'], 'Could not find test/parse.test.mjs');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('only failed cloud.exec tasks are reported, output is capped at 600, and a cwd outside the workspace is not listed', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fxe-'));
  try {
    writeFileSync(path.join(root, 'f'), 'x');
    const base = { missionId: 'm', repoName: 'r', workspaceDir: root, sessions: [], execs: [{ sessionId: 's', command: 'c', exitCode: 1, stdout: 'x'.repeat(5000), stderr: '' }], ls };
    assert.equal(buildExecEvidence({ ...base, tasks: [task({}, 'completed'), task({}, 'failed', 'code.repair')] }).length, 0);
    const e = buildExecEvidence({ ...base, tasks: [task({ command: 'c', cwd: '../../etc' })] })[0]!;
    assert.match(String(e['lsCwd']), /outside the workspace/u);
    assert.equal(e['cwdExists'], null);
    assert.equal(e['provider'], 'none-recorded');
    assert.equal(String((e['attempts'] as Array<Record<string, unknown>>)[0]!['stdout']).length, 600);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a failed code.repair reports the testPath it was given and what that path did', () => {
  const evidence = [{
    tool: 'code.repair', ok: false, durationMs: 12, error: 'Defect was not reproduced: the testPath is not a test',
    output: { stage: 'reproduce', ok: false, evidence: { testPath: 'src/parse.mjs', before: { code: 0, timedOut: false, tests: 1, output: 'TAP version 13\n# Subtest: src/parse.mjs\nok 1 - src/parse.mjs\n' } } },
  }, { tool: 'cloud.exec', ok: true, durationMs: 1, output: { anything: true } }];
  const lines = buildRepairEvidence({ missionId: 'msn_1', runs: [{ taskId: 'tsk_1', status: 'failed', evidence }] });
  assert.equal(lines.length, 1, 'only the code.repair item is reported');
  const line = lines[0]!;
  assert.equal(line['testPath'], 'src/parse.mjs');
  assert.equal(line['beforeExitCode'], 0);
  assert.equal(line['beforeTests'], 1);
  assert.equal(line['beforeFirstLine'], 'TAP version 13');
  assert.equal(line['stage'], 'reproduce');
  assert.match(String(line['error']), /not a test/u);
  assert.deepEqual(buildRepairEvidence({ missionId: 'm', runs: [{ taskId: 't', status: 'failed', evidence: 'not json' }] }), []);
});
