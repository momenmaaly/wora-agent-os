/**
 * Sprint Day 4 G5: planner shadow reads the one shared
 * cognitive-loop store only when WORA_COGNITIVE_LOOP=1; default
 * (flag off, nothing injected) stays dormant with the empty
 * unqueried report. The shadow report never alters the plan.
 * Gate frozen in docs/RUNTIME_LEARNING_DAY4_PREREG.md.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = join(tmpdir(), `wora-runtime-learning-planner-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { runModelPlanner, setPlannerSubstrateStore } = await import('./planner.js');
const {
  captureRuntimeExperience, initializeRuntimeLearning,
  resetCognitiveLoopForTest,
} = await import('./cognitive-loop.js');

const deterministic = () => [{
  title: 'Deterministic diagnostics',
  objective: 'Collect host signals deterministically',
  specialization: 'computer_diagnostics',
  tool: 'system.diagnostics',
  toolInput: {},
  dependsOn: [] as number[],
  acceptance: ['Diagnostics collected'],
  detail: 'Deterministic fallback task.',
}];

test('G5 planner shadow: dormant flag-off, shared-store hit flag-on', async () => {
  resetCognitiveLoopForTest();
  setPlannerSubstrateStore(null);
  delete process.env['WORA_COGNITIVE_LOOP'];
  delete process.env['WORA_COGNITIVE_STORE_PATH'];
  delete process.env['WORA_COGNITIVE_EXAMPLES_PATH'];
  const dormant = await runModelPlanner({
    objective: 'deploy substrate kernel', workspaceId: 'ws-day4',
    deterministic, env: {},
  });
  assert.equal(dormant.substrateShadow?.queried, false);
  assert.equal(dormant.substrateShadow?.hitCount, 0);

  const dir = mkdtempSync(join(tmpdir(), 'wora-runtime-learning-planner-'));
  process.env['WORA_COGNITIVE_LOOP'] = '1';
  process.env['WORA_COGNITIVE_STORE_PATH'] = join(dir, 'store.json');
  try {
    initializeRuntimeLearning();
    assert.equal(captureRuntimeExperience({
      missionId: 'm-day4', objective: 'deploy substrate kernel',
      plannerSource: 'deterministic',
    }), true);
    const outcome = await runModelPlanner({
      objective: 'deploy substrate kernel', workspaceId: 'ws-day4',
      deterministic, env: {},
    });
    assert.equal(outcome.substrateShadow?.queried, true);
    assert.ok((outcome.substrateShadow?.hitCount ?? 0) >= 1);
    assert.equal(outcome.substrateShadow?.behaviourChanged, false);
    assert.deepEqual(outcome.tasks, deterministic());
  } finally {
    delete process.env['WORA_COGNITIVE_LOOP'];
    delete process.env['WORA_COGNITIVE_STORE_PATH'];
    resetCognitiveLoopForTest();
    setPlannerSubstrateStore(null);
  }
});
