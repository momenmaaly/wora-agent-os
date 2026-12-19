// Sealed holdout/experience generator for the substrate kernel.
// Kept separate from the substrate/solver code, which contains no
// seeds, families, or expected answers. The seed is supplied by the
// evaluation runner at run time; nothing here is imported by the
// runtime planner or store.

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const KINDS = ['concept', 'relation', 'fragment', 'macro', 'causal', 'schema', 'policy'];
const TAG_POOL = Array.from({ length: 40 }, (_, i) => `tag-${i}`);

export function generateSealedSet(seed, count = 200) {
  const rand = rng(seed);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const tags = [...new Set([0, 1, 2].map(() => TAG_POOL[Math.floor(rand() * TAG_POOL.length)]))];
    entries.push({
      key: `sealed:${seed}:${i}`,
      kind: KINDS[Math.floor(rand() * KINDS.length)],
      tags,
      payload: { value: Math.floor(rand() * 1_000_000), index: i },
      provenance: { source: 'sealed-generator', sourceRef: `seed-${seed}`, createdBy: 'sealed-eval' },
    });
  }
  const tagQueries = [];
  for (let i = 0; i < 100; i += 1) {
    const tag = TAG_POOL[Math.floor(rand() * TAG_POOL.length)];
    tagQueries.push({ tag, expectedKeys: entries.filter((e) => e.tags.includes(tag)).map((e) => e.key) });
  }
  const experiences = [];
  for (let i = 0; i < 100; i += 1) {
    // 80 distinct keys, 20 repeats: repeats must version, not duplicate.
    const slot = i < 80 ? i : i - 80;
    experiences.push({
      id: `exp-${seed}-${i}`,
      key: `acquired:${seed}:${slot}`,
      kind: KINDS[Math.floor(rand() * KINDS.length)],
      tags: [TAG_POOL[Math.floor(rand() * TAG_POOL.length)]],
      outcome: rand() < 0.5 ? 'succeeded' : 'failed',
      payload: { trial: i },
    });
  }
  return { entries, tagQueries, experiences };
}
