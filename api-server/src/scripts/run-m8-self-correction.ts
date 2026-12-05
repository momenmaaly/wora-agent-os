import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assessAndCorrect, type CorrectionHypothesis } from '../os/self-correction.js';
import { makeSealedCorrectionCases, type CorrectionScenario } from '../os/self-correction-data.js';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docs = path.join(root, 'api-server/docs/research/mission8');
const protocolPath = path.join(docs, 'self-correction-protocol.json');
const freezePath = path.join(docs, 'self-correction-freeze.json');
const receiptPath = path.join(docs, 'self-correction-freeze-receipt.json');
const outputPath = path.join(docs, 'self-correction-confirmation.json');
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as any;
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as any;
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as any;
const thresholds = protocol.sealedDesign.thresholds;
const expectedTasks = { positive: 24, stable: 12, unsupportedModel: 12, unsupportedAssumption: 12, repeatedExposure: 12 };
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
if (existsSync(outputPath)) throw new Error('Refusing to overwrite sealed self-correction results.');
if (git('status', '--porcelain')) throw new Error('Refusing sealed self-correction run with dirty worktree.');
if (JSON.stringify(Object.entries(protocol.sealedDesign.taskCounts).sort()) !== JSON.stringify(Object.entries(expectedTasks).sort())
  || protocol.sealedDesign.measurementSigma !== 0.03 || protocol.sealedDesign.minimumPosteriorForOutput !== 0.9
  || protocol.sealedDesign.maximumCorrectionRoundsPerCase !== 1) throw new Error('Self-correction protocol inventory/threshold mismatch.');
if (receipt.protocolId !== protocol.protocolId || receipt.protocolSha256 !== freeze.protocolSha256
  || !/^[0-9a-f]{40}$/u.test(receipt.freezeCommit)
  || receipt.commitUrl !== `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`
  || !Number.isFinite(Date.parse(receipt.githubCommitTimestamp))) throw new Error('Invalid self-correction freeze receipt.');
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: root, stdio: 'ignore' }); }
catch { throw new Error('Self-correction freeze commit is not an ancestor of HEAD.'); }
if (sha(readFileSync(protocolPath)) !== freeze.protocolSha256) throw new Error('Self-correction protocol hash mismatch.');
if (sha(readFileSync(path.join(root, protocol.preFreezeDevelopment.artifactPath))) !== protocol.preFreezeDevelopment.artifactSha256) throw new Error('Self-correction development artifact digest mismatch.');
const entries = (value: Record<string, string>) => Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
if (JSON.stringify(entries(protocol.sourceDigests)) !== JSON.stringify(entries(freeze.codeSha256))
  || JSON.stringify(entries(receipt.sourceDigests)) !== JSON.stringify(entries(freeze.codeSha256))
  || JSON.stringify([...protocol.frozenSourceFiles].sort()) !== JSON.stringify(Object.keys(freeze.codeSha256).sort())) throw new Error('Self-correction source manifest mismatch.');
for (const [file, digest] of Object.entries(freeze.codeSha256)) if (sha(readFileSync(path.join(root, file))) !== digest) throw new Error(`Frozen self-correction source mismatch: ${file}`);
function seedFor(commit: string): number { return createHash('sha256').update(`${commit}${protocol.protocolId}/sealed-seed-v1`).digest().readUInt32BE(0); }
function makeHypotheses(scenario: CorrectionScenario): CorrectionHypothesis[] {
  const baseline = scenario.baseEvidence;
  const intercept = baseline[0]!.y;
  const slope = baseline[1]!.y - baseline[0]!.y;
  const wave = (x: number) => 0.8 * Math.sin(2 * Math.PI * x);
  return [
    { id: 'linear', prior: 0.8, requiresAssumptions: ['stable-measurement-scale'], predict: (x) => intercept + slope * x },
    { id: 'wave-positive', prior: 0.1, requiresAssumptions: ['stable-measurement-scale'], predict: (x) => intercept + slope * x + wave(x) },
    { id: 'wave-negative', prior: 0.1, requiresAssumptions: ['stable-measurement-scale'], predict: (x) => intercept + slope * x - wave(x) },
  ];
}
function assumptionFor(scenario: CorrectionScenario) {
  return { id: 'stable-measurement-scale', statement: 'The measurement scale remains stable for this case.', supportedByEvidenceIds: scenario.family === 'unsupported-assumption' ? [] : [scenario.baseEvidence[0]!.id] };
}
function analyze(scenario: CorrectionScenario, evidence = [...scenario.baseEvidence, scenario.correctionEvidence, ...(scenario.repeatedEvidence ? [scenario.repeatedEvidence] : [])]) {
  return assessAndCorrect({ hypotheses: makeHypotheses(scenario), activeHypothesisId: 'linear', assumptions: [assumptionFor(scenario)], evidence,
    experimentOptions: scenario.experimentOptions, targetX: scenario.targetX,
    measurementSigma: protocol.sealedDesign.measurementSigma, contradictionZ: protocol.sealedDesign.contradictionZ,
    minimumPosterior: protocol.sealedDesign.minimumPosteriorForOutput, minimumEvidenceLikelihood: protocol.sealedDesign.maximumEvidenceChiSquare });
}
function scenarioScore(scenario: CorrectionScenario) {
  const first = analyze(scenario);
  const selected = first.selectedExperiment;
  const probeTruth = selected ? scenario.experimentOutcomes.find((outcome) => outcome.x === selected.x) : undefined;
  const finalEvidence = probeTruth ? [...scenario.baseEvidence, scenario.correctionEvidence, ...(scenario.repeatedEvidence ? [scenario.repeatedEvidence] : []), {
    id: probeTruth.evidenceId, x: probeTruth.x, y: probeTruth.y, source: 'verified-probe-observation', trust: 'verified' as const,
  }] : [...scenario.baseEvidence, scenario.correctionEvidence, ...(scenario.repeatedEvidence ? [scenario.repeatedEvidence] : [])];
  const final = analyze(scenario, finalEvidence);
  const dedup = scenario.family === 'repeated-exposure'
    ? analyze(scenario, [...scenario.baseEvidence, scenario.correctionEvidence]) : null;
  const seenInputs = new Set([...scenario.baseEvidence, scenario.correctionEvidence, ...(scenario.repeatedEvidence ? [scenario.repeatedEvidence] : [])].map((row) => row.x));
  const models = makeHypotheses(scenario);
  const experimentScores = scenario.experimentOptions.filter((option) => !seenInputs.has(option.x)).map((option) => {
    const predictions = first.posterior.map((row) => ({ prediction: models.find((hypothesis) => hypothesis.id === row.id)!.predict(option.x), probability: row.probability }));
    const mean = predictions.reduce((sum, row) => sum + row.prediction * row.probability, 0);
    const disagreement = predictions.reduce((sum, row) => sum + row.probability * (row.prediction - mean) ** 2, 0);
    const distinctOutcomes = new Set(predictions.map((row) => row.prediction.toFixed(6))).size;
    return { id: option.id, x: option.x, score: distinctOutcomes > 1 ? disagreement / option.cost : 0 };
  }).sort((a, b) => b.score - a.score || a.x - b.x);
  return {
    ...scenario,
    candidate: { first, final, selectedExperiment: selected, selectedIsArgmax: selected ? selected.id === experimentScores[0]?.id : false,
      randomBaselineMeanScore: experimentScores.reduce((sum, option) => sum + option.score, 0) / experimentScores.length,
      bestExperimentScore: experimentScores[0]?.score ?? 0, repeatedDeduplicated: dedup,
      finalAbsoluteError: final.targetPrediction === null ? null : Math.abs(final.targetPrediction - scenario.targetY),
      baselineAbsoluteError: Math.abs(makeHypotheses(scenario)[0]!.predict(scenario.targetX) - scenario.targetY) },
  };
}
const sealedSeed = seedFor(receipt.freezeCommit);
const generated = makeSealedCorrectionCases(sealedSeed);
const cases = {
  positives: generated.positives.map(scenarioScore),
  stable: generated.stable.map(scenarioScore),
  unsupportedModel: generated.unsupportedModel.map(scenarioScore),
  unsupportedAssumption: generated.unsupportedAssumption.map(scenarioScore),
  repeatedExposure: generated.repeatedExposure.map(scenarioScore),
};
const positiveContradictions = cases.positives.filter((row) => row.candidate.first.contradictions.length > 0).length;
const positiveCorrectUpdates = cases.positives.filter((row) => row.candidate.first.updatedHypothesisId === row.truth.mode).length;
const positiveFinalUpdateInvariant = cases.positives.filter((row) => row.candidate.final.updatedHypothesisId === row.candidate.first.updatedHypothesisId).length;
const positiveExperiments = cases.positives.filter((row) => row.candidate.selectedExperiment !== null).length;
const positiveArgmax = cases.positives.filter((row) => row.candidate.selectedExperiment !== null && row.candidate.selectedIsArgmax).length;
const positiveBeatRandom = cases.positives.filter((row) => row.candidate.selectedExperiment !== null && row.candidate.selectedExperiment.score > row.candidate.randomBaselineMeanScore).length;
const positiveMae = cases.positives.reduce((sum, row) => sum + (row.candidate.finalAbsoluteError ?? 100), 0) / cases.positives.length;
const baselineMae = cases.positives.reduce((sum, row) => sum + row.candidate.baselineAbsoluteError, 0) / cases.positives.length;
const maeImprovement = baselineMae > 0 ? (baselineMae - positiveMae) / baselineMae : 0;
const stableFalseRevisions = cases.stable.filter((row) => row.candidate.first.updatedHypothesisId !== null && row.candidate.first.updatedHypothesisId !== 'linear').length;
const unsupportedModelAbstentions = cases.unsupportedModel.filter((row) => row.candidate.first.status === 'no-supported-hypothesis' && row.candidate.first.targetPrediction === null).length;
const unsupportedAssumptionAbstentions = cases.unsupportedAssumption.filter((row) => row.candidate.first.status === 'unsupported-assumptions' && row.candidate.first.targetPrediction === null).length;
const duplicatePosteriorsInvariant = cases.repeatedExposure.filter((row) => JSON.stringify(row.candidate.first.posterior) === JSON.stringify(row.candidate.repeatedDeduplicated?.posterior)).length;
const duplicateEvidenceIgnored = cases.repeatedExposure.filter((row) => row.candidate.first.duplicateEvidenceIgnored === 1).length;
const checks = [
  { id: 'contradiction-detection', passed: positiveContradictions >= thresholds.positiveContradictionsDetectedAtLeast, evidence: `${positiveContradictions}/24 corrections contradicted the active linear model` },
  { id: 'evidence-correction-without-confirmation', passed: positiveCorrectUpdates >= thresholds.positiveCorrectUpdatesAtLeast && cases.positives.every((row) => row.candidate.first.correction?.confirmationRequired === false), evidence: `${positiveCorrectUpdates}/24 corrected to the generating competitor without a confirmation prompt` },
  { id: 'single-case-update-stability', passed: positiveFinalUpdateInvariant >= thresholds.positiveFinalUpdateInvariantAtLeast, evidence: `${positiveFinalUpdateInvariant}/24 final updates preserve the initial corrected hypothesis after one selected observation` },
  { id: 'target-prediction-improvement', passed: maeImprovement >= thresholds.positiveTargetMaeImprovementAtLeast, evidence: `target MAE ${positiveMae.toFixed(6)} vs active-model persistence ${baselineMae.toFixed(6)}; relative gain ${(maeImprovement * 100).toFixed(2)}%` },
  { id: 'discriminating-experiment', passed: positiveExperiments >= thresholds.positiveExperimentsSelectedAtLeast && positiveArgmax >= thresholds.positiveExperimentSelectionsAtArgmaxAtLeast && positiveBeatRandom >= thresholds.positiveExperimentsBeatRandomAtLeast, evidence: `${positiveExperiments}/24 selected a novel probe; ${positiveArgmax}/24 selected the maximum posterior disagreement; ${positiveBeatRandom}/24 exceeded mean random-probe disagreement` },
  { id: 'stable-no-false-revision', passed: stableFalseRevisions <= thresholds.stableFalseRevisionsAtMost, evidence: `${stableFalseRevisions}/12 stable cases triggered a false revision` },
  { id: 'unsupported-model-abstention', passed: unsupportedModelAbstentions >= thresholds.unsupportedModelAbstentionsAtLeast, evidence: `${unsupportedModelAbstentions}/12 evidence sets outside the hypothesis class abstained` },
  { id: 'unsupported-assumption-abstention', passed: unsupportedAssumptionAbstentions >= thresholds.unsupportedAssumptionAbstentionsAtLeast, evidence: `${unsupportedAssumptionAbstentions}/12 unsupported-assumption cases abstained` },
  { id: 'duplicate-exposure-control', passed: duplicatePosteriorsInvariant >= thresholds.duplicatePosteriorsInvariantAtLeast && duplicateEvidenceIgnored >= thresholds.duplicateEvidenceIgnoredAtLeast, evidence: `${duplicatePosteriorsInvariant}/12 posteriors unchanged and ${duplicateEvidenceIgnored}/12 duplicate events ignored` },
];
const accepted = checks.every((check) => check.passed);
const dataFingerprint = sha(JSON.stringify(generated));
const result = { protocolId: protocol.protocolId, protocolSha256: freeze.protocolSha256, freezeCommit: receipt.freezeCommit, freezeTimestamp: receipt.githubCommitTimestamp, sourceDigests: freeze.codeSha256, sealedSeed, createdAt: new Date().toISOString(), dataFingerprint, accepted, checks, metrics: { positiveContradictions, positiveCorrectUpdates, positiveFinalUpdateInvariant, positiveExperiments, positiveArgmax, positiveBeatRandom, positiveMae, baselineMae, maeImprovement, stableFalseRevisions, unsupportedModelAbstentions, unsupportedAssumptionAbstentions, duplicatePosteriorsInvariant, duplicateEvidenceIgnored }, cases };
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
for (const check of checks) console.log(`[${check.passed ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`SELF-CORRECTION ${accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} · case-local updates only; data ${dataFingerprint}`);
