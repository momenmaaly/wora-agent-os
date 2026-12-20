// Fresh-process re-score of serialized programs in results.json.
import { readFileSync } from 'node:fs';
import { nodeByRender, predictTerms } from './lib.mjs';
import { generatePhaseB, PHASE_B_SEEDS, PHASE_B_PAIRS } from './generator.mjs';

const results = JSON.parse(readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
let checked = 0; let mismatches = 0;
results.phaseB.forEach((b, i) => {
  const c = generatePhaseB(PHASE_B_SEEDS[i], PHASE_B_PAIRS[i]);
  const heldOut = [...c.extrapolation, ...c.interpolation];
  for (const [arm, r] of Object.entries(b.arms)) {
    if (!r.program || !Array.isArray(r.program) || r.program.length === 0) continue;
    if (!r.program[0].render) continue;
    const nodes = r.program.map((t) => ({ node: nodeByRender(t.render), coeff: t.coeff }));
    const correct = heldOut.filter((e) => predictTerms(nodes, e.x, e.z) === e.y).length;
    checked += 1;
    if (correct !== r.heldOutCorrect) {
      mismatches += 1;
      console.log(`MISMATCH ${b.seed} ${arm}: recorded ${r.heldOutCorrect} rescored ${correct}`);
    }
  }
});
console.log(`programs checked=${checked} mismatches=${mismatches}`);
if (mismatches > 0) process.exit(1);
