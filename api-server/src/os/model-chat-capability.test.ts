/**
 * A cheap classifier is not a planner.
 *
 * Provider model lists include safety classifiers, embeddings and speech models.
 * On a free plan the cheapest row is often one of those, so anything that sorts on
 * price or takes the first verified row can hand the planner a model that cannot
 * hold a conversation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isChatCapableModel } from './model-capability.js';
import { selectModelForTask, type ModelEntry } from './model-registry.js';
import { resolvePlannerConfig } from './planner.js';

const entry = (label: string, capabilities: ModelEntry['capabilities']): ModelEntry => ({
  id: `groq:${label}`, provider: 'groq', label, capabilities, status: 'verified',
  source: 'provider-discovery', latencyMs: 12, detail: 'returned by the provider model-list API', paid: false,
});

test('a safety classifier is not a chat model', () => {
  assert.equal(isChatCapableModel('meta-llama/llama-prompt-guard-2-22m'), false);
  assert.equal(isChatCapableModel('openai/gpt-oss-20b'), true);
  assert.equal(isChatCapableModel('qwen/qwen3.8-27b'), true);
  assert.equal(isChatCapableModel('whisper-large-v3'), false);
  assert.equal(isChatCapableModel('nomic-embed-text-v1.5'), false);
});

test('a classifier can never be selected as the model for a task, even if its capabilities claim general', () => {
  const models = [
    entry('meta-llama/llama-prompt-guard-2-22m', ['general']),
    entry('openai/gpt-oss-20b', ['general', 'coding']),
  ];
  const selection = selectModelForTask({ task: 'implement a TypeScript bug fix', required: ['coding'], models });
  assert.equal(selection.selected?.label, 'openai/gpt-oss-20b');
  assert.ok(!selection.alternatives.some((model) => model.label.includes('prompt-guard')), 'the classifier must not appear as an alternative');

  const general = selectModelForTask({ task: 'plan the next step', required: ['general'], models });
  assert.equal(general.selected?.label, 'openai/gpt-oss-20b', 'the classifier must never satisfy a general request');
});

test('a planner configured with a classifier refuses instead of spending a request', () => {
  const refused = resolvePlannerConfig({
    WORA_PLANNER_PROVIDER: 'groq', GROQ_API_KEY: 'test-key',
    WORA_PLANNER_MODEL: 'meta-llama/llama-prompt-guard-2-22m',
  } as NodeJS.ProcessEnv);
  assert.ok('error' in refused, 'a classifier as the planner model must be refused');
  assert.match(String(refused.error), /not a chat model/u);

  const allowed = resolvePlannerConfig({
    WORA_PLANNER_PROVIDER: 'groq', GROQ_API_KEY: 'test-key', WORA_PLANNER_MODEL: 'openai/gpt-oss-20b',
  } as NodeJS.ProcessEnv);
  assert.ok(!('error' in allowed), `a chat model must be accepted: ${'error' in allowed ? allowed.error : ''}`);
  assert.equal(allowed.model, 'openai/gpt-oss-20b');
});
