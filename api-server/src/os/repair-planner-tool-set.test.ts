/**
 * A repair objective is told which tools can change a file, and a refusal carries both attempts.
 *
 * In one block twelve drain ticks planned cloud.exec or cloud.list_files for a repair and were
 * refused at planning time. The tool that does it - code.repair - was named in one rule among
 * twenty, and the choice did not follow the rule. So the set is named on its own, for repair
 * objectives only, and it comes from the registry: a hand-written list of writable tools would
 * go stale the first time one was added.
 *
 * The second half is the refusal's reason. A rejected plan is sent back once with its errors;
 * when the second plan also fails, a reason that reported only the last set would hide what the
 * model was told and did not fix.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlannerMessages, repairToolSet, runModelPlanner } from './planner.js';
import { listTools } from './tools.js';

const REPAIR_OBJECTIVE = 'Repair the defect in src/os/execution-budget.test.ts: a repair mission recorded failed';

test('a repair objective is told which tools can change a file, and which of them is the repair', () => {
  const { user } = buildPlannerMessages(REPAIR_OBJECTIVE);
  assert.match(user, /THIS OBJECTIVE IS A REPAIR/u);
  assert.match(user, /code\.repair/u);
  // The set is the registry's writable tools, not a list written here.
  const writable = listTools('wora-preview').filter((tool) => tool.permission === 'workspace:write');
  assert.ok(writable.length > 0, 'the registry declares at least one tool that can write');
  for (const tool of writable) {
    assert.ok(user.includes(`- ${tool.id}:`), `${tool.id} can write and is named in the repair tool set`);
  }
});

test('a non-repair objective pays nothing for it', () => {
  const { user } = buildPlannerMessages('Summarize this note: the build was slow on Tuesday');
  assert.doesNotMatch(user, /THIS OBJECTIVE IS A REPAIR/u);
});

test('the set names only tools that can write', () => {
  const set = repairToolSet();
  const named = set.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2).split(':')[0]);
  const notWritable = named.filter((id) => listTools('wora-preview').find((tool) => tool.id === id)?.permission !== 'workspace:write');
  assert.deepEqual(notWritable, [], 'a tool that cannot write is never offered as the way to repair');
});

test('a plan rejected twice is refused with both attempts\' errors', async () => {
  const prompts: string[] = [];
  const outcome = await runModelPlanner({
    objective: REPAIR_OBJECTIVE,
    workspaceId: 'wora-preview',
    deterministic: () => [{
      title: 'Deterministic fallback', objective: 'fallback', specialization: 'generalist',
      tool: 'text.extract_summary', toolInput: {}, dependsOn: [], acceptance: ['fallback'], detail: 'fallback',
    }],
    env: { WORA_PLANNER_PROVIDER: 'google', WORA_PLANNER_BASE_URL: 'http://127.0.0.1:1', GEMINI_API_KEY: 'test-key' },
    // A model that keeps planning cloud.exec for a repair, the shape twelve ticks took.
    invoke: async (_cfg, _system, user) => {
      prompts.push(user);
      return {
        text: JSON.stringify({
          tasks: [{
            title: 'Run the failing test', objective: 'observe the failure', specialization: 'software_engineer',
            tool: 'cloud.exec', toolInput: { command: 'npx tsx --test src/os/execution-budget.test.ts' },
            dependsOn: [], acceptance: ['the command exits 1'], detail: 'observe',
          }],
          assumptions: [], risks: [],
        }),
        inputTokens: 1, outputTokens: 1,
      };
    },
  });
  assert.equal(outcome.source, 'deterministic');
  assert.equal(outcome.fallbackReason, 'unsafe_plan_rejected');
  assert.equal(prompts.length, 2, 'one re-ask, not a loop');
  assert.match(prompts[1]!, /YOUR PREVIOUS PLAN WAS REJECTED/u, 'the second prompt carries the first errors');
  const errors = outcome.validationErrors.join('\n');
  assert.match(errors, /try 1:/u);
  assert.match(errors, /try 2:/u);
  assert.match(errors, /nothing in this plan can change source/u);
});
