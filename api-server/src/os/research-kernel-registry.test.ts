import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  getResearchKernel,
  hasResearchKernel,
  listResearchKernels,
  registerResearchKernel,
  resetResearchKernelsForTests,
} = await import('./research-kernel-registry.js');

const base = {
  kind: 'registry_test_kernel',
  label: 'Registry test kernel',
  description: 'A registry fixture.',
  version: '1.0.0',
  costTier: 'free-local' as const,
  devCases: ['dev-a'],
  holdoutCases: ['holdout-a'],
  metrics: ['metric-a', 'metric-b'],
  seed: 7,
  baseline: 'baseline',
  treatment: 'treatment',
  ablation: 'ablation',
  holdout: 'holdout',
  hypothesis: 'The treatment will improve the metric.',
  validate: () => [],
  run: async () => ({ status: 'completed' as const, result: 'inconclusive' as const, metrics: [], evidence: {}, limitations: [] }),
};

test('registry registers, lists and retrieves a kernel without executing it', () => {
  resetResearchKernelsForTests();
  registerResearchKernel(base);
  assert.equal(hasResearchKernel(base.kind), true);
  assert.equal(getResearchKernel(base.kind)?.label, base.label);
  const catalog = listResearchKernels();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0]?.kind, base.kind);
  assert.equal('run' in catalog[0]!, false, 'catalog must not expose executable functions');
});

test('registry rejects duplicate kinds and invalid declarations', () => {
  assert.throws(() => registerResearchKernel(base), /already registered/u);
  assert.throws(() => registerResearchKernel({ ...base, kind: 'Bad Kind' }), /Invalid research kernel kind/u);
  assert.throws(() => registerResearchKernel({ ...base, kind: 'overlap_kernel', holdoutCases: ['dev-a'] }), /overlapping/u);
  assert.throws(() => registerResearchKernel({ ...base, kind: 'single_metric_kernel', metrics: ['only'] }), /at least two metrics/u);
  assert.throws(() => registerResearchKernel({ ...base, kind: 'bad_seed_kernel', seed: -1 }), /non-negative integer seed/u);
});

test('unknown kernels are not silently accepted', () => {
  assert.equal(hasResearchKernel('not_registered'), false);
  assert.equal(getResearchKernel('not_registered'), null);
  resetResearchKernelsForTests();
});
