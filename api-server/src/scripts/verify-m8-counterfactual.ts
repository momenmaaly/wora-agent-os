import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docs = path.join(root, 'api-server/docs/research/mission8');
const protocolPath = path.join(docs, 'counterfactual-protocol.json');
const freezePath = path.join(docs, 'counterfactual-freeze.json');
const receiptPath = path.join(docs, 'counterfactual-freeze-receipt.json');
const outputPath = path.join(docs, 'counterfactual-confirmation.json');
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as any;
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as any;
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as any;
const result = JSON.parse(readFileSync(outputPath, 'utf8')) as any;
const thresholds = protocol.sealedDesign?.thresholds;
const expectedTasks = { positive: 24, observationalOnly: 12, falseRandomization: 12, misspecified: 12, shifted: 12, stableAuditNegative: 24, compatibleModelPair: 1 };
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const close = (a: number, b: number, tolerance = 1e-8) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(`INDEPENDENT VERIFICATION FAILED: ${message}`); }
function entries(value: Record<string, string>) { return Object.entries(value).sort(([a], [b]) => a.localeCompare(b)); }
function seedFor(commit: string) { return createHash('sha256').update(`${commit}${protocol.protocolId}/sealed-seed-v1`).digest().readUInt32BE(0); }
function regression(rows: Array<{ treatment: number; outcome: number }>) {
  const n = rows.length;
  const mx = rows.reduce((s, r) => s + r.treatment, 0) / n;
  const my = rows.reduce((s, r) => s + r.outcome, 0) / n;
  const sxx = rows.reduce((s, r) => s + (r.treatment - mx) ** 2, 0);
  const slope = rows.reduce((s, r) => s + (r.treatment - mx) * (r.outcome - my), 0) / sxx;
  const intercept = my - slope * mx;
  const residuals = rows.map((r) => r.outcome - intercept - slope * r.treatment);
  const variance = residuals.reduce((s, r) => s + r * r, 0) / Math.max(1, n - 2);
  const se = Math.sqrt(variance / sxx);
  const grouped = new Map<number, number[]>();
  rows.forEach((row, i) => grouped.set(row.treatment, [...(grouped.get(row.treatment) ?? []), residuals[i]!]));
  let lackOfFitZ: number | null = null;
  if (grouped.size >= 3) {
    lackOfFitZ = 0;
    for (const group of grouped.values()) {
      const mean = group.reduce((a, b) => a + b, 0) / group.length;
      lackOfFitZ = Math.max(lackOfFitZ, Math.abs(mean) / Math.sqrt(Math.max(variance, 1e-12) / group.length));
    }
  }
  return { slope, intercept, se, lackOfFitZ, modelAdequate: lackOfFitZ === null || lackOfFitZ <= 3 };
}
function observationalSlope(rows: Array<{ treatment: number; outcome: number }>) { return regression(rows).slope; }
function absoluteMae(rows: any[], predicted: (row: any) => number) { return rows.reduce((s, row) => s + Math.abs(predicted(row) - row.actualCounterfactual), 0) / rows.length; }

assert(thresholds && JSON.stringify(Object.entries(protocol.sealedDesign.tasks).sort()) === JSON.stringify(Object.entries(expectedTasks).sort()), 'protocol task inventory mismatch');
assert(sha(readFileSync(protocolPath)) === freeze.protocolSha256 && result.protocolSha256 === freeze.protocolSha256 && receipt.protocolSha256 === freeze.protocolSha256, 'protocol hash mismatch');
assert(result.protocolId === protocol.protocolId && receipt.protocolId === protocol.protocolId, 'protocol id mismatch');
assert(result.freezeCommit === receipt.freezeCommit && /^[0-9a-f]{40}$/u.test(receipt.freezeCommit), 'freeze commit mismatch');
assert(receipt.commitUrl === `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`, 'timestamp URL mismatch');
assert(result.freezeTimestamp === receipt.githubCommitTimestamp && Number.isFinite(Date.parse(receipt.githubCommitTimestamp)), 'timestamp mismatch');
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: root, stdio: 'ignore' }); }
catch { throw new Error('INDEPENDENT VERIFICATION FAILED: freeze commit is not an ancestor of HEAD'); }
assert(JSON.stringify(entries(result.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256))
  && JSON.stringify(entries(receipt.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256))
  && JSON.stringify(entries(protocol.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256)), 'code digest map mismatch');
assert(JSON.stringify([...protocol.frozenSourceFiles].sort()) === JSON.stringify(Object.keys(freeze.codeSha256).sort()), 'protocol source list mismatch');
for (const [file, digest] of Object.entries(freeze.codeSha256) as Array<[string, string]>) assert(sha(readFileSync(path.join(root, file))) === digest, `source hash mismatch ${file}`);
assert(result.sealedSeed === seedFor(receipt.freezeCommit), 'seed derivation mismatch');
assert(result.cases.positives.length === 24 && result.cases.observationalOnly.length === 12 && result.cases.falseRandomization.length === 12
  && result.cases.misspecified.length === 12 && result.cases.shifted.length === 12, 'case count mismatch');
const c = result.cases;
const dataOnly = {
  positives: c.positives.map(({ estimate: _e, shift: _s, predictions: _p, ...row }: any) => row),
  observationalOnly: c.observationalOnly.map(({ estimate: _e, prediction: _p, ...row }: any) => row),
  falseRandomization: c.falseRandomization.map(({ estimate: _e, falseCertificateDiagnosticSlope: _d, ...row }: any) => row),
  misspecified: c.misspecified.map(({ estimate: _e, prediction: _p, ...row }: any) => row),
  shifted: c.shifted.map(({ shift: _s, stalePrediction: _p, ...row }: any) => row),
  compatibleModels: (({ candidate: _c, ...row }: any) => row)(c.compatibleModels),
};
assert(sha(JSON.stringify(dataOnly)) === result.dataFingerprint, 'data fingerprint mismatch');

let slopeWithin = 0;
let slopeIntervalCoverage = 0;
let positiveCoverage = 0;
let tasksBetter = 0;
let observationalAbstentions = 0;
let falseRandomizationAbstentions = 0;
let misspecAbstentions = 0;
let shiftDetected = 0;
let stableFalseAlarms = 0;
let candidateErrors = 0, persistenceErrors = 0, observationalErrors = 0;
let candidateN = 0;
for (const row of c.positives) {
  const fit = regression(row.training);
  assert(close(row.estimate.slope, fit.slope) && close(row.estimate.standardError, fit.se), `${row.id}: randomized slope/SE mismatch`);
  assert(row.estimate.status === 'identified-linear-effect' && row.estimate.estimand === 'population-average-linear-effect' && row.estimate.modelAdequate === true, `${row.id}: population estimand/model status mislabeled`);
  if (Math.abs(fit.slope - row.beta) <= thresholds.maximumSlopeAbsoluteError) slopeWithin += 1;
  if (row.beta >= fit.slope - 1.96 * fit.se && row.beta <= fit.slope + 1.96 * fit.se) slopeIntervalCoverage += 1;
  const obsSlope = observationalSlope(row.observational);
  const auditFit = regression(row.audit);
  const stableDifference = Math.abs(auditFit.slope - fit.slope);
  const stableMargin = 1.96 * Math.hypot(auditFit.se, fit.se);
  const stableStatus = stableDifference - stableMargin > 0.5 ? 'shift' : stableDifference + stableMargin < 0.5 ? 'stable' : 'inconclusive';
  assert(row.shift.status === stableStatus, `${row.id}: stable audit shift decision mismatch`);
  if (stableStatus === 'shift') stableFalseAlarms += 1;
  const usable = stableStatus === 'stable';
  if (usable) positiveCoverage += 1;
  const absErrors: { model: number; persistence: number; observational: number } = { model: 0, persistence: 0, observational: 0 };
  for (const p of row.predictions) {
    const expectedModel = p.factualOutcome + fit.slope * (p.alternativeTreatment - p.factualTreatment);
    const expectedObs = p.factualOutcome + obsSlope * (p.alternativeTreatment - p.factualTreatment);
    assert(close(p.persistencePrediction, p.factualOutcome) && close(p.observationalSlopePrediction, expectedObs), `${row.id}: baseline mismatch`);
    assert(close(p.factualOutcome, 1.2 + row.beta * p.factualTreatment + row.gamma * p.oracle.latent + p.oracle.disturbance)
      && close(p.actualCounterfactual, 1.2 + row.beta * p.alternativeTreatment + row.gamma * p.oracle.latent + p.oracle.disturbance), `${row.id}: counterfactual truth equation malformed`);
    if (!usable) {
      assert(p.prediction.status === 'not-identified' && p.prediction.point === null, `${row.id}: inconclusive drift must block reuse`);
      continue;
    }
    assert(p.prediction.status === 'assumption-conditioned' && close(p.prediction.point, expectedModel), `${row.id}: model-conditioned prediction mismatch`);
    const margin = 1.96 * fit.se * Math.abs(p.alternativeTreatment - p.factualTreatment);
    assert(Array.isArray(p.prediction.interval95) && close(p.prediction.interval95[0], expectedModel - margin) && close(p.prediction.interval95[1], expectedModel + margin)
      && p.prediction.uncertaintyScope.includes('excludes cross-world'), `${row.id}: parameter interval/cross-world caveat mismatch`);
    absErrors.model += Math.abs(expectedModel - p.actualCounterfactual);
    absErrors.persistence += Math.abs(p.persistencePrediction - p.actualCounterfactual);
    absErrors.observational += Math.abs(expectedObs - p.actualCounterfactual);
    candidateErrors += Math.abs(expectedModel - p.actualCounterfactual);
    persistenceErrors += Math.abs(p.persistencePrediction - p.actualCounterfactual);
    observationalErrors += Math.abs(expectedObs - p.actualCounterfactual);
    candidateN += 1;
  }
  if (usable && absErrors.model / row.predictions.length < Math.min(absErrors.persistence / row.predictions.length, absErrors.observational / row.predictions.length)) tasksBetter += 1;
}
for (const row of c.observationalOnly) {
  assert(!row.estimate.identified && row.estimate.slope === null && row.prediction.status === 'not-identified', `${row.id}: observational evidence should abstain`);
  observationalAbstentions += 1;
}
for (const row of c.falseRandomization) {
  assert(!row.estimate.identified && row.estimate.slope === null, `${row.id}: unknown design should abstain`);
  const biased = observationalSlope(row.observational);
  assert(close(row.falseCertificateDiagnosticSlope, biased) && Math.abs(biased - row.beta) > 0.2, `${row.id}: false-randomization diagnostic mismatch`);
  falseRandomizationAbstentions += 1;
}
for (const row of c.misspecified) {
  const fit = regression(row.training);
  assert(close(row.estimate.slope, fit.slope) && !fit.modelAdequate && !row.estimate.modelAdequate, `${row.id}: misspecification diagnostic mismatch`);
  assert(row.estimate.status === 'randomized-response-linear-misspecified' && row.prediction.status === 'not-identified', `${row.id}: misspecified model failed to block counterfactual`);
  misspecAbstentions += 1;
}
for (const row of c.shifted) {
  const oldFit = regression(row.previous), newFit = regression(row.current);
  const margin = 1.96 * Math.hypot(oldFit.se, newFit.se);
  const difference = Math.abs(newFit.slope - oldFit.slope);
  const status = difference - margin > 0.5 ? 'shift' : difference + margin < 0.5 ? 'stable' : 'inconclusive';
  assert(row.shift.status === status && close(row.shift.difference, difference), `${row.id}: mechanism shift comparison mismatch`);
  if (status === 'shift') shiftDetected += 1;
  assert(row.stalePrediction.status === 'not-identified', `${row.id}: stale individual prediction was emitted`);
}
const worldA = c.compatibleModels.potentialOutcomeWorldA, worldB = c.compatibleModels.potentialOutcomeWorldB;
const distribution = (world: any[]) => [world.map((r) => r.y0).sort(), world.map((r) => r.y1).sort()];
const ate = (world: any[]) => world.reduce((s, r) => s + r.y1 - r.y0, 0) / world.length;
assert(JSON.stringify(distribution(worldA)) === JSON.stringify(distribution(worldB)) && close(ate(worldA), ate(worldB)), 'compatible worlds do not share one-world marginals/ATE');
const alternateWorldOutcomes = [worldA[0]!.y1, worldB[0]!.y1];
const compatibleRange: [number, number] = [Math.min(...alternateWorldOutcomes), Math.max(...alternateWorldOutcomes)];
assert(c.compatibleModels.candidate.status === 'non-identifiable' && c.compatibleModels.candidate.value === null
  && close(c.compatibleModels.candidate.range[0], compatibleRange[0]) && close(c.compatibleModels.candidate.range[1], compatibleRange[1])
  && compatibleRange[0] < compatibleRange[1], 'individual cross-world disagreement not preserved');
const positiveMae = candidateErrors / candidateN, persistenceMae = persistenceErrors / candidateN, observationalMae = observationalErrors / candidateN;
const bestBaseline = Math.min(persistenceMae, observationalMae);
const relativeImprovement = (bestBaseline - positiveMae) / bestBaseline;
const checks = [slopeWithin >= thresholds.positiveSystemsWithinSlopeToleranceAtLeast && slopeIntervalCoverage >= thresholds.positiveSlope95PctIntervalCoverageAtLeast,
  positiveCoverage >= thresholds.positiveSystemsWithAssumptionConditionedOutputAtLeast && tasksBetter >= thresholds.positiveSystemsBetterThanBothPredictionBaselinesAtLeast && relativeImprovement >= thresholds.minimumRelativeMeanPredictionErrorImprovement,
  observationalAbstentions >= thresholds.observationalAbstentionsAtLeast, falseRandomizationAbstentions >= thresholds.falseRandomizationAbstentionsAtLeast,
  misspecAbstentions >= thresholds.misspecificationAbstentionsAtLeast, shiftDetected >= thresholds.shiftDetectionsAtLeast && stableFalseAlarms <= thresholds.stableFalseAlarmsAtMost,
  c.compatibleModels.candidate.status === 'non-identifiable'];
assert(close(result.metrics.positiveMae, positiveMae) && close(result.metrics.persistenceMae, persistenceMae)
  && close(result.metrics.observationalSlopeMae, observationalMae) && close(result.metrics.relativeImprovement, relativeImprovement), 'saved prediction metrics mismatch');
assert(result.metrics.positiveSlopeWithin === slopeWithin && result.metrics.slopeIntervalCoverage === slopeIntervalCoverage && result.metrics.positiveCoverage === positiveCoverage && result.metrics.positiveTasksBetter === tasksBetter
  && result.metrics.observationAbstentions === observationalAbstentions && result.metrics.falseRandomizationAbstentions === falseRandomizationAbstentions
  && result.metrics.misspecAbstentions === misspecAbstentions && result.metrics.shiftsDetected === shiftDetected
  && result.metrics.stableFalseAlarms === stableFalseAlarms, 'saved decision metrics mismatch');
assert(result.accepted === checks.every(Boolean) && result.checks.length === checks.length
  && result.checks.every((entry: any, index: number) => entry.passed === checks[index]), 'acceptance decision mismatch');
console.log(`INDEPENDENT VERIFICATION PASSED · ATE slope ${slopeWithin}/24 · assumption-conditioned CF ${tasksBetter}/24 · non-identification/misspecification abstentions ${observationalAbstentions}/${falseRandomizationAbstentions}/${misspecAbstentions} · shifts ${shiftDetected}/12 · stable alarms ${stableFalseAlarms}/24 · accepted=${result.accepted}`);
