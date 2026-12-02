/**
 * Non-stationary causal intelligence proof run.
 *
 * Criteria are declared in `causal-nonstationary-lab.ts` (NS_CRITERIA) inside the module that
 * computes them. Exit 0 when every pre-registered check passes, 1 otherwise — a rejection is a
 * reported result, not a crash.
 */
import { writeFileSync } from 'node:fs';
import {
  NS_ARCHITECTURES, NS_CRITERIA, NS_HOLDOUT, NS_SEEDS, NS_STREAM_TYPES, NS_WINDOWS, NS_SAMPLES,
  runNonStationaryEvaluation, runNonStationaryFollowUp,
} from '../os/causal-nonstationary-lab.js';

const jsonFlag = process.argv.indexOf('--json');
const outputPath = jsonFlag >= 0 ? process.argv[jsonFlag + 1] : undefined;
const workspaceId = process.env['WORA_WORKSPACE_ID'] ?? 'causal-nonstationary-proof';

console.log(`non-stationary causal intelligence  seeds=${NS_SEEDS.join(',')}  environments=${NS_HOLDOUT.length}  types=${NS_STREAM_TYPES.length}  windows=${NS_WINDOWS}x${NS_SAMPLES}`);
console.log(`criteria ${JSON.stringify(NS_CRITERIA)}`);
const result = runNonStationaryEvaluation({ workspaceId, actor: 'causal-nonstationary-proof' });

console.log('');
console.log('architecture          detect  delay  falseAlarm   F1   type%   predErr  cover  abstPrec  adapt  retention');
for (const row of result.table) {
  console.log(
    `${row.architecture.padEnd(20)}${(row.detectionRate * 100).toFixed(0).padStart(6)}%`
    + `${Number.isNaN(row.meanDelay) ? '    -' : row.meanDelay.toFixed(1).padStart(6)}`
    + `${(row.falseAlarmRate * 100).toFixed(0).padStart(10)}%`
    + `${row.attributionF1.toFixed(2).padStart(6)}`
    + `${(row.classificationAccuracy * 100).toFixed(0).padStart(7)}%`
    + `${row.predictionMae.toFixed(3).padStart(9)}`
    + `${(row.coverage * 100).toFixed(0).padStart(7)}%`
    + `${(row.abstentionPrecision * 100).toFixed(0).padStart(9)}%`
    + `${row.adaptationWindows.toFixed(1).padStart(7)}`
    + `${row.invariantParameterError.toFixed(4).padStart(11)}`,
  );
}

console.log('');
console.log('detection and prediction by change type (mechanism-tracker)');
for (const entry of result.perType.filter((item) => item.architecture === 'mechanism-tracker')) {
  console.log(`  ${entry.type.padEnd(15)} detected ${entry.detected}/${entry.streams}  delay ${Number.isNaN(entry.delay) ? '-' : entry.delay.toFixed(1)}  prediction ${Number.isNaN(entry.predictionMae) ? '-' : entry.predictionMae.toFixed(3)}`);
}

console.log('');
console.log('paired contrasts on post-change prediction error (candidate vs baseline)');
for (const contrast of result.contrasts) {
  console.log(`  vs ${contrast.baseline.padEnd(21)} gain ${contrast.stat.meanGain.toFixed(3)}  ${contrast.stat.wins}W/${contrast.stat.losses}L/${contrast.stat.ties}T  t=${contrast.stat.pairedT.toFixed(2)}  p=${contrast.stat.pairedP.toFixed(5)}`);
}

console.log('');
console.log('transfer across environments');
for (const entry of result.transfer) {
  console.log(`  ${entry.strategy.padEnd(19)} changed ${entry.changed.toFixed(3)}  invariant ${entry.invariant.toFixed(3)}  prediction ${entry.predictionMae.toFixed(3)}  negativeTransfer ${entry.negativeTransfer.toFixed(3)}  retentionGain ${entry.retentionGain.toFixed(3)}`);
}

console.log('');
for (const check of result.checks) console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log('');
console.log(`verdict: ${result.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} (${result.checks.filter((x) => x.status === 'passed').length}/${result.checks.length}, ${(result.elapsedMs / 1000).toFixed(1)}s)`);
console.log(`master mission link: ${result.masterLink.linked ? `linked (${result.masterLink.milestoneId})` : `not linked (${result.masterLink.reason})`}`);

// Follow-up mission 4b: the three checks that mission 4 could not test as specified.
const followUp = runNonStationaryFollowUp({ workspaceId, actor: 'causal-nonstationary-proof' });
console.log('');
console.log('── follow-up 4b (declared after the run above) ──');
console.log(`calibration: withheld ${((1 - followUp.calibration.coverage) * 100).toFixed(1)}% of windows, materially wrong on ${(followUp.calibration.abstentionPrecision * 100).toFixed(0)}% of those`);
console.log(`adaptation  : ${followUp.adaptationByType.map((entry) => `${entry.type}=${Number.isNaN(entry.windows) ? '-' : entry.windows.toFixed(1)}`).join(' ')}`);
console.log(`achievable  : ${followUp.adaptationToAchievableFloor.map((entry) => `${entry.type}=${Number.isNaN(entry.windows) ? '-' : entry.windows.toFixed(1)}`).join(' ')}`);
for (const entry of followUp.transfer) console.log(`  ${entry.strategy.padEnd(19)} changed ${entry.changed.toFixed(3)}  invariant ${entry.invariant.toFixed(3)}  negativeTransfer ${entry.negativeTransfer.toFixed(3)}  retentionGain ${(entry.retentionGain * 100).toFixed(0)}%`);
for (const check of followUp.checks) console.log(`[${check.status === 'passed' ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`follow-up verdict: ${followUp.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} (${followUp.checks.filter((x) => x.status === 'passed').length}/${followUp.checks.length})`);

if (outputPath) {
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`wrote ${outputPath}`);
  const followPath = outputPath.replace(/\.json$/u, '-followup.json');
  writeFileSync(followPath, `${JSON.stringify(followUp, null, 2)}\n`, 'utf8');
  console.log(`wrote ${followPath}`);
}
process.exitCode = result.accepted ? 0 : 1;
