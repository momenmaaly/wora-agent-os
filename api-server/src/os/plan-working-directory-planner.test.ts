/**
 * The planner prompt asks the model to pass the repository directory as
 * `toolInput.cwd`. A model that ignores it produced a mission whose first
 * command ran `npm test` at the workspace root, found no package.json, and
 * failed before it reached the defect. This test drives the planner with a
 * model reply that omits `cwd`, so it fails if the plan is no longer anchored.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = mkdtempSync(path.join(os.tmpdir(), 'wora-anchor-ws-'));
process.env['WORA_WORKSPACE'] = ROOT;
process.env['NODE_ENV'] = 'test';
const { runModelPlanner } = await import('./planner.js');
const { workspacePath } = await import('./workspace.js');

const reply = (toolInput: Record<string, unknown>, tool = 'cloud.exec'): string => JSON.stringify({
  tasks: [{
    title: 'Run the repository tests', objective: 'Run npm test in the mri repository.', specialization: 'software_engineer',
    tool, toolInput, dependsOn: [], acceptance: ['tests run'], detail: 'Run the suite.',
  }],
  assumptions: [], risks: [],
});

const ENV = { WORA_PLANNER_PROVIDER: 'google', WORA_PLANNER_MODEL: 'gemini-2.5-flash', GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv;

test('a model plan that runs at the root is anchored to the repository the objective names', async () => {
  const ws = workspacePath('anchor');
  mkdirSync(path.join(ws, 'mri'), { recursive: true });
  writeFileSync(path.join(ws, 'mri', 'package.json'), '{}');
  const outcome = await runModelPlanner({
    objective: 'Fix the alias default defect in the mri repository.',
    workspaceId: 'anchor', env: ENV,
    deterministic: () => { throw new Error('the deterministic fallback must not be used'); },
    invoke: async () => ({ text: reply({ command: 'npm test' }), inputTokens: 10, outputTokens: 10 }),
  });
  assert.equal(outcome.source, 'model');
  assert.equal(outcome.modelPlanAccepted, true);
  assert.equal(outcome.tasks[0]!.toolInput['cwd'], 'mri');
});

test('a model plan that chose its own directory keeps it', async () => {
  const ws = workspacePath('anchor');
  mkdirSync(path.join(ws, 'mri'), { recursive: true });
  writeFileSync(path.join(ws, 'mri', 'package.json'), '{}');
  const outcome = await runModelPlanner({
    objective: 'Fix the alias default defect in the mri repository.',
    workspaceId: 'anchor', env: ENV,
    deterministic: () => { throw new Error('the deterministic fallback must not be used'); },
    invoke: async () => ({ text: reply({ command: 'npm test', cwd: 'mri/test' }), inputTokens: 10, outputTokens: 10 }),
  });
  assert.equal(outcome.tasks[0]!.toolInput['cwd'], 'mri/test');
});

test.after(() => { rmSync(ROOT, { recursive: true, force: true }); });

test('a verify_artifact path the model wrote repo-relative is anchored to the repository', async () => {
  const ws = workspacePath('anchor');
  mkdirSync(path.join(ws, 'mri', 'lib'), { recursive: true });
  writeFileSync(path.join(ws, 'mri', 'package.json'), '{}');
  writeFileSync(path.join(ws, 'mri', 'lib', 'index.js'), 'module.exports = 1;\n');
  const outcome = await runModelPlanner({
    objective: 'Fix the alias default defect in the mri repository.',
    workspaceId: 'anchor', env: ENV,
    deterministic: () => { throw new Error('the deterministic fallback must not be used'); },
    invoke: async () => ({ text: reply({ path: 'lib/index.js', command: 'node --test test/index.js && grep -c add lib/index.js' }, 'cloud.verify_artifact'), inputTokens: 10, outputTokens: 10 }),
  });
  assert.equal(outcome.tasks[0]!.toolInput['path'], 'mri/lib/index.js');
  assert.match(String(outcome.tasks[0]!.toolInput['command']), /mri\/lib\/index\.js/u);
});
