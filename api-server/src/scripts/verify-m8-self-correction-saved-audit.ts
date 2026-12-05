import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeSealedCorrectionCases, type CorrectionScenario } from '../os/self-correction-data.js';
import type { CorrectionEvidence, CorrectionHypothesis } from '../os/self-correction.js';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docs = path.join(root, 'api-server/docs/research/mission8');
const protocol = JSON.parse(readFileSync(path.join(docs, 'self-correction-protocol.json'), 'utf8')) as any;
const freeze = JSON.parse(readFileSync(path.join(docs, 'self-correction-freeze.json'), 'utf8')) as any;
const receipt = JSON.parse(readFileSync(path.join(docs, 'self-correction-freeze-receipt.json'), 'utf8')) as any;
const result = JSON.parse(readFileSync(path.join(docs, 'self-correction-confirmation.json'), 'utf8')) as any;
const thresholds = protocol.sealedDesign.thresholds;
const taskCounts = { positives: 24, stable: 12, unsupportedModel: 12, unsupportedAssumption: 12, repeatedExposure: 12 };
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const close = (a: number, b: number, tolerance = 1e-8) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
function assert(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(`INDEPENDENT SELF-CORRECTION VERIFICATION FAILED: ${message}`); }
const entries = (value: Record<string, string>) => Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
function seedFor(commit: string): number { return createHash('sha256').update(`${commit}${protocol.protocolId}/sealed-seed-v1`).digest().readUInt32BE(0); }
function hypotheses(scenario: CorrectionScenario): CorrectionHypothesis[] {
  const intercept = scenario.baseEvidence[0]!.y, slope = scenario.baseEvidence[1]!.y - scenario.baseEvidence[0]!.y;
  const wave = (x: number) => 0.8 * Math.sin(2 * Math.PI * x);
  return [
    { id: 'linear', prior: 0.8, requiresAssumptions: ['stable-measurement-scale'], predict: (x) => intercept + slope * x },
    { id: 'wave-positive', prior: 0.1, requiresAssumptions: ['stable-measurement-scale'], predict: (x) => intercept + slope * x + wave(x) },
    { id: 'wave-negative', prior: 0.1, requiresAssumptions: ['stable-measurement-scale'], predict: (x) => intercept + slope * x - wave(x) },
  ];
}
function independentPosterior(scenario: CorrectionScenario, evidence: CorrectionEvidence[]) {
  const unique = new Map<string, CorrectionEvidence>();
  for (const row of evidence) { const prior = unique.get(row.id); if (prior) assert(JSON.stringify(prior) === JSON.stringify(row), `${scenario.id}: conflicting repeated evidence`); else unique.set(row.id, row); }
  const rows = [...unique.values()], models = hypotheses(scenario);
  const supported = scenario.family === 'unsupported-assumption' ? [] : models;
  if (!supported.length) return { rows, posterior: [], rejected: models.map((model) => model.id), contradictions: [], bestId: null, selected: null, prediction: null, interval: null, scores: [], status: 'unsupported-assumptions' as const };
  const sigma = protocol.sealedDesign.measurementSigma;
  const priors = supported.map((model) => model.prior);
  const logs = supported.map((model, index) => Math.log(priors[index]!) + rows.reduce((sum, row) => {
    const noise = sigma * (row.trust === 'verified' ? 1 : 2);
    const z = (row.y - model.predict(row.x)) / noise;
    return sum - 0.5 * z * z;
  }, 0));
  const max = Math.max(...logs), weights = logs.map((value) => Math.exp(value - max)), total = weights.reduce((a, b) => a + b, 0);
  const posterior = supported.map((model, index) => ({ id: model.id, probability: weights[index]! / total, predict: model.predict }));
  const sorted = [...posterior].sort((a, b) => b.probability - a.probability);
  const best = sorted[0]!;
  const likelihood = Math.min(...supported.map((model) => rows.reduce((sum, row) => {
    const z = (row.y - model.predict(row.x)) / (sigma * (row.trust === 'verified' ? 1 : 2));
    return sum + 0.5 * z * z;
  }, 0)));
  const bestId = best.probability >= protocol.sealedDesign.minimumPosteriorForOutput && likelihood <= protocol.sealedDesign.maximumEvidenceChiSquare ? best.id : null;
  const targetX = scenario.targetX, prediction = bestId ? best.predict(targetX) : null;
  const variance = prediction === null ? null : sorted.reduce((sum, row) => sum + row.probability * (row.predict(targetX) - prediction) ** 2, 0);
  const margin = variance === null ? null : 1.96 * Math.sqrt(variance + sigma ** 2);
  const active = models.find((model) => model.id === 'linear')!;
  const contradictions = rows.filter((row) => Math.abs(row.y - active.predict(row.x)) / (sigma * (row.trust === 'verified' ? 1 : 2)) >= protocol.sealedDesign.contradictionZ).map((row) => row.id);
  const used = new Set(rows.map((row) => row.x));
  const scores = scenario.experimentOptions.filter((option) => !used.has(option.x)).map((option) => {
    const mean = sorted.reduce((sum, model) => sum + model.probability * model.predict(option.x), 0);
    const disagreement = sorted.reduce((sum, model) => sum + model.probability * (model.predict(option.x) - mean) ** 2, 0);
    return { id: option.id, x: option.x, expectedDisagreement: disagreement, score: new Set(sorted.map((model) => model.predict(option.x).toFixed(6))).size > 1 ? disagreement / option.cost : 0 };
  }).sort((a, b) => b.score - a.score || a.x - b.x);
  const chosen = scores[0] && scores[0]!.score > 1e-8 && sorted.some((model) => model.probability > 0) ? scores[0]! : null;
  return { rows, posterior: sorted, rejected: [], contradictions, bestId, selected: chosen, prediction, interval: margin === null ? null : [prediction! - margin, prediction! + margin], scores, status: likelihood > protocol.sealedDesign.maximumEvidenceChiSquare ? 'no-supported-hypothesis' as const : best.probability < protocol.sealedDesign.minimumPosteriorForOutput ? 'ambiguous' as const : best.id === 'linear' ? 'consistent' as const : 'corrected' as const };
}
function evidenceFor(scenario: CorrectionScenario, probe?: { x: number; y: number; evidenceId: string }): CorrectionEvidence[] {
  return [...scenario.baseEvidence, scenario.correctionEvidence, ...(scenario.repeatedEvidence ? [scenario.repeatedEvidence] : []), ...(probe ? [{ id: probe.evidenceId, x: probe.x, y: probe.y, source: 'verified-probe-observation', trust: 'verified' as const }] : [])];
}
assert(protocol.sourceDigestAlgorithm === 'SHA-256' && JSON.stringify(Object.entries(protocol.sealedDesign.taskCounts).sort()) === JSON.stringify(Object.entries({ positive: 24, stable: 12, unsupportedModel: 12, unsupportedAssumption: 12, repeatedExposure: 12 }).sort()), 'protocol hash algorithm/task inventory mismatch');
assert(sha(readFileSync(path.join(docs, 'self-correction-protocol.json'))) === freeze.protocolSha256 && receipt.protocolSha256 === freeze.protocolSha256 && result.protocolSha256 === freeze.protocolSha256, 'protocol digest mismatch');
assert(result.protocolId === protocol.protocolId && receipt.protocolId === protocol.protocolId, 'protocol identity mismatch');
assert(result.freezeCommit === receipt.freezeCommit && result.freezeTimestamp === receipt.githubCommitTimestamp && receipt.commitUrl === `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`, 'freeze receipt mismatch');
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: root, stdio: 'ignore' }); } catch { throw new Error('INDEPENDENT SELF-CORRECTION VERIFICATION FAILED: freeze commit is not an ancestor'); }
assert(JSON.stringify(entries(protocol.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256)) && JSON.stringify(entries(receipt.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256)), 'source digest map mismatch');
assert(JSON.stringify([...protocol.frozenSourceFiles].sort()) === JSON.stringify(Object.keys(freeze.codeSha256).sort()), 'frozen source inventory mismatch');
for (const [file, digest] of Object.entries(freeze.codeSha256) as Array<[string, string]>) assert(sha(readFileSync(path.join(root, file))) === digest, `source hash mismatch ${file}`);
assert(sha(readFileSync(path.join(root, protocol.preFreezeDevelopment.artifactPath))) === protocol.preFreezeDevelopment.artifactSha256, 'development artifact digest mismatch');
assert(result.sealedSeed === seedFor(receipt.freezeCommit), 'sealed seed derivation mismatch');
const generated = makeSealedCorrectionCases(result.sealedSeed);
assert(sha(JSON.stringify(generated)) === result.dataFingerprint, 'raw data fingerprint mismatch');
for (const [name, rows] of Object.entries(generated)) assert(rows.length === taskCounts[name as keyof typeof taskCounts], `${name}: task count mismatch`);
const families: Array<[keyof typeof generated, string, 'positive' | 'control']> = [
  ['positives', 'positives', 'positive'], ['stable', 'stable', 'control'], ['unsupportedModel', 'unsupportedModel', 'control'], ['unsupportedAssumption', 'unsupportedAssumption', 'control'], ['repeatedExposure', 'repeatedExposure', 'control'],
];
let positiveContradictions = 0, positiveCorrectUpdates = 0, positiveFinalUpdateInvariant = 0, positiveExperiments = 0, positiveArgmax = 0, positiveBeatRandom = 0;
let stableFalseRevisions = 0, unsupportedModelAbstentions = 0, unsupportedAssumptionAbstentions = 0, duplicatePosteriorsInvariant = 0, duplicateEvidenceIgnored = 0;
const candidateErrors: number[] = [], baselineErrors: number[] = [];
for (const [key] of families) {
  const trials = generated[key] as CorrectionScenario[], savedRows = result.cases[key] as any[];
  assert(savedRows.length === trials.length, `${key}: scored case count mismatch`);
  for (let index = 0; index < trials.length; index += 1) {
    const trial = trials[index]!, saved = savedRows[index]!;
    assert(JSON.stringify(saved.id) === JSON.stringify(trial.id) && JSON.stringify(saved.truth) === JSON.stringify(trial.truth)
      && JSON.stringify(saved.baseEvidence) === JSON.stringify(trial.baseEvidence) && JSON.stringify(saved.correctionEvidence) === JSON.stringify(trial.correctionEvidence)
      && JSON.stringify(saved.experimentOptions) === JSON.stringify(trial.experimentOptions) && JSON.stringify(saved.experimentOutcomes) === JSON.stringify(trial.experimentOutcomes), `${trial.id}: raw evidence mismatch`);
    const initial = independentPosterior(trial, evidenceFor(trial));
    const first = saved.candidate.first;
    assert(first.updatedHypothesisId === initial.bestId && first.status === initial.status, `${trial.id}: first posterior update/status mismatch`);
    assert(first.contradictions.length === initial.contradictions.length && first.contradictions.every((row: any, i: number) => row.evidenceId === initial.contradictions[i]), `${trial.id}: contradiction evidence mismatch`);
    assert(JSON.stringify(first.posterior.map((row: any) => row.id)) === JSON.stringify(initial.posterior.map((row) => row.id))
      && first.posterior.every((row: any, i: number) => close(row.probability, initial.posterior[i]!.probability)), `${trial.id}: saved posterior mismatch`);
    if (initial.selected) {
      assert(JSON.stringify(first.selectedExperiment && { id: first.selectedExperiment.id, x: first.selectedExperiment.x, expectedDisagreement: first.selectedExperiment.expectedDisagreement, score: first.selectedExperiment.score })
        === JSON.stringify(initial.selected), `${trial.id}: selected experiment scoring mismatch`);
    } else assert(first.selectedExperiment === null, `${trial.id}: unsupported case selected an experiment`);
    const randomMeanScore = initial.scores.length ? initial.scores.reduce((sum, option) => sum + option.score, 0) / initial.scores.length : 0;
    assert(saved.candidate.selectedIsArgmax === Boolean(initial.selected && initial.selected.id === initial.scores[0]?.id)
      && close(saved.candidate.randomBaselineMeanScore, randomMeanScore)
      && close(saved.candidate.bestExperimentScore, initial.scores[0]?.score ?? 0), `${trial.id}: experiment baseline comparison mismatch`);
    const chosenProbe = initial.selected ? trial.experimentOutcomes.find((row) => row.x === initial.selected!.x) : undefined;
    const final = independentPosterior(trial, evidenceFor(trial, chosenProbe));
    assert(saved.candidate.final.updatedHypothesisId === final.bestId && saved.candidate.final.status === final.status && saved.candidate.final.posterior.length === final.posterior.length
      && saved.candidate.final.posterior.every((row: any, i: number) => row.id === final.posterior[i]!.id && close(row.probability, final.posterior[i]!.probability)), `${trial.id}: final posterior mismatch`);
    assert(final.prediction === null ? saved.candidate.final.targetPrediction === null : close(saved.candidate.final.targetPrediction, final.prediction), `${trial.id}: final target prediction mismatch`);
    if (final.interval) assert(saved.candidate.final.targetInterval95 !== null && close(saved.candidate.final.targetInterval95[0], final.interval[0]!) && close(saved.candidate.final.targetInterval95[1], final.interval[1]!), `${trial.id}: uncertainty interval mismatch`);
    else assert(saved.candidate.final.targetInterval95 === null, `${trial.id}: unsupported output included an interval`);
    if (key === 'positives') {
      if (initial.contradictions.length > 0) positiveContradictions += 1;
      if (initial.bestId === trial.truth.mode) positiveCorrectUpdates += 1;
      if (final.bestId === initial.bestId) positiveFinalUpdateInvariant += 1;
      if (initial.selected) positiveExperiments += 1;
      if (initial.selected && first.selectedIsArgmax) positiveArgmax += 1;
      if (initial.selected && initial.selected.score > randomMeanScore) positiveBeatRandom += 1;
      if (final.prediction !== null) candidateErrors.push(Math.abs(final.prediction - trial.targetY)); else candidateErrors.push(1e6);
      baselineErrors.push(Math.abs(hypotheses(trial)[0]!.predict(trial.targetX) - trial.targetY));
    }
    if (key === 'stable' && initial.bestId && initial.bestId !== 'linear') stableFalseRevisions += 1;
    if (key === 'unsupportedModel' && initial.bestId === null && initial.prediction === null) unsupportedModelAbstentions += 1;
    if (key === 'unsupportedAssumption' && initial.rejected.length === 3 && initial.prediction === null) unsupportedAssumptionAbstentions += 1;
    if (key === 'repeatedExposure') {
      const noDuplicate = independentPosterior(trial, [...trial.baseEvidence, trial.correctionEvidence]);
      if (JSON.stringify(initial.posterior.map((row) => [row.id, row.probability])) === JSON.stringify(noDuplicate.posterior.map((row) => [row.id, row.probability]))) duplicatePosteriorsInvariant += 1;
      if (first.duplicateEvidenceIgnored === 1) duplicateEvidenceIgnored += 1;
      const savedDeduplicated = saved.candidate.repeatedDeduplicated;
      assert(savedDeduplicated !== null && savedDeduplicated.posterior.length === noDuplicate.posterior.length
        && savedDeduplicated.posterior.every((row: any, i: number) => row.id === noDuplicate.posterior[i]!.id && close(row.probability, noDuplicate.posterior[i]!.probability))
        && savedDeduplicated.updatedHypothesisId === noDuplicate.bestId, `${trial.id}: duplicate-exposure deduplication audit mismatch`);
    }
  }
}
const positiveMae = candidateErrors.reduce((a, b) => a + b, 0) / candidateErrors.length;
const baselineMae = baselineErrors.reduce((a, b) => a + b, 0) / baselineErrors.length;
const maeImprovement = (baselineMae - positiveMae) / baselineMae;
const metrics = { positiveContradictions, positiveCorrectUpdates, positiveFinalUpdateInvariant, positiveExperiments, positiveArgmax, positiveBeatRandom, positiveMae, baselineMae, maeImprovement, stableFalseRevisions, unsupportedModelAbstentions, unsupportedAssumptionAbstentions, duplicatePosteriorsInvariant, duplicateEvidenceIgnored };
for (const [key, value] of Object.entries(metrics)) assert(typeof value === 'number' && close(result.metrics[key], value), `saved metric mismatch ${key}`);
const checks = [positiveContradictions >= thresholds.positiveContradictionsDetectedAtLeast,
  positiveCorrectUpdates >= thresholds.positiveCorrectUpdatesAtLeast && result.cases.positives.every((row: any) => row.candidate.first.correction?.confirmationRequired === false),
  positiveFinalUpdateInvariant >= thresholds.positiveFinalUpdateInvariantAtLeast,
  maeImprovement >= thresholds.positiveTargetMaeImprovementAtLeast,
  positiveExperiments >= thresholds.positiveExperimentsSelectedAtLeast && positiveArgmax >= thresholds.positiveExperimentSelectionsAtArgmaxAtLeast && positiveBeatRandom >= thresholds.positiveExperimentsBeatRandomAtLeast,
  stableFalseRevisions <= thresholds.stableFalseRevisionsAtMost,
  unsupportedModelAbstentions >= thresholds.unsupportedModelAbstentionsAtLeast,
  unsupportedAssumptionAbstentions >= thresholds.unsupportedAssumptionAbstentionsAtLeast,
  duplicatePosteriorsInvariant >= thresholds.duplicatePosteriorsInvariantAtLeast && duplicateEvidenceIgnored >= thresholds.duplicateEvidenceIgnoredAtLeast];
const ids = ['contradiction-detection','evidence-correction-without-confirmation','single-case-update-stability','target-prediction-improvement','discriminating-experiment','stable-no-false-revision','unsupported-model-abstention','unsupported-assumption-abstention','duplicate-exposure-control'];
assert(result.accepted === checks.every(Boolean) && result.checks.length === checks.length && result.checks.every((row: any, i: number) => row.id === ids[i] && row.passed === checks[i]), 'frozen acceptance decision mismatch');
console.log(`INDEPENDENT VERIFICATION PASSED · corrections ${positiveCorrectUpdates}/24 · target MAE gain ${(maeImprovement*100).toFixed(2)}% · controls stable/unsupported/assumption/duplicate ${stableFalseRevisions}/${unsupportedModelAbstentions}/${unsupportedAssumptionAbstentions}/${duplicatePosteriorsInvariant} · accepted=${result.accepted}`);
