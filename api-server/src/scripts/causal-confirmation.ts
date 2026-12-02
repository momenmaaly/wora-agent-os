/**
 * Fresh-seed confirmation of the causal targeting claim.
 *
 * The criterion is declared in `causal-lab.ts` (CAUSAL_CONFIRMATION_CRITERIA) and was
 * committed before this script was first executed, so the ordering is visible in history.
 * Exit code 0 when confirmed, 1 when not — a failed confirmation is a reported result.
 */
import { writeFileSync } from 'node:fs';
import { CAUSAL_CONFIRMATION_CRITERIA, CAUSAL_FRESH_SEEDS, runCausalConfirmation } from '../os/causal-lab.js';

const jsonFlag = process.argv.indexOf('--json');
const outputPath = jsonFlag >= 0 ? process.argv[jsonFlag + 1] : undefined;
const workspaceId = process.env['WORA_WORKSPACE_ID'] ?? 'causal-confirmation';

console.log(`causal confirmation  seeds=${CAUSAL_FRESH_SEEDS.join(',')}  budget=${CAUSAL_CONFIRMATION_CRITERIA.budget}`);
console.log(`criteria ${JSON.stringify(CAUSAL_CONFIRMATION_CRITERIA)}`);
const result = runCausalConfirmation({ workspaceId, actor: 'causal-confirmation' });
const c = result.contrast;
console.log('');
console.log(`candidate ${c.candidateShd.toFixed(3)}  random ${c.baselineShd.toFixed(3)}  mean gain ${c.meanGain.toFixed(3)}`);
console.log(`primary (paired t): t=${c.pairedT.toFixed(2)} p=${c.pairedP.toFixed(5)}`);
console.log(`secondary (sign):   ${c.wins}W/${c.losses}L/${c.ties}T p=${c.signTestP.toFixed(3)}`);
console.log(`vs exact observational: mean gain ${result.observational.meanGain.toFixed(2)} (p=${result.observational.pairedP.toFixed(5)})`);
console.log('');
for (const row of c.perSeed) console.log(`  seed ${String(row.seed).padEnd(5)} active ${row.candidate.toFixed(2)}  random ${row.baseline.toFixed(2)}  gain ${(row.baseline - row.candidate).toFixed(2)}`);
console.log('');
for (const check of result.checks) console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log('');
console.log(`verdict: ${result.confirmed ? 'CONFIRMED' : 'NOT CONFIRMED'} (${result.checks.filter((x) => x.status === 'passed').length}/${result.checks.length}, ${(result.elapsedMs / 1000).toFixed(1)}s)`);
if (outputPath) {
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`wrote ${outputPath}`);
}
process.exitCode = result.confirmed ? 0 : 1;
