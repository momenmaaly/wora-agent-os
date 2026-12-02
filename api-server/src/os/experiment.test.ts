import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-experiment-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['NODE_ENV'] = 'test';
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';

let server: Server;
let base = '';

before(async () => {
  server = createServer((req, res) => {
    const body = req.url === '/a'
      ? '<html><head><title>Source A</title></head><body><p>Reliability benchmark evidence shows the current failure rate is 12 percent in 2026. The evaluation covers 40 tasks and reports the limitation that sample size is small.</p></body></html>'
      : '<html><head><title>Source B</title></head><body><p>A second reliability study reports a failure rate of 7 percent in 2026 and a different evaluation method. It also identifies an unresolved benchmark gap for long-running agents.</p></body></html>';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
  process.env['WORA_TEST_ALLOWED_PORTS'] = String(address.port);
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
  rmSync(TMP, { recursive: true, force: true });
});

test('research dossier produces a persisted reproducible experiment with metrics and knowledge', { timeout: 90_000 }, async () => {
  const { createResearchDossier } = await import('./research-engine.js');
  const { runDossierExperiment, getExperiment, listExperiments, experimentTick } = await import('./experiment.js');
  const { listKnowledge } = await import('./knowledge.js');
  const dossier = await createResearchDossier({
    workspaceId: 'wora-experiment-test', actor: 'test',
    objective: 'Research reliability benchmark evidence and unresolved benchmark gaps for long-running agents',
    urls: [`${base}/a`, `${base}/b`],
  });
  const experiment = await runDossierExperiment({ workspaceId: 'wora-experiment-test', dossierId: dossier.id, actor: 'test' });
  assert.equal(experiment.status, 'completed');
  assert.equal(experiment.dossierId, dossier.id);
  assert.ok(experiment.metrics.length >= 2);
  assert.ok(experiment.metrics.every((metric) => Number.isFinite(metric.baseline) && Number.isFinite(metric.treatment) && Number.isFinite(metric.delta)));
  assert.ok(['supported', 'rejected', 'inconclusive'].includes(experiment.result));
  assert.match(String(experiment.reproducible['inputDigest']), /^[a-f0-9]{64}$/u);
  assert.ok(experiment.evidence['tool']);
  assert.equal(experiment.verification?.status, 'passed', JSON.stringify(experiment.verification));
  assert.ok(experiment.verification?.checks.length >= 7);
  assert.ok(experiment.verification?.checks.every((check) => check.status === 'passed'));
  assert.ok(experiment.followUp?.question.includes('objective'), JSON.stringify(experiment.followUp));
  assert.equal(experiment.evidence['verification'] && (experiment.evidence['verification'] as Record<string, unknown>)['independent'], true);
  assert.ok(getExperiment('wora-experiment-test', experiment.id));
  assert.equal(listExperiments('wora-experiment-test').length, 1);
  assert.equal(listExperiments('other-workspace').length, 0);
  const knowledge = listKnowledge('wora-experiment-test', { kind: 'experiment_result' });
  assert.equal(knowledge.length, 1);
  assert.equal(knowledge[0]?.status, 'candidate');
  const again = await runDossierExperiment({ workspaceId: 'wora-experiment-test', dossierId: dossier.id, actor: 'test' });
  assert.equal(again.id, experiment.id, 'a dossier experiment is not silently duplicated');
  const tick = await experimentTick({ workspaceId: 'wora-experiment-test', actor: 'test' });
  assert.equal(tick.acted, false, 'the durable tick sees no dossier without an experiment');
  const { buildResearchQualityReport } = await import('./research-quality.js');
  const quality = buildResearchQualityReport('wora-experiment-test');
  assert.equal(quality.counts.dossiers, 1);
  assert.equal(quality.counts.experiments, 1);
  assert.equal(quality.claims.traceabilityRate, 1);
  assert.equal(quality.experiments.verificationPassed, 1);
  assert.equal(quality.experiments.verificationFailed, 0);
  assert.equal(quality.experiments.falsePositiveRate, 0);
  assert.equal(quality.experiments.holdout.applicable, false);
  assert.ok(quality.experiments.reproducibilityRate >= 1);
  assert.ok(quality.limitations.some((line) => /holdout/iu.test(line)));
  assert.equal(buildResearchQualityReport('another-workspace').counts.experiments, 0);
});

test('independent verification rejects a tampered dossier instead of trusting stored metrics', { timeout: 90_000 }, async () => {
  const { createResearchDossier } = await import('./research-engine.js');
  const { runDossierExperiment, verifyDossierExperiment } = await import('./experiment.js');
  const dossier = await createResearchDossier({
    workspaceId: 'wora-experiment-tamper', actor: 'test',
    objective: 'Research reliability benchmark evidence and unresolved benchmark gaps for long-running agents',
    urls: [`${base}/a`, `${base}/b`],
  });
  const experiment = await runDossierExperiment({ workspaceId: 'wora-experiment-tamper', dossierId: dossier.id, actor: 'test' });
  const tamperedClaims = dossier.claims.map((claim) => ({ ...claim, sourceUrl: 'https://unrecorded.example/tampered' }));
  const tampered = verifyDossierExperiment({
    dossier: { ...dossier, claims: tamperedClaims },
    treatmentClaims: tamperedClaims,
    baselineClaims: dossier.claims,
    baselineSourceUrl: typeof experiment.design['baseline'] === 'string' ? experiment.design['baseline'] : null,
    metrics: experiment.metrics,
    result: experiment.result,
    inputDigest: String(experiment.reproducible['inputDigest'] ?? ''),
  });
  assert.equal(tampered.status, 'failed');
  assert.equal(tampered.finalResult, 'inconclusive');
  assert.ok(tampered.checks.some((check) => check.id === 'claim-citation-integrity' && check.status === 'failed'));
  assert.ok(tampered.checks.some((check) => check.id === 'source-traceability' && check.status === 'failed'));
});
