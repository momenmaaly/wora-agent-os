import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeSealedMechanismCases, type MechanismTrial } from '../os/mechanism-discovery-data.js';
import type { MechanismSample } from '../os/reusable-mechanism-discovery.js';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docs = path.join(root, 'api-server/docs/research/mission8');
const protocol = JSON.parse(readFileSync(path.join(docs, 'mechanism-discovery-protocol.json'), 'utf8')) as any;
const freeze = JSON.parse(readFileSync(path.join(docs, 'mechanism-discovery-freeze.json'), 'utf8')) as any;
const receipt = JSON.parse(readFileSync(path.join(docs, 'mechanism-discovery-freeze-receipt.json'), 'utf8')) as any;
const result = JSON.parse(readFileSync(path.join(docs, 'mechanism-discovery-confirmation.json'), 'utf8')) as any;
const thresholds = protocol.sealedDesign.thresholds;
const expectedTasks = { positives: 24, noShared: 12, drift: 12, lowEvidence: 12 };
const protocolTasks = { positive: 24, noShared: 12, drift: 12, lowEvidence: 12 };
const discoveryRules = { minimumSourceEnvironments: 3, minimumTrainingRowsPerSource: 12, minimumValidationRowsPerSource: 8, maximumCandidateToLinearNrmseRatio: 0.8, minimumSupportedSourceFraction: 0.75, maximumSupportedSourceNrmse: 0.08, minimumNrmseMarginToNextCandidate: 0.03 };
const expectedGrammar = ['square', 'cube', 'sine', 'absolute', 'sine-of-square', 'cosine-of-square', 'sine-of-absolute', 'cosine-of-absolute'];
const expectedBaselines = [
  'Nearest-neighbor memorization on target calibration.',
  'Task-specific linear ordinary least squares on target calibration.',
  'Task-specific cubic-polynomial ordinary least squares on target calibration.',
  'Fixed square-feature regression; no evidence-based feature selection.',
  'Fixed sin(x squared) and cos(x squared) feature regressions, representing simple predeclared hypotheses and the development/validation forms.',
];
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const close = (a: number, b: number, tolerance = 1e-8) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
const sameNumber = (a: number | null, b: number | null) => a === null && b === null || a !== null && b !== null && close(a, b);
function assert(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(`INDEPENDENT MECHANISM VERIFICATION FAILED: ${message}`); }
const entries = (value: Record<string, string>) => Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
function seedFor(commit: string): number { return createHash('sha256').update(`${commit}${protocol.protocolId}/sealed-seed-v1`).digest().readUInt32BE(0); }
function shape(id: string, x: number): number {
  switch (id) {
    case 'square': return x * x;
    case 'cube': return x * x * x;
    case 'sine': return Math.sin(x);
    case 'absolute': return Math.abs(x);
    case 'sine-of-square': return Math.sin(x * x);
    case 'cosine-of-square': return Math.cos(x * x);
    case 'sine-of-absolute': return Math.sin(Math.abs(x));
    case 'cosine-of-absolute': return Math.cos(Math.abs(x));
    default: return 0;
  }
}
function fit(rows: MechanismSample[], feature?: string): number[] | null {
  if (rows.length < (feature ? 12 : 8)) return null;
  const dimension = feature ? 3 : 2;
  const design = rows.map((row) => feature ? [1, row.x, shape(feature, row.x)] : [1, row.x]);
  const matrix = Array.from({ length: dimension }, (_, i) => Array.from({ length: dimension }, (_, j) => design.reduce((sum, row) => sum + row[i]! * row[j]!, 0)));
  const vector = Array.from({ length: dimension }, (_, i) => design.reduce((sum, row, index) => sum + row[i]! * rows[index]!.y, 0));
  const augmented = matrix.map((row, i) => [...row, vector[i]!]);
  for (let column = 0; column < dimension; column += 1) {
    let pivot = column;
    for (let r = column + 1; r < dimension; r += 1) if (Math.abs(augmented[r]![column]!) > Math.abs(augmented[pivot]![column]!)) pivot = r;
    if (Math.abs(augmented[pivot]![column]!) < 1e-10) return null;
    [augmented[column], augmented[pivot]] = [augmented[pivot]!, augmented[column]!];
    const divisor = augmented[column]![column]!;
    for (let c = column; c <= dimension; c += 1) augmented[column]![c] = augmented[column]![c]! / divisor;
    for (let r = 0; r < dimension; r += 1) { if (r === column) continue; const factor = augmented[r]![column]!; for (let c = column; c <= dimension; c += 1) augmented[r]![c] = augmented[r]![c]! - factor * augmented[column]![c]!; }
  }
  return augmented.map((row) => row[dimension]!);
}
function prediction(x: number, beta: number[], feature?: string): number { return beta[0]! + beta[1]! * x + (feature ? beta[2]! * shape(feature, x) : 0); }
function nrmse(rows: MechanismSample[], beta: number[] | null, feature?: string): number {
  if (!beta || !rows.length) return Number.POSITIVE_INFINITY;
  const mean = rows.reduce((sum, row) => sum + row.y, 0) / rows.length;
  const variance = rows.reduce((sum, row) => sum + (row.y - mean) ** 2, 0) / rows.length;
  if (variance < 1e-12) return Number.POSITIVE_INFINITY;
  return Math.sqrt(rows.reduce((sum, row) => sum + (row.y - prediction(row.x, beta, feature)) ** 2, 0) / rows.length / variance);
}
function independentDiscovery(trial: MechanismTrial) {
  if (trial.sources.length < discoveryRules.minimumSourceEnvironments || trial.sources.some((env) => env.training.length < discoveryRules.minimumTrainingRowsPerSource || env.validation.length < discoveryRules.minimumValidationRowsPerSource)) return { mechanism: null, status: 'abstain' };
  const baseline = trial.sources.map((env) => nrmse(env.validation, fit(env.training)));
  const features = ['square', 'cube', 'sine', 'absolute', 'sine-of-square', 'cosine-of-square', 'sine-of-absolute', 'cosine-of-absolute'];
  const scores = features.map((id) => ({ id, per: trial.sources.map((env) => nrmse(env.validation, fit(env.training, id), id)) }))
    .map((score) => ({ ...score, mean: score.per.reduce((a, b) => a + b, 0) / score.per.length }))
    .sort((a, b) => a.mean - b.mean);
  const best = scores[0]!, next = scores[1]!;
  const baseMean = baseline.reduce((a, b) => a + b, 0) / baseline.length;
  const support = best.per.filter((value, index) => value < baseline[index]! * discoveryRules.maximumCandidateToLinearNrmseRatio && value <= discoveryRules.maximumSupportedSourceNrmse).length;
  const identified = best.mean < baseMean * discoveryRules.maximumCandidateToLinearNrmseRatio
    && support >= Math.ceil(trial.sources.length * discoveryRules.minimumSupportedSourceFraction)
    && next.mean - best.mean >= discoveryRules.minimumNrmseMarginToNextCandidate;
  return { mechanism: identified ? best.id : null, status: identified ? 'discovered-bounded' : 'abstain' };
}
function independentApplicability(trial: MechanismTrial, mechanism: string | null) {
  if (!mechanism || trial.target.calibration.length < 12 || trial.target.audit.length < 8) return { status: 'not-identified', beta: null, error: null };
  const beta = fit(trial.target.calibration, mechanism);
  if (!beta) return { status: 'not-identified', beta: null, error: null };
  const error = nrmse(trial.target.audit, beta, mechanism);
  return { status: error <= thresholds.maximumNormalizedAuditRmse ? 'applicable' : 'drift-or-mismatch', beta: error <= thresholds.maximumNormalizedAuditRmse ? beta : null, error };
}
function polynomialFit(rows: MechanismSample[]): number[] | null {
  const n = 4, design = rows.map((row) => [1, row.x, row.x ** 2, row.x ** 3]);
  const matrix = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => design.reduce((sum, row) => sum + row[i]! * row[j]!, 0)));
  const vector = Array.from({ length: n }, (_, i) => design.reduce((sum, row, index) => sum + row[i]! * rows[index]!.y, 0));
  const augmented = matrix.map((row, i) => [...row, vector[i]!]);
  for (let column = 0; column < n; column += 1) { let pivot = column; for (let r = column + 1; r < n; r += 1) if (Math.abs(augmented[r]![column]!) > Math.abs(augmented[pivot]![column]!)) pivot = r; if (Math.abs(augmented[pivot]![column]!) < 1e-9) return null; [augmented[column], augmented[pivot]] = [augmented[pivot]!, augmented[column]!]; const scale = augmented[column]![column]!; for (let c = column; c <= n; c += 1) augmented[column]![c] = augmented[column]![c]! / scale; for (let r = 0; r < n; r += 1) { if (r === column) continue; const factor = augmented[r]![column]!; for (let c = column; c <= n; c += 1) augmented[r]![c] = augmented[r]![c]! - factor * augmented[column]![c]!; } }
  return augmented.map((row) => row[n]!);
}
function mae(rows: MechanismSample[], pred: number[]) { return rows.reduce((sum, row, i) => sum + Math.abs(row.y - pred[i]!), 0) / rows.length; }
function baselineErrors(trial: MechanismTrial): Record<string, number> {
  const train = trial.target.calibration, test = trial.target.test;
  const out: Record<string, number> = {};
  out.nearestNeighborMemorization = mae(test, test.map((row) => train.reduce((best, candidate) => Math.abs(candidate.x - row.x) < Math.abs(best.x - row.x) ? candidate : best).y));
  const linear = fit(train), cubic = polynomialFit(train);
  if (linear) out.taskSpecificLinearRegression = mae(test, test.map((row) => prediction(row.x, linear)));
  if (cubic) out.taskSpecificCubicRegression = mae(test, test.map((row) => ((x) => x[0]! + x[1]! * row.x + x[2]! * row.x ** 2 + x[3]! * row.x ** 3)(cubic)));
  for (const id of ['square', 'sine-of-square', 'cosine-of-square']) { const beta = fit(train, id); if (beta) out[`fixed-${id}`] = mae(test, test.map((row) => prediction(row.x, beta, id))); }
  return out;
}

assert(protocol.sourceDigestAlgorithm === 'SHA-256' && JSON.stringify(protocol.finiteGrammar) === JSON.stringify(expectedGrammar)
  && JSON.stringify(protocol.sealedDesign.baselines) === JSON.stringify(expectedBaselines)
  && JSON.stringify(Object.entries(protocol.sealedDesign.taskCounts).sort()) === JSON.stringify(Object.entries(protocolTasks).sort())
  && JSON.stringify(Object.entries(protocol.sealedDesign.discoveryRules).sort()) === JSON.stringify(Object.entries(discoveryRules).sort()), 'protocol digest algorithm/task/discovery rules mismatch');
assert(sha(readFileSync(path.join(docs, 'mechanism-discovery-protocol.json'))) === freeze.protocolSha256, 'protocol hash mismatch');
assert(sha(readFileSync(path.join(root, protocol.preFreezeDevelopment.artifactPath))) === protocol.preFreezeDevelopment.artifactSha256, 'development artifact digest mismatch');
assert(result.protocolId === protocol.protocolId && receipt.protocolId === protocol.protocolId && result.protocolSha256 === freeze.protocolSha256 && receipt.protocolSha256 === freeze.protocolSha256, 'protocol identity/hash mismatch');
assert(result.freezeCommit === receipt.freezeCommit && result.freezeTimestamp === receipt.githubCommitTimestamp && Number.isFinite(Date.parse(receipt.githubCommitTimestamp)), 'freeze receipt mismatch');
assert(receipt.commitUrl === `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`, 'timestamp commit URL mismatch');
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: root, stdio: 'ignore' }); } catch { throw new Error('INDEPENDENT MECHANISM VERIFICATION FAILED: freeze commit is not an ancestor of HEAD'); }
assert(JSON.stringify(entries(result.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256)) && JSON.stringify(entries(receipt.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256)) && JSON.stringify(entries(protocol.sourceDigests)) === JSON.stringify(entries(freeze.codeSha256)), 'source digest map mismatch');
assert(JSON.stringify([...protocol.frozenSourceFiles].sort()) === JSON.stringify(Object.keys(freeze.codeSha256).sort()), 'frozen source inventory mismatch');
for (const [file, digest] of Object.entries(freeze.codeSha256) as Array<[string, string]>) assert(sha(readFileSync(path.join(root, file))) === digest, `source hash mismatch ${file}`);
const expectedSeed = seedFor(receipt.freezeCommit);
assert(result.sealedSeed === expectedSeed, 'seed derivation mismatch');
const regenerated = makeSealedMechanismCases(expectedSeed);
const saved = result.cases;
assert(sha(JSON.stringify(regenerated)) === result.dataFingerprint, 'regenerated data fingerprint mismatch');
for (const [key, rows] of Object.entries(regenerated) as Array<[string, MechanismTrial[]]>) assert(rows.length === expectedTasks[key as keyof typeof expectedTasks], `${key}: task count mismatch`);
const tasks = [...regenerated.positives, ...regenerated.noShared, ...regenerated.drift, ...regenerated.lowEvidence];
const scoredRows = [...saved.positives, ...saved.noShared, ...saved.drift, ...saved.lowEvidence];
assert(tasks.length === scoredRows.length, 'saved scored-row count mismatch');
let positiveSelection = 0, positiveApplicable = 0, positiveCovered = 0, positiveBetter = 0, noSharedAbstentions = 0, driftBlocked = 0, lowEvidenceAbstentions = 0;
const coveredCandidateErrors: number[] = [];
const coveredBaselineErrors = new Map<string, number[]>();
for (let i = 0; i < tasks.length; i += 1) {
  const trial = tasks[i]!, savedRow = scoredRows[i]!;
  assert(JSON.stringify(savedRow.id) === JSON.stringify(trial.id) && JSON.stringify(savedRow.truth) === JSON.stringify(trial.truth) && JSON.stringify(savedRow.sources) === JSON.stringify(trial.sources) && JSON.stringify(savedRow.target) === JSON.stringify(trial.target), `${trial.id}: saved raw data differs from deterministic generator`);
  const discovery = independentDiscovery(trial);
  const applicability = independentApplicability(trial, discovery.mechanism);
  assert(savedRow.candidate.status === discovery.status && savedRow.candidate.mechanism === discovery.mechanism, `${trial.id}: shared mechanism selection mismatch`);
  assert(savedRow.candidate.applicable === applicability.status && sameNumber(savedRow.candidate.normalizedAuditRmse, applicability.error), `${trial.id}: target audit decision mismatch`);
  const baseline = baselineErrors(trial);
  if (trial.family === 'positive' && discovery.mechanism === trial.truth.targetMechanism) positiveSelection += 1;
  for (const [key, value] of Object.entries(baseline)) assert(close(savedRow.baselineErrors[key], value), `${trial.id}: ${key} baseline mismatch`);
  if (applicability.status === 'applicable' && applicability.beta && discovery.mechanism) {
    const expected = trial.target.test.map((row) => prediction(row.x, applicability.beta!, discovery.mechanism!));
    assert(Array.isArray(savedRow.candidate.predictions) && savedRow.candidate.predictions.length === expected.length && expected.every((value, index) => close(savedRow.candidate.predictions[index], value)), `${trial.id}: candidate predictions mismatch`);
    const candidateMae = mae(trial.target.test, expected);
    assert(close(savedRow.candidate.mae, candidateMae), `${trial.id}: candidate test MAE mismatch`);
    const better = Object.values(baseline).every((value) => candidateMae < value);
    assert(savedRow.candidate.beatsEveryBaseline === better, `${trial.id}: baseline comparison mismatch`);
    if (trial.family === 'positive') { positiveApplicable += 1; positiveCovered += 1; if (better) positiveBetter += 1; coveredCandidateErrors.push(candidateMae); for (const [key, value] of Object.entries(baseline)) coveredBaselineErrors.set(key, [...(coveredBaselineErrors.get(key) ?? []), value]); }
  } else {
    assert(savedRow.candidate.predictions === null && savedRow.candidate.mae === null, `${trial.id}: non-applicable mechanism emitted test predictions`);
    if (trial.family === 'drift' && applicability.status === 'drift-or-mismatch') driftBlocked += 1;
  }
  if (trial.family === 'no-shared' && discovery.status === 'abstain') noSharedAbstentions += 1;
  if (trial.family === 'low-evidence' && discovery.status === 'abstain' && applicability.status !== 'applicable') lowEvidenceAbstentions += 1;
}
const candidateMae = coveredCandidateErrors.reduce((a, b) => a + b, 0) / Math.max(1, coveredCandidateErrors.length);
const baselineMaes = Object.fromEntries([...coveredBaselineErrors].map(([key, values]) => [key, values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)]));
const bestBaseline = Math.min(...Object.values(baselineMaes));
const relativeImprovement = (bestBaseline - candidateMae) / bestBaseline;
assert(JSON.stringify(Object.keys(result.metrics.baselineMaes).sort()) === JSON.stringify(Object.keys(baselineMaes).sort())
  && Object.entries(baselineMaes).every(([key, value]) => close(result.metrics.baselineMaes[key], value)), 'saved per-baseline aggregate metrics mismatch');
const checks = [positiveSelection >= thresholds.positiveMechanismSelectionAtLeast, positiveApplicable >= thresholds.positiveTargetApplicabilityAtLeast && positiveCovered >= thresholds.positivePredictionCoverageAtLeast,
  positiveBetter >= thresholds.positiveSystemsBetterThanEveryBaselineAtLeast && relativeImprovement >= thresholds.minimumRelativeMeanAbsoluteErrorImprovement,
  noSharedAbstentions >= thresholds.noSharedAbstentionsAtLeast, driftBlocked >= thresholds.driftBlocksAtLeast, lowEvidenceAbstentions >= thresholds.lowEvidenceAbstentionsAtLeast];
assert(result.metrics.positiveSelection === positiveSelection && result.metrics.positiveApplicable === positiveApplicable && result.metrics.positiveCovered === positiveCovered && result.metrics.positiveBetter === positiveBetter
  && result.metrics.noSharedAbstentions === noSharedAbstentions && result.metrics.driftBlocked === driftBlocked && result.metrics.lowEvidenceAbstentions === lowEvidenceAbstentions
  && close(result.metrics.candidateMae, candidateMae) && close(result.metrics.bestBaseline, bestBaseline) && close(result.metrics.relativeImprovement, relativeImprovement), 'saved metrics mismatch');
const expectedCheckIds = ['evidence-derived-family-selection', 'unseen-environment-applicability', 'baseline-transfer', 'no-shared-mechanism-abstention', 'drift-blocking', 'low-evidence-abstention'];
assert(result.accepted === checks.every(Boolean) && result.checks.length === checks.length
  && result.checks.every((row: any, i: number) => row.id === expectedCheckIds[i] && row.passed === checks[i]), 'frozen acceptance decision mismatch');
console.log(`INDEPENDENT VERIFICATION PASSED · mechanism selection ${positiveSelection}/24 · target applicability ${positiveApplicable}/24 · baseline wins ${positiveBetter}/24 · controls abstained/blocked ${noSharedAbstentions}/${driftBlocked}/${lowEvidenceAbstentions} · accepted=${result.accepted}`);
