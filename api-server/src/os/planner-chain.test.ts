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
import { resetPlannerPacing, setPacingClock } from './planner-pacing.js';

// The objective is a repair, and a repair plan has to be able to change source, so the stub
// plan is a repair plan. What this file tests is which provider answered, not the plan shape.
const PLAN = JSON.stringify({
  tasks: [{
    title: 'Repair add()', objective: 'Make add(2, 3) return 5.', specialization: 'software_engineer',
    tool: 'code.repair',
    toolInput: { repoPath: 'fixture', defect: 'add subtracts instead of adding', patch: '--- a/src/add.mjs\n+++ b/src/add.mjs', testPath: 'test/add.test.mjs' },
    dependsOn: [], acceptance: ['test/add.test.mjs passes'], detail: 'Bounded repair.',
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

test('a rejected repair plan goes back to the model once, and the corrected plan is used', async () => {
  const { runModelPlanner } = await import('./planner.js');
  const badPlan = JSON.stringify({
    tasks: [{
      title: 'Patch add.mjs', objective: 'Write the fixed function.', specialization: 'software_engineer',
      tool: 'cloud.write_file', toolInput: { path: 'fixture-add/src/add.mjs', content: 'export function add(a, b) { return a + b; }' },
      dependsOn: [], acceptance: ['file written'], detail: 'Hand-written fix.',
    }],
    assumptions: [], risks: [],
  });
  const goodPlan = JSON.stringify({
    tasks: [{
      title: 'Repair add()', objective: 'Make add(2,3) return 5.', specialization: 'software_engineer',
      tool: 'code.repair',
      toolInput: { repoPath: 'fixture-add', defect: 'add subtracts instead of adding', patch: '--- a/src/add.mjs\n+++ b/src/add.mjs\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return a + b;\n }\n', testPath: 'test/add.test.mjs' },
      dependsOn: [], acceptance: ['test/add.test.mjs passes'], detail: 'Bounded diff.',
    }],
    assumptions: [], risks: [],
  });
  const seen: string[] = [];
  const outcome = await runModelPlanner({
    objective: 'Repair the defect in fixture-add/src/add.mjs: add(2, 3) returns -1. The failing test is test/add.test.mjs.',
    workspaceId: 'window',
    env: { ...ENV, WORA_PLANNER_PROVIDER: 'google' } as NodeJS.ProcessEnv,
    deterministic: () => [],
    invoke: async (_cfg, _system, user) => {
      seen.push(user);
      return { text: user.includes('REJECTED') ? goodPlan : badPlan, inputTokens: 100, outputTokens: 50 };
    },
  });
  assert.equal(seen.length, 2, 'the model was asked twice');
  assert.ok(seen[1]?.includes('REJECTED'), 'the second ask carries the rejection');
  assert.match(seen[1] ?? '', /code\.repair/u, 'and names the tool to use');
  assert.equal(outcome.source, 'model', 'the corrected plan is accepted');
  assert.equal(outcome.tasks[0]?.tool, 'code.repair');
  assert.equal(outcome.fallbackReason, null);
});

test('a provider fallback prints every provider it tried, on its own line', async () => {
  // The refusal joined the whole chain into one string and the block kept 160 characters of it,
  // so the second provider's error was always past the cut: every model-routed repair on
  // 16 December read "provider_error: google gemini-2.5-flash: HTTP 429" and nothing could say
  // whether the secondary had been tried. This line is printed where the truncation cannot
  // reach it.
  const { runModelPlanner, PlannerHttpError } = await import('./planner.js');
  process.env['WORA_PLANNER_PROVIDER'] = 'google';
  process.env['WORA_PLANNER_MODEL'] = 'gemini-2.5-flash';
  process.env['GEMINI_API_KEY'] = 'test-google-key';
  delete process.env['GROQ_API_KEY'];
  // A refused final provider now waits to the next minute boundary instead of ending the chain
  // bare, so the clock is faked here: this test is about the line, not about spending a minute.
  resetPlannerPacing();
  setPacingClock({ now: () => 1_000_000, sleep: async () => { /* recorded by the pacing, not here */ } });
  const lines: string[] = [];
  const original = console.log;
  console.log = (line?: unknown) => { lines.push(String(line)); };
  try {
    const outcome = await runModelPlanner({
      objective: 'Inspect my computer',
      workspaceId: 'planner-chain-line',
      deterministic: () => [],
      invoke: async () => { throw new PlannerHttpError(429, 'quota exceeded'); },
    } as never);
    assert.equal(outcome.fallbackReason, 'provider_error');
  } finally {
    console.log = original;
  }
  const chainLine = lines.find((line) => line.startsWith('PLANNER_CHAIN '));
  assert.ok(chainLine, `no PLANNER_CHAIN line was printed: ${lines.join(' | ').slice(0, 300)}`);
  const parsed = JSON.parse(chainLine.slice('PLANNER_CHAIN '.length)) as { reason: string; tried: Array<{ provider: string; error: string }>; count: number };
  assert.equal(parsed.reason, 'provider_error');
  assert.ok(parsed.count >= 1);
  assert.match(parsed.tried[0]!.error, /HTTP 429/u, 'each provider carries its own error, not a joined string');
});

test('the chain line carries the measured prompt size sent to each provider', async () => {
  // A full-catalogue prompt is ~10,600 tokens and the compact one ~3,100, and Groq's free tier
  // caps at 8,000 tokens per minute - so a full catalogue sent to the fallback is refused before
  // any model quality could be measured, and that looks exactly like a provider outage. The
  // measured size on the line is what tells the two apart.
  const { runModelPlanner, PlannerHttpError } = await import('./planner.js');
  process.env['WORA_PLANNER_PROVIDER'] = 'google';
  process.env['WORA_PLANNER_MODEL'] = 'gemini-2.5-flash';
  process.env['GEMINI_API_KEY'] = 'test-google-key';
  delete process.env['GROQ_API_KEY'];
  // A refused final provider now waits to the next minute boundary instead of ending the chain
  // bare, so the clock is faked here: this test is about the line, not about spending a minute.
  resetPlannerPacing();
  setPacingClock({ now: () => 1_000_000, sleep: async () => { /* recorded by the pacing, not here */ } });
  const lines: string[] = [];
  const original = console.log;
  console.log = (line?: unknown) => { lines.push(String(line)); };
  try {
    await runModelPlanner({
      objective: 'Repair the defect in fixture/src/add.mjs: add(2, 3) returns -1. Fix it.',
      workspaceId: 'planner-chain-size',
      deterministic: () => [],
      invoke: async () => { throw new PlannerHttpError(429, 'quota exceeded'); },
    } as never);
  } finally {
    console.log = original;
  }
  const chainLine = lines.find((line) => line.startsWith('PLANNER_CHAIN '));
  assert.ok(chainLine);
  const parsed = JSON.parse(chainLine.slice('PLANNER_CHAIN '.length)) as { tried: Array<{ promptChars: number | null; promptTokensEst: number | null; compact: boolean | null }> };
  const first = parsed.tried[0]!;
  assert.ok((first.promptChars ?? 0) > 0, 'the prompt that was actually sent is measured, not assumed');
  assert.equal(first.promptTokensEst, Math.ceil((first.promptChars ?? 0) / 4));
  assert.equal(first.compact, false, 'the primary gets the full catalogue, and the line says which one it was');
});
