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
  .update(readFileSync(join(here, 'PREREG.md'))).digest('hex');
check('prereg sha matches provenance', preregSha === results.provenance.preregSha256);
check('96 tasks', results.rows.length === 96);
check('abs strengthened 24', results.rows.filter((r) => r.family === 'abs_bilinear').length === 24);
check('maxmin 24', results.rows.filter((r) => r.family === 'maxmin_square').length === 24);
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
check('G3 shuffled discovery solved/FA zero',
  fam('discovery', null, null).every((r) => !r.arms.shuffled_diverse.solved
    && !r.arms.shuffled_diverse.falseAcceptance));
check('G3 supplied solved zero accepted<=1/family', (() => {
  const fams = [...new Set(results.rows.map((r) => `${r.group}:${r.family}`))];
  return fams.every((f) => {
    const rs = fam('discovery', f.split(':')[0], f.split(':')[1]);
    const su = stats(rs, 'supplied');
    return su.solved === 0 && su.accepted <= 1;
  });
})());
check('G4 caps', results.gate.G4.maxDiscoveryEvaluations <= 20_000_000
  && results.gate.G4.maxOracleQueries === 0
  && results.gate.G4.totalCountedEvaluations <= 7_000_000_000);
check('scan bound respected', results.rows.every((r) =>
  (r.arms.diverse_bounded.maxScannedPerDepth ?? 0) <= 2048
  && (r.arms.shuffled_diverse.maxScannedPerDepth ?? 0) <= 2048));
check('uncapped descriptive target+guard only', results.rows.every((r) =>
  r.group === 'discovery' ? !!r.arms.diverse_uncapped : !r.arms.diverse_uncapped));

const maxmin = fam('discovery', 'discovery', 'maxmin_square');
check('diverse maxmin solved', stats(maxmin, 'diverse_bounded').solved
  === results.criteria.discovery.diverseMaxminSolved);
check('old maxmin solved', stats(maxmin, 'old_beam').solved
  === results.criteria.discovery.oldMaxminSolved);
const pooled = fam('discovery', 'discovery', null);
check('pooled denominator 72', pooled.length === 72
  && results.criteria.discovery.diversePooledN === 72
  && results.criteria.discovery.diversePooledFloor === 45);
check('diverse pooled solved', stats(pooled, 'diverse_bounded').solved
  === results.criteria.discovery.diversePooledSolved);
check('beam diverged count', maxmin.filter((r) => r.beamDiverged).length
  === results.gate.G5.maxminBeamDiverged);
check('cap-skip task count', maxmin.filter((r) => r.capSkipTask).length
  === results.gate.G5.maxminCapSkipTasks);
check('replica matches frozen all maxmin',
  maxmin.every((r) => r.replicaOldMatchesFrozen === true));
check('signature evaluations counted 36/scanned',
  results.rows.filter((r) => r.subtest === 'discovery')
    .every((r) => r.arms.diverse_bounded.signatureEvaluations
      === r.arms.diverse_bounded.scannedCandidates * 36));
check('discovery oracle queries zero',
  results.rows.filter((r) => r.subtest === 'discovery')
    .every((r) => Object.values(r.arms).every((a) => (a.oracleQueries ?? 0) === 0)));

const failed = checks.filter(([, ok]) => !ok);
console.log(`${checks.length - failed.length}/${checks.length} checks pass`);
if (failed.length) { console.log('VERIFY FAILED'); process.exit(1); }
console.log('ALL CHECKS PASS');
