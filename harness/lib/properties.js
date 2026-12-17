/**
 * The class of hypotheses the frozen human baseline was given: 27 candidate properties.
 *
 * The solver is never given this list. It exists in the harness because the gate needs it twice:
 * G3 asks whether any single property alone explains the domain (the defect that made the first L1
 * degenerate), and G4 asks how many of the 351 pairs survive random probing.
 *
 * Density is the expected share of positives for a property over a uniform range, which is what the
 * baseline orders its screening by. The ordering is truth-blind: it depends on the property list
 * only, never on which pair is the answer.
 */
'use strict';

const digitSum = (n) => String(n).split('').reduce((sum, digit) => sum + Number(digit), 0);

const PROPERTIES = [];
for (let m = 2; m <= 21; m += 1) {
  PROPERTIES.push({ name: `mod${m}==0`, density: 1 / m, test: (n) => n % m === 0 });
}
for (const k of [2, 3, 4, 5, 7]) {
  PROPERTIES.push({ name: `digitsum%${k}==0`, density: 1 / k, test: (n) => digitSum(n) % k === 0 });
}
PROPERTIES.push({ name: 'lastdigit<5', density: 0.5, test: (n) => n % 10 < 5 });
PROPERTIES.push({ name: 'lastdigit_even', density: 0.5, test: (n) => n % 2 === 0 });

const byName = new Map(PROPERTIES.map((property) => [property.name, property]));

/** All 351 unordered pairs, in the order the baseline screens them: densest first, then by name. */
function candidatePairs() {
  const pairs = [];
  for (let i = 0; i < PROPERTIES.length; i += 1) {
    for (let j = i + 1; j < PROPERTIES.length; j += 1) {
      const a = PROPERTIES[i];
      const b = PROPERTIES[j];
      pairs.push({ a, b, density: a.density * b.density });
    }
  }
  pairs.sort((x, y) => (y.density - x.density) || x.a.name.localeCompare(y.a.name) || x.b.name.localeCompare(y.b.name));
  return pairs;
}

function propertyFor(name) {
  const property = byName.get(name);
  if (!property) throw new Error(`unknown property ${name}`);
  return property;
}

module.exports = { PROPERTIES, digitSum, candidatePairs, propertyFor };
