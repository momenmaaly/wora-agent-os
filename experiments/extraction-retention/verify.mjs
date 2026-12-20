// Fresh-process re-score of every serialized program in results.json
// plus canonical library / expansion checks. Tasks regenerated from
// the frozen seed derivation; recorded counts must match exactly.
import { readFileSync } from 'node:fs';
import { predictTerms, predictG0 } from './lib.mjs';
import { parseRender, predictExpansion } from './canon.mjs';
import { deriveSeed, generateComposition } from './generator.mjs';

const results = JSON.parse(readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
const retained = JSON.parse(readFileSync(
  new URL('../coverage-hybrid-reuse/results.json', import.meta.url), 'utf8'));
let checked = 0; let mismatches = 0;

function check(label, program, points, recordedCorrect, fn, recordedGrid) {
  if (!program) return;
  const predict = Array.isArray(program)
    ? (x, z) => predictTerms(
      program.map((t) => ({ node: parseRender(t.render), coeff: t.coeff })), x, z)
    : (x, z) => predictG0(program, x, z);
  const correct = points.filter((e) => predict(e.x, e.z) === e.y).length;
  checked += 1;
  if (correct !== recordedCorrect) {
    mismatches += 1;
    console.log(`MISMATCH ${label}: recorded ${recordedCorrect} rescored ${correct}`);
  }
  if (recordedGrid !== null && recordedGrid !== undefined) {
    let agree = 0;
    for (let x = -15; x <= 15; x += 1) {
      for (let z = -15; z <= 15; z += 1) if (predict(x, z) === fn(x, z)) agree += 1;
    }
    if (agree !== recordedGrid) {
      mismatches += 1;
      console.log(`GRID MISMATCH ${label}: recorded ${recordedGrid} rescored ${agree}`);
    }
  }
}

for (const rec of results.composition) {
  const seed = deriveSeed('comp', rec.pair.join('+'), rec.pairIndex);
  if (seed !== rec.seed) { mismatches += 1; console.log(`SEED MISMATCH comp ${rec.index}`); }
  const task = generateComposition(seed, rec.pair);
  const heldOut = [...task.extrapolation, ...task.interpolation];
  for (const [arm, r] of Object.entries(rec.arms)) {
    if (!r.program) continue;
    check(`comp ${rec.index} ${arm}`, r.program, heldOut,
      r.heldOutCorrect, task.fn, r.gridAgreement961);
  }
}

// Canonical library renders all parse; recorded core presence matches.
for (const render of results.libraries.canonical) parseRender(render);
for (const [render, present] of Object.entries(results.claims.K.coreRendersPresent)) {
  if (results.libraries.canonical.includes(render) !== present) {
    mismatches += 1;
    console.log(`CORE PRESENCE MISMATCH ${render}`);
  }
}
// Expansion re-expression vs retained exact programs, fresh process.
const exactPrograms = retained.acquisition
  .filter((a) => a.status === 'exact').map((a) => a.program);
results.canonicalisation.perProgram.forEach((pp, idx) => {
  const programPredict = (x, z) => predictTerms(
    exactPrograms[idx].map((t) => ({ node: parseRender(t.render), coeff: t.coeff })), x, z);
  let agree = 0;
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) {
      if (predictExpansion(pp.totalExpansion, x, z) === programPredict(x, z)) agree += 1;
    }
  }
  checked += 1;
  if (agree !== 961) {
    mismatches += 1;
    console.log(`REEXPRESSION MISMATCH program ${idx}: agree ${agree}/961`);
  }
});
console.log(`programs checked=${checked} mismatches=${mismatches}`);
if (mismatches > 0) process.exit(1);
