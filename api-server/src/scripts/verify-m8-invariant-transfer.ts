import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const docsDir = path.join(repoRoot, 'api-server/docs/research/mission8');
const protocolPath = path.join(docsDir, 'invariant-transfer-protocol.json');
const freezePath = path.join(docsDir, 'invariant-transfer-freeze.json');
const receiptPath = path.join(docsDir, 'invariant-transfer-freeze-receipt.json');
const resultPath = path.join(docsDir, 'invariant-transfer-confirmation.json');
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as { protocolId: string; frozenSourceFiles: string[]; sourceDigests: Record<string, string> };
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as { protocolSha256: string; codeSha256: Record<string, string> };
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as { protocolId: string; protocolSha256: string; freezeCommit: string; commitUrl: string; githubCommitTimestamp: string; sourceDigests: Record<string, string> };
const result = JSON.parse(readFileSync(resultPath, 'utf8')) as Record<string, any>;
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const close = (a: number, b: number, tol = 1e-8) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;

function independentlyDeriveInvariant(matrix: number[][], dimension: number): { rank: number; nullity: number; weights: number[] | null } {
  // Rank by pivoted elimination; a null vector by signed maximal minors (cofactors),
  // deliberately different from the production learner's row-reduction solution.
  const work = matrix.map((row) => [...row]);
  let rank = 0;
  for (let column = 0; column < dimension && rank < work.length; column += 1) {
    let pivot = rank;
    for (let row = rank + 1; row < work.length; row += 1) if (Math.abs(work[row]![column]!) > Math.abs(work[pivot]![column]!)) pivot = row;
    if (Math.abs(work[pivot]![column]!) < 1e-9) continue;
    [work[rank], work[pivot]] = [work[pivot]!, work[rank]!];
    const scale = work[rank]![column]!;
    for (let c = column; c < dimension; c += 1) work[rank]![c] = work[rank]![c]! / scale;
    for (let row = rank + 1; row < work.length; row += 1) {
      const factor = work[row]![column]!;
      for (let c = column; c < dimension; c += 1) work[row]![c] = work[row]![c]! - factor * work[rank]![c]!;
    }
    rank += 1;
  }
  const nullity = dimension - rank;
  if (nullity !== 1 || matrix.length !== dimension - 1) return { rank, nullity, weights: null };
  const determinant = (source: number[][]): number => {
    if (!source.length) return 1;
    const a = source.map((row) => [...row]);
    let det = 1;
    for (let column = 0; column < a.length; column += 1) {
      let pivot = column;
      for (let row = column + 1; row < a.length; row += 1) if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
      if (Math.abs(a[pivot]![column]!) < 1e-12) return 0;
      if (pivot !== column) { [a[pivot], a[column]] = [a[column]!, a[pivot]!]; det *= -1; }
      const value = a[column]![column]!;
      det *= value;
      for (let row = column + 1; row < a.length; row += 1) {
        const factor = a[row]![column]! / value;
        for (let c = column + 1; c < a.length; c += 1) a[row]![c] = a[row]![c]! - factor * a[column]![c]!;
      }
    }
    return det;
  };
  const cofactors = Array.from({ length: dimension }, (_, removed) => {
    const minor = matrix.map((row) => row.filter((_, column) => column !== removed));
    const value = determinant(minor);
    return removed % 2 === 0 ? value : -value;
  });
  const first = cofactors.find((value) => Math.abs(value) > 1e-9);
  if (first === undefined) return { rank, nullity, weights: null };
  return { rank, nullity, weights: cofactors.map((value) => Math.abs(value / first) < 1e-9 ? 0 : value / first) };
}
function invariantPrediction(weights: number[], before: number[], after: number[], hidden: number): number | null {
  if (Math.abs(weights[hidden]!) < 1e-12) return null;
  let total = 0;
  let observed = 0;
  for (let i = 0; i < weights.length; i += 1) {
    total += weights[i]! * before[i]!;
    if (i !== hidden) observed += weights[i]! * after[i]!;
  }
  return (total - observed) / weights[hidden]!;
}
function equalWeight(after: number[], before: number[], hidden: number): number {
  return before.reduce((sum, value) => sum + value, 0) - after.reduce((sum, value, index) => sum + (index === hidden ? 0 : value), 0);
}
function seedFor(commit: string, protocolId: string): number {
  return createHash('sha256').update(`${commit}${protocolId}/sealed-seed-v1`).digest().readUInt32BE(0);
}
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(`INDEPENDENT VERIFICATION FAILED: ${message}`); }

assert(sha256(readFileSync(protocolPath)) === freeze.protocolSha256 && result.protocolSha256 === freeze.protocolSha256 && receipt.protocolSha256 === freeze.protocolSha256, 'protocol fingerprint mismatch');
assert(result.protocolId === protocol.protocolId && receipt.protocolId === protocol.protocolId, 'protocol id mismatch');
assert(result.freezeCommit === receipt.freezeCommit && /^[0-9a-f]{40}$/u.test(receipt.freezeCommit)
  && receipt.commitUrl === `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}`, 'freeze commit mismatch');
assert(result.freezeTimestamp === receipt.githubCommitTimestamp && Number.isFinite(Date.parse(receipt.githubCommitTimestamp)), 'freeze timestamp mismatch');
const sortedEntries = (value: Record<string, string>) => Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
assert(JSON.stringify(sortedEntries(result.sourceDigests)) === JSON.stringify(sortedEntries(freeze.codeSha256))
  && JSON.stringify(sortedEntries(receipt.sourceDigests)) === JSON.stringify(sortedEntries(freeze.codeSha256))
  && JSON.stringify(sortedEntries(protocol.sourceDigests)) === JSON.stringify(sortedEntries(freeze.codeSha256)), 'source digest map mismatch');
assert(JSON.stringify([...protocol.frozenSourceFiles].sort()) === JSON.stringify(Object.keys(freeze.codeSha256).sort()), 'freeze manifest does not hash exactly the protocol-listed source files');
for (const [relative, digest] of Object.entries(freeze.codeSha256)) assert(sha256(readFileSync(path.join(repoRoot, relative))) === digest, `source digest mismatch: ${relative}`);
assert(result.sealedSeed === seedFor(receipt.freezeCommit, protocol.protocolId), 'post-freeze seed mismatch');
assert(Array.isArray(result.rows) && result.rows.length === 36, 'expected exactly 36 saved cases');
const cases = result.rows.map((row: any) => row.case);
assert(sha256(JSON.stringify(cases)) === result.dataFingerprint, 'generated data fingerprint mismatch');

let positiveCorrect = 0;
let persistenceCorrect = 0;
let equalWeightCorrect = 0;
let controlAbstentions = 0;
let controlFalseConfident = 0;
for (const row of result.rows as any[]) {
  const item = row.case;
  const positive = item.kind === 'identifiable-transfer';
  const control = item.kind === 'underidentified-control';
  assert(positive || control, `${item.id}: unknown task type`);
  assert(item.split === 'sealed-confirmation' && item.dimension === 5, `${item.id}: wrong split/dimension`);
  assert(item.trainDeltas.length === (positive ? 4 : 3) && item.trainDeltas.every((delta: number[]) => delta.length === 5), `${item.id}: wrong evidence budget`);
  assert(item.before.length === 5 && item.after.length === 5 && item.oracleWeights.length === 5, `${item.id}: malformed state`);
  assert(item.before.every((value: number) => Number.isInteger(value) && value >= 100 && value <= 300), `${item.id}: invalid initial state`);
  assert(item.oracleWeights.every((value: number) => Number.isInteger(value) && value >= 1 && value <= 5), `${item.id}: invalid oracle coefficient`);
  const hidden = item.hiddenIndex;
  assert(Number.isInteger(hidden) && hidden >= 0 && hidden < 5, `${item.id}: invalid hidden index`);
  const observedDelta = item.after.map((value: number, index: number) => value - item.before[index]!);
  assert(item.trainDeltas.every((delta: number[]) => close(delta.reduce((sum, value, index) => sum + value * item.oracleWeights[index]!, 0), 0)), `${item.id}: training transition violates the stated invariant`);
  assert(close(observedDelta.reduce((sum: number, value: number, index: number) => sum + value * item.oracleWeights[index]!, 0), 0), `${item.id}: test transition violates the stated invariant`);
  assert(close(row.expected, item.after[hidden]!), `${item.id}: saved expected value mismatch`);
  const derived = independentlyDeriveInvariant(item.trainDeltas, 5);
  assert(row.rank === derived.rank && row.nullity === derived.nullity, `${item.id}: rank/nullity mismatch`);
  if (positive) {
    assert(derived.nullity === 1 && derived.weights !== null, `${item.id}: positive case is not identifiable`);
    assert(Array.isArray(row.learnedWeights) && row.learnedWeights.length === 5, `${item.id}: missing learned invariant`);
    assert(row.learnedWeights.every((weight: number, index: number) => close(weight, derived.weights![index]!)), `${item.id}: learned invariant differs from independent cofactor reconstruction`);
    assert(row.learnedWeights.every((weight: number, index: number) => close(weight, item.oracleWeights[index]! / item.oracleWeights[0]!)), `${item.id}: learned law does not match oracle law`);
    const recomputed = invariantPrediction(row.learnedWeights, item.before, item.after, hidden);
    assert(recomputed !== null && close(row.prediction, recomputed), `${item.id}: saved prediction mismatch`);
    assert(row.abstained === false && row.correct === close(recomputed, row.expected), `${item.id}: correctness flag mismatch`);
    if (row.correct) positiveCorrect += 1;
    if (close(item.before[hidden]!, row.expected)) persistenceCorrect += 1;
    if (close(equalWeight(item.after, item.before, hidden), row.expected)) equalWeightCorrect += 1;
    assert(close(row.persistencePrediction, item.before[hidden]!), `${item.id}: persistence baseline mismatch`);
    assert(close(row.equalWeightPrediction, equalWeight(item.after, item.before, hidden)), `${item.id}: equal-weight baseline mismatch`);
  } else {
    assert(derived.nullity === 2 && row.learnedWeights === null && row.prediction === null && row.abstained === true, `${item.id}: underidentified control should abstain`);
    assert(row.correct === false, `${item.id}: abstention cannot be counted as reconstruction`);
    controlAbstentions += 1;
    if (!row.abstained) controlFalseConfident += 1;
  }
}
const baselineBest = Math.max(persistenceCorrect, equalWeightCorrect) / 24;
const learnerAccuracy = positiveCorrect / 24;
const checks = [
  positiveCorrect >= 22,
  learnerAccuracy - baselineBest >= 0.25,
  controlAbstentions >= 10,
  controlFalseConfident <= 2,
];
assert(result.metrics.transferCorrect === positiveCorrect && close(result.metrics.transferAccuracy, learnerAccuracy), 'transfer metrics mismatch');
assert(result.metrics.persistenceCorrect === persistenceCorrect && result.metrics.equalWeightCorrect === equalWeightCorrect, 'baseline metric mismatch');
assert(result.metrics.controlAbstentions === controlAbstentions && result.metrics.controlFalseConfident === controlFalseConfident, 'control metric mismatch');
assert(result.accepted === checks.every(Boolean), 'acceptance decision mismatch');
assert(result.checks.length === 4 && result.checks.every((check: any, index: number) => check.passed === checks[index]), 'saved check rows mismatch');
console.log(`INDEPENDENT VERIFICATION PASSED · ${positiveCorrect}/24 weighted-reaction transfer · best baseline ${(baselineBest * 100).toFixed(1)}% · underidentified abstentions ${controlAbstentions}/12 · accepted=${result.accepted}`);
