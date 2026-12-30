// Independent verification of results.json: recompute summaries,
// strata, gates and criteria arithmetic from per-task rows; check
// seed formula, prereg hash, counts, denominators, caps and arm
// scope. Does not rerun arms.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveSeed, inRangeStratum } from './generator.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const results = JSON.parse(readFileSync(join(here, 'results.json'), 'utf8'));
const checks = [];
const check = (name, ok) => { checks.push([name, ok]); if (!ok) console.log(`FAIL ${name}`); };

const preregSha = createHash('sha256')
  .update(readFileSync(join(here, 'PREREG.md'))).digest('hex');
check('prereg sha matches provenance', preregSha === results.provenance.preregSha256);
check('prereg sha is frozen 54827e23...',
  preregSha === '54827e23d89c53abed2282e5944d707da83dc8dd852b19bcd928c1c2e3105153');
check('96 tasks', results.rows.length === 96);
check('abs 48', results.rows.filter((r) => r.family === 'abs_bilinear').length === 48);
check('maxmin 24', results.rows.filter((r) => r.family === 'maxmin_square').length === 24);
check('step 24', results.rows.filter((r) => r.family === 'step_select').length === 24);
check('seed domain', results.provenance.seedDomain === 'wora-abs-retention-cap2-v1');
check('base commit', results.provenance.baseCommit
  === 'eb95d1f0d17bb48cb25bfd78b91078f8adff8882');
let seedsOk = true;
for (const r of results.rows) {
  if (deriveSeed(r.seedKind, r.index, results.provenance.seedDomain) !== r.seed) seedsOk = false;
  if (r.inRange !== inRangeStratum(r.params)) seedsOk = false;
  if (r.stratum !== (r.inRange ? 'in' : 'out')) seedsOk = false;
}
check('seed formula + stratum all rows', seedsOk);
check('llm NOT RUN', results.labels.llm === 'NOT RUN'
  && results.provenance.armsNotRun.llm_assisted.includes('NOT RUN'));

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
const fam = (group, family) => results.rows.filter((r) => r.group === group
  && (family === null || r.family === family));

// Arm scope per PREREG section 3.
check('arm scope abs', fam('discovery', 'abs_bilinear').every((r) => [
  'old_base', 'diverse_cap8', 'diverse_cap2',
  'shuffled_diverse_cap2', 'empty', 'retrieval', 'supplied',
  'wrong_lib_diverse_cap2', 'random_lib_diverse_cap2', 'reuse_canonical',
].every((a) => r.arms[a])));
check('arm scope maxmin', fam('discovery', 'maxmin_square').every((r) => [
  'old_base', 'diverse_cap8', 'diverse_cap2',
  'shuffled_diverse_cap2', 'empty', 'retrieval', 'supplied',
].every((a) => r.arms[a]) && !r.arms.wrong_lib_diverse_cap2
  && !r.arms.reuse_canonical));
check('arm scope step', fam('step_guard', 'step_select').every((r) => [
  'diverse_cap2', 'shuffled_diverse_cap2', 'empty', 'retrieval', 'supplied',
].every((a) => r.arms[a]) && !r.arms.old_base && !r.arms.diverse_cap8));
check('signatureCap + base-range flags', results.rows.every((r) => (
  (r.arms.diverse_cap2?.signatureCap === 2)
  && (r.arms.shuffled_diverse_cap2?.signatureCap === 2)
  && (!r.arms.diverse_cap8 || r.arms.diverse_cap8.signatureCap === 8)
  && Object.values(r.arms).every((a) => a.expandedXZ === false
    || a.expandedXZ === undefined))));

// Summary + strata arithmetic.
let summaryOk = true;
for (const [key, arms] of Object.entries(results.summary.discovery)) {
  const rs = fam(key.split(':')[0], key.split(':')[1]);
  for (const [arm, s] of Object.entries(arms)) {
    const mine = stats(rs, arm);
    if (mine.n !== s.n || mine.solved !== s.solved
      || mine.falseAcceptance !== s.falseAcceptance
      || mine.evaluations !== s.evaluations) summaryOk = false;
  }
}
check('summary arithmetic', summaryOk);
let strataOk = true;
for (const [family, strata] of Object.entries(results.summary.strata)) {
  for (const [stratum, v] of Object.entries(strata)) {
    const rs = results.rows.filter((r) => r.family === family && r.stratum === stratum);
    if (rs.length !== v.n) strataOk = false;
    for (const [arm, s] of Object.entries(v.arms)) {
      const mine = stats(rs, arm);
      if (mine.n !== s.n || mine.solved !== s.solved
        || mine.falseAcceptance !== s.falseAcceptance) strataOk = false;
    }
  }
}
check('strata arithmetic', strataOk);

// Gates.
check('G1 certificates', results.rows.every((r) => r.certificate.matchingPrograms === 0
  && r.certificate.programsEnumerated === 45969));
check('G2 leakage', results.gate.G2.overlap === 0
  && results.gate.G2.exactKeyHits === 0
  && results.gate.G2.constantTraining === 0
  && results.gate.G2.shufflePermutationFailures === 0
  && results.gate.G2.seedAuditOk === true);
check('G3 shuffled solved/FA zero', results.rows.every((r) =>
  !r.arms.shuffled_diverse_cap2.solved
  && !r.arms.shuffled_diverse_cap2.falseAcceptance));
check('G3 supplied solved zero accepted<=1/family', (() => {
  const fams = [...new Set(results.rows.map((r) => `${r.group}:${r.family}`))];
  return fams.every((f) => {
    const su = stats(fam(f.split(':')[0], f.split(':')[1]), 'supplied');
    return su.solved === 0 && su.accepted <= 1;
  });
})());
check('G3 empty excess bounds', (() => {
  const fams = [...new Set(results.rows.map((r) => `${r.group}:${r.family}`))];
  let pooled = 0;
  for (const f of fams) {
    const rs = fam(f.split(':')[0], f.split(':')[1]);
    const mean = rs.reduce((s, r) => s + r.arms.empty.excessOverMode, 0) / rs.length;
    if (mean > 0.05) return false;
    pooled += mean * rs.length;
  }
  return pooled / results.rows.length <= 0.025;
})());
check('G4 caps + envelope 9e9', results.gate.G4.maxDiscoveryEvaluations <= 20_000_000
  && results.gate.G4.maxOracleQueries === 0
  && results.gate.G4.totalCountedEvaluations <= 9_000_000_000
  && results.gate.G4.envelope === 9_000_000_000);
check('G4 total recount', (() => {
  let total = results.provenance.wrongConstructionEvals;
  for (const r of results.rows) {
    total += r.certificate.evaluations;
    total += r.replicaEvaluations ?? 0;
    for (const a of Object.values(r.arms)) total += a.evaluations;
  }
  return total === results.gate.G4.totalCountedEvaluations;
})());
check('scan bound respected', results.rows.every((r) =>
  Object.values(r.arms).every((a) => (a.maxScannedPerDepth ?? 0) <= 2048)));
check('signature evaluations counted 36/scanned', results.rows.every((r) =>
  Object.values(r.arms).every((a) => a.scannedCandidates === null
    || a.scannedCandidates === undefined
    || a.signatureEvaluations === a.scannedCandidates * 36)));
check('oracle queries zero', results.rows.every((r) =>
  Object.values(r.arms).every((a) => (a.oracleQueries ?? 0) === 0)));

const abs = fam('discovery', 'abs_bilinear');
const absIn = abs.filter((r) => r.stratum === 'in');
const absOut = abs.filter((r) => r.stratum === 'out');
const maxmin = fam('discovery', 'maxmin_square');
const step = fam('step_guard', 'step_select');
check('G5 strata counts', results.gate.G5.absInRange === absIn.length
  && results.gate.G5.absOutOfRange === absOut.length);
check('G5 beam diverged count', abs.filter((r) => r.beamDiverged).length
  === results.gate.G5.absBeamDiverged);
check('G5 cap-skip task count', abs.filter((r) => r.capSkipTask).length
  === results.gate.G5.absCapSkipTasks);
check('G5 replica matches frozen all maxmin',
  maxmin.every((r) => r.replicaOldMatchesFrozen === true)
  && results.gate.G5.replicaOldMatchesFrozen === 24);
check('G5 pass recount', results.gate.G5.pass === (absIn.length >= 16
  && absOut.length >= 16
  && abs.filter((r) => r.beamDiverged).length >= 8
  && abs.filter((r) => r.capSkipTask).length >= 8
  && maxmin.every((r) => r.replicaOldMatchesFrozen)));

// Criteria recount (PREREG section 5).
const c = results.criteria.absRetentionCap2;
const cap2Abs = stats(abs, 'diverse_cap2');
const cap8Abs = stats(abs, 'diverse_cap8');
const cap2In = stats(absIn, 'diverse_cap2');
const cap8In = stats(absIn, 'diverse_cap8');
const obIn = stats(absIn, 'old_base');
const cap2Out = stats(absOut, 'diverse_cap2');
const cap8Out = stats(absOut, 'diverse_cap8');
const cap2Mm = stats(maxmin, 'diverse_cap2');
const cap8Mm = stats(maxmin, 'diverse_cap8');
const cap2Step = stats(step, 'diverse_cap2');
const stepSuccess = step.filter((r) => r.arms.diverse_cap2.solved
  || !r.arms.diverse_cap2.accepted).length;
check('criteria in-range repair', c.items.inRangeRepair.pass
  === (cap2In.solved >= cap8In.solved + 4
    && absIn.length > 0 && cap2In.solved / absIn.length >= 0.7)
  && c.items.inRangeRepair.cap2InSolved === cap2In.solved
  && c.items.inRangeRepair.cap8InSolved === cap8In.solved);
check('criteria overall abs', c.items.overallAbs.pass
  === (cap2Abs.solved >= cap8Abs.solved + 3)
  && c.items.overallAbs.cap2AbsSolved === cap2Abs.solved);
check('criteria out-of-range guard', c.items.outOfRangeGuard.pass
  === (cap2Out.solved >= cap8Out.solved - 2)
  && c.items.outOfRangeGuard.cap2OutSolved === cap2Out.solved);
check('criteria false acceptance', c.items.falseAcceptance.pass
  === (cap2Abs.falseAcceptance <= 1 && cap2Mm.falseAcceptance <= 1
    && cap2Step.falseAcceptance <= 1 && stepSuccess >= 20)
  && c.items.falseAcceptance.stepSuccess === stepSuccess);
check('criteria guard', c.items.guard.pass
  === (cap2Mm.solved >= 12 && cap2Mm.solved >= cap8Mm.solved - 2)
  && c.items.guard.cap2MaxminSolved === cap2Mm.solved);
check('criteria overall pass', c.pass === Object.values(c.items).every((i) => i.pass));
check('retention attribution', c.oldBaseInSolved === obIn.solved
  && c.retentionAttribution.includes(obIn.solved >= cap2In.solved
    ? 'NOT VERIFIED' : 'descriptive improvement'));
check('label consistent', c.pass
  ? c.label.startsWith('PARTIALLY VERIFIED scoped')
  : c.label === 'NOT VERIFIED as scoped');
check('general labels NOT VERIFIED',
  results.labels.generalNativeLearning === 'NOT VERIFIED'
  && results.labels.generalAutonomousResearch === 'NOT VERIFIED');

const failed = checks.filter(([, ok]) => !ok);
console.log(`${checks.length - failed.length}/${checks.length} checks pass`);
if (failed.length) { console.log('VERIFY FAILED'); process.exit(1); }
console.log('ALL CHECKS PASS');
