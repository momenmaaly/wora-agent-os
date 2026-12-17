/**
 * A faithful port of baseline_human.py's policy: the truth-blind adaptive conjunction screener.
 *
 * This exists so the gate can replay the frozen transcript instead of trusting a file that could have been
 * edited, and so the same policy can be run on a domain whose transcript was never published. It is a port,
 * not a redesign: phase 1 screens pairs in density order with 3 positive probes then 2 necessity probes and
 * kills a pair on the first contradiction; phase 2 spends what is left distinguishing survivors with fresh
 * positive probes. The ordering depends on the property list and never on the truth.
 *
 * The policy is re-executed against the domain oracle, so the queries it makes are a function of the oracle's
 * bits alone - exactly what the original saw. Its query sequence can then be hashed and compared to the
 * frozen transcript, which is what makes "replayed" mean something checkable.
 *
 * One quirk is reproduced deliberately because it is part of the frozen policy: if the budget runs out during
 * the necessity probes, the pair is kept rather than killed. Changing that would change the survivors and
 * make the port disagree with the transcript it is supposed to reproduce.
 */
'use strict';

const { createHash } = require('node:crypto');
const { PROPERTIES } = require('./properties.js');

const SMALL_CEILING = 6000;

function smallSets() {
  const small = new Map();
  for (const property of PROPERTIES) {
    const members = [];
    for (let n = 1; n <= SMALL_CEILING; n += 1) if (property.test(n)) members.push(n);
    small.set(property.name, members);
  }
  return small;
}

/** Python sorts the tuples by (-density, name_a, name_b); string order is by code unit, not by locale. */
function orderedPairs() {
  const pairs = [];
  for (let i = 0; i < PROPERTIES.length; i += 1) {
    for (let j = i + 1; j < PROPERTIES.length; j += 1) {
      const a = PROPERTIES[i];
      const b = PROPERTIES[j];
      pairs.push({ a, b, density: a.density * b.density });
    }
  }
  const cmp = (x, y) => {
    if (y.density !== x.density) return y.density - x.density;
    if (x.a.name !== y.a.name) return x.a.name < y.a.name ? -1 : 1;
    if (x.b.name !== y.b.name) return x.b.name < y.b.name ? -1 : 1;
    return 0;
  };
  return pairs.sort(cmp);
}

/**
 * Run the policy against an oracle for a budget. Returns the query sequence, the survivors and the count.
 *
 * `sequence_sha256` is the hash of the same `n:label\n` byte stream the original script wrote, so a port
 * that reproduces the transcript produces the transcript's hash.
 */
let cachedSmall = null;
let cachedPairs = null;

function runPolicy(query, budget, options = {}) {
  if (!options.small && !cachedSmall) cachedSmall = smallSets();
  if (!options.pairs && !cachedPairs) cachedPairs = orderedPairs();
  const small = options.small ?? cachedSmall;
  const pairs = options.pairs ?? cachedPairs;
  const seq = [];
  let used = 0;
  const alive = [];
  const ask = (n) => {
    const label = query(n);
    seq.push({ n, label });
    used += 1;
    return label;
  };

  for (const pair of pairs) {
    if (used >= budget) break;
    const positives = small.get(pair.a.name).filter((n) => pair.b.test(n)).slice(0, 3);
    if (positives.length === 0) continue;
    let ok = true;
    for (const n of positives) {
      if (used >= budget) { ok = false; break; }
      if (ask(n) !== 1) { ok = false; break; }
    }
    if (!ok) continue;
    const necessity = [
      ...small.get(pair.a.name).filter((n) => !pair.b.test(n)).slice(0, 1),
      ...small.get(pair.b.name).filter((n) => !pair.a.test(n)).slice(0, 1),
    ];
    for (const n of necessity) {
      if (used >= budget) break;
      if (ask(n) !== 0) { ok = false; break; }
    }
    if (ok) alive.push(pair);
  }

  let index = 4;
  while (used < budget && alive.length > 1) {
    for (const pair of [...alive]) {
      if (used >= budget || alive.length === 1) break;
      const positives = small.get(pair.a.name).filter((n) => pair.b.test(n));
      if (positives.length <= index) continue;
      if (ask(positives[index]) !== 1) alive.splice(alive.indexOf(pair), 1);
    }
    index += 1;
  }

  return {
    observations: seq,
    survivors: alive,
    used,
    sequence_sha256: sequenceHash(seq),
    hypothesis: alive[0] ?? null,
  };
}

function sequenceHash(seq) {
  const hash = createHash('sha256');
  for (const { n, label } of seq) hash.update(`${n}:${label}\n`);
  return hash.digest('hex');
}

function transcriptBytes(seq) {
  return seq.map(({ n, label }) => `${n}:${label}\n`).join('');
}

module.exports = { runPolicy, sequenceHash, transcriptBytes, orderedPairs, smallSets, SMALL_CEILING };
