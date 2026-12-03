import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { getOsDb } = await import('./db.js');
const { bootstrapAsiProgram } = await import('./asi-program.js');
const { setAutonomyEnabled } = await import('./autonomy.js');
const { runAsiExperiment } = await import('./asi-experiments.js');
const { setExecutionBudget } = await import('./execution-budget.js');
const { recordKnowledge } = await import('./knowledge.js');
const {
  generateResearchBacklog,
  listResearchBacklog,
  listResearchManifests,
  listResearchRuns,
  listResearchCycles,
  getResearchLoopState,
  getResearchManifest,
  promoteBacklogItem,
  researchLoopTick,
  researchLoopSnapshot,
  runResearchManifest,
  validateResearchManifest,
  researchKernelCatalog,
} = await import('./research-loop.js');

function workspace(name: string): string {
  const ws = `wora-loop-${name}`;
  bootstrapAsiProgram({ workspaceId: ws, actor: 'test' });
  return ws;
}

test('backlog generation is provenance-backed and deduplicated', () => {
  const ws = workspace('dedupe');
  const first = generateResearchBacklog({ workspaceId: ws, actor: 'test', max: 32 });
  assert.ok(first.created.length >= 10);
  assert.ok(first.created.every((item) => item.provenance.length > 0));
  assert.ok(first.created.every((item) => item.successCriteria.length > 0));
  assert.ok(first.created.every((item) => item.failureCriteria.length > 0));
  assert.ok(first.created.some((item) => item.suggestedKind === 'language_roundtrip'));
  const second = generateResearchBacklog({ workspaceId: ws, actor: 'test' });
  assert.equal(second.created.length, 0);
  assert.equal(new Set(listResearchBacklog(ws).map((item) => item.fingerprint)).size, listResearchBacklog(ws).length);
});

test('a language candidate becomes a validated manifest and a real held-out run', async () => {
  const ws = workspace('language');
  generateResearchBacklog({ workspaceId: ws, actor: 'test' });
  const item = listResearchBacklog(ws).find((candidate) => candidate.suggestedKind === 'language_roundtrip');
  assert.ok(item);
  const manifest = promoteBacklogItem({ workspaceId: ws, backlogId: item.id, actor: 'test' });
  assert.equal(manifest.status, 'validated');
  assert.ok(manifest.devCases.length > 0);
  assert.ok(manifest.holdoutCases.length > 0);
  assert.ok(manifest.holdoutCases.every((id) => !manifest.devCases.includes(id)));
  const run = await runResearchManifest({ workspaceId: ws, manifestId: manifest.id, actor: 'test' });
  assert.equal(run.status, 'completed');
  assert.equal(run.result, 'supported');
  assert.ok(run.metrics.some((metric) => metric.name === 'heldout_accuracy'));
  assert.ok(run.evidence['comparisons']);
  assert.equal(listResearchRuns(ws).length, 1);
  const again = await runResearchManifest({ workspaceId: ws, manifestId: manifest.id, actor: 'test' });
  assert.equal(again.id, run.id);
  assert.equal(listResearchRuns(ws).length, 1);
  const updated = listResearchBacklog(ws).find((candidate) => candidate.id === item.id);
  assert.equal(updated?.status, 'completed');
  assert.equal(updated?.outcome, 'supported');
});

test('the registered kernel catalog includes the fixed kernels and the extension experiment', () => {
  const catalog = researchKernelCatalog();
  assert.deepEqual(catalog.map((kernel) => kernel.kind).sort(), [
    'extension_manifest_integrity', 'language_roundtrip', 'routing_holdout', 'verification_mutation',
  ]);
  const extension = catalog.find((kernel) => kernel.kind === 'extension_manifest_integrity');
  assert.ok(extension);
  assert.ok(extension.devCases.length > 0);
  assert.ok(extension.holdoutCases.length > 0);
  assert.equal('run' in extension!, false);
});

test('an extension-manifest candidate becomes a validated manifest and a real held-out run', async () => {
  const ws = workspace('extension');
  recordKnowledge({
    workspaceId: ws, kind: 'failed_approach', title: 'manifest extension plugin validation gap',
    content: 'Manifest validation has not been measured on held-out invalid packages.', provenance: 'test',
  });
  generateResearchBacklog({ workspaceId: ws, actor: 'test', max: 32 });
  const item = listResearchBacklog(ws).find((candidate) => candidate.suggestedKind === 'extension_manifest_integrity');
  assert.ok(item);
  const manifest = promoteBacklogItem({ workspaceId: ws, backlogId: item.id, actor: 'test' });
  assert.equal(manifest.kind, 'extension_manifest_integrity');
  assert.ok(manifest.holdoutCases.length >= 4);
  const run = await runResearchManifest({ workspaceId: ws, manifestId: manifest.id, actor: 'test' });
  assert.equal(run.status, 'completed');
  assert.equal(run.result, 'supported');
  assert.ok(run.metrics.some((metric) => metric.name === 'invalid_manifest_rejection' && metric.treatment === 1));
  assert.ok(run.metrics.some((metric) => metric.name === 'high_risk_permission_approval' && metric.treatment === 1));
  assert.ok(run.evidence['digest']);
  assert.equal((run.evidence['ablation'] as { highRiskApproval: number }).highRiskApproval, 0);
});

test('unknown experiment kinds fail validation instead of falling back to routing', () => {
  const ws = workspace('unknown-kind');
  generateResearchBacklog({ workspaceId: ws, actor: 'test' });
  const item = listResearchBacklog(ws)[0]!;
  const manifest = promoteBacklogItem({ workspaceId: ws, backlogId: item.id, actor: 'test' });
  const errors = validateResearchManifest({ ...manifest, kind: 'unregistered_experiment' });
  assert.ok(errors.some((error) => error.includes('unsupported experiment kind')));
});

test('manifest validation rejects leakage and unapproved paid compute', () => {
  const ws = workspace('validation');
  generateResearchBacklog({ workspaceId: ws, actor: 'test' });
  const item = listResearchBacklog(ws)[0]!;
  const manifest = promoteBacklogItem({ workspaceId: ws, backlogId: item.id, actor: 'test' });
  const leaked = validateResearchManifest({ ...manifest, holdoutCases: [...manifest.devCases] });
  assert.ok(leaked.some((error) => error.includes('leakage')));
  const paid = validateResearchManifest({ ...manifest, costTier: 'paid-compute', reproducibility: { ...manifest.reproducibility, paidApproved: false } });
  assert.ok(paid.some((error) => error.includes('paid compute')));
});

test('a paid candidate fails closed, backs off and is blocked without a run', async () => {
  const ws = workspace('backoff');
  setAutonomyEnabled(ws, true, 'test');
  generateResearchBacklog({ workspaceId: ws, actor: 'test' });
  const item = listResearchBacklog(ws).find((candidate) => candidate.suggestedKind === 'routing_holdout')!;
  getOsDb().prepare("UPDATE os_research_backlog SET cost_tier = 'paid-compute', priority = 999 WHERE workspace_id = ? AND id = ?").run(ws, item.id);
  const before = Date.now();
  const result = await researchLoopTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(result.acted, false);
  assert.match(result.reason, /paid compute/u);
  const state = getResearchLoopState(ws);
  assert.equal(state.failures, 1);
  assert.ok(state.backoffMs >= 60_000);
  assert.ok(state.nextCycleAt && Date.parse(state.nextCycleAt) > before);
  const blocked = listResearchBacklog(ws).find((candidate) => candidate.id === item.id);
  assert.equal(blocked?.status, 'blocked');
  assert.equal(listResearchRuns(ws).length, 0);
  const next = await researchLoopTick({ workspaceId: ws, actor: 'test' });
  assert.equal(next.acted, false);
  assert.match(next.reason, /backoff/u);
});

test('the worker loop selects different justified candidates and respects workspace isolation', async () => {
  const ws = workspace('cycles');
  setAutonomyEnabled(ws, true, 'test');
  const first = await researchLoopTick({ workspaceId: ws, actor: 'test', force: true });
  const second = await researchLoopTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(first.acted, true);
  assert.equal(second.acted, true);
  assert.notEqual(first.manifest?.id, second.manifest?.id);
  assert.equal(new Set(listResearchRuns(ws).map((run) => run.manifestId)).size, 2);
  assert.ok(listResearchCycles(ws).length >= 2);
  const other = researchLoopSnapshot('wora-loop-isolated');
  assert.equal((other.counts as Record<string, number>)['manifests'], 0);
  assert.equal((other.counts as Record<string, number>)['runs'], 0);
});

test('autonomy disabled is a hard stop', async () => {
  const ws = workspace('paused');
  const result = await researchLoopTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(result.acted, false);
  assert.match(result.reason, /paused/u);
  assert.equal(listResearchRuns(ws).length, 0);
});

test('concurrent ticks claim different candidates instead of duplicating one run', async () => {
  const ws = workspace('concurrent');
  setAutonomyEnabled(ws, true, 'test');
  const results = await Promise.all([
    researchLoopTick({ workspaceId: ws, actor: 'worker-a', force: true }),
    researchLoopTick({ workspaceId: ws, actor: 'worker-b', force: true }),
  ]);
  assert.ok(results.some((result) => result.acted));
  const runs = listResearchRuns(ws);
  assert.ok(runs.length >= 1);
  assert.equal(new Set(runs.map((run) => run.manifestId)).size, runs.length);
  assert.equal(new Set(listResearchManifests(ws).map((manifest) => manifest.id)).size, listResearchManifests(ws).length);
  assert.ok(getResearchManifest(ws, runs[0]!.manifestId));
});


test('a non-supporting experiment generates a changed replication candidate exactly once', async () => {
  const ws = workspace('replication');
  await runAsiExperiment({ workspaceId: ws, kind: 'contextual_evidence_sample_efficiency', actor: 'test' });
  const generated = generateResearchBacklog({ workspaceId: ws, actor: 'test', max: 32 });
  const replication = generated.created.filter((item) => item.sourceKind === 'replication');
  assert.equal(replication.length, 1);
  assert.match(replication[0]!.provenance, /asi-run:/u);
  const second = generateResearchBacklog({ workspaceId: ws, actor: 'test', max: 32 });
  assert.equal(second.created.filter((item) => item.sourceKind === 'replication').length, 0);
});

test('the execution budget is a hard stop before any candidate is claimed', async () => {
  const ws = workspace('budget');
  setAutonomyEnabled(ws, true, 'test');
  setExecutionBudget(ws, { enabled: false }, 'test');
  const result = await researchLoopTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(result.acted, false);
  assert.match(result.reason, /budget/u);
  assert.equal(listResearchRuns(ws).length, 0);
});
