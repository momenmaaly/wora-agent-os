/**
 * WORA Personal — native relationship induction over substrate
 * experience (lab/shadow only; nothing in the runtime calls this yet,
 * so planner/runtime behaviour is unchanged).
 *
 * Scientific boundary (momen, 2026-12-19): storage, retrieval,
 * acquisition, and native learning are four distinct capabilities.
 * This module is the first candidate native-learning mechanism: it
 * induces a reusable schema `y = a*x*z + b*x + c*z + d` from
 * experience examples by exhaustive search over a declared class.
 * The class and bounds are designer-supplied, so even a perfect
 * sealed result (docs/NATIVE_LEARNING_PREREG.md) supports at most a
 * scoped PARTIALLY VERIFIED label, never general native learning.
 * The specific coefficients are not in this code; they must be
 * recovered from experience. No external model is consulted.
 */
import type { SubstrateStore } from './substrate.js';

export interface RelationshipExample {
  x: number;
  z: number;
  y: number;
}

export interface BilinearSchema {
  a: number;
  b: number;
  c: number;
  d: number;
}

export interface InductionResult {
  schema: BilinearSchema;
  /** Actual candidate-example evaluations performed. */
  evaluations: number;
  candidatesConsidered: number;
  /** Distinct schemas fitting every example exactly (identifiability). */
  exactFitCount: number;
  totalAbsError: number;
  examplesUsed: number;
}

export const INDUCTION_BOUNDS = { abc: 3, d: 5 } as const;

export function predictSchema(schema: BilinearSchema, x: number, z: number): number {
  return schema.a * x * z + schema.b * x + schema.c * z + schema.d;
}

/** Nested application f(f(x,z),w): a surface form absent from acquisition. */
export function predictComposed(schema: BilinearSchema, x: number, z: number, w: number): number {
  return predictSchema(schema, predictSchema(schema, x, z), w);
}

function complexity(s: BilinearSchema): number {
  return Math.abs(s.a) + Math.abs(s.b) + Math.abs(s.c) + Math.abs(s.d);
}

/**
 * Exhaustive induction. Selection rule frozen in the pre-registration:
 * minimum total absolute error, ties by smallest |a|+|b|+|c|+|d|, then
 * lexicographic (a,b,c,d). Every candidate is scored on every example
 * and counted; there is no fallback to any other data source.
 */
export function induceBilinearSchema(
  examples: RelationshipExample[],
  bounds: { abc: number; d: number } = INDUCTION_BOUNDS,
): InductionResult {
  if (examples.length === 0) throw new Error('induction requires at least one example');
  let evaluations = 0;
  let candidatesConsidered = 0;
  let exactFitCount = 0;
  let best: BilinearSchema | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  for (let a = -bounds.abc; a <= bounds.abc; a += 1) {
    for (let b = -bounds.abc; b <= bounds.abc; b += 1) {
      for (let c = -bounds.abc; c <= bounds.abc; c += 1) {
        for (let d = -bounds.d; d <= bounds.d; d += 1) {
          const candidate = { a, b, c, d };
          candidatesConsidered += 1;
          let error = 0;
          for (const ex of examples) {
            evaluations += 1;
            error += Math.abs(predictSchema(candidate, ex.x, ex.z) - ex.y);
          }
          if (error === 0) exactFitCount += 1;
          const better = error < bestError
            || (error === bestError && best !== null && complexity(candidate) < complexity(best));
          // Lexicographic tie-break is implicit: loops ascend a,b,c,d
          // and equal-error/equal-complexity candidates never replace.
          if (better || best === null) {
            best = candidate;
            bestError = error;
          }
        }
      }
    }
  }
  return {
    schema: best as BilinearSchema,
    evaluations,
    candidatesConsidered,
    exactFitCount,
    totalAbsError: bestError,
    examplesUsed: examples.length,
  };
}

/** Store an induced schema as a substrate entry with full provenance. */
export function storeInducedSchema(
  store: SubstrateStore,
  key: string,
  result: InductionResult,
  sourceRef: string,
): void {
  store.put({
    key,
    kind: 'schema',
    tags: ['native-learning', 'bilinear-relationship'],
    payload: {
      schema: result.schema,
      evaluations: result.evaluations,
      exactFitCount: result.exactFitCount,
      totalAbsError: result.totalAbsError,
      examplesUsed: result.examplesUsed,
    },
    provenance: { source: 'experience', sourceRef, createdBy: 'substrate-learning' },
    evidenceStatus: 'candidate',
  });
}

/** Read back a stored schema payload; null if absent or malformed. */
export function readStoredSchema(store: SubstrateStore, key: string): BilinearSchema | null {
  const entry = store.getByKey(key);
  if (!entry) return null;
  const payload = entry.payload as { schema?: Partial<BilinearSchema> } | null;
  const s = payload?.schema;
  if (!s || typeof s.a !== 'number' || typeof s.b !== 'number'
    || typeof s.c !== 'number' || typeof s.d !== 'number') return null;
  return { a: s.a, b: s.b, c: s.c, d: s.d };
}
