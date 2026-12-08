/**
 * The repair context: the model gets the file it is patching, or it gets told
 * the file is not there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRepairContext, extractPaths, repairContextForObjective } from './repair-context.js';

function fixtureRepo(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-context-'));
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'test'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'clamp.mjs'), 'export function clamp(value, low, high) {\n  return Math.min(value, high);\n}\n');
  writeFileSync(path.join(root, 'test', 'clamp.test.mjs'), "import { clamp } from '../src/clamp.mjs';\nassert.equal(clamp(-5, 0, 10), 0);\n");
  return root;
}

const OBJECTIVE = 'Repair the defect in fixture/src/clamp.mjs: clamp(-5, 0, 10) returns -5. The failing test is test/clamp.test.mjs.';

test('the objective’s files are read verbatim, so the model cannot invent them', () => {
  const repo = fixtureRepo();
  const context = buildRepairContext({ repoPath: repo, objective: OBJECTIVE });
  const paths = context.files.map((file) => file.path);
  assert.ok(paths.includes('src/clamp.mjs'), `expected src/clamp.mjs in ${paths.join(',')}`);
  const clamp = context.files.find((file) => file.path === 'src/clamp.mjs')!;
  assert.match(clamp.content, /clamp\(value, low, high\)/u, 'the real parameter names, not the imagined ones');
  assert.match(context.text, /exactly as they are in the repository you are patching/u);
  assert.equal(context.missing.length, 0);
});

test('a named file that is not there is reported, not skipped and not invented', () => {
  const repo = fixtureRepo();
  const context = buildRepairContext({ repoPath: repo, objective: 'Repair src/absent.mjs so that it stops returning NaN.' });
  assert.deepEqual(context.missing, ['src/absent.mjs']);
  assert.match(context.text, /not present in the repository: src\/absent\.mjs/u);
  assert.match(context.text, /Do not write a patch for a file that does not exist/u);
  assert.equal(context.files.length, 0);
});

test('a path that resolves outside the repository is refused', () => {
  const repo = fixtureRepo();
  const context = buildRepairContext({ repoPath: repo, objective: 'Repair ../outside/secret.mjs and src/clamp.mjs.' });
  assert.deepEqual(context.refused, ['../outside/secret.mjs']);
  assert.equal(context.files.length, 1, 'the file inside the repo is still supplied');
  assert.match(context.text, /Refused because they resolve outside the repository/u);
});

test('a large file is truncated and says so', () => {
  const repo = fixtureRepo();
  const context = buildRepairContext({ repoPath: repo, objective: OBJECTIVE, maxBytes: 1_000 });
  const clamp = context.files.find((file) => file.path === 'src/clamp.mjs')!;
  assert.equal(clamp.truncated, false, 'a small file is not marked truncated');
  writeFileSync(path.join(repo, 'src', 'big.mjs'), `export const x = 1;\n${'// filler\n'.repeat(400)}`);
  const big = buildRepairContext({ repoPath: repo, objective: 'Repair src/big.mjs.', maxBytes: 1_000 }).files[0]!;
  assert.equal(big.truncated, true);
  assert.match(big.content, /truncated at 1000 bytes/u);
});

test('paths are taken from the objective in order and de-duplicated', () => {
  assert.deepEqual(extractPaths('fix src/a.mjs and src/b.ts, then src/a.mjs again'), ['src/a.mjs', 'src/b.ts']);
});

test('a repository under the workspace is found from the path the objective names', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-ws-'));
  const repo = path.join(workspace, 'fixture-median');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'median.mjs'), 'export function median(values) {\n  return values[0];\n}\n');
  const found = repairContextForObjective({ workspaceRoot: workspace, objective: 'Fix median([1,2,3,4]) in src/median.mjs so it returns 2.5.' });
  assert.equal(found.repoPath, repo, 'the repository that holds the named file');
  assert.equal(found.context.files.length, 1);
  assert.match(found.context.files[0]!.content, /median\(values\)/u, 'the real parameter name, not an imagined one');
});

test('a relative repository path is resolved inside the workspace, not against the process cwd', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-ws-'));
  const repo = path.join(workspace, 'fixture-median');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'median.mjs'), 'export function median(values) {\n  return values[0];\n}\n');
  const found = repairContextForObjective({ workspaceRoot: workspace, repoPath: 'fixture-median', objective: 'Fix src/median.mjs.' });
  assert.equal(found.repoPath, repo);
  assert.match(found.context.text, /exactly as they are in the repository you are patching/u);
});

test('the plan request carries the file, so the patch author is not blind', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-plan-'));
  const previous = process.env['WORA_WORKSPACE'];
  process.env['WORA_WORKSPACE'] = workspace;
  try {
    const repo = path.join(workspace, 'plan-ws', 'fixture-median');
    mkdirSync(path.join(repo, 'src'), { recursive: true });
    writeFileSync(path.join(repo, 'src', 'median.mjs'), 'export function median(values) {\n  return values[0];\n}\n');
    const { buildPlannerMessages } = await import('./planner.js');
    const messages = buildPlannerMessages('Repair src/median.mjs: median([1,2,3,4]) returns 1, it must return 2.5. Use code.repair.', 'plan-ws');
    assert.match(messages.user, /export function median\(values\)/u, 'the file the objective names, verbatim in the plan request');
    assert.match(messages.user, /exactly as they are in the repository you are patching/u);
  } finally {
    if (previous === undefined) delete process.env['WORA_WORKSPACE']; else process.env['WORA_WORKSPACE'] = previous;
  }
});
