/**
 * Mission 5 runner: causal reasoning under feedback.
 *
 *   npm run proof:causal:feedback [-- --json docs/causal/causal-feedback.json]
 *
 * Exit code 0 only when every pre-registered check passes.
 */
import { writeFileSync } from 'node:fs';
import {
  runFeedbackEvaluation, FB_CRITERIA, generateFeedbackEnv, equivalenceTwin, reducedForm,
  FB_SEEDS, FB_KINDS,
} from '../os/causal-feedback-lab.js';

const args = process.argv.slice(2);
const outputPath = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const workspaceId = 'causal-feedback-proof';

console.log('causal reasoning under feedback — mission 5');
console.log(`seeds ${FB_SEEDS.join(', ')} · ${FB_KINDS.length} environment kinds · 3 families · one soft intervention per node\n`);

const result = runFeedbackEvaluation({ workspaceId, actor: 'causal-feedback-proof' });

console.log(`streams ${result.streams} (${result.stableStreams} stable, ${result.unstableStreams} unstable)\n`);
const header = ['arm', 'effect', 'cover', 'assocF1', 'mechF1', 'exact', 'falseEdges', 'answersNoInterv'];
console.log(header.map((h, i) => h.padEnd(i === 0 ? 17 : 13)).join(''));
for (const row of result.table) {
  console.log([
    row.arm.padEnd(17),
    row.effectError.toFixed(3).padStart(13),
    row.effectCoverage.toFixed(2).padStart(13),
    row.associationF1.toFixed(2).padStart(13),
    row.mechanismF1.toFixed(2).padStart(13),
    row.mechanismExactRate.toFixed(2).padStart(13),
    String(row.falseMechEdges).padStart(13),
    row.answersWithoutIntervention.toFixed(2).padStart(13),
  ].join(''));
}

console.log('\nper environment kind (relative effect error / mechanism loop F1):');
for (const entry of result.perKind) {
  const parts = Object.entries(entry.arms).map(([arm, value]) => `${arm.slice(0, 12)}=${Number.isNaN(value.effectError) ? '-' : value.effectError.toFixed(2)}/${value.mechanismF1.toFixed(2)}`);
  console.log(`  ${entry.kind.padEnd(19)} n=${String(entry.streams).padStart(2)} loops=${entry.instantLoops}  ${parts.join('  ')}`);
}

const loopEnv = generateFeedbackEnv('equivalent-pair', FB_SEEDS[0]!);
const twin = equivalenceTwin(loopEnv);
const left = reducedForm(loopEnv), right = reducedForm({ ...loopEnv, b: twin.b, a: twin.a, omega: twin.omega });
console.log('\nthe identifiability boundary');
console.log(`  a system with ${loopEnv.instantLoops.size} instantaneous loop edges and its acyclic twin (0 loops):`);
console.log(`  max |reduced form difference| ${Math.max(...left.m.flatMap((row, i) => row.map((v, j) => Math.abs(v - right.m[i]![j]!)))).toExponential(1)}, max |noise covariance difference| ${Math.max(...left.sigma.flatMap((row, i) => row.map((v, j) => Math.abs(v - right.sigma[i]![j]!)))).toExponential(1)}`);
console.log(`  delayed loops from observation alone: F1 ${result.delayedStreamF1.toFixed(2)}; instantaneous loops from the same lag graph: F1 ${result.instantStreamAssociationF1.toFixed(2)}`);

console.log('\nstability');
console.log(`  ${result.stability.accuracy * 100}% of systems classified from the fitted spectral radius (${result.stability.stableStreams} stable, ${result.stability.unstableStreams} unstable)`);

console.log('\nhidden common cause, no loop anywhere');
for (const row of result.confounder) {
  console.log(`  ${row.arm.padEnd(17)} mechanism edges/stream ${row.mechanismEdgesPerStream.toFixed(2)}   lag cycles/stream ${row.associationEdgesPerStream.toFixed(2)}`);
}

console.log('\nregime change under feedback (refit/stale, lower is better)');
for (const row of result.regime) {
  console.log(`  ${row.mechanism.padEnd(10)} stale ${row.staleError.toFixed(3)}  refit ${row.refitError.toFixed(3)}  ratio ${row.ratio.toFixed(2)}`);
}

console.log('\npre-registered checks');
for (const check of result.checks) {
  console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
}
const passed = result.checks.filter((check) => check.status === 'passed').length;
console.log(`\nverdict: ${result.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} (${passed}/${result.checks.length})`);
void FB_CRITERIA;

if (outputPath) {
  writeFileSync(outputPath, `${JSON.stringify({ ...result, criteria: FB_CRITERIA }, null, 2)}\n`, 'utf8');
  console.log(`wrote ${outputPath}`);
}
process.exitCode = result.accepted ? 0 : 1;
