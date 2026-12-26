/**
 * A frame-less repair finding can name code.repair and defer the patch.
 *
 * The health producer writes repair objectives from a finding. When the finding recorded no usable
 * source frame the objective says so and tells the model not to name a path it has not seen - so the
 * model cannot write a unified diff at plan time, plans a summarisation instead, and the guard
 * refuses it, correctly. That is the contradiction: the only plan that could repair is refused
 * before it can exist.
 *
 * With `WORA_REPAIR_DEFERRED_PATCH` on, a code.repair task may leave the patch out; the plan carries
 * a placeholder, the candidate draw authors the diff after the mission starts from the source it
 * reads then, and execution refuses to run the task while the placeholder is still there. Off by
 * default, which is what the first test holds.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-deferred-patch-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
process.env['NODE_ENV'] = 'test';
delete process.env['WORA_REPAIR_DEFERRED_PATCH'];

const { runModelPlanner } = await import('./planner.js');
/* Spelled out rather than imported, so this file runs on main too and fails on behaviour there
   instead of failing on a missing export. planner.ts exports DEFERRED_PATCH_PLACEHOLDER with this
   value; a change to one without the other fails the second test. */
const DEFERRED_PATCH_PLACEHOLDER = 'PATCH_DEFERRED_TO_EXECUTION';
const { repairPlanViolations } = await import('./repair-plan-guard.js');

after(() => { rmSync(TMP, { recursive: true, force: true }); });

/** The shape a frame-less finding produces: the file the fix belongs in cannot be named. */
const OBJECTIVE = 'Make one failing check pass in the repository copy at repo/wora-agent-os, and change no test file. '
  + 'The check fails in src/os/budget-concurrency.test.ts (failure class test-assertion, reference 4a6b658d). '
  + 'No file in this repository is named for the fix: no usable frame was recorded, or the frame it recorded is not a file in the tree. '
  + 'Do not name a path you have not seen. Start by locating the module the failing check exercises, then repair that module. '
  + 'Run that file\'s tests to see the failure yourself. Acceptance: that test unchanged and green.';

/** What a model returns when it cannot write a diff: the repair task, with no patch. */
const PLAN_WITHOUT_PATCH = JSON.stringify({
  tasks: [
    {
      title: 'Run the failing check', objective: 'Run the failing test to see the failure.',
      specialization: 'software_engineer', tool: 'cloud.exec',
      toolInput: { command: 'node --test src/os/budget-concurrency.test.ts' }, dependsOn: [], acceptance: ['the failure is printed'],
    },
    {
      title: 'Repair the module the check exercises', objective: 'Locate the module and apply the fix the tests prove.',
      specialization: 'software_engineer', tool: 'code.repair',
      toolInput: { repoPath: 'repo/wora-agent-os', defect: 'the budget counter is shared between concurrent runs', testPath: 'src/os/budget-concurrency.test.ts' },
      dependsOn: [0], acceptance: ['the test passes unchanged'],
    },
  ],
  assumptions: [], risks: [],
});

async function withPlanServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server: Server = createServer((req, res) => {
    req.on('data', () => { /* drain */ });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: PLAN_WITHOUT_PATCH } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try { await run(`http://127.0.0.1:${port}/v1`); }
  finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
}

function plannerInput(baseUrl: string) {
  return {
    objective: OBJECTIVE, workspaceId: 'deferred-patch', track: undefined,
    env: {
      WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: baseUrl,
      WORA_PLANNER_MODEL: 'gpt-4o-mini', WORA_PLANNER_RETRY_ATTEMPTS: '1',
    } as NodeJS.ProcessEnv,
    deterministic: () => [{
      title: 'summarise', objective: 'summarise', specialization: 'research', tool: 'text.extract_summary',
      toolInput: { text: 'x' }, dependsOn: [], acceptance: ['a'], detail: 'fallback',
    }],
  };
}

test('with the flag off, a repair plan that defers its patch is still refused exactly as today', async () => {
  delete process.env['WORA_REPAIR_DEFERRED_PATCH'];
  await withPlanServer(async (baseUrl) => {
    const outcome = await runModelPlanner(plannerInput(baseUrl));
    assert.equal(outcome.modelPlanAccepted, false, 'the default must not accept a patch-less repair');
    assert.ok(
      outcome.validationErrors.some((error) => /patch/u.test(error)),
      `the refusal must name the missing patch: ${outcome.validationErrors.join(' | ')}`,
    );
  });
});

test('with the flag on, the same plan is accepted, carries the placeholder, and the guard accepts it', async () => {
  process.env['WORA_REPAIR_DEFERRED_PATCH'] = 'on';
  try {
    await withPlanServer(async (baseUrl) => {
      const outcome = await runModelPlanner(plannerInput(baseUrl));
      assert.equal(outcome.modelPlanAccepted, true,
        `expected the plan to be accepted with the flag on; errors: ${outcome.validationErrors.join(' | ')}`);
      const repair = outcome.tasks.find((task) => task.tool === 'code.repair');
      assert.ok(repair, 'the plan keeps the code.repair task');
      assert.equal(repair!.toolInput['patch'], DEFERRED_PATCH_PLACEHOLDER,
        'the placeholder travels with the task so execution can refuse to run it unauthored');
      /* The guard still accepts a plan that names code.repair - which is what makes the deferred
         shape a repair rather than a summarisation. */
      const violations = repairPlanViolations(OBJECTIVE, outcome.tasks.map((task) => ({
        tool: task.tool ?? null, toolInput: (task.toolInput ?? null) as Record<string, unknown> | null,
      })));
      assert.deepEqual(violations, [], 'a repair plan naming code.repair passes the guard');
    });
  } finally {
    delete process.env['WORA_REPAIR_DEFERRED_PATCH'];
  }
});

test('the guard still refuses a plan with no task that can change source', () => {
  const summariseOnly = [{ tool: 'text.extract_summary', toolInput: { text: 'the failure' } }];
  const violations = repairPlanViolations(OBJECTIVE, summariseOnly);
  assert.equal(violations.length, 1, 'the refusal this change must not weaken still fires');
  assert.match(violations[0]!.message, /nothing in this plan can change source/u);
});
