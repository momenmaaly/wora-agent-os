// Independent verification of results.json: recompute summaries,
// gates and criteria arithmetic from per-task rows; check seed
// formula, prereg hash, counts, denominators and caps. Does not
// rerun arms.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveSeed } from './generator.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const results = JSON.parse(readFileSync(join(here, 'results.json'), 'utf8'));
const checks = [];
const check = (name, ok) => { checks.push([name, ok]); if (!ok) console.log(`FAIL ${name}`); };

const preregSha = createHash('sha256')
  .update(readFileSync(join(here, 'PREREG-V2.md'))).digest('hex');
check('prereg sha matches provenance', preregSha === results.provenance.preregSha256);
check('196 tasks', results.rows.length === 196);
check('84 discovery tasks', results.rows.filter((r) => r.subtest === 'discovery').length === 84);
check('112 pipeline tasks', results.rows.filter((r) => r.subtest === 'pipeline').length === 112);
for (const r of results.rows) {
  if (deriveSeed(r.seedKind, r.index, results.provenance.seedDomain) !== r.seed) {
    check(`seed ${r.id}`, false);
  }
}
check('seed formula all rows', checks.every(([, ok]) => ok));

function stats(rows, arm) {
  const a = rows.map((r) => r.arms[arm]).filter(Boolean);
  return {
    n: a.length,
    solved: a.filter((x) => x.solved).length,
    accepted: a.filter((x) => x.accepted).length,
    falseAcceptance: a.filter((x) => x.falseAcceptance).length,
    evaluations: a.reduce((s, x) => s + x.evaluations, 0),
  };
}
const fam = (subtest, group, family) => results.rows.filter((r) => r.subtest === subtest
  && (group === null || r.group === group) && (family === null || r.family === family));

let summaryOk = true;
for (const [subtest, fams] of Object.entries(results.summary)) {
  for (const [key, arms] of Object.entries(fams)) {
    const rs = key === 'pooled'
      ? fam(subtest, null, null)
      : fam(subtest, key.split(':')[0], key.split(':')[1]);
    for (const [arm, s] of Object.entries(arms)) {
      const mine = stats(rs, arm);
      if (mine.n !== s.n || mine.solved !== s.solved
        || mine.falseAcceptance !== s.falseAcceptance
        || mine.evaluations !== s.evaluations) summaryOk = false;
    }
  }
}
check('summary arithmetic', summaryOk);

const oog = results.rows.filter((r) => r.group !== 'g0');
check('G1 oog certificates', oog.every((r) => r.certificate.matchingPrograms === 0));
check('G1 g0 certificates', fam('pipeline', 'g0', null)
  .every((r) => r.certificate.matchingPrograms >= 1));
check('G3 shuffled discovery solved/FA zero',
  fam('discovery', null, null).every((r) => !r.arms.shuffled_diverse.solved
    && !r.arms.shuffled_diverse.falseAcceptance));
check('G3 shuffled pipeline solved/FA zero',
  fam('pipeline', null, null).every((r) => !r.arms.shuffled_ecc.solved
    && !r.arms.shuffled_ecc.falseAcceptance));
check('G4 caps', results.gate.G4.maxPipelineEvaluations <= 6_000_000
  && results.gate.G4.maxDiscoveryEvaluations <= 20_000_000
  && results.gate.G4.maxOracleQueries <= 16
  && results.gate.G4.totalCountedEvaluations <= 8_000_000_000);

const maxmin = fam('discovery', 'discovery', 'maxmin_square');
check('diverse maxmin solved', stats(maxmin, 'diverse_beam').solved
  === results.criteria.discovery.diverseMaxminSolved);
check('old maxmin solved', stats(maxmin, 'old_beam').solved
  === results.criteria.discovery.oldMaxminSolved);
const pooled = fam('discovery', 'discovery', null);
check('pooled denominator 60', pooled.length === 60
  && results.criteria.discovery.diversePooledN === 60
  && results.criteria.discovery.diversePooledFloor === 38);
check('diverse pooled solved', stats(pooled, 'diverse_beam').solved
  === results.criteria.discovery.diversePooledSolved);
check('beam diverged count', maxmin.filter((r) => r.beamDiverged).length
  === results.gate.G5.maxminBeamDiverged);
check('cap-skip task count', maxmin.filter((r) => r.capSkipTask).length
  === results.gate.G5.maxminCapSkipTasks);
check('replica matches frozen all maxmin',
  maxmin.every((r) => r.replicaOldMatchesFrozen === true));
check('signature evaluations counted 36/scanned',
  results.rows.filter((r) => r.subtest === 'discovery')
    .every((r) => r.arms.diverse_beam.signatureEvaluations
      === r.arms.diverse_beam.scannedCandidates * 36));
check('discovery oracle queries zero',
  results.rows.filter((r) => r.subtest === 'discovery')
    .every((r) => Object.values(r.arms).every((a) => (a.oracleQueries ?? 0) === 0)));

const pipeStep = fam('pipeline', 'step', 'step_select');
check('pipeline stage1 count',
  pipeStep.filter((r) => r.arms.ecc_b.stage1Accept).length
    === results.criteria.pipelineAttribution.stage1Accepts);
check('ecc accepts train-exact', results.rows
  .filter((r) => r.arms.ecc_b?.accepted)
  .every((r) => r.arms.ecc_b.eccTrainAbsError === 0 && r.arms.ecc_b.eccProbesExact));

const failed = checks.filter(([, ok]) => !ok);
console.log(`${checks.length - failed.length}/${checks.length} checks pass`);
if (failed.length) { console.log('VERIFY FAILED'); process.exit(1); }
console.log('ALL CHECKS PASS');
