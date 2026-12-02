/**
 * Latent-confounder proof run.
 *
 * The criteria are declared in `causal-latent-lab.ts` (LATENT_CRITERIA) inside the module
 * that computes them, before any number below was produced. Exit code 0 when the candidate
 * is accepted, 1 when it is not — a rejection is a reported result, not a crash.
 */
import { writeFileSync } from 'node:fs';
import {
  LATENT_BUDGETS, LATENT_CRITERIA, LATENT_SEEDS, LATENT_SAMPLES, runLatentEvaluation,
} from '../os/causal-latent-lab.js';

const jsonFlag = process.argv.indexOf('--json');
const outputPath = jsonFlag >= 0 ? process.argv[jsonFlag + 1] : undefined;
const workspaceId = process.env['WORA_WORKSPACE_ID'] ?? 'causal-latent-proof';

console.log(`causal latent confounding  seeds=${LATENT_SEEDS.join(',')}  budgets=${LATENT_BUDGETS.join(',')}  samples=${LATENT_SAMPLES}`);
console.log(`criteria ${JSON.stringify(LATENT_CRITERIA)}`);
const result = runLatentEvaluation({ workspaceId, actor: 'causal-latent-proof' });

console.log('');
console.log('architecture                 b   falseDir  reversed  falseConf  correct   precision  circles');
for (const row of result.table) {
  console.log(
    `${row.architecture.padEnd(24)} ${String(row.budget).padEnd(3)}`
    + `${row.falseDirectional.toFixed(3).padStart(9)}${row.reversed.toFixed(3).padStart(10)}`
    + `${row.falseConfounding.toFixed(3).padStart(11)}${row.correctDirected.toFixed(3).padStart(9)}`
    + `${(row.precision * 100).toFixed(1).padStart(11)}%${row.circles.toFixed(2).padStart(9)}`,
  );
}

console.log('');
console.log('per family (mean per graph)');
for (const entry of result.perFamily) {
  console.log(`  ${entry.family.padEnd(18)} ${entry.architecture.padEnd(18)} falseDir ${entry.falseDirectional.toFixed(2)}  falseConf ${entry.falseConfounding.toFixed(2)}  correct ${entry.correctDirected.toFixed(2)}  circles ${entry.circles.toFixed(2)}`);
}

console.log('');
for (const check of result.checks) console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log('');
console.log(`verdict: ${result.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} (${result.checks.filter((x) => x.status === 'passed').length}/${result.checks.length}, ${(result.elapsedMs / 1000).toFixed(1)}s)`);
console.log(`master mission link: ${result.masterLink.linked ? `linked (${result.masterLink.milestoneId})` : `not linked (${result.masterLink.reason})`}`);

if (outputPath) {
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`wrote ${outputPath}`);
}
process.exitCode = result.accepted ? 0 : 1;
