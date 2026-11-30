import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { getOsDb } = await import('./db.js');
const {
  ASI_EXPERIMENT_SPECS, runAsiExperiment, runAllAsiExperiments, listAsiExperimentRuns,
  asiExperimentTick,
} = await import('./asi-experiments.js');
const { listKnowledge } = await import('./knowledge.js');

const WS = 'wora-asi-experiment-tests';

beforeEach(() => {
  const db = getOsDb();
  db.exec('DELETE FROM os_asi_experiment_runs; DELETE FROM os_artifacts; DELETE FROM os_knowledge; DELETE FROM os_audit;');
});

test('routing experiment measures real tool execution against fixed and first-compatible baselines', async () => {
  const run = await runAsiExperiment({ workspaceId: WS, kind: 'routing_under_constraints', actor: 'test' });
  assert.equal(run.status, 'completed');
  assert.equal(run.kind, 'routing_under_constraints');
  assert.equal(run.result, 'supported');
  const selection = run.metrics.find((metric) => metric.name === 'selection_accuracy');
  assert.ok(selection);
  assert.equal(selection!.baseline, 0.917);
  assert.equal(selection!.treatment, 1);
  assert.ok(selection!.delta > 0);
  assert.ok(run.design['cases'] === 12);
  assert.ok(run.design['policies']);
  assert.ok(run.reproducible['command']);
  assert.ok(run.reproducible['inputDigest']);
  assert.ok(run.durationMs >= 0);
  const stored = getOsDb().prepare('SELECT COUNT(*) AS n FROM os_asi_experiment_runs WHERE workspace_id = ?').get(WS) as { n: number };
  assert.equal(Number(stored.n), 1);
  const artifact = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-experiment'").get(WS) as { n: number };
  assert.equal(Number(artifact.n), 1);
  assert.equal(listKnowledge(WS, { kind: 'experiment_result', limit: 10 }).length, 1);
});

test('verification experiment rejects mutated invalid outputs and accepts real valid outputs on a holdout', async () => {
  const run = await runAsiExperiment({ workspaceId: WS, kind: 'verification_discrimination', actor: 'test' });
  assert.equal(run.status, 'completed');
  assert.equal(run.result, 'supported');
  const sensitivity = run.metrics.find((metric) => metric.name === 'invalid_output_rejection');
  const specificity = run.metrics.find((metric) => metric.name === 'valid_output_acceptance');
  assert.equal(sensitivity?.baseline, 0);
  assert.equal(sensitivity?.treatment, 1);
  assert.equal(sensitivity?.holdoutTreatment, 1);
  assert.equal(specificity?.treatment, 1);
  assert.equal((run.design['holdoutCases'] as unknown[] | undefined)?.length, 3);
  assert.ok(run.limitations.some((entry) => entry.includes('not adversarial examples')));
});

test('contextual evidence experiment uses a declared holdout and keeps inconclusive results honest', async () => {
  const run = await runAsiExperiment({ workspaceId: WS, kind: 'contextual_evidence_sample_efficiency', actor: 'test' });
  assert.equal(run.status, 'completed');
  assert.ok(['supported', 'rejected', 'inconclusive'].includes(run.result));
  const holdout = run.metrics.find((metric) => metric.name === 'holdout_selection_accuracy');
  assert.ok(holdout);
  assert.ok(holdout!.holdoutBaseline !== undefined);
  assert.ok(holdout!.holdoutTreatment !== undefined);
  assert.equal((run.design['holdout'] as unknown[] | undefined)?.length, 4);
  assert.ok(run.limitations.some((entry) => entry.includes('synthetic')));
  if (run.result === 'inconclusive') {
    assert.ok(run.metrics.every((metric) => metric.name !== 'holdout_selection_accuracy' || metric.baseline === metric.treatment));
  }
});

test('all three experiments are stored with stable reproducibility digests', async () => {
  const first = await runAllAsiExperiments({ workspaceId: WS, actor: 'test' });
  assert.equal(first.length, 3);
  const again = await runAsiExperiment({ workspaceId: WS, kind: 'routing_under_constraints', actor: 'test' });
  assert.equal(again.reproducible['inputDigest'], first[0]!.reproducible['inputDigest']);
  const runs = listAsiExperimentRuns(WS, 10);
  assert.equal(runs.length, 4);
  assert.equal(new Set(runs.map((run) => run.id)).size, 4);
});

test('worker tick runs each pending kind once and then stops', async () => {
  const first = await asiExperimentTick({ workspaceId: WS, actor: 'test' });
  assert.equal(first.acted, true);
  const second = await asiExperimentTick({ workspaceId: WS, actor: 'test' });
  assert.equal(second.acted, true);
  const third = await asiExperimentTick({ workspaceId: WS, actor: 'test' });
  assert.equal(third.acted, true);
  const fourth = await asiExperimentTick({ workspaceId: WS, actor: 'test' });
  assert.equal(fourth.acted, false);
  assert.match(fourth.reason, /already have a completed run/u);
  assert.equal(listAsiExperimentRuns(WS, 10).length, ASI_EXPERIMENT_SPECS.length);
});

