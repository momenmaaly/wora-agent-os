/**
 * One recorded field 2.3 calibration pass.
 *
 * Reads the preregistration committed before this run, refuses to start if the
 * seed, the generator, the checker, a pinned file or the baseline source does
 * not match it, then runs one pass and writes the record.
 *
 * Usage, from api-server/:
 *   npx tsx src/scripts/field23-baseline-run.ts \
 *     --prereg=../docs/eval/prereg-field2.3-baseline-2026-12-09.json \
 *     --seed=20261209 \
 *     --out=../docs/eval/field2.3-baseline-run-2026-12-09.json
 *
 * The seed is revealed in the record. The commitment in the prereg is checked
 * against it, so a seed chosen after the fact is refused rather than recorded.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASELINE_SOLVER, solve } from '../os/eval/combinatorics-baseline.js';
import { runCalibration, sha256Hex, verifyPrereg, type Prereg, type Solver } from '../os/eval/field23-run.js';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repoRoot = path.resolve(apiRoot, '..');

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const hit = args.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

const preregPath = flag('prereg');
const seedText = flag('seed');
const outPath = flag('out');
if (!preregPath || !seedText || !outPath) {
  console.error('usage: field23-baseline-run.ts --prereg=<file> --seed=<integer> --out=<file>');
  process.exit(2);
}
const seed = Number(seedText);
if (!Number.isInteger(seed)) {
  console.error(`--seed must be an integer, got ${seedText}`);
  process.exit(2);
}

const preregFile = path.resolve(apiRoot, preregPath);
const preregSource = readFileSync(preregFile);
const prereg = JSON.parse(preregSource.toString('utf8')) as Prereg;
const preregSha256 = sha256Hex(preregSource);

const fileHashes: Record<string, string> = {};
for (const relative of Object.keys(prereg.pinned_files ?? {})) {
  fileHashes[relative] = sha256Hex(readFileSync(path.join(repoRoot, relative)));
}

const baselineRelative = 'api-server/src/os/eval/combinatorics-baseline.ts';
const baselineSha256 = sha256Hex(readFileSync(path.join(repoRoot, baselineRelative)));

// Throws, and the run does not happen, if anything moved after preregistration.
verifyPrereg({ prereg, seed, fileHashes, baselineSha256 });

const baseline: Solver = { id: BASELINE_SOLVER, solve };
const startedAt = new Date().toISOString();
let gitCommit: string | null = null;
try {
  gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
} catch {
  gitCommit = null;
}

const record = runCalibration({
  prereg,
  seed,
  solver: baseline,
  baselineSha256,
  preregSha256,
  startedAt,
  finishedAt: new Date().toISOString(),
  gitCommit,
});

writeFileSync(path.resolve(apiRoot, outPath), `${JSON.stringify(record, null, 2)}\n`);

console.log(JSON.stringify({
  prereg: prereg.id,
  seed: record.seed,
  seed_commitment_sha256: record.seed_commitment_sha256,
  checker: record.checker,
  generator: record.generator,
  baseline: record.baseline,
  threshold: record.threshold,
  counts: record.counts,
  score: record.score,
  threshold_met: record.threshold_met,
  verdict: record.verdict,
  git_commit: record.git_commit,
  written: outPath,
}, null, 2));
if (!record.threshold_met) process.exitCode = 1;
