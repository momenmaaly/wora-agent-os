import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analysisBudget } from './evidence-budget.ts';

test('analysis budget is bounded and defaults to the conservative local-model allowance', () => {
  assert.deepEqual(analysisBudget({ WORA_RESEARCH_ANALYSIS_MAX_TOKENS: '3000' }, 4), { maxTokens: 4000, maxFindings: 5, maxGaps: 3, maxNextExperiments: 3 });
  assert.equal(analysisBudget({ WORA_RESEARCH_ANALYSIS_MAX_TOKENS: '999999' }, 4).maxTokens, 4000);
  assert.equal(analysisBudget({ WORA_RESEARCH_ANALYSIS_MAX_TOKENS: '1' }, 4).maxTokens, 1800);
  assert.equal(analysisBudget({ WORA_RESEARCH_ANALYSIS_MAX_TOKENS: 'not-a-number' }, 4).maxTokens, 4000);
});
