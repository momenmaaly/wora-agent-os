// Fresh-process re-score of every serialized program in results.json
// (acquisition, composition arms, diagnostic). Tasks are regenerated
// from the frozen seed derivation; recorded held-out counts and grid
// agreement must match exactly.
import { readFileSync } from 'node:fs';
import { nodeByRender, predictTerms, predictG0 } from './lib.mjs';
import {
  deriveSeed, generateAcquisition, generateComposition,
} from './generator.mjs';

const results = JSON.parse(readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
let checked = 0; let mismatches = 0;

function check(label, program, points, recordedCorrect, fn, recordedGrid) {
  if (!program) return;
  const predict = Array.isArray(program)
    ? (x, z) => predictTerms(
      program.map((t) => ({ node: nodeByRender(t.render), coeff: t.coeff })), x, z)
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

for (const rec of results.acquisition) {
  const seed = deriveSeed('acq', rec.family, rec.attempt);
  if (seed !== rec.seed) { mismatches += 1; console.log(`SEED MISMATCH acq ${rec.presentation}`); }
  const task = generateAcquisition(seed, rec.family);
  check(`acq ${rec.presentation}`, rec.program, task.extrapolation,
    rec.heldOutCorrect, task.fn, rec.gridAgreement961);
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
for (const rec of results.diagnostic) {
  const seed = deriveSeed('acq', rec.family, rec.attempt);
  const task = generateAcquisition(seed, rec.family);
  check(`diagnostic ${rec.presentation}`, rec.program, task.extrapolation,
    rec.heldOutCorrect, task.fn, rec.gridAgreement961);
}
// Library renders must all resolve in the 429-term library.
for (const name of ['reuse', 'wrong', 'random']) {
  for (const render of results.libraries[name]) nodeByRender(render);
}
console.log(`programs checked=${checked} mismatches=${mismatches}`);
if (mismatches > 0) process.exit(1);
