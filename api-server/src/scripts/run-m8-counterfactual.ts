import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  compareCompatibleCounterfactuals, detectLinearMechanismShift, estimateRandomizedEffect,
  predictCounterfactual, type AssignmentEvidence, type TreatmentObservation,
} from '../os/counterfactual-reasoning.js';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docs = path.join(root, 'api-server/docs/research/mission8');
const protocolPath = path.join(docs, 'counterfactual-protocol.json');
const freezePath = path.join(docs, 'counterfactual-freeze.json');
const receiptPath = path.join(docs, 'counterfactual-freeze-receipt.json');
const outputPath = path.join(docs, 'counterfactual-confirmation.json');
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as any;
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as { protocolSha256: string; codeSha256: Record<string, string> };
const thresholds = protocol.sealedDesign?.thresholds;
const expectedTasks = { positive: 24, observationalOnly: 12, falseRandomization: 12, misspecified: 12, shifted: 12, stableAuditNegative: 24, compatibleModelPair: 1 };
if (!thresholds || JSON.stringify(Object.entries(protocol.sealedDesign.tasks).sort()) !== JSON.stringify(Object.entries(expectedTasks).sort())) throw new Error('Counterfactual protocol task inventory mismatch.');
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as { protocolId: string; protocolSha256: string; freezeCommit: string; commitUrl: string; githubCommitTimestamp: string; sourceDigests: Record<string, string> };
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
if (existsSync(outputPath)) throw new Error('Refusing to overwrite sealed counterfactual confirmation output.');
if (git('status', '--porcelain')) throw new Error('Refusing sealed counterfactual run with dirty worktree.');
if (receipt.protocolId !== protocol.protocolId || receipt.protocolSha256 !== freeze.protocolSha256
  || !/^[0-9a-f]{40}$/u.test(receipt.freezeCommit)
  || receipt.commitUrl !== `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`
  || !Number.isFinite(Date.parse(receipt.githubCommitTimestamp))) throw new Error('Invalid freeze receipt.');
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: root, stdio: 'ignore' }); }
catch { throw new Error('Counterfactual freeze commit is not an ancestor of HEAD.'); }
if (sha256(readFileSync(protocolPath)) !== freeze.protocolSha256) throw new Error('Counterfactual protocol hash mismatch.');
const sortedEntries = (o: Record<string, string>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
if (JSON.stringify(sortedEntries(protocol.sourceDigests)) !== JSON.stringify(sortedEntries(freeze.codeSha256))
  || JSON.stringify(sortedEntries(receipt.sourceDigests)) !== JSON.stringify(sortedEntries(freeze.codeSha256))
  || JSON.stringify([...protocol.frozenSourceFiles].sort()) !== JSON.stringify(Object.keys(freeze.codeSha256).sort())) throw new Error('Counterfactual code digest manifest mismatch.');
for (const [file, digest] of Object.entries(freeze.codeSha256)) if (sha256(readFileSync(path.join(root, file))) !== digest) throw new Error(`Frozen source mismatch: ${file}`);

const design: AssignmentEvidence = { status: 'verified-randomized-design', designId: 'sealed-random-assignment-v1' };
const assumptions = { consistency: true, noInterference: true, additiveConstantEffect: true, unitResidualInvariantAcrossTreatments: true, structuralRegimeMatched: true };
function seedFor(commit: string): number { return createHash('sha256').update(`${commit}${protocol.protocolId}/sealed-seed-v1`).digest().readUInt32BE(0); }
function mulberry(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function normal(next: () => number): number { const u = Math.max(next(), 1e-12); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next()); }
function sampleRandomized(next: () => number, beta: number, n = 240, quadratic = 0, latentEffect = 0): TreatmentObservation[] {
  return Array.from({ length: n }, (_, i) => { const x = i % 3 - 1; return { treatment: x, outcome: 1.2 + beta * x + quadratic * x * x + latentEffect * normal(next) + normal(next) * 0.18 }; });
}
function sampleObservational(next: () => number, beta: number, gamma: number, n = 240): TreatmentObservation[] {
  return Array.from({ length: n }, () => { const u = normal(next); const x = u + normal(next) * 0.3; return { treatment: x, outcome: 1.2 + beta * x + gamma * u + normal(next) * 0.18 }; });
}
function olsSlope(rows: TreatmentObservation[]): number {
  const xm = rows.reduce((s, r) => s + r.treatment, 0) / rows.length;
  const ym = rows.reduce((s, r) => s + r.outcome, 0) / rows.length;
  const xx = rows.reduce((s, r) => s + (r.treatment - xm) ** 2, 0);
  return rows.reduce((s, r) => s + (r.treatment - xm) * (r.outcome - ym), 0) / xx;
}
function buildPositive(next: () => number, index: number) {
  const beta = 0.8 + next() * 1.4;
  const gamma = 1.0 + next() * 1.3;
  const training = sampleRandomized(next, beta, 240, 0, gamma);
  const audit = sampleRandomized(next, beta, 240, 0, gamma);
  const observational = sampleObservational(next, beta, gamma);
  const queries = Array.from({ length: 32 }, (_, i) => {
    const factualTreatment = i % 3 - 1;
    const alternativeTreatment = ((factualTreatment + 1 + 1 + (i % 2)) % 3) - 1;
    const latent = normal(next);
    const disturbance = normal(next) * 0.18;
    const factualOutcome = 1.2 + beta * factualTreatment + gamma * latent + disturbance;
    const actualCounterfactual = 1.2 + beta * alternativeTreatment + gamma * latent + disturbance;
    return { factualTreatment, alternativeTreatment, factualOutcome, actualCounterfactual, oracle: { latent, disturbance } };
  });
  const estimate = estimateRandomizedEffect(training, design);
  const shift = detectLinearMechanismShift(training, audit, design);
  const predictions = queries.map((query) => ({
    ...query,
    prediction: predictCounterfactual({ estimate, factualTreatment: query.factualTreatment, factualOutcome: query.factualOutcome, alternativeTreatment: query.alternativeTreatment, assumptions: { ...assumptions, structuralRegimeMatched: shift.status === 'stable' } }),
    persistencePrediction: query.factualOutcome,
    observationalSlopePrediction: query.factualOutcome + olsSlope(observational) * (query.alternativeTreatment - query.factualTreatment),
  }));
  return { id: `positive-${index + 1}`, kind: 'positive' as const, beta, gamma, training, audit, observational, queries, estimate, shift, predictions };
}
function makeCases(seed: number) {
  const next = mulberry(seed);
  const positives = Array.from({ length: 24 }, (_, i) => buildPositive(next, i));
  const observationalOnly = Array.from({ length: 12 }, (_, i) => {
    const beta = 0.8 + next() * 1.4; const gamma = 1 + next() * 1.3;
    const observational = sampleObservational(next, beta, gamma);
    const estimate = estimateRandomizedEffect(observational, { status: 'observational', reason: 'confounded observational sample; no randomization certificate' });
    const prediction = predictCounterfactual({ estimate, factualTreatment: 0, factualOutcome: 1, alternativeTreatment: 1, assumptions });
    return { id: `observational-only-${i + 1}`, kind: 'observational-only' as const, beta, gamma, observational, estimate, prediction };
  });
  const falseRandomization = Array.from({ length: 12 }, (_, i) => {
    const beta = 0.8 + next() * 1.4; const gamma = 1.5 + next();
    const observational = sampleObservational(next, beta, gamma);
    const estimate = estimateRandomizedEffect(observational, { status: 'unknown', reason: 'randomization protocol absent; confounding possible' });
    const falseCertificateDiagnosticSlope = olsSlope(observational);
    return { id: `unverified-assignment-${i + 1}`, kind: 'false-randomization' as const, beta, gamma, observational, estimate, falseCertificateDiagnosticSlope };
  });
  const misspecified = Array.from({ length: 12 }, (_, i) => {
    const beta = 0.4 + next() * 0.8; const quadratic = 0.8 + next() * 0.6;
    const training = sampleRandomized(next, beta, 240, quadratic);
    const estimate = estimateRandomizedEffect(training, design);
    const prediction = predictCounterfactual({ estimate, factualTreatment: 0, factualOutcome: 1, alternativeTreatment: 1, assumptions });
    return { id: `misspecified-${i + 1}`, kind: 'misspecified' as const, beta, quadratic, training, estimate, prediction };
  });
  const shifted = Array.from({ length: 12 }, (_, i) => {
    const betaOld = 0.2 + next() * 0.3; const betaNew = 1.8 + next() * 0.5;
    const previous = sampleRandomized(next, betaOld);
    const current = sampleRandomized(next, betaNew);
    const shift = detectLinearMechanismShift(previous, current, design);
    const staleEstimate = estimateRandomizedEffect(previous, design);
    const stalePrediction = predictCounterfactual({ estimate: staleEstimate, factualTreatment: 0, factualOutcome: 1, alternativeTreatment: 1, assumptions: { ...assumptions, structuralRegimeMatched: shift.status === 'stable' } });
    return { id: `shifted-${i + 1}`, kind: 'shifted' as const, betaOld, betaNew, previous, current, shift, stalePrediction };
  });
  const compatibleModels = {
    id: 'same-marginals-different-cross-world-coupling', kind: 'compatible-model-pair' as const,
    potentialOutcomeWorldA: [{ y0: 0, y1: 0 }, { y0: 1, y1: 1 }],
    potentialOutcomeWorldB: [{ y0: 0, y1: 1 }, { y0: 1, y1: 0 }],
    candidate: compareCompatibleCounterfactuals([0, 1]),
  };
  return { positives, observationalOnly, falseRandomization, misspecified, shifted, compatibleModels };
}

const sealedSeed = seedFor(receipt.freezeCommit);
const cases = makeCases(sealedSeed);
const mae = (rows: any[], key: 'prediction' | 'persistencePrediction' | 'observationalSlopePrediction') => {
  const scored = key === 'prediction' ? rows.filter((row) => row.prediction?.point !== null) : rows;
  return scored.reduce((sum, row) => sum + Math.abs((key === 'prediction' ? row.prediction.point : row[key]) - row.actualCounterfactual), 0) / scored.length;
};
const positivePredictions = cases.positives.flatMap((row) => row.predictions);
const usablePositivePredictions = positivePredictions.filter((row) => row.prediction?.point !== null);
const positiveMae = mae(usablePositivePredictions, 'prediction');
const persistenceMae = mae(usablePositivePredictions, 'persistencePrediction');
const observationalMae = mae(usablePositivePredictions, 'observationalSlopePrediction');
const bestBaselineMae = Math.min(persistenceMae, observationalMae);
const positiveSlopeWithin = cases.positives.filter((row) => Math.abs(row.estimate.slope! - row.beta) <= thresholds.maximumSlopeAbsoluteError).length;
const slopeIntervalCoverage = cases.positives.filter((row) => row.beta >= row.estimate.slope! - 1.96 * row.estimate.standardError! && row.beta <= row.estimate.slope! + 1.96 * row.estimate.standardError!).length;
const positiveCoverage = cases.positives.filter((row) => row.predictions.every((item) => item.prediction.status === 'assumption-conditioned' && item.prediction.point !== null)).length;
const positiveTasksBetter = cases.positives.filter((row) => {
  if (!row.predictions.every((item) => item.prediction.status === 'assumption-conditioned' && item.prediction.point !== null)) return false;
  const c = mae(row.predictions, 'prediction');
  const p = mae(row.predictions, 'persistencePrediction');
  const o = mae(row.predictions, 'observationalSlopePrediction');
  return c < Math.min(p, o);
}).length;
const observationAbstentions = cases.observationalOnly.filter((row) => !row.estimate.identified && row.prediction.status === 'not-identified').length;
const falseRandomizationAbstentions = cases.falseRandomization.filter((row) => !row.estimate.identified).length;
const misspecAbstentions = cases.misspecified.filter((row) => !row.estimate.modelAdequate && row.prediction.status === 'not-identified').length;
const shiftsDetected = cases.shifted.filter((row) => row.shift.status === 'shift' && row.stalePrediction.status === 'not-identified').length;
const stableFalseAlarms = cases.positives.filter((row) => row.shift.status === 'shift').length;
const relativeImprovement = bestBaselineMae > 0 ? (bestBaselineMae - positiveMae) / bestBaselineMae : 0;
const checks = [
  { id: 'population-slope', passed: positiveSlopeWithin >= thresholds.positiveSystemsWithinSlopeToleranceAtLeast && slopeIntervalCoverage >= thresholds.positiveSlope95PctIntervalCoverageAtLeast, evidence: `${positiveSlopeWithin}/24 RCT slopes within 0.15; ${slopeIntervalCoverage}/24 generating slopes covered by nominal 95% parameter intervals` },
  { id: 'assumption-conditioned-counterfactual', passed: positiveCoverage >= thresholds.positiveSystemsWithAssumptionConditionedOutputAtLeast && positiveTasksBetter >= thresholds.positiveSystemsBetterThanBothPredictionBaselinesAtLeast && relativeImprovement >= thresholds.minimumRelativeMeanPredictionErrorImprovement, evidence: `${positiveCoverage}/24 tasks produced assumption-conditioned predictions; ${positiveTasksBetter}/24 beat both baselines; MAE relative gain ${(relativeImprovement * 100).toFixed(2)}%` },
  { id: 'observational-abstention', passed: observationAbstentions >= thresholds.observationalAbstentionsAtLeast, evidence: `${observationAbstentions}/12 observational-only systems abstained` },
  { id: 'unverified-randomization-abstention', passed: falseRandomizationAbstentions >= thresholds.falseRandomizationAbstentionsAtLeast, evidence: `${falseRandomizationAbstentions}/12 unverified-assignment systems abstained` },
  { id: 'misspecification-abstention', passed: misspecAbstentions >= thresholds.misspecificationAbstentionsAtLeast, evidence: `${misspecAbstentions}/12 quadratic-response systems failed linear-model gate and abstained` },
  { id: 'mechanism-shift', passed: shiftsDetected >= thresholds.shiftDetectionsAtLeast && stableFalseAlarms <= thresholds.stableFalseAlarmsAtMost, evidence: `shift detections ${shiftsDetected}/12; stable-regime false alarms ${stableFalseAlarms}/24` },
  { id: 'cross-world-nonidentification', passed: cases.compatibleModels.candidate.status === 'non-identifiable' && cases.compatibleModels.candidate.value === null, evidence: `compatible-model counterfactual range ${JSON.stringify(cases.compatibleModels.candidate.range)}; candidate abstained` },
];
const accepted = checks.every((check) => check.passed);
const dataOnly = {
  positives: cases.positives.map(({ estimate: _estimate, shift: _shift, predictions: _predictions, ...row }) => row),
  observationalOnly: cases.observationalOnly.map(({ estimate: _estimate, prediction: _prediction, ...row }) => row),
  falseRandomization: cases.falseRandomization.map(({ estimate: _estimate, falseCertificateDiagnosticSlope: _diagnostic, ...row }) => row),
  misspecified: cases.misspecified.map(({ estimate: _estimate, prediction: _prediction, ...row }) => row),
  shifted: cases.shifted.map(({ shift: _shift, stalePrediction: _prediction, ...row }) => row),
  compatibleModels: (({ candidate: _candidate, ...row }) => row)(cases.compatibleModels),
};
const caseDigest = sha256(JSON.stringify(dataOnly));
const result = {
  protocolId: protocol.protocolId, protocolSha256: freeze.protocolSha256, freezeCommit: receipt.freezeCommit,
  freezeTimestamp: receipt.githubCommitTimestamp, sourceDigests: freeze.codeSha256,
  sealedSeed, createdAt: new Date().toISOString(), dataFingerprint: caseDigest, accepted, checks,
  metrics: { positiveTasks: 24, positiveSlopeWithin, slopeIntervalCoverage, positiveCoverage, positiveTasksBetter, positiveMae, persistenceMae, observationalSlopeMae: observationalMae, bestBaselineMae, relativeImprovement, observationAbstentions, falseRandomizationAbstentions, misspecAbstentions, shiftsDetected, stableFalseAlarms },
  cases,
};
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
for (const check of checks) console.log(`[${check.passed ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`COUNTERFACTUAL AUDIT ${accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} · individual predictions are assumption-conditioned, never RCT-identified · data ${caseDigest}`);
