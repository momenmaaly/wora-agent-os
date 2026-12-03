/** Mission 6 full pre-registered proof runner.
 *
 *   npm run proof:causal:representation [-- --json docs/causal/causal-representation-evaluation.json]
 *
 * Exit code 0 only when every pre-registered check passes. A failed verdict is
 * intentional evidence and must not be turned into a passing exit by weakening
 * criteria or choosing a different seed set.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  REP_CRITERIA, REP_DEV_SEEDS, REP_FAMILIES, REP_OBSERVED_BASIS_ALPHA, REP_NONLINEAR_THRESHOLD,
  REP_NONLINEAR_VALIDATION_THRESHOLD,
  REP_SEEDS, REP_SUPPORTED_FAMILIES, REP_TRAIN_FRACTION, REP_UNSUPPORTED_FAMILIES,
  __internals, generateRepInstance, runRepresentationEvaluation,
} from '../os/causal-representation-lab.js';
import { mulberry32 } from '../os/causal-lab.js';

const args = process.argv.slice(2);
const outputPath = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const workspaceId = process.env['WORA_WORKSPACE_ID'] ?? 'causal-representation-proof';

function devCalibration() {
  const nonlinearity = REP_FAMILIES.map((family) => {
    const fullValues = REP_DEV_SEEDS.map((seed) => {
      const instance = generateRepInstance(seed, family);
      return __internals.maxLevelResidualDependence(instance.observedSeries);
    }).sort((a, b) => a - b);
    const heldOutValues = REP_DEV_SEEDS.map((seed) => {
      const instance = generateRepInstance(seed, family);
      const split = Math.floor(instance.observedSeries.length * REP_TRAIN_FRACTION);
      return __internals.maxLevelResidualDependence(instance.observedSeries.slice(split));
    }).sort((a, b) => a - b);
    return {
      family,
      role: REP_SUPPORTED_FAMILIES.includes(family) ? 'supported-control' : REP_UNSUPPORTED_FAMILIES.includes(family) ? 'unsupported-control' : 'other',
      minimum: fullValues[0]!, median: fullValues[Math.floor(fullValues.length / 2)]!, maximum: fullValues.at(-1)!,
      aboveFixedThreshold: fullValues.filter((value) => value > REP_NONLINEAR_THRESHOLD).length,
      heldOutMinimum: heldOutValues[0]!, heldOutMaximum: heldOutValues.at(-1)!,
      heldOutAboveThreshold: heldOutValues.filter((value) => value > REP_NONLINEAR_VALIDATION_THRESHOLD).length,
      seeds: REP_DEV_SEEDS.length,
    };
  });
  const rawIndependence = ['identity-control', 'permuted-scaled', 'orthogonal-mix', 'triangular-mix'].map((family) => {
    const values = REP_DEV_SEEDS.map((seed) => {
      const instance = generateRepInstance(seed, family as typeof REP_FAMILIES[number]);
      const split = Math.floor(instance.observedSeries.length * REP_TRAIN_FRACTION);
      const validationFit = __internals.fitVar(instance.observedSeries.slice(split));
      if (!validationFit) throw new Error(`validation VAR failed for ${family}/${seed}`);
      return __internals.independenceGate(validationFit.residuals, mulberry32(seed * 53 + 17), 199, REP_OBSERVED_BASIS_ALPHA).pValue;
    });
    return {
      family, minP: Math.min(...values), maxP: Math.max(...values),
      acceptedAsObservedBasis: values.filter((p) => p > REP_OBSERVED_BASIS_ALPHA).length,
      seeds: values.length,
    };
  });
  return {
    seedSet: REP_DEV_SEEDS,
    nonlinearity: { fixedThreshold: REP_NONLINEAR_THRESHOLD, heldOutThreshold: REP_NONLINEAR_VALIDATION_THRESHOLD, trainFraction: REP_TRAIN_FRACTION, metric: 'max absolute correlation of lagged observed level squared and VAR innovation squared', rows: nonlinearity },
    observedBasisGate: { trainFraction: REP_TRAIN_FRACTION, alpha: REP_OBSERVED_BASIS_ALPHA, permutations: 199, validationSet: 'remaining contiguous rows', rows: rawIndependence },
  };
}

console.log('causal representation discovery — Mission 6');
console.log(`development seeds ${REP_DEV_SEEDS.join(', ')} (calibration only)`);
console.log(`evaluation seeds ${REP_SEEDS.join(', ')} · ${REP_FAMILIES.length} families · CPU only`);
console.log(`fixed criteria: ${REP_CRITERIA.primary}; identity falsifier ≤ ${REP_CRITERIA.identityMaxAbsShdDiff} SHD and exact count ≥ ${REP_CRITERIA.identityMinExactCountSeeds}/12\n`);

const calibration = devCalibration();
console.log(`development-only nonlinearity calibration (threshold ${REP_NONLINEAR_THRESHOLD}; not an acceptance criterion)`);
for (const row of calibration.nonlinearity.rows) console.log(`  ${row.family.padEnd(18)} ${row.role.padEnd(20)} full ${row.minimum.toFixed(3)}–${row.maximum.toFixed(3)} (${row.aboveFixedThreshold}/${row.seeds}); held-out ${row.heldOutMinimum.toFixed(3)}–${row.heldOutMaximum.toFixed(3)} (>${REP_NONLINEAR_VALIDATION_THRESHOLD}: ${row.heldOutAboveThreshold}/${row.seeds})`);
console.log(`\ndevelopment-only observed-basis gate calibration (train ${REP_TRAIN_FRACTION.toFixed(2)}, alpha ${REP_OBSERVED_BASIS_ALPHA}, held-out innovations)`);
for (const row of calibration.observedBasisGate.rows) console.log(`  ${row.family.padEnd(18)} p-range ${row.minP.toFixed(3)}–${row.maxP.toFixed(3)} · accepted as observed basis=${row.acceptedAsObservedBasis}/${row.seeds}`);

const result = runRepresentationEvaluation({ workspaceId, actor: 'causal-representation-proof' });
console.log(`\nelapsed ${result.elapsedMs} ms · verdict ${result.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'}`);
for (const family of result.perFamily) {
  console.log(`${family.family.padEnd(18)} recovered=${family.recoveredShd === null ? 'abstain' : family.recoveredShd.toFixed(2)} observed=${family.observedShd.toFixed(2)} PCA=${family.pcaShd.toFixed(2)} true=${family.trueShd.toFixed(2)} count=${family.countExact}/${family.seeds} refused=${family.unsupportedRate.toFixed(2)}`);
}
console.log('\npre-registered checks');
for (const check of result.checks) console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`\nidentity falsifier: mean absolute SHD gap ${result.falsifier.meanAbsDiff.toFixed(4)}, exact count ${result.falsifier.exactCountSeeds}/${result.falsifier.seeds}`);
console.log(`primary orthogonal contrast: recovered ${result.contrasts.find((entry) => entry.family === 'orthogonal-mix')?.candidateShd.toFixed(2)}, observed ${result.contrasts.find((entry) => entry.family === 'orthogonal-mix')?.baselineShd.toFixed(2)}`);
console.log('No criterion is changed based on this result.');

if (outputPath) {
  const sourcePaths = {
    'src/os/causal-representation-lab.ts': new URL('../os/causal-representation-lab.ts', import.meta.url),
    'src/scripts/causal-representation-proof.ts': new URL('./causal-representation-proof.ts', import.meta.url),
    'src/scripts/verify-causal-representation-evaluation.ts': new URL('./verify-causal-representation-evaluation.ts', import.meta.url),
  };
  const sourceDigests = Object.fromEntries(Object.entries(sourcePaths).map(([name, path]) => [name, createHash('sha256').update(readFileSync(path)).digest('hex')]));
  writeFileSync(outputPath, `${JSON.stringify({ sourceDigests, criteria: REP_CRITERIA, developmentCalibration: calibration, evaluation: result }, null, 2)}\n`, 'utf8');
  console.log(`wrote ${outputPath}`);
}
process.exitCode = result.accepted ? 0 : 1;
