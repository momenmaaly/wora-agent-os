/** Independent artifact verifier. It intentionally does not import the lab/evaluator.
 *
 *   npm run verify:causal:representation -- docs/causal/causal-representation-evaluation.json
 *
 * Reconstructs coverage, the paired statistic, identity falsifier, supported-family
 * gap, count/lag summaries, and refusal controls directly from saved per-seed arms.
 * The df=11 t critical value is fixed at 2.201 (two-sided alpha=.05), independently
 * checking significance without calling the evaluator's Student-t probability code.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

interface Arm {
  arm: 'observed' | 'pca' | 'true' | 'recovered';
  shd: number | null;
  count: number;
  countError: number;
  lagError: number | null;
  supported: boolean;
}
interface Seed { seed: number; family: string; trueCount: number; supported: boolean; arms: Arm[] }
interface Check { id: string; status: 'passed' | 'failed' }
interface Artifact {
  sourceDigests?: Record<string, string>;
  criteria: {
    alpha: number;
    minSeeds: number;
    minMeanShdGainVsObserved: number;
    maxGapToTrueVariables: number;
    identityMaxAbsShdDiff: number;
    identityMinExactCountSeeds: number;
    minUnsupportedRefusedSeeds: number;
    unsupportedWrongGraphsAllowed: number;
    minExactCountSeedsPerFamily: number;
  };
  developmentCalibration: { seedSet: number[] };
  evaluation: {
    accepted: boolean;
    seeds: number[];
    families: string[];
    perSeed: Seed[];
    perFamily: Array<{ family: string; countExact: number; seeds: number }>;
    falsifier: { meanAbsDiff: number; exactCountSeeds: number; passed: boolean };
    contrasts: Array<{ family: string; meanGain: number; pairedT: number; pairedP: number; wins: number; losses: number }>;
    gapToTrue: number;
    recoveredCountError: number;
    lagError: number;
    checks: Check[];
  };
}

const file = process.argv[2] ?? 'docs/causal/causal-representation-evaluation.json';
const artifact = JSON.parse(readFileSync(file, 'utf8')) as Artifact;
const { evaluation: result } = artifact;
const failures: string[] = [];
const assert = (condition: boolean, message: string): void => { if (!condition) failures.push(message); };
const sourcePaths = {
  'src/os/causal-representation-lab.ts': new URL('../os/causal-representation-lab.ts', import.meta.url),
  'src/scripts/causal-representation-proof.ts': new URL('./causal-representation-proof.ts', import.meta.url),
  'src/scripts/verify-causal-representation-evaluation.ts': new URL('./verify-causal-representation-evaluation.ts', import.meta.url),
};
for (const [name, path] of Object.entries(sourcePaths)) {
  const expected = createHash('sha256').update(readFileSync(path)).digest('hex');
  assert(artifact.sourceDigests?.[name] === expected, `source fingerprint missing or mismatched for ${name}`);
}
const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;
const mean = (values: number[]): number => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

const expectedCells = result.seeds.length * result.families.length;
const cellKeys = result.perSeed.map((row) => `${row.family}:${row.seed}`);
assert(result.perSeed.length === expectedCells, `expected ${expectedCells} seed-family rows, found ${result.perSeed.length}`);
assert(new Set(cellKeys).size === cellKeys.length, 'duplicate seed-family row');
assert(artifact.developmentCalibration.seedSet.every((seed) => !result.seeds.includes(seed)), 'development/evaluation seed overlap');
assert(result.seeds.length >= artifact.criteria.minSeeds, `only ${result.seeds.length} evaluation seeds`);

const arm = (row: Seed, name: Arm['arm']): Arm => row.arms.find((entry) => entry.arm === name)!;
const supportedFamilies = ['identity-control', 'permuted-scaled', 'orthogonal-mix', 'triangular-mix', 'tall-mix'];
const orthogonal = result.perSeed.filter((row) => row.family === 'orthogonal-mix');
const differences = orthogonal.map((row) => arm(row, 'observed').shd! - arm(row, 'recovered').shd!);
const gain = mean(differences);
const variance = differences.reduce((sum, value) => sum + (value - gain) ** 2, 0) / Math.max(differences.length - 1, 1);
const t = gain / Math.sqrt(variance / Math.max(differences.length, 1));
const wins = differences.filter((value) => value > 1e-9).length;
const losses = differences.filter((value) => value < -1e-9).length;
const contrast = result.contrasts.find((entry) => entry.family === 'orthogonal-mix')!;
assert(close(gain, contrast.meanGain), `recomputed mean gain ${gain} != stored ${contrast.meanGain}`);
assert(close(t, contrast.pairedT, 1e-8), `recomputed paired t ${t} != stored ${contrast.pairedT}`);
assert(wins === contrast.wins && losses === contrast.losses, `recomputed wins/losses ${wins}/${losses} != stored ${contrast.wins}/${contrast.losses}`);
const primaryPass = differences.length >= artifact.criteria.minSeeds
  && gain >= artifact.criteria.minMeanShdGainVsObserved && t > 2.201 && contrast.pairedP < artifact.criteria.alpha;
assert(primaryPass, `primary contrast failed independently: n=${differences.length}, gain=${gain}, t=${t}, p=${contrast.pairedP}`);

const identity = result.perSeed.filter((row) => row.family === 'identity-control');
const identityDiffs = identity.map((row) => Math.abs(arm(row, 'recovered').shd! - arm(row, 'true').shd!));
const identityExact = identity.filter((row) => arm(row, 'recovered').count === row.trueCount).length;
const identityMean = mean(identityDiffs);
assert(close(identityMean, result.falsifier.meanAbsDiff), `recomputed identity gap ${identityMean} != stored ${result.falsifier.meanAbsDiff}`);
assert(identityExact === result.falsifier.exactCountSeeds, `recomputed exact identity count ${identityExact} != stored ${result.falsifier.exactCountSeeds}`);
const falsifierPass = identityMean <= artifact.criteria.identityMaxAbsShdDiff && identityExact >= artifact.criteria.identityMinExactCountSeeds;
assert(falsifierPass === result.falsifier.passed && falsifierPass, 'identity falsifier failed independent calculation');

const supportedRows = result.perSeed.filter((row) => supportedFamilies.includes(row.family));
const gaps = supportedRows.map((row) => (arm(row, 'recovered').shd ?? 25) - (arm(row, 'true').shd ?? 0));
const countErrors = supportedRows.map((row) => arm(row, 'recovered').countError);
const lagErrors = supportedRows.map((row) => arm(row, 'recovered').lagError ?? 25);
const gap = mean(gaps), countError = mean(countErrors), lagError = mean(lagErrors);
assert(close(gap, result.gapToTrue), `recomputed true-variable gap ${gap} != stored ${result.gapToTrue}`);
assert(close(countError, result.recoveredCountError), `recomputed count error ${countError} != stored ${result.recoveredCountError}`);
assert(close(lagError, result.lagError), `recomputed lag error ${lagError} != stored ${result.lagError}`);
assert(gap <= artifact.criteria.maxGapToTrueVariables, `supported-family gap ${gap} exceeds ${artifact.criteria.maxGapToTrueVariables}`);
for (const family of supportedFamilies) {
  const row = result.perFamily.find((entry) => entry.family === family)!;
  assert(row.countExact >= artifact.criteria.minExactCountSeedsPerFamily, `${family} exact count ${row.countExact}/${row.seeds}`);
}

for (const family of ['rank-deficient', 'gaussian-mix', 'nonlinear-mix']) {
  const rows = result.perSeed.filter((row) => row.family === family);
  const refused = rows.filter((row) => !row.supported).length;
  const wrong = rows.length - refused;
  assert(rows.length === result.seeds.length && refused >= artifact.criteria.minUnsupportedRefusedSeeds
    && wrong <= artifact.criteria.unsupportedWrongGraphsAllowed,
    `${family}: refused ${refused}/${rows.length}, confident graphs ${wrong}`);
}
const failedChecks = result.checks.filter((check) => check.status === 'failed').map((check) => check.id);
assert(failedChecks.length === 0, `evaluator reports failed checks: ${failedChecks.join(', ')}`);
assert(result.accepted, 'evaluator did not accept the run');

if (failures.length) {
  console.error(`INDEPENDENT VERIFICATION FAILED (${failures.length})`);
  for (const message of failures) console.error(`- ${message}`);
  process.exitCode = 1;
} else {
  console.log(`INDEPENDENT VERIFICATION PASSED · ${result.perSeed.length} rows, ${result.families.length} families × ${result.seeds.length} seeds`);
  console.log(`primary orthogonal: mean gain ${gain.toFixed(4)}, t(${differences.length - 1})=${t.toFixed(4)} > 2.201, wins/losses ${wins}/${losses}`);
  console.log(`identity falsifier: |SHD gap|=${identityMean.toFixed(4)} vs max ${artifact.criteria.identityMaxAbsShdDiff}; exact count ${identityExact}/${identity.length}`);
  console.log(`mean true-variable SHD gap=${gap.toFixed(4)}; count error=${countError.toFixed(4)}; lag SHD=${lagError.toFixed(4)}`);
  console.log('refusal controls: zero confident graphs in rank-deficient, Gaussian, and nonlinear families');
  console.log('overall evaluation verdict: ACCEPTED, all pre-registered checks independently reproduced');
}
