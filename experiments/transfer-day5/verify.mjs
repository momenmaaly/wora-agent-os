// Independent recomputation of headline numbers from results.json
// for transfer-day5. Re-derives solved counts, gate G3 figures,
// criteria/labels, and cost totals from per-task rows with its own
// logic; compares against the summaries stored in results.json.
// Exit nonzero on any mismatch. See PREREG.md.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const resultsPath = process.argv[2]
  ?? new URL('./results.json', import.meta.url).pathname;
const results = JSON.parse(readFileSync(resultsPath, 'utf8'));
const preregBytes = readFileSync(new URL('./PREREG.md', import.meta.url));
const preregSha256 = createHash('sha256').update(preregBytes).digest('hex');

let failures = 0;
function expect(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}: recomputed=${JSON.stringify(actual)} `
    + `stored=${JSON.stringify(expected)}`);
  if (!ok) failures += 1;
}
function expectNear(name, actual, expected, tol = 1e-9) {
  const ok = Math.abs(actual - expected) <= tol;
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}: recomputed=${actual} stored=${expected}`);
  if (!ok) failures += 1;
}

const TIERS = ['t0', 't1', 't2', 't3a', 't3b'];
const tasks = results.tasks;

// Hard-gate-failure artifact (prereg section 4): arm scores are
// suppressed, so verification covers the gate headline numbers and
// their internal consistency instead of per-task arm rows.
if (!tasks) {
  expect('prereg sha256', preregSha256, results.provenance.preregSha256);
  expect('gateFailure present', typeof results.gateFailure, 'string');
  expect('arm scores suppressed', 'summaries' in results, false);
  expect('labels suppressed', 'labels' in results, false);
  expect('hardPass', results.gates.hardPass, false);
  expect('G1 pass', results.gates.G1.pass, true);
  expect('G1 t2 certified/total',
    [results.gates.G1.t2Certified, results.gates.G1.t2Total], [96, 96]);
  expect('G1 t1 representable', results.gates.G1.t1Representable, 32);
  expect('G2 pass', results.gates.G2.pass, true);
  expect('G2 overlap/exactKey/probeViolations',
    [results.gates.G2.overlap, results.gates.G2.exactKeyHits,
      results.gates.G2.probeViolations], [0, 0, 0]);
  expect('G2 derived seeds distinct/total',
    [results.gates.G2.derivedSeedsDistinct, results.gates.G2.derivedSeedsTotal],
    [562, 562]);
  expect('G3 pass', results.gates.G3.pass, false);
  expect('G3 shuffled solved by tier', results.gates.G3.shuffledSolvedByTier,
    { t0: 1, t1: 0, t2: 0, t3a: 0, t3b: 0 });
  expect('G3 shuffled false acceptance t2',
    results.gates.G3.shuffledFalseAcceptanceT2, 0);
  for (const tier of TIERS) {
    if (!(results.gates.G3.emptyPooledExcess[tier] <= 0.025)) failures += 1;
    if (!(results.gates.G3.shuffledPooledExcess[tier] <= 0.025)) failures += 1;
  }
  console.log('ok G3 excess-over-mode bounds (only shuffled-solved fails)');
  expect('G5 t1 representable/differing',
    [results.gates.G5.t1Representable, results.gates.G5.t1Differing], [32, 32]);
  expect('G5 t2 stage1 false accepts', results.gates.G5.t2Stage1FalseAccepts, 6);
  expect('G5 t3a surface changed/total',
    [results.gates.G5.t3aSurfaceChanged, results.gates.G5.t3aTotal], [32, 32]);
  expect('G4 envelope exceeded flag', results.gates.G4.envelopeExceeded,
    results.gates.G4.totalEvaluations > results.gates.G4.envelopeEvaluations);
  expect('storage reload/tamper',
    [results.storage.reloadIdentical, results.storage.tamperRejected],
    [true, true]);
  expect('llm NOT_RUN', results.llmAssisted.status, 'NOT_RUN');
  expect('t3c NOT_RUN', results.t3c.status, 'NOT_RUN');
  console.log(failures === 0
    ? 'verify.mjs: ALL CHECKS PASS (hard-gate-failure artifact)'
    : `verify.mjs: ${failures} FAILURES`);
  process.exitCode = failures === 0 ? 0 : 1;
  process.exit();
}

expect('prereg sha256', preregSha256, results.provenance.preregSha256);
expect('task count', tasks.length, 256);
for (const [tier, n] of [['t0', 64], ['t1', 32], ['t2', 96], ['t3a', 32], ['t3b', 32]]) {
  expect(`${tier} count`, tasks.filter((t) => t.tier === tier).length, n);
}

// Seed formula re-verification for every row.
let seedOk = 0;
for (const t of tasks) {
  const digest = createHash('sha256')
    .update(`wora-sprint-day5-transfer-v1:${t.seedKind}:${t.seedIndex}`).digest();
  if (digest.readUInt32BE(0) === t.seed) seedOk += 1;
}
expect('seed formula rows', seedOk, tasks.length);

// Solved definition recomputed from accepted + heldoutCorrect.
for (const t of tasks) {
  const threshold = t.tier === 't3b' ? 38 : 40;
  for (const [arm, r] of Object.entries(t.arms)) {
    const solved = r.accepted === true && r.heldoutCorrect >= threshold;
    if (solved !== r.solved) {
      console.log(`FAIL solved definition ${t.id} ${arm}`);
      failures += 1;
    }
    const fa = r.accepted === true && r.heldoutCorrect < threshold;
    if (fa !== r.falseAcceptance) {
      console.log(`FAIL falseAcceptance definition ${t.id} ${arm}`);
      failures += 1;
    }
  }
}
console.log('ok solved/falseAcceptance definitions all rows (unless FAIL above)');

// Headline solved counts per tier/arm.
for (const tier of TIERS) {
  for (const [arm, stored] of Object.entries(results.summaries.byTierArm[tier])) {
    const rows = tasks.filter((t) => t.tier === tier && t.arms[arm]);
    expect(`${tier} ${arm} solved`,
      rows.filter((t) => t.arms[arm].solved).length, stored.solved);
    expect(`${tier} ${arm} evaluations`,
      rows.reduce((s, t) => s + t.arms[arm].evaluations, 0), stored.evaluations);
    expect(`${tier} ${arm} oracleQueries`,
      rows.reduce((s, t) => s + t.arms[arm].oracleQueries, 0), stored.oracleQueries);
    if (tier === 't2') {
      expect(`t2 ${arm} success`,
        rows.filter((t) => t.arms[arm].solved || t.arms[arm].abstain === true).length,
        stored.success);
    }
  }
}

// G1/G5 headline figures.
const t2 = tasks.filter((t) => t.tier === 't2');
expect('G1 t2 certified', t2.filter((t) => t.certificate.pass).length,
  results.gates.G1.t2Certified);
expect('G1 t2 zero matching',
  t2.filter((t) => t.certificate.matchingPrograms === 0).length,
  results.gates.G1.t2ZeroMatching);
expect('G5 t1 representable',
  tasks.filter((t) => t.tier === 't1' && t.representable).length,
  results.gates.G5.t1Representable);
expect('G5 t2 stage1 false accepts',
  t2.filter((t) => t.arms.full.stages.acceptance.signatureGradedAccept).length,
  results.gates.G5.t2Stage1FalseAccepts);
expect('G5 t3a surface changed',
  tasks.filter((t) => t.tier === 't3a' && !t.surfaceIdentical).length,
  results.gates.G5.t3aSurfaceChanged);
expect('t2 library representable',
  t2.filter((t) => t.libraryRepresentability.representable).length,
  results.summaries.t2LibraryRepresentable);

// G3 excess-over-mode recomputed from held-out truths.
for (const arm of ['empty', 'shuffled']) {
  for (const tier of TIERS) {
    const rows = tasks.filter((t) => t.tier === tier);
    let sum = 0;
    for (const t of rows) {
      const counts = new Map();
      for (const h of t.heldout) counts.set(h.y, (counts.get(h.y) ?? 0) + 1);
      const modeShare = Math.max(...counts.values()) / t.heldout.length;
      sum += t.arms[arm].heldoutCorrect / t.heldout.length - modeShare;
    }
    expectNear(`G3 ${arm} ${tier} pooled excess`, sum / rows.length,
      arm === 'empty'
        ? results.gates.G3.emptyPooledExcess[tier]
        : results.gates.G3.shuffledPooledExcess[tier]);
  }
}
expect('G3 shuffled solved t2',
  t2.filter((t) => t.arms.shuffled.solved).length,
  results.gates.G3.shuffledSolvedByTier.t2);

// Labels recomputed from frozen criteria (section 5).
const S = results.summaries.byTierArm;
const F = results.summaries.byTierFamilyArm;
const G0 = ['bilinear', 'modular', 'gated', 'quadratic'];
const OOG = ['cubic_cross', 'abs_diff', 'step_select', 'mod5_linear'];
{
  const perFamilyOk = G0.every((f) => F.t0[f].full.solved >= 14);
  const pooledOk = S.t0.full.solved >= 60;
  const faOk = G0.every((f) => tasks.filter(
    (t) => t.tier === 't0' && t.family === f && t.arms.full.abstain).length <= 1);
  expect('label t0', perFamilyOk && pooledOk && faOk
    ? 'PARTIALLY VERIFIED scoped in-grammar generalization' : 'NOT VERIFIED',
  results.labels.t0);
}
{
  const repr = tasks.filter((t) => t.tier === 't1' && t.representable);
  const solvedOn = (arm, rows) => rows.filter((t) => t.arms[arm].solved).length;
  const ok = solvedOn('full', repr) >= solvedOn('reuse_only', repr)
    && solvedOn('full', repr) >= solvedOn('from_scratch', repr) + 4
    && solvedOn('full', repr.slice(0, 20)) >= 16
    && solvedOn('full', repr) / repr.length >= 0.8
    && tasks.filter((t) => t.tier === 't1' && !t.representable
      && t.arms.full.falseAcceptance).length === 0
    && results.gates.G5.t1RepresentableOk && results.gates.G5.t1DifferingOk;
  expect('label t1', ok
    ? 'PARTIALLY VERIFIED scoped compositional reuse' : 'NOT VERIFIED',
  results.labels.t1);
}
{
  const perFamilyOk = OOG.every((f) => F.t2[f].full.success >= 20);
  const faOk = OOG.every((f) => F.t2[f].full.falseAcceptance <= 1)
    && S.t2.full.falseAcceptance <= 2;
  expect('label t2', perFamilyOk && faOk
    ? 'PARTIALLY VERIFIED scoped discovery/abstention' : 'NOT VERIFIED',
  results.labels.t2);
  const stage1FA = t2.filter(
    (t) => t.arms.full.stages.acceptance.signatureGradedAccept).length;
  const vetoOk = stage1FA >= 3 && S.t2.full.falseAcceptance < stage1FA;
  expect('label t2 veto', vetoOk
    ? 'PARTIALLY VERIFIED scoped acceptance-B veto' : 'NOT VERIFIED',
  results.labels.t2Veto);
}
for (const tier of ['t3a', 't3b']) {
  const delta = S[tier].full.solved
    - Math.max(S[tier].retrieval_only.solved, S[tier].shuffled.solved,
      S[tier].empty.solved);
  const perFamilyOk = G0.every((f) => F[tier][f].full.solved
    - Math.max(F[tier][f].retrieval_only.solved, F[tier][f].shuffled.solved,
      F[tier][f].empty.solved) >= 0);
  const rateOk = Math.abs(S[tier].full.solved / S[tier].full.n
    - S.t0.full.solved / S.t0.full.n) <= 0.15;
  expect(`label ${tier}`, delta >= 4 && perFamilyOk && rateOk
    ? `PARTIALLY VERIFIED scoped ${tier === 't3a' ? 'surface' : 'domain'} transfer`
    : 'NOT VERIFIED', results.labels[tier]);
}
expect('label general native learning', 'NOT VERIFIED',
  results.labels.generalNativeLearning);

// Cost total recomputed.
const totalEvaluations = tasks.reduce((s, t) => s
  + Object.values(t.arms).reduce((a, arm) => a + arm.evaluations, 0), 0)
  + results.wrongLibrary.constructionEvaluations
  + t2.reduce((s, t) => s + t.certificate.evaluations
    + t.libraryRepresentability.evaluations, 0)
  + results.storage.reloadEvaluations + results.storage.tamperEvaluations;
expect('total evaluations', totalEvaluations, results.gates.G4.totalEvaluations);
expect('total oracle queries',
  tasks.reduce((s, t) => s
    + Object.values(t.arms).reduce((a, arm) => a + arm.oracleQueries, 0), 0),
  results.summaries.totalOracleQueries);

console.log(failures === 0
  ? 'verify.mjs: ALL CHECKS PASS'
  : `verify.mjs: ${failures} FAILURES`);
process.exitCode = failures === 0 ? 0 : 1;
