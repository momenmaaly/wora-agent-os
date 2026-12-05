import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  auditEnvironmentApplicability, discoverSharedMechanism, fitEnvironmentMechanism, MECHANISM_GRAMMAR,
  predictWithMechanism, type MechanismSample,
} from '../os/reusable-mechanism-discovery.js';
import { makeSealedMechanismCases } from '../os/mechanism-discovery-data.js';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docs = path.join(root, 'api-server/docs/research/mission8');
const protocolPath = path.join(docs, 'mechanism-discovery-protocol.json');
const freezePath = path.join(docs, 'mechanism-discovery-freeze.json');
const receiptPath = path.join(docs, 'mechanism-discovery-freeze-receipt.json');
const outputPath = path.join(docs, 'mechanism-discovery-confirmation.json');
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as any;
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as { protocolSha256: string; codeSha256: Record<string, string> };
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as any;
const thresholds = protocol.sealedDesign?.thresholds;
const expectedTasks = { positive: 24, noShared: 12, drift: 12, lowEvidence: 12 };
const expectedDiscoveryRules = { minimumSourceEnvironments: 3, minimumTrainingRowsPerSource: 12, minimumValidationRowsPerSource: 8, maximumCandidateToLinearNrmseRatio: 0.8, minimumSupportedSourceFraction: 0.75, maximumSupportedSourceNrmse: 0.08, minimumNrmseMarginToNextCandidate: 0.03 };
const expectedBaselines = [
  'Nearest-neighbor memorization on target calibration.',
  'Task-specific linear ordinary least squares on target calibration.',
  'Task-specific cubic-polynomial ordinary least squares on target calibration.',
  'Fixed square-feature regression; no evidence-based feature selection.',
  'Fixed sin(x squared) and cos(x squared) feature regressions, representing simple predeclared hypotheses and the development/validation forms.',
];
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
if (existsSync(outputPath)) throw new Error('Refusing to overwrite sealed mechanism-discovery results.');
if (git('status', '--porcelain')) throw new Error('Refusing sealed mechanism-discovery run with dirty worktree.');
if (JSON.stringify(MECHANISM_GRAMMAR.map((candidate) => candidate.id)) !== JSON.stringify(protocol.finiteGrammar)
  || JSON.stringify(protocol.sealedDesign.baselines) !== JSON.stringify(expectedBaselines)
  || !thresholds || JSON.stringify(Object.entries(protocol.sealedDesign.taskCounts).sort()) !== JSON.stringify(Object.entries(expectedTasks).sort())
  || JSON.stringify(Object.entries(protocol.sealedDesign.discoveryRules).sort()) !== JSON.stringify(Object.entries(expectedDiscoveryRules).sort())) throw new Error('Mechanism-discovery protocol task/rule inventory mismatch.');
if (receipt.protocolId !== protocol.protocolId || receipt.protocolSha256 !== freeze.protocolSha256
  || !/^[0-9a-f]{40}$/u.test(receipt.freezeCommit)
  || receipt.commitUrl !== `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`
  || !Number.isFinite(Date.parse(receipt.githubCommitTimestamp))) throw new Error('Invalid mechanism-discovery freeze receipt.');
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: root, stdio: 'ignore' }); }
catch { throw new Error('Mechanism-discovery freeze commit is not an ancestor of HEAD.'); }
if (sha(readFileSync(protocolPath)) !== freeze.protocolSha256) throw new Error('Mechanism-discovery protocol hash mismatch.');
if (sha(readFileSync(path.join(root, protocol.preFreezeDevelopment.artifactPath))) !== protocol.preFreezeDevelopment.artifactSha256) throw new Error('Mechanism-discovery development artifact digest mismatch.');
const entries = (o: Record<string, string>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
if (JSON.stringify(entries(protocol.sourceDigests)) !== JSON.stringify(entries(freeze.codeSha256))
  || JSON.stringify(entries(receipt.sourceDigests)) !== JSON.stringify(entries(freeze.codeSha256))
  || JSON.stringify([...protocol.frozenSourceFiles].sort()) !== JSON.stringify(Object.keys(freeze.codeSha256).sort())) throw new Error('Mechanism-discovery source manifest mismatch.');
for (const [file, digest] of Object.entries(freeze.codeSha256)) if (sha(readFileSync(path.join(root, file))) !== digest) throw new Error(`Frozen mechanism-discovery source mismatch: ${file}`);
function seedFor(commit: string): number { return createHash('sha256').update(`${commit}${protocol.protocolId}/sealed-seed-v1`).digest().readUInt32BE(0); }
function polynomialFit(rows: MechanismSample[]): ((x: number) => number) | null {
  const n = 4, matrix = Array.from({ length: n }, () => Array(n).fill(0) as number[]), vector = Array(n).fill(0) as number[];
  const basis = (x: number) => [1, x, x ** 2, x ** 3];
  for (const row of rows) {
    const terms = basis(row.x);
    for (let i = 0; i < n; i += 1) {
      vector[i] = vector[i]! + terms[i]! * row.y;
      for (let j = 0; j < n; j += 1) matrix[i]![j] = matrix[i]![j]! + terms[i]! * terms[j]!;
    }
  }
  const augmented = matrix.map((row, i) => [...row, vector[i]!]);
  for (let column = 0; column < n; column += 1) { let pivot = column; for (let row = column + 1; row < n; row += 1) if (Math.abs(augmented[row]![column]!) > Math.abs(augmented[pivot]![column]!)) pivot = row; if (Math.abs(augmented[pivot]![column]!) < 1e-9) return null; [augmented[column], augmented[pivot]] = [augmented[pivot]!, augmented[column]!]; const scale = augmented[column]![column]!; for (let j = column; j <= n; j += 1) augmented[column]![j] = augmented[column]![j]! / scale; for (let row = 0; row < n; row += 1) { if (row === column) continue; const factor = augmented[row]![column]!; for (let j = column; j <= n; j += 1) augmented[row]![j] = augmented[row]![j]! - factor * augmented[column]![j]!; } }
  const beta = augmented.map((row) => row[n]!); return (x) => basis(x).reduce((sum, term, i) => sum + term * beta[i]!, 0);
}
function candidateFor(trial: any) {
  const discovery = discoverSharedMechanism(trial.sources);
  const feature = discovery.mechanism ? MECHANISM_GRAMMAR.find((candidate) => candidate.id === discovery.mechanism) : undefined;
  const applicability = feature ? auditEnvironmentApplicability({ mechanism: feature, calibration: trial.target.calibration, audit: trial.target.audit, maximumNormalizedRmse: thresholds.maximumNormalizedAuditRmse }) : null;
  const predictions = feature && applicability?.status === 'applicable' && applicability.fit
    ? trial.target.test.map((row: MechanismSample) => predictWithMechanism(row.x, applicability.fit!, feature)) : null;
  return { discovery, applicability, predictions };
}
function mae(rows: MechanismSample[], predictions: number[]): number { return rows.reduce((sum, row, index) => sum + Math.abs(row.y - predictions[index]!), 0) / rows.length; }
function baselines(trial: any): Record<string, number> {
  const rows: MechanismSample[] = trial.target.calibration, testRows: MechanismSample[] = trial.target.test;
  const errors: Record<string, number> = {};
  errors.nearestNeighborMemorization = mae(testRows, testRows.map((row) => rows.reduce((best, item) => Math.abs(item.x - row.x) < Math.abs(best.x - row.x) ? item : best).y));
  const linear = fitEnvironmentMechanism(rows);
  const cubic = polynomialFit(rows);
  const baselineFeatures = ['square', 'sine-of-square', 'cosine-of-square'];
  if (linear) errors.taskSpecificLinearRegression = mae(testRows, testRows.map((row) => predictWithMechanism(row.x, linear)));
  if (cubic) errors.taskSpecificCubicRegression = mae(testRows, testRows.map((row) => cubic(row.x)));
  for (const id of baselineFeatures) { const feature = MECHANISM_GRAMMAR.find((candidate) => candidate.id === id)!; const fit = fitEnvironmentMechanism(rows, feature); if (fit) errors[`fixed-${id}`] = mae(testRows, testRows.map((row) => predictWithMechanism(row.x, fit, feature))); }
  return errors;
}
function score(trial: any) {
  const candidate = candidateFor(trial);
  const baselineErrors = baselines(trial);
  const candidateMae = candidate.predictions ? mae(trial.target.test, candidate.predictions) : null;
  const beatsEveryBaseline = candidateMae !== null && Object.values(baselineErrors).every((error) => candidateMae < error);
  return { ...trial, candidate: { status: candidate.discovery.status, mechanism: candidate.discovery.mechanism, support: candidate.discovery.support, validationNormalizedRmse: candidate.discovery.validationNormalizedRmse, linearBaselineNormalizedRmse: candidate.discovery.linearBaselineNormalizedRmse, applicable: candidate.applicability?.status ?? 'not-identified', normalizedAuditRmse: candidate.applicability?.normalizedAuditRmse ?? null, predictions: candidate.predictions, mae: candidateMae, beatsEveryBaseline }, baselineErrors };
}
const sealedSeed = seedFor(receipt.freezeCommit);
const generated = makeSealedMechanismCases(sealedSeed);
const cases = {
  positives: generated.positives.map(score),
  noShared: generated.noShared.map(score),
  drift: generated.drift.map(score),
  lowEvidence: generated.lowEvidence.map(score),
};
const positiveSelection = cases.positives.filter((row) => row.candidate.mechanism === row.truth.targetMechanism).length;
const positiveApplicable = cases.positives.filter((row) => row.candidate.applicable === 'applicable').length;
const positiveCovered = cases.positives.filter((row) => row.candidate.predictions !== null).length;
const positiveBetter = cases.positives.filter((row) => row.candidate.beatsEveryBaseline).length;
const coveredPositives = cases.positives.filter((row) => row.candidate.predictions !== null);
const candidateMae = coveredPositives.reduce((sum, row) => sum + row.candidate.mae!, 0) / Math.max(1, coveredPositives.length);
const baselineMaes = Object.keys(cases.positives[0]!.baselineErrors).map((key) => [key, coveredPositives.reduce((sum, row) => sum + row.baselineErrors[key]!, 0) / Math.max(1, coveredPositives.length)] as const);
const bestBaseline = Math.min(...baselineMaes.map(([, error]) => error));
const relativeImprovement = (bestBaseline - candidateMae) / bestBaseline;
const noSharedAbstentions = cases.noShared.filter((row) => row.candidate.status === 'abstain').length;
const driftBlocked = cases.drift.filter((row) => row.candidate.applicable === 'drift-or-mismatch' && row.candidate.predictions === null).length;
const lowEvidenceAbstentions = cases.lowEvidence.filter((row) => row.candidate.status === 'abstain' && row.candidate.applicable !== 'applicable').length;
const checks = [
  { id: 'evidence-derived-family-selection', passed: positiveSelection >= thresholds.positiveMechanismSelectionAtLeast, evidence: `${positiveSelection}/24 selected the held-out cosine(abs(x)) composed form from observations` },
  { id: 'unseen-environment-applicability', passed: positiveApplicable >= thresholds.positiveTargetApplicabilityAtLeast && positiveCovered >= thresholds.positivePredictionCoverageAtLeast, evidence: `${positiveApplicable}/24 target environments passed a disjoint audit; ${positiveCovered}/24 emitted test predictions` },
  { id: 'baseline-transfer', passed: positiveBetter >= thresholds.positiveSystemsBetterThanEveryBaselineAtLeast && relativeImprovement >= thresholds.minimumRelativeMeanAbsoluteErrorImprovement, evidence: `${positiveBetter}/24 beat every frozen baseline; pooled MAE relative gain ${(relativeImprovement * 100).toFixed(2)}%` },
  { id: 'no-shared-mechanism-abstention', passed: noSharedAbstentions >= thresholds.noSharedAbstentionsAtLeast, evidence: `${noSharedAbstentions}/12 incompatible source environments abstained` },
  { id: 'drift-blocking', passed: driftBlocked >= thresholds.driftBlocksAtLeast, evidence: `${driftBlocked}/12 shifted target environments blocked transfer after audit mismatch` },
  { id: 'low-evidence-abstention', passed: lowEvidenceAbstentions >= thresholds.lowEvidenceAbstentionsAtLeast, evidence: `${lowEvidenceAbstentions}/12 underidentified trials abstained` },
];
const accepted = checks.every((check) => check.passed);
const dataOnly = Object.fromEntries(Object.entries(generated).map(([key, rows]) => [key, rows]));
const dataFingerprint = sha(JSON.stringify(dataOnly));
const result = { protocolId: protocol.protocolId, protocolSha256: freeze.protocolSha256, freezeCommit: receipt.freezeCommit, freezeTimestamp: receipt.githubCommitTimestamp, sourceDigests: freeze.codeSha256, sealedSeed, createdAt: new Date().toISOString(), dataFingerprint, accepted, checks, metrics: { positiveSelection, positiveApplicable, positiveCovered, positiveBetter, candidateMae, baselineMaes: Object.fromEntries(baselineMaes), bestBaseline, relativeImprovement, noSharedAbstentions, driftBlocked, lowEvidenceAbstentions }, cases };
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
for (const check of checks) console.log(`[${check.passed ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`MECHANISM DISCOVERY ${accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} · finite grammar only; data ${dataFingerprint}`);
