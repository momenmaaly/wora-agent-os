/**
 * A provider outage must not turn the window into zeros.
 *
 * Google returned HTTP 503 to every planner call and the mission ran a
 * deterministic plan that touched no code. The planner now falls over to a
 * second provider with a compact catalog, and a plan that comes back from that
 * provider is a model plan: it is not a fallback and must not be counted as one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const PLAN = JSON.stringify({
  tasks: [{
    title: 'Summarize the objective', objective: 'Summarize the objective in two lines.', specialization: 'research',
    tool: 'text.extract_summary', toolInput: { text: 'Repair the defect in fixture/src/add.mjs.' },
    dependsOn: [], acceptance: ['A summary is produced'], detail: 'Bounded summary task.',
  }],
  assumptions: [], risks: [],
});

const ENV = { GROQ_API_KEY: 'test-groq-key', GEMINI_API_KEY: 'test-google-key' } as NodeJS.ProcessEnv;

test('a second provider plans when the first one is down, and the plan is a model plan', async () => {
  const { runModelPlanner, PlannerHttpError } = await import('./planner.js');
  const calls: Array<{ provider: string; chars: number }> = [];
  const outcome = await runModelPlanner({
    objective: 'Repair the defect in fixture/src/add.mjs: add(2, 3) returns -1. The failing test is test/add.test.mjs.',
    workspaceId: 'window',
    env: { ...ENV, WORA_PLANNER_PROVIDER: 'google', WORA_PLANNER_MODEL: 'gemini-2.5-flash' } as NodeJS.ProcessEnv,
    deterministic: () => [],
    invoke: async (cfg, system, user) => {
      calls.push({ provider: cfg.provider, chars: system.length + user.length });
      if (cfg.provider === 'google') throw new PlannerHttpError(503, 'high demand');
      return { text: PLAN, inputTokens: 2800, outputTokens: 300 };
    },
  });

  assert.equal(calls.length, 2, 'the primary and the secondary were both tried');
  assert.equal(calls[0]?.provider, 'google');
  assert.equal(calls[1]?.provider, 'groq');
  assert.ok((calls[1]?.chars ?? 0) < (calls[0]?.chars ?? 0) / 2, 'the secondary is asked with the compact catalog');

  assert.equal(outcome.source, 'model', 'a plan from the second provider is a model plan');
  assert.equal(outcome.modelPlanAccepted, true);
  assert.equal(outcome.provider, 'groq');
  assert.equal(outcome.fallbackReason, null, 'and it is not a fallback');
  assert.equal(outcome.providerChain?.[0]?.provider, 'google', 'the failed provider is still on the record');
  assert.match(String(outcome.providerChain?.[0]?.error), /503/u);
});

test('when both providers fail the plan is deterministic and names both', async () => {
  const { runModelPlanner, PlannerHttpError } = await import('./planner.js');
  const outcome = await runModelPlanner({
    objective: 'Repair the defect in fixture/src/add.mjs.',
    workspaceId: 'window',
    env: { ...ENV, WORA_PLANNER_PROVIDER: 'google' } as NodeJS.ProcessEnv,
    deterministic: () => [{ title: 'fallback', objective: 'x', specialization: 'research', tool: 'text.extract_summary', toolInput: {}, dependsOn: [], acceptance: ['a'], detail: 'd' }],
    invoke: async (cfg) => { throw new PlannerHttpError(503, `${cfg.provider} is down`); },
  });
  assert.equal(outcome.source, 'deterministic');
  assert.equal(outcome.fallbackReason, 'provider_error');
  assert.equal(outcome.validationErrors.length, 2, 'both failures are recorded');
  assert.match(outcome.validationErrors[0] ?? '', /google/u);
  assert.match(outcome.validationErrors[1] ?? '', /groq/u);
});

test('the compact catalog keeps every tool and the fields it takes', async () => {
  const { buildPlannerMessages } = await import('./planner.js');
  const objective = 'Repair the defect in fixture/src/add.mjs.';
  const full = buildPlannerMessages(objective, 'window');
  const compact = buildPlannerMessages(objective, 'window', { compact: true });
  const fullSize = full.system.length + full.user.length;
  const compactSize = compact.system.length + compact.user.length;
  assert.ok(compactSize < fullSize / 2, `compact prompt is ${compactSize} chars against ${fullSize}`);
  assert.ok(compactSize / 4 < 6_000, 'the compact prompt fits a 6k-token budget');
  const catalog = JSON.parse(compact.user.split('\n')[1] ?? '{}') as { tools?: Array<{ id: string; fields: string[] }> };
  const tools = catalog.tools ?? [];
  assert.ok(tools.length > 10, 'every tool is still listed');
  const exec = tools.find((tool) => tool.id === 'cloud.exec');
  assert.ok(exec, 'cloud.exec survives compaction');
  assert.ok(exec!.fields.includes('cwd') && exec!.fields.includes('expect'), 'and still shows the fields it takes');
});
