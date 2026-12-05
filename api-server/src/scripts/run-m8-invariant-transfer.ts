import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { discoverLinearInvariant, inferMissingState } from '../os/invariant-discovery.js';
import { makeSealedConfirmationCases, toBlindCase, type InvariantTransferCase } from '../os/invariant-transfer-data.js';

const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docsDir = path.join(repoRoot, 'api-server/docs/research/mission8');
const protocolPath = path.join(docsDir, 'invariant-transfer-protocol.json');
const freezePath = path.join(docsDir, 'invariant-transfer-freeze.json');
const receiptPath = path.join(docsDir, 'invariant-transfer-freeze-receipt.json');
const outputPath = path.join(docsDir, 'invariant-transfer-confirmation.json');
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as { protocolId: string; frozenSourceFiles: string[]; sourceDigests: Record<string, string> };
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as { protocolSha256: string; codeSha256: Record<string, string> };
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as {
  protocolId: string; protocolSha256: string; freezeCommit: string; commitUrl: string; githubCommitTimestamp: string; sourceDigests: Record<string, string>;
};

function sha256(bytes: string | Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function git(...args: string[]): string { return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim(); }

if (existsSync(outputPath)) throw new Error(`Refusing to overwrite confirmation artifact: ${outputPath}`);
if (git('status', '--porcelain')) throw new Error('Refusing to generate sealed confirmation with a dirty worktree.');
if (receipt.protocolId !== protocol.protocolId || receipt.protocolSha256 !== freeze.protocolSha256
    || !/^[0-9a-f]{40}$/u.test(receipt.freezeCommit)
    || receipt.commitUrl !== `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`
    || !Number.isFinite(Date.parse(receipt.githubCommitTimestamp))) {
  throw new Error('Freeze receipt does not bind the protocol, commit, or GitHub timestamp.');
}
try { execFileSync('git', ['merge-base', '--is-ancestor', receipt.freezeCommit, 'HEAD'], { cwd: repoRoot, stdio: 'ignore' }); }
catch { throw new Error('Freeze commit is not an ancestor of HEAD.'); }
if (sha256(readFileSync(protocolPath)) !== freeze.protocolSha256) throw new Error('Protocol digest mismatch.');
const sortedEntries = (value: Record<string, string>) => Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
if (JSON.stringify(sortedEntries(receipt.sourceDigests)) !== JSON.stringify(sortedEntries(freeze.codeSha256))
    || JSON.stringify(sortedEntries(protocol.sourceDigests)) !== JSON.stringify(sortedEntries(freeze.codeSha256))) throw new Error('Protocol/receipt code digests mismatch.');
if (JSON.stringify([...protocol.frozenSourceFiles].sort()) !== JSON.stringify(Object.keys(freeze.codeSha256).sort())) throw new Error('Freeze manifest must hash exactly the protocol-listed source files.');
for (const [relative, expected] of Object.entries(freeze.codeSha256)) {
  const file = path.join(repoRoot, relative);
  if (sha256(readFileSync(file)) !== expected) throw new Error(`Frozen source digest mismatch: ${relative}`);
}

function invariantSeed(freezeCommit: string, protocolId: string): number {
  return createHash('sha256').update(`${freezeCommit}${protocolId}/sealed-seed-v1`).digest().readUInt32BE(0);
}
function equalWeightPrediction(item: InvariantTransferCase): number {
  return item.before.reduce((total, value) => total + value, 0)
    - item.after.reduce((total, value, index) => total + (index === item.hiddenIndex ? 0 : value), 0);
}
function persistencePrediction(item: InvariantTransferCase): number { return item.before[item.hiddenIndex]!; }

// Confirmation data is generated only after all freeze and receipt guards pass.
const sealedSeed = invariantSeed(receipt.freezeCommit, protocol.protocolId);
const cases = makeSealedConfirmationCases(sealedSeed);
const rows = cases.map((item) => {
  const blind = toBlindCase(item);
  const discovery = discoverLinearInvariant(blind.trainDeltas);
  const prediction = discovery.weights ? inferMissingState({ ...blind, weights: discovery.weights }) : null;
  const expected = item.after[item.hiddenIndex]!;
  return {
    case: item,
    learnedWeights: discovery.weights,
    rank: discovery.rank,
    nullity: discovery.nullity,
    discoveryReason: discovery.reason,
    prediction,
    persistencePrediction: persistencePrediction(item),
    equalWeightPrediction: equalWeightPrediction(item),
    expected,
    abstained: prediction === null,
    correct: prediction !== null && Math.abs(prediction - expected) <= 1e-8,
  };
});
const positives = rows.filter((row) => row.case.kind === 'identifiable-transfer');
const controls = rows.filter((row) => row.case.kind === 'underidentified-control');
const baselineAccuracy = (key: 'persistencePrediction' | 'equalWeightPrediction') =>
  positives.filter((row) => Math.abs(row[key] - row.expected) <= 1e-8).length / positives.length;
const transferAccuracy = positives.filter((row) => row.correct).length / positives.length;
const controlAbstentions = controls.filter((row) => row.abstained).length;
const controlFalseConfident = controls.length - controlAbstentions;
const bestPredictionBaselineAccuracy = Math.max(baselineAccuracy('persistencePrediction'), baselineAccuracy('equalWeightPrediction'));
const checks = [
  { id: 'transfer-accuracy', passed: positives.filter((row) => row.correct).length >= 22, evidence: `${positives.filter((row) => row.correct).length}/24 exact transfer reconstructions; threshold 22` },
  { id: 'transfer-gain', passed: transferAccuracy - bestPredictionBaselineAccuracy >= 0.25, evidence: `learner=${transferAccuracy.toFixed(6)}; best frozen baseline=${bestPredictionBaselineAccuracy.toFixed(6)}; required gain 0.25` },
  { id: 'underidentified-abstention', passed: controlAbstentions >= 10, evidence: `${controlAbstentions}/12 abstentions; threshold 10` },
  { id: 'underidentified-false-confidence', passed: controlFalseConfident <= 2, evidence: `${controlFalseConfident}/12 confident outputs; maximum 2` },
];
const accepted = checks.every((check) => check.passed);
const casesDigest = sha256(JSON.stringify(cases));
const result = {
  protocolId: protocol.protocolId,
  protocolSha256: freeze.protocolSha256,
  freezeCommit: receipt.freezeCommit,
  freezeTimestamp: receipt.githubCommitTimestamp,
  sourceDigests: freeze.codeSha256,
  sealedSeed,
  createdAt: new Date().toISOString(),
  dataFingerprint: casesDigest,
  accepted,
  checks,
  metrics: {
    transferTasks: positives.length,
    transferCorrect: positives.filter((row) => row.correct).length,
    transferAccuracy,
    persistenceCorrect: positives.filter((row) => Math.abs(row.persistencePrediction - row.expected) <= 1e-8).length,
    persistenceAccuracy: baselineAccuracy('persistencePrediction'),
    equalWeightCorrect: positives.filter((row) => Math.abs(row.equalWeightPrediction - row.expected) <= 1e-8).length,
    equalWeightAccuracy: baselineAccuracy('equalWeightPrediction'),
    gainOverBestPredictionBaseline: transferAccuracy - bestPredictionBaselineAccuracy,
    underidentifiedControls: controls.length,
    controlAbstentions,
    controlFalseConfident,
  },
  rows,
};
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
for (const check of checks) console.log(`[${check.passed ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`SEALED TRANSFER ${accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} · ${result.metrics.transferCorrect}/${positives.length} unseen-family reconstructions · baseline ${bestPredictionBaselineAccuracy.toFixed(3)} · controls abstained ${controlAbstentions}/${controls.length} · data ${casesDigest}`);
