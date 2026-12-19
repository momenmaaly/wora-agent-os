// Retention/reproduction: reload serialized programs from results.json
// in a fresh process, regenerate cases from seeds, re-score held-out
// and grid equivalence. Must match run output exactly. See PREREG.md.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeByRender, predictTerms, predictG0 } from './lib.mjs';
import { generateCase } from './generator.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const results = JSON.parse(readFileSync(join(here, 'results.json'), 'utf8'));
let checked = 0; let mismatches = 0;
for (const c of results.cases) {
  const regen = generateCase(c.seed, c.family);
  if (JSON.stringify(regen.params) !== JSON.stringify(c.params)) {
    console.log(`MISMATCH params seed=${c.seed}`); mismatches += 1;
  }
  for (const [name, arm] of Object.entries(c.arms)) {
    if (!arm.program) continue;
    let predict;
    if (Array.isArray(arm.program)) {
      const nodes = arm.program.map((t) => ({ node: nodeByRender(t.render), coeff: t.coeff }));
      predict = (x, z) => predictTerms(nodes, x, z);
    } else {
      predict = (x, z) => predictG0(arm.program, x, z);
    }
    let held = 0;
    for (const e of regen.extrapolation) if (predict(e.x, e.z) === e.y) held += 1;
    for (const e of regen.composition) if (predict(predict(e.x, e.z), e.w) === e.y) held += 1;
    let grid = 0;
    for (let x = -15; x <= 15; x += 1) for (let z = -15; z <= 15; z += 1) {
      if (predict(x, z) === regen.fn(x, z)) grid += 1;
    }
    checked += 1;
    if (held !== arm.heldOutCorrect || grid !== arm.gridMatches) {
      console.log(`MISMATCH seed=${c.seed} arm=${name} held ${held}!=${arm.heldOutCorrect} grid ${grid}!=${arm.gridMatches}`);
      mismatches += 1;
    }
  }
}
console.log(`verify: ${checked} serialized programs re-scored, mismatches=${mismatches}`);
if (mismatches > 0) process.exit(1);
