/**
 * The baseline the routing.tsp heuristic has to beat.
 *
 * solveTsp is exact (Held-Karp) up to n = 14 and nearest-neighbour + 2-opt above
 * that; the exact limit is hard-capped at 14 in src/os/routing.ts, so every instance
 * here sits above the solver's own exact path. Each instance is solved twice: the
 * shipped solver, unmodified and untuned, and an independent Held-Karp that this
 * script carries so the optimum does not depend on the code being measured. The gap
 * is (solver - optimum) / optimum.
 *
 * The exact DP here is checked against brute-force enumeration at n = 8 and against
 * the repository's own Held-Karp at n = 14 in docs/evidence/tsp-baseline-2026-12-10.md.
 *
 * Usage:
 *   npx tsx src/scripts/tsp-baseline.mts
 * Env: BENCH_N (default 16), BENCH_COUNT (default 40), BENCH_SEED (default 20261210),
 *      BENCH_OUT (default ./tsp-baseline.json)
 */
import { writeFileSync } from 'node:fs';
import { solveTsp } from '../os/routing.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Held-Karp over the same Euclidean matrix solveTsp builds, anchored at point 0. */
export function exactOptimum(points: ReadonlyArray<{ x: number; y: number }>): number {
  const n = points.length;
  const d = points.map((a) => points.map((b) => Math.hypot(a.x - b.x, a.y - b.y)));
  const full = (1 << n) - 1;
  const dp = new Float64Array((1 << n) * n).fill(Infinity);
  dp[n] = 0;
  for (let mask = 1; mask <= full; mask++) {
    if (!(mask & 1)) continue;
    for (let j = 0; j < n; j++) {
      if (!(mask & (1 << j))) continue;
      const current = dp[mask * n + j]!;
      if (!Number.isFinite(current)) continue;
      for (let k = 1; k < n; k++) {
        if (mask & (1 << k)) continue;
        const nextMask = mask | (1 << k);
        const candidate = current + d[j]![k]!;
        if (candidate < dp[nextMask * n + k]!) dp[nextMask * n + k] = candidate;
      }
    }
  }
  let best = Infinity;
  for (let j = 1; j < n; j++) best = Math.min(best, dp[full * n + j]! + d[j]![0]!);
  return best;
}

const N = Number(process.env['BENCH_N'] ?? '16');
const COUNT = Number(process.env['BENCH_COUNT'] ?? '40');
const SEED = Number(process.env['BENCH_SEED'] ?? '20261210');
const rows: unknown[] = [];
const gaps: number[] = [];
for (let i = 0; i < COUNT; i++) {
  const rnd = mulberry32(SEED + i);
  const points = Array.from({ length: N }, (_, k) => ({
    id: `p${k}`,
    x: Math.round(rnd() * 1_000_000) / 1_000,
    y: Math.round(rnd() * 1_000_000) / 1_000,
  }));
  const t0 = process.hrtime.bigint();
  const optimum = exactOptimum(points);
  const t1 = process.hrtime.bigint();
  const solved = solveTsp({ points } as never);
  const t2 = process.hrtime.bigint();
  const solverCost = solved.cost as number;
  const gapPct = ((solverCost - optimum) / optimum) * 100;
  gaps.push(gapPct);
  rows.push({
    index: i, n: N, seed: SEED + i, points, optimum, solverCost, gapPct,
    method: solved.method, status: solved.status, exact: solved.exact,
    optimumMs: Number(t1 - t0) / 1e6, solverMs: Number(t2 - t1) / 1e6,
  });
  console.error(`instance ${i}: optimum=${optimum.toFixed(3)} solver=${solverCost.toFixed(3)} gap=${gapPct.toFixed(3)}% ${solved.method}`);
}
const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
const summary = {
  n: N, count: COUNT, seed: SEED,
  meanGapPct: mean,
  medianGapPct: (() => {
    const sorted = [...gaps].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[Math.floor(mid)]!;
  })(),
  minGapPct: Math.min(...gaps), maxGapPct: Math.max(...gaps),
  withinOnePct: gaps.filter((g) => g <= 1).length,
  withinHalfPct: gaps.filter((g) => g <= 0.5).length,
  overFivePct: gaps.filter((g) => g > 5).length,
  solverMsTotal: rows.reduce((a: number, r) => a + (r as { solverMs: number }).solverMs, 0),
};
writeFileSync(process.env['BENCH_OUT'] ?? 'tsp-baseline.json', `${JSON.stringify({ summary, rows }, null, 1)}\n`);
console.log(JSON.stringify(summary));
