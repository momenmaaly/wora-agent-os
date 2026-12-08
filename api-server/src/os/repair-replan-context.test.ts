/**
 * The second attempt must not be the first attempt with the same blind patch.
 *
 * A failed code.repair re-plans its input. The plan wrote repoPath relative to
 * the mission workspace ("fixture-median"); resolving that against the process
 * cwd found nothing, so the re-plan carried no file content and the model
 * invented the file a second time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORKSPACE = mkdtempSync(path.join(os.tmpdir(), 'wora-replan-context-'));
process.env['WORA_WORKSPACE'] = WORKSPACE;
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { replanMessages } = await import('./task-replan.js');

test('a re-plan of a code.repair task carries the file its relative repoPath points at', () => {
  const repo = path.join(WORKSPACE, 'replan-ws', 'fixture-median');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'median.mjs'), 'export function median(values) {\n  return values[0];\n}\n');
  const messages = replanMessages({
    workspaceId: 'replan-ws',
    missionId: 'msn_test',
    taskId: 'tsk_test',
    tool: 'code.repair',
    objective: 'Repair src/median.mjs so median([1,2,3,4]) returns 2.5.',
    previousInput: { repoPath: 'fixture-median', testPath: 'test/median.test.mjs', patch: '--- a/src/median.mjs\n+++ b/src/median.mjs\n' },
    failure: ['Patch did not apply cleanly: Hunk #1 FAILED at 1.'],
  });
  assert.match(messages.user, /export function median\(values\)/u, 'the real file, not the one the first attempt imagined');
  assert.match(messages.user, /Patch did not apply cleanly/u, 'and what went wrong');
});
