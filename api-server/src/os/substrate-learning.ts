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

/**
 * Family-selection / program-grammar induction
 * (docs/FAMILY_SELECTION_PREREG.md, committed before this code).
 *
 * The learner is given only examples; the true family is not supplied
 * and varies per seed. It searches the union grammar below exhaustively
 * and selects by minimum total absolute error, then minimum complexity
 * (10*parameter count + sum |coefficients|, modulus magnitude
 * excluded), then family order bilinear < modular < gated < quadratic,
 * then lexicographic ascending enumeration. The grammar and bounds are
 * still designer-supplied, so even a perfect sealed result supports at
 * most a scoped PARTIALLY VERIFIED label (form selection + parameter
 * induction within a supplied grammar), never general native learning.
 * No seed, family label, parameter, or expected answer is in this code;
 * no external model is consulted; no fallback to other data exists.
 */

export type ProgramFamily = 'bilinear' | 'modular' | 'gated' | 'quadratic';

export interface InducedProgram {
  family: ProgramFamily;
  /** Family-specific integer parameters, in declared order. */
  params: number[];
}

export type InductionStatus = 'exact' | 'no_exact_fit' | 'ambiguous_exact_fits';

export interface ProgramInductionResult {
  program: InducedProgram;
  /** Actual candidate-example + exact-fit probe evaluations. */
  evaluations: number;
  candidatesConsidered: number;
  /** Programs fitting every example exactly. */
  exactFitCount: number;
  /** Distinct prediction signatures among exact fits (probe grid). */
  distinctExactSignatures: number;
  totalAbsError: number;
  examplesUsed: number;
  /**
   * Abstention rule (docs/GRAMMAR_MISSPEC_CONTINUAL_PREREG.md):
   * exact only when a unique prediction-equivalent program fits all
   * experience; no_exact_fit when none does (grammar misspecification
   * or corrupted evidence); ambiguous_exact_fits when exact fits
   * disagree on the probe grid. Exact-fit refusal in a noise-free
   * setting, not calibrated confidence.
   */
  status: InductionStatus;
  abstain: boolean;
}

export const PROGRAM_GRAMMAR = {
  bilinear: { paramCount: 4, candidates: 3773 },
  modular: { paramCount: 5, candidates: 24948 },
  gated: { paramCount: 4, candidates: 3773 },
  quadratic: { paramCount: 5, candidates: 13475 },
} as const;

const PROBE_COORDS = [-20, -13, -7, -1, 0, 3, 9, 20];

function posmod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

/** Apply an induced program. Params per family, in declared order. */
export function predictProgram(program: InducedProgram, x: number, z: number): number {
  const p = program.params;
  switch (program.family) {
    case 'bilinear': return p[0] * x * z + p[1] * x + p[2] * z + p[3];
    case 'modular': return posmod(p[0] * x + p[1] * z + p[2], p[3]) + p[4];
    case 'gated': return Math.max(p[0] * x, p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'quadratic': return p[0] * x * x + p[1] * z * z + p[2] * x + p[3] * z + p[4];
    default: throw new Error(`unknown program family ${String(program.family)}`);
  }
}

/** Nested application f(f(x,z),w): a surface form absent from acquisition. */
export function predictProgramComposed(
  program: InducedProgram, x: number, z: number, w: number,
): number {
  return predictProgram(program, predictProgram(program, x, z), w);
}

/** Pairwise aggregation f(x,z)+f(z,w): reuses the program, no adapter. */
export function predictProgramAggregated(
  program: InducedProgram, x: number, z: number, w: number,
): number {
  return predictProgram(program, x, z) + predictProgram(program, z, w);
}

function programComplexity(program: InducedProgram): number {
  const coeffs = program.family === 'modular'
    ? [program.params[0], program.params[1], program.params[2], program.params[4]]
    : program.params;
  return 10 * program.params.length
    + coeffs.reduce((sum, value) => sum + Math.abs(value), 0);
}

/**
 * Exhaustive union-grammar induction. Every candidate is scored on
 * every example and counted (no early exit). Exact fits additionally
 * pay 64 probe-grid evaluations each for the signature count.
 */
export function induceProgram(examples: RelationshipExample[]): ProgramInductionResult {
  if (examples.length === 0) throw new Error('induction requires at least one example');
  let evaluations = 0;
  let candidatesConsidered = 0;
  let exactFitCount = 0;
  const exactSignatures = new Set<string>();
  let best: InducedProgram | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  let bestComplexity = Number.POSITIVE_INFINITY;

  const consider = (program: InducedProgram): void => {
    candidatesConsidered += 1;
    let error = 0;
    for (const ex of examples) {
      evaluations += 1;
      error += Math.abs(predictProgram(program, ex.x, ex.z) - ex.y);
    }
    if (error === 0) {
      exactFitCount += 1;
      const signature: number[] = [];
      for (const px of PROBE_COORDS) {
        for (const pz of PROBE_COORDS) {
          evaluations += 1;
          signature.push(predictProgram(program, px, pz));
        }
      }
      exactSignatures.add(signature.join(','));
    }
    const complexity = programComplexity(program);
    // Family order and lexicographic tie-breaks are implicit: families
    // are enumerated in declared order with ascending parameters, and
    // equal-error/equal-complexity candidates never replace the best.
    if (best === null || error < bestError
      || (error === bestError && complexity < bestComplexity)) {
      best = program;
      bestError = error;
      bestComplexity = complexity;
    }
  };

  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      consider({ family: 'bilinear', params: [a, b, c, d] });
    }
  }
  for (let a = -4; a <= 4; a += 1) for (let b = -4; b <= 4; b += 1) {
    for (let c = -5; c <= 5; c += 1) for (const m of [7, 9, 11, 13]) {
      for (let d = -3; d <= 3; d += 1) {
        consider({ family: 'modular', params: [a, b, c, m, d] });
      }
    }
  }
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      consider({ family: 'gated', params: [a, b, c, d] });
    }
  }
  for (let a = -2; a <= 2; a += 1) for (let b = -2; b <= 2; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -3; d <= 3; d += 1) {
      for (let e = -5; e <= 5; e += 1) {
        consider({ family: 'quadratic', params: [a, b, c, d, e] });
      }
    }
  }

  const status: InductionStatus = bestError > 0
    ? 'no_exact_fit'
    : exactSignatures.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  return {
    program: best as InducedProgram,
    evaluations,
    candidatesConsidered,
    exactFitCount,
    distinctExactSignatures: exactSignatures.size,
    totalAbsError: bestError,
    examplesUsed: examples.length,
    status,
    abstain: status !== 'exact',
  };
}

/** Store an induced program as a substrate entry with full provenance. */
export function storeInducedProgram(
  store: SubstrateStore,
  key: string,
  result: ProgramInductionResult,
  sourceRef: string,
): void {
  store.put({
    key,
    kind: 'schema',
    tags: ['native-learning', 'program-grammar', result.program.family],
    payload: {
      program: result.program,
      evaluations: result.evaluations,
      candidatesConsidered: result.candidatesConsidered,
      exactFitCount: result.exactFitCount,
      distinctExactSignatures: result.distinctExactSignatures,
      totalAbsError: result.totalAbsError,
      examplesUsed: result.examplesUsed,
      status: result.status,
      abstain: result.abstain,
    },
    provenance: { source: 'experience', sourceRef, createdBy: 'substrate-learning' },
    evidenceStatus: 'candidate',
  });
}

/** Read back a stored program payload; null if absent or malformed. */
export function readStoredProgram(store: SubstrateStore, key: string): InducedProgram | null {
  const entry = store.getByKey(key);
  if (!entry) return null;
  const payload = entry.payload as { program?: Partial<InducedProgram> } | null;
  const program = payload?.program;
  if (!program || typeof program.family !== 'string' || !Array.isArray(program.params)
    || !program.params.every((value) => typeof value === 'number')) return null;
  if (!['bilinear', 'modular', 'gated', 'quadratic'].includes(program.family)) return null;
  return { family: program.family as ProgramFamily, params: [...program.params] };
}

/** Read back a stored induction status; null if absent or malformed.
 * Entries stored before the abstention rule have no status: null, so
 * callers must not treat a legacy program as an exact claim. */
export function readStoredProgramStatus(
  store: SubstrateStore, key: string,
): { status: InductionStatus; abstain: boolean } | null {
  const entry = store.getByKey(key);
  if (!entry) return null;
  const payload = entry.payload as { status?: unknown; abstain?: unknown } | null;
  if (payload?.status !== 'exact' && payload?.status !== 'no_exact_fit'
    && payload?.status !== 'ambiguous_exact_fits') return null;
  if (typeof payload.abstain !== 'boolean') return null;
  return { status: payload.status, abstain: payload.abstain };
}
