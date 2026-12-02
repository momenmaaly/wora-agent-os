/**
 * Reproducible benchmark for the interventional causal discovery lab.
 *
 * Usage: npm run proof:causal [-- --json out.json]
 *
 * Prints the full architecture x budget table, the paired per-seed contrasts, the
 * per-family breakdown, the falsification control and every pre-registered check.
 * Exit code is 0 when the evaluation ran, 1 when a check failed — a failing check is
 * a reported result, not a crash.
 */
import { writeFileSync } from 'node:fs';
import {
  CAUSAL_ARCHITECTURES, CAUSAL_BUDGETS, CAUSAL_CRITERIA, CAUSAL_SCHEMA_VERSION, CAUSAL_SEEDS,
  causalSnapshot, causalSmoke, runCausalEvaluation,
} from '../os/causal-lab.js';

const jsonFlag = process.argv.indexOf('--json');
const outputPath = jsonFlag >= 0 ? process.argv[jsonFlag + 1] : undefined;

const workspaceId = process.env['WORA_WORKSPACE_ID'] ?? 'causal-proof';
const pad = (value: string, width: number): string => value.padEnd(width);
const num = (value: number): string => value.toFixed(2);

console.log(`WORA causal discovery proof  schema=${CAUSAL_SCHEMA_VERSION}  seeds=${CAUSAL_SEEDS.length}  budgets=${CAUSAL_BUDGETS.join(',')}`);
console.log(`criteria ${JSON.stringify(CAUSAL_CRITERIA)}`);
console.log('');

const smoke = causalSmoke();
console.log('architecture            budget      SHD   effect-MAE');
for (const row of smoke) {
  console.log(`${pad(row.architecture, 23)} ${pad(String(row.budget), 6)} ${num(row.shd).padStart(7)} ${num(row.effectMae).padStart(12)}`);
}
console.log('');

const result = runCausalEvaluation({ workspaceId, actor: 'causal-proof' });

console.log(`analytic chance level (no intervention possible): ${num(result.chanceShd)}`);
console.log('');
console.log('architecture            budget    SHD   effect-MAE  exact  ambiguity  resolved');
for (const row of result.table) {
  const total = result.seeds.length * 4;
  console.log(`${pad(row.architecture, 23)} ${pad(String(row.budget), 6)} ${num(row.shd).padStart(7)} ${num(row.effectMae).padStart(11)} ${`${row.exactRecovery}/${total}`.padStart(7)} ${num(row.ambiguity).padStart(10)} ${num(row.orientationAccuracy).padStart(9)}`);
}
console.log('');
console.log('per-family SHD (tight budget vs observational):');
for (const row of result.perFamily) {
  console.log(`  ${pad(row.family, 12)} ${pad(row.architecture, 23)} ${num(row.shd).padStart(6)}`);
}
console.log('');
console.log('paired contrasts (same graphs, same data stream):');
for (const contrast of result.contrasts) {
  console.log(`  vs ${pad(contrast.baselineArchitecture, 22)} mean gain ${num(contrast.meanGain).padStart(5)}  ${contrast.wins}W/${contrast.losses}L/${contrast.ties}T  sign p=${contrast.signTestP.toFixed(3)}  paired t=${contrast.pairedT.toFixed(2)} (p=${contrast.pairedP.toFixed(4)})`);
}
console.log('');
console.log('per-seed SHD for the headline contrast:');
for (const row of result.contrasts[0]!.perSeed) {
  console.log(`  seed ${String(row.seed).padEnd(5)} active ${num(row.candidate)}   random ${num(row.baseline)}   gain ${num(row.baseline - row.candidate)}`);
}
console.log('');
for (const check of result.checks) console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log('');
console.log(`verdict: ${result.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'}  (${result.checks.filter((check) => check.status === 'passed').length}/${result.checks.length} checks passed, ${(result.elapsedMs / 1000).toFixed(1)}s)`);
console.log(`architectures: ${CAUSAL_ARCHITECTURES.join(', ')}`);
console.log(`snapshot: ${JSON.stringify(causalSnapshot(workspaceId))}`);

if (outputPath) {
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`wrote ${outputPath}`);
}

process.exitCode = result.accepted ? 0 : 1;
