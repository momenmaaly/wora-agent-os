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
    case 'bilinear': return p[0]! * x * z + p[1]! * x + p[2]! * z + p[3]!;
    case 'modular': return posmod(p[0]! * x + p[1]! * z + p[2]!, p[3]!) + p[4]!;
    case 'gated': return Math.max(p[0]! * x, p[1]! * z) + p[2]! * Math.min(x, z) + p[3]!;
    case 'quadratic': return p[0]! * x * x + p[1]! * z * z + p[2]! * x + p[3]! * z + p[4]!;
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
    ? [program.params[0]!, program.params[1]!, program.params[2]!, program.params[4]!]
    : program.params;
  return 10 * program.params.length
    + coeffs.reduce((sum: number, value: number) => sum + Math.abs(value), 0);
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
    program: best!,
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

/**
 * Guided-search induction (docs/Q1_REPAIR_GUIDED_SEARCH_PREREG.md,
 * frozen before this code). Complexity-ordered enumeration with a
 * 6-example screen and branch-and-bound expansion; returns exactly
 * the exhaustive induceProgram result (program, status, abstain,
 * totalAbsError, exactFitCount, distinctExactSignatures) by
 * construction: screen partial error lower-bounds total error, and
 * candidates are pruned/skipped/abandoned only when they cannot beat
 * or tie-win against the incumbent, with all zero-screen candidates
 * expanded while the incumbent total is 0 so exact fits are counted.
 * Each candidate-example pair is evaluated at most once. Auxiliary
 * cost (enumeration, sorts, stored candidate records) is reported in
 * the result, not hidden inside the evaluation count. Lab/shadow
 * only; nothing in the runtime calls this yet.
 */

export interface GuidedInductionResult extends ProgramInductionResult {
  screenEvaluations: number;
  expansionEvaluations: number;
  probeEvaluations: number;
  candidatesScreened: number;
  candidatesExpanded: number;
  candidatesPruned: number;
  candidatesAbandoned: number;
  sortComparisons: number;
}

export const GUIDED_SCREEN_EXAMPLES = 6;

const FAMILY_ORDER: Record<ProgramFamily, number> = {
  bilinear: 0, modular: 1, gated: 2, quadratic: 3,
};

function enumerateCandidates(): InducedProgram[] {
  const candidates: InducedProgram[] = [];
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      candidates.push({ family: 'bilinear', params: [a, b, c, d] });
    }
  }
  for (let a = -4; a <= 4; a += 1) for (let b = -4; b <= 4; b += 1) {
    for (let c = -5; c <= 5; c += 1) for (const m of [7, 9, 11, 13]) {
      for (let d = -3; d <= 3; d += 1) {
        candidates.push({ family: 'modular', params: [a, b, c, m, d] });
      }
    }
  }
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      candidates.push({ family: 'gated', params: [a, b, c, d] });
    }
  }
  for (let a = -2; a <= 2; a += 1) for (let b = -2; b <= 2; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -3; d <= 3; d += 1) {
      for (let e = -5; e <= 5; e += 1) {
        candidates.push({ family: 'quadratic', params: [a, b, c, d, e] });
      }
    }
  }
  return candidates;
}

export function induceProgramGuided(
  examples: RelationshipExample[],
): GuidedInductionResult {
  if (examples.length === 0) throw new Error('induction requires at least one example');
  let sortComparisons = 0;
  const ranked = enumerateCandidates().map((program) => ({
    program,
    complexity: programComplexity(program),
    familyOrder: FAMILY_ORDER[program.family],
    screenPartial: 0,
    rank: 0,
  }));
  ranked.sort((u, v) => {
    sortComparisons += 1;
    if (u.complexity !== v.complexity) return u.complexity - v.complexity;
    if (u.familyOrder !== v.familyOrder) return u.familyOrder - v.familyOrder;
    for (let i = 0; i < u.program.params.length; i += 1) {
      if (u.program.params[i] !== v.program.params[i]) {
        return u.program.params[i]! - v.program.params[i]!;
      }
    }
    return 0;
  });
  ranked.forEach((entry, index) => { entry.rank = index; });

  const screenCount = Math.min(GUIDED_SCREEN_EXAMPLES, examples.length);
  let screenEvaluations = 0;
  for (const entry of ranked) {
    let partial = 0;
    for (let i = 0; i < screenCount; i += 1) {
      screenEvaluations += 1;
      partial += Math.abs(
        predictProgram(entry.program, examples[i]!.x, examples[i]!.z) - examples[i]!.y,
      );
    }
    entry.screenPartial = partial;
  }

  const expansionOrder = [...ranked].sort((u, v) => {
    sortComparisons += 1;
    if (u.screenPartial !== v.screenPartial) return u.screenPartial - v.screenPartial;
    return u.rank - v.rank;
  });

  let expansionEvaluations = 0;
  let probeEvaluations = 0;
  let candidatesExpanded = 0;
  let candidatesAbandoned = 0;
  let exactFitCount = 0;
  const exactSignatures = new Set<string>();
  let best: InducedProgram | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  let bestRank = Number.POSITIVE_INFINITY;

  for (const entry of expansionOrder) {
    if (entry.screenPartial > bestError) break;
    if (entry.screenPartial === bestError && bestError > 0 && entry.rank > bestRank) {
      continue;
    }
    candidatesExpanded += 1;
    let cumulative = entry.screenPartial;
    let abandoned = false;
    for (let i = screenCount; i < examples.length; i += 1) {
      expansionEvaluations += 1;
      cumulative += Math.abs(
        predictProgram(entry.program, examples[i]!.x, examples[i]!.z) - examples[i]!.y,
      );
      if (cumulative > bestError
        || (cumulative === bestError && bestError > 0 && entry.rank > bestRank)) {
        abandoned = true;
        break;
      }
    }
    if (abandoned) {
      candidatesAbandoned += 1;
      continue;
    }
    if (cumulative === 0) {
      exactFitCount += 1;
      const signature: number[] = [];
      for (const px of PROBE_COORDS) {
        for (const pz of PROBE_COORDS) {
          probeEvaluations += 1;
          signature.push(predictProgram(entry.program, px, pz));
        }
      }
      exactSignatures.add(signature.join(','));
    }
    if (best === null || cumulative < bestError
      || (cumulative === bestError && entry.rank < bestRank)) {
      best = entry.program;
      bestError = cumulative;
      bestRank = entry.rank;
    }
  }

  const status: InductionStatus = bestError > 0
    ? 'no_exact_fit'
    : exactSignatures.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  return {
    program: best!,
    evaluations: screenEvaluations + expansionEvaluations + probeEvaluations,
    candidatesConsidered: ranked.length,
    exactFitCount,
    distinctExactSignatures: exactSignatures.size,
    totalAbsError: bestError,
    examplesUsed: examples.length,
    status,
    abstain: status !== 'exact',
    screenEvaluations,
    expansionEvaluations,
    probeEvaluations,
    candidatesScreened: ranked.length,
    candidatesExpanded,
    candidatesPruned: ranked.length - candidatesExpanded,
    candidatesAbandoned,
    sortComparisons,
  };
}

/**
 * Bucketed guided-search induction
 * (docs/GUIDED_COMPUTE_REPAIR_PREREG.md, frozen before this code).
 * Same search as induceProgramGuided — complexity rank order,
 * 6-example screen, expansion in (screenPartial, rank) order, same
 * prune/skip/abandon rules, exact fits counted/probed while the
 * incumbent total is 0 — with both 45,969-record sorts replaced by
 * counting buckets: a complexity histogram pass, then a second
 * enumeration pass writing flat candidate records (typed arrays, no
 * per-candidate objects) directly at rank positions, then a counting
 * bucket by screenPartial for expansion order. No sort is performed.
 * By construction it returns the identical program, status,
 * abstain, totalAbsError, exactFitCount, distinctExactSignatures,
 * and counted evaluations as induceProgramGuided. Auxiliary
 * operations and bytes are counted and reported, not hidden.
 * Lab/shadow only; nothing in the runtime calls this yet.
 */

export interface BucketedGuidedInductionResult extends GuidedInductionResult {
  bucketOperations: number;
  candidateRecordsMaterialized: number;
  auxiliaryBytes: number;
  maxScreenPartial: number;
}

const FAMILY_BY_CODE: ProgramFamily[] = ['bilinear', 'modular', 'gated', 'quadratic'];
const PARAM_COUNT_BY_CODE = [4, 5, 4, 5];
const COMPLEXITY_MIN = 40;
const COMPLEXITY_RANGE = 27; // complexity 40..66 for this grammar
const CANDIDATE_COUNT = 45969;

function predictFlat(
  familyCode: number, params: Int8Array, offset: number, x: number, z: number,
): number {
  const p0 = params[offset]!;
  const p1 = params[offset + 1]!;
  const p2 = params[offset + 2]!;
  const p3 = params[offset + 3]!;
  switch (familyCode) {
    case 0: return p0 * x * z + p1 * x + p2 * z + p3;
    case 1: return posmod(p0 * x + p1 * z + p2, p3) + params[offset + 4]!;
    case 2: return Math.max(p0 * x, p1 * z) + p2 * Math.min(x, z) + p3;
    default: return p0 * x * x + p1 * z * z + p2 * x + p3 * z + params[offset + 4]!;
  }
}

function flatComplexity(familyCode: number, p: number[]): number {
  let sum = 10 * PARAM_COUNT_BY_CODE[familyCode]!;
  for (let i = 0; i < PARAM_COUNT_BY_CODE[familyCode]!; i += 1) {
    if (familyCode === 1 && i === 3) continue; // modulus excluded
    sum += Math.abs(p[i]!);
  }
  return sum;
}

/** Enumerate the grammar in family/lexicographic order. */
function enumerateGrammar(
  visit: (familyCode: number, params: number[]) => void,
): void {
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      visit(0, [a, b, c, d]);
    }
  }
  for (let a = -4; a <= 4; a += 1) for (let b = -4; b <= 4; b += 1) {
    for (let c = -5; c <= 5; c += 1) for (const m of [7, 9, 11, 13]) {
      for (let d = -3; d <= 3; d += 1) {
        visit(1, [a, b, c, m, d]);
      }
    }
  }
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      visit(2, [a, b, c, d]);
    }
  }
  for (let a = -2; a <= 2; a += 1) for (let b = -2; b <= 2; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -3; d <= 3; d += 1) {
      for (let e = -5; e <= 5; e += 1) {
        visit(3, [a, b, c, d, e]);
      }
    }
  }
}

export function induceProgramGuidedBucketed(
  examples: RelationshipExample[],
): BucketedGuidedInductionResult {
  if (examples.length === 0) throw new Error('induction requires at least one example');
  let bucketOperations = 0;

  // Pass 1: complexity histogram. Within a complexity bucket,
  // enumeration order is already (family, lexicographic), so a
  // stable fill by ascending complexity yields rank order.
  const complexityCounts = new Int32Array(COMPLEXITY_RANGE);
  enumerateGrammar((familyCode, params) => {
    const ci = flatComplexity(familyCode, params) - COMPLEXITY_MIN;
    complexityCounts[ci] = complexityCounts[ci]! + 1;
    bucketOperations += 1;
  });
  const bucketCursor = new Int32Array(COMPLEXITY_RANGE);
  let nextRank = 0;
  for (let i = 0; i < COMPLEXITY_RANGE; i += 1) {
    bucketCursor[i] = nextRank;
    nextRank += complexityCounts[i]!;
    bucketOperations += 1;
  }
  if (nextRank !== CANDIDATE_COUNT) {
    throw new Error(`grammar enumeration mismatch: ${nextRank}`);
  }

  // Pass 2: write flat records directly at rank positions.
  const familyCodes = new Uint8Array(CANDIDATE_COUNT);
  const flatParams = new Int8Array(CANDIDATE_COUNT * 5);
  enumerateGrammar((familyCode, params) => {
    const bucket = flatComplexity(familyCode, params) - COMPLEXITY_MIN;
    const rank = bucketCursor[bucket]!;
    bucketCursor[bucket] = rank + 1;
    familyCodes[rank] = familyCode;
    const offset = rank * 5;
    for (let i = 0; i < params.length; i += 1) flatParams[offset + i] = params[i]!;
    bucketOperations += 1;
  });

  const screenCount = Math.min(GUIDED_SCREEN_EXAMPLES, examples.length);
  const screenPartial = new Int32Array(CANDIDATE_COUNT);
  let screenEvaluations = 0;
  let maxScreenPartial = 0;
  for (let rank = 0; rank < CANDIDATE_COUNT; rank += 1) {
    const familyCode = familyCodes[rank]!;
    const offset = rank * 5;
    let partial = 0;
    for (let i = 0; i < screenCount; i += 1) {
      screenEvaluations += 1;
      partial += Math.abs(
        predictFlat(familyCode, flatParams, offset, examples[i]!.x, examples[i]!.z)
        - examples[i]!.y,
      );
    }
    screenPartial[rank] = partial;
    if (partial > maxScreenPartial) maxScreenPartial = partial;
  }

  // Counting bucket by screenPartial; stable fill in rank order
  // gives exactly (screenPartial, rank) expansion order. No sort.
  const screenCounts = new Int32Array(maxScreenPartial + 1);
  for (let rank = 0; rank < CANDIDATE_COUNT; rank += 1) {
    screenCounts[screenPartial[rank]!] = screenCounts[screenPartial[rank]!]! + 1;
    bucketOperations += 1;
  }
  const screenCursor = new Int32Array(maxScreenPartial + 1);
  let nextSlot = 0;
  for (let i = 0; i <= maxScreenPartial; i += 1) {
    screenCursor[i] = nextSlot;
    nextSlot += screenCounts[i]!;
    bucketOperations += 1;
  }
  const expansionOrder = new Int32Array(CANDIDATE_COUNT);
  for (let rank = 0; rank < CANDIDATE_COUNT; rank += 1) {
    const partial = screenPartial[rank]!;
    expansionOrder[screenCursor[partial]!] = rank;
    screenCursor[partial] = screenCursor[partial]! + 1;
    bucketOperations += 1;
  }

  let expansionEvaluations = 0;
  let probeEvaluations = 0;
  let candidatesExpanded = 0;
  let candidatesAbandoned = 0;
  let exactFitCount = 0;
  const exactSignatures = new Set<string>();
  let bestRank = -1;
  let bestError = Number.POSITIVE_INFINITY;

  for (let slot = 0; slot < CANDIDATE_COUNT; slot += 1) {
    const rank = expansionOrder[slot]!;
    const partial = screenPartial[rank]!;
    if (partial > bestError) break;
    if (partial === bestError && bestError > 0 && rank > bestRank) continue;
    candidatesExpanded += 1;
    const familyCode = familyCodes[rank]!;
    const offset = rank * 5;
    let cumulative = partial;
    let abandoned = false;
    for (let i = screenCount; i < examples.length; i += 1) {
      expansionEvaluations += 1;
      cumulative += Math.abs(
        predictFlat(familyCode, flatParams, offset, examples[i]!.x, examples[i]!.z)
        - examples[i]!.y,
      );
      if (cumulative > bestError
        || (cumulative === bestError && bestError > 0 && rank > bestRank)) {
        abandoned = true;
        break;
      }
    }
    if (abandoned) {
      candidatesAbandoned += 1;
      continue;
    }
    if (cumulative === 0) {
      exactFitCount += 1;
      const signature: number[] = [];
      for (const px of PROBE_COORDS) {
        for (const pz of PROBE_COORDS) {
          probeEvaluations += 1;
          signature.push(predictFlat(familyCode, flatParams, offset, px, pz));
        }
      }
      exactSignatures.add(signature.join(','));
    }
    if (bestRank < 0 || cumulative < bestError
      || (cumulative === bestError && rank < bestRank)) {
      bestRank = rank;
      bestError = cumulative;
    }
  }

  const bestFamily = familyCodes[bestRank]!;
  const bestOffset = bestRank * 5;
  const program: InducedProgram = {
    family: FAMILY_BY_CODE[bestFamily]!,
    params: Array.from(
      flatParams.subarray(bestOffset, bestOffset + PARAM_COUNT_BY_CODE[bestFamily]!),
    ),
  };
  const status: InductionStatus = bestError > 0
    ? 'no_exact_fit'
    : exactSignatures.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  return {
    program,
    evaluations: screenEvaluations + expansionEvaluations + probeEvaluations,
    candidatesConsidered: CANDIDATE_COUNT,
    exactFitCount,
    distinctExactSignatures: exactSignatures.size,
    totalAbsError: bestError,
    examplesUsed: examples.length,
    status,
    abstain: status !== 'exact',
    screenEvaluations,
    expansionEvaluations,
    probeEvaluations,
    candidatesScreened: CANDIDATE_COUNT,
    candidatesExpanded,
    candidatesPruned: CANDIDATE_COUNT - candidatesExpanded,
    candidatesAbandoned,
    sortComparisons: 0,
    bucketOperations,
    candidateRecordsMaterialized: CANDIDATE_COUNT,
    auxiliaryBytes: familyCodes.byteLength + flatParams.byteLength
      + complexityCounts.byteLength + bucketCursor.byteLength
      + screenPartial.byteLength + screenCounts.byteLength
      + screenCursor.byteLength + expansionOrder.byteLength,
    maxScreenPartial,
  };
}

/**
 * Graded near-fit report (docs/GRADED_NOISY_ABSTENTION_PREREG.md,
 * frozen before this code). Exhaustive union-grammar search with
 * the identical candidate set, order, selection, exact-fit
 * counting, probe signatures, status, and abstention as
 * induceProgram, additionally tracking the runner-up error over
 * distinct programs (family + params, not distinct functions) so
 * a near-fit can be reported with its total/per-example error and
 * margin instead of being discarded on abstention. The frozen
 * tolerance rule gradedAccept (meanAbsError <= 0.5 and margin
 * >= 1) is a near-fit acceptance, never an exact claim: status
 * and abstain keep their exact-fit meaning. Counted evaluations
 * equal exhaustive induction. Lab/shadow only; nothing in the
 * runtime calls this yet.
 */

export const GRADED_MEAN_ABS_ERROR_TOLERANCE = 0.5;
export const GRADED_MARGIN_MIN = 1;

export interface GradedInductionResult extends ProgramInductionResult {
  meanAbsError: number;
  secondBestTotalAbsError: number;
  margin: number;
  gradedAccept: boolean;
}

export function induceProgramGraded(
  examples: RelationshipExample[],
): GradedInductionResult {
  if (examples.length === 0) throw new Error('induction requires at least one example');
  let evaluations = 0;
  let exactFitCount = 0;
  const exactSignatures = new Set<string>();
  let best: InducedProgram | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  let bestComplexity = Number.POSITIVE_INFINITY;
  let secondBestError = Number.POSITIVE_INFINITY;

  for (const program of enumerateCandidates()) {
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
    if (best === null || error < bestError
      || (error === bestError && complexity < bestComplexity)) {
      // The displaced incumbent competes for runner-up; the prior
      // runner-up is a distinct program from the new best because
      // every enumerated candidate program is unique.
      if (best !== null && bestError < secondBestError) {
        secondBestError = bestError;
      }
      best = program;
      bestError = error;
      bestComplexity = complexity;
    } else if (error < secondBestError) {
      secondBestError = error;
    }
  }

  const status: InductionStatus = bestError > 0
    ? 'no_exact_fit'
    : exactSignatures.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  const meanAbsError = bestError / examples.length;
  const margin = secondBestError - bestError;
  return {
    program: best!,
    evaluations,
    candidatesConsidered: CANDIDATE_COUNT,
    exactFitCount,
    distinctExactSignatures: exactSignatures.size,
    totalAbsError: bestError,
    examplesUsed: examples.length,
    status,
    abstain: status !== 'exact',
    meanAbsError,
    secondBestTotalAbsError: secondBestError,
    margin,
    gradedAccept: meanAbsError <= GRADED_MEAN_ABS_ERROR_TOLERANCE
      && margin >= GRADED_MARGIN_MIN,
  };
}

/**
 * Signature-margin graded report
 * (docs/SIGNATURE_MARGIN_PREREG.md, frozen before this code).
 * Same exhaustive search, selection, exact-fit counting, status,
 * and abstention as induceProgram, and the same program-margin
 * fields as induceProgramGraded, additionally computing the
 * runner-up error over distinct probe-grid prediction
 * signatures instead of distinct programs: functionally
 * equivalent parameterizations (e.g. modular coefficients
 * shifted by the modulus) no longer zero the margin. Pass 1
 * records every candidate's totalAbsError; pass 2 compares each
 * candidate's 64-point probe signature against the best
 * program's, stopping at the first differing point, counting
 * actual probe evaluations. The frozen tolerance rule is
 * unchanged except for the margin definition:
 * signatureGradedAccept = meanAbsError <= 0.5 and
 * signatureMargin >= 1. Signature equivalence is equivalence on
 * the probe grid, not proven functional identity. Lab/shadow
 * only; nothing in the runtime calls this yet.
 */

export interface SignatureGradedInductionResult extends GradedInductionResult {
  secondBestSignatureTotalAbsError: number;
  signatureMargin: number;
  signatureGradedAccept: boolean;
  signatureProbeEvaluations: number;
  candidateRecordsMaterialized: number;
  auxiliaryBytes: number;
}

export function induceProgramSignatureGraded(
  examples: RelationshipExample[],
): SignatureGradedInductionResult {
  if (examples.length === 0) throw new Error('induction requires at least one example');
  const candidates = enumerateCandidates();
  const candidateErrors = new Float64Array(candidates.length);
  let evaluations = 0;
  let exactFitCount = 0;
  const exactSignatures = new Set<string>();
  let best: InducedProgram | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  let bestComplexity = Number.POSITIVE_INFINITY;
  let secondBestError = Number.POSITIVE_INFINITY;

  for (let index = 0; index < candidates.length; index += 1) {
    const program = candidates[index]!;
    let error = 0;
    for (const ex of examples) {
      evaluations += 1;
      error += Math.abs(predictProgram(program, ex.x, ex.z) - ex.y);
    }
    candidateErrors[index] = error;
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
    if (best === null || error < bestError
      || (error === bestError && complexity < bestComplexity)) {
      if (best !== null && bestError < secondBestError) {
        secondBestError = bestError;
      }
      best = program;
      bestError = error;
      bestComplexity = complexity;
    } else if (error < secondBestError) {
      secondBestError = error;
    }
  }

  const bestProgram = best!;
  let signatureProbeEvaluations = 0;
  const bestSignature: number[] = [];
  for (const px of PROBE_COORDS) {
    for (const pz of PROBE_COORDS) {
      signatureProbeEvaluations += 1;
      bestSignature.push(predictProgram(bestProgram, px, pz));
    }
  }
  let secondBestSignatureError = Number.POSITIVE_INFINITY;
  for (let index = 0; index < candidates.length; index += 1) {
    const program = candidates[index]!;
    let distinct = false;
    let point = 0;
    for (const px of PROBE_COORDS) {
      for (const pz of PROBE_COORDS) {
        signatureProbeEvaluations += 1;
        if (predictProgram(program, px, pz) !== bestSignature[point]) {
          distinct = true;
          break;
        }
        point += 1;
      }
      if (distinct) break;
    }
    if (distinct && candidateErrors[index]! < secondBestSignatureError) {
      secondBestSignatureError = candidateErrors[index]!;
    }
  }

  const status: InductionStatus = bestError > 0
    ? 'no_exact_fit'
    : exactSignatures.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  const meanAbsError = bestError / examples.length;
  const margin = secondBestError - bestError;
  const signatureMargin = secondBestSignatureError - bestError;
  return {
    program: bestProgram,
    evaluations: evaluations + signatureProbeEvaluations,
    candidatesConsidered: CANDIDATE_COUNT,
    exactFitCount,
    distinctExactSignatures: exactSignatures.size,
    totalAbsError: bestError,
    examplesUsed: examples.length,
    status,
    abstain: status !== 'exact',
    meanAbsError,
    secondBestTotalAbsError: secondBestError,
    margin,
    gradedAccept: meanAbsError <= GRADED_MEAN_ABS_ERROR_TOLERANCE
      && margin >= GRADED_MARGIN_MIN,
    secondBestSignatureTotalAbsError: secondBestSignatureError,
    signatureMargin,
    signatureGradedAccept: meanAbsError <= GRADED_MEAN_ABS_ERROR_TOLERANCE
      && signatureMargin >= GRADED_MARGIN_MIN,
    signatureProbeEvaluations,
    candidateRecordsMaterialized: candidates.length,
    auxiliaryBytes: candidateErrors.byteLength + bestSignature.length * 8,
  };
}

/**
 * Active-discrimination stage after signature acceptance
 * (docs/ACTIVE_DISCRIMINATION_PREREG.md, frozen before this code;
 * prereg sha256 3530d850c5e2606f56e27ec58af85d141a7419a76902d46b
 * 7b1f0a7e62524134, 19763 bytes; landed alone as bd59b29).
 * Stage 1 is induceProgramSignatureGraded unmodified, frozen rule
 * meanAbsError <= 0.5 and signatureMargin >= 1. Only on stage-1
 * acceptance does stage 2 spend: it re-scores the full grammar
 * (counted), takes up to ACTIVE_RIVAL_COUNT best
 * signature-distinct rivals (first candidate per distinct
 * probe-grid signature, ordered by totalAbsError, complexity,
 * enumeration index), selects up to ACTIVE_PROBE_BUDGET probe
 * inputs in [-10,10]^2 excluding acquisition and caller-excluded
 * inputs where the accepted program and rivals maximally disagree
 * (sum of absolute prediction differences, Chebyshev diversity
 * >= 3, deterministic tie-breaks, no oracle answers used in
 * selection), queries the caller-supplied oracle once per probe
 * (acquisition cost, counted separately, never held-out), and
 * final-accepts only if probeMeanAbsError <= 0.5, the same
 * tolerance as stage 1. The oracle is the environment's clean
 * truth function supplied by the caller; no truth, seed, or family
 * label is in this code. Mainline: called only through the default-off
 * WORA_COGNITIVE_LOOP acceptance entry in cognitive-loop.ts;
 * falsifier evidence docs/ACTIVE_FALSIFIERS_EVIDENCE.md (PR #69),
 * both variants NOT VERIFIED as scoped on gate 71/72.
 */

export const ACTIVE_PROBE_BUDGET = 8;
export const ACTIVE_RIVAL_COUNT = 4;
export const ACTIVE_PROBE_TOLERANCE = 0.5;
export const ACTIVE_PROBE_POOL_BOUND = 10;
export const ACTIVE_PROBE_MIN_CHEBYSHEV = 3;

export interface ActiveProbeRecord {
  x: number;
  z: number;
  disagreementScore: number;
  acceptedPrediction: number;
  oracleAnswer: number;
  absError: number;
}

export interface ActiveRivalRecord {
  program: InducedProgram;
  totalAbsError: number;
}

export interface ActiveDiscriminationOptions {
  /**
   * Probe pool is [-poolBound, poolBound]^2. Default
   * ACTIVE_PROBE_POOL_BOUND (10), preserving the registered
   * item13 mechanism exactly; the falsifier cycle
   * (docs/ACTIVE_FALSIFIERS_PREREG.md) passes 6 for the
   * acquisition-square-only variant.
   */
  poolBound?: number;
}

export interface ActiveDiscriminationResult extends SignatureGradedInductionResult {
  rivals: ActiveRivalRecord[];
  probes: ActiveProbeRecord[];
  probeMeanAbsError: number | null;
  probeExactMatches: number;
  oracleQueries: number;
  probePoolBound: number;
  probePoolSize: number;
  excludedInputCount: number;
  rivalSearchEvaluations: number;
  rivalSignatureEvaluations: number;
  probeSelectionEvaluations: number;
  activeSortComparisons: number;
  /** Stage-1 evaluations + all counted stage-2 evaluations. */
  activeEvaluations: number;
  finalAccept: boolean;
}

function probeGridSignature(
  program: InducedProgram,
): { signature: string; evaluations: number } {
  const values: number[] = [];
  let evaluations = 0;
  for (const px of PROBE_COORDS) {
    for (const pz of PROBE_COORDS) {
      evaluations += 1;
      values.push(predictProgram(program, px, pz));
    }
  }
  return { signature: values.join(','), evaluations };
}

export function induceProgramActiveDiscrimination(
  examples: RelationshipExample[],
  oracle: (x: number, z: number) => number,
  excludedInputs: Array<{ x: number; z: number }> = [],
  options: ActiveDiscriminationOptions = {},
): ActiveDiscriminationResult {
  const poolBound = options.poolBound ?? ACTIVE_PROBE_POOL_BOUND;
  if (!Number.isInteger(poolBound) || poolBound < 0) {
    throw new Error('poolBound must be a non-negative integer');
  }
  const stage1 = induceProgramSignatureGraded(examples);
  const base: ActiveDiscriminationResult = {
    ...stage1,
    rivals: [],
    probes: [],
    probeMeanAbsError: null,
    probeExactMatches: 0,
    oracleQueries: 0,
    probePoolBound: poolBound,
    probePoolSize: 0,
    excludedInputCount: excludedInputs.length,
    rivalSearchEvaluations: 0,
    rivalSignatureEvaluations: 0,
    probeSelectionEvaluations: 0,
    activeSortComparisons: 0,
    activeEvaluations: stage1.evaluations,
    finalAccept: false,
  };
  if (!stage1.signatureGradedAccept) return base;

  // Rival search: re-score the full grammar on the acquisition
  // examples, counted, so stage-1 code stays unmodified.
  const candidates = enumerateCandidates();
  let rivalSearchEvaluations = 0;
  const scored = candidates.map((program, index) => {
    let error = 0;
    for (const ex of examples) {
      rivalSearchEvaluations += 1;
      error += Math.abs(predictProgram(program, ex.x, ex.z) - ex.y);
    }
    return { program, index, error, complexity: programComplexity(program) };
  });
  let activeSortComparisons = 0;
  scored.sort((u, v) => {
    activeSortComparisons += 1;
    if (u.error !== v.error) return u.error - v.error;
    if (u.complexity !== v.complexity) return u.complexity - v.complexity;
    return u.index - v.index;
  });

  let rivalSignatureEvaluations = 0;
  const acceptedSig = probeGridSignature(stage1.program);
  rivalSignatureEvaluations += acceptedSig.evaluations;
  const seenSignatures = new Set<string>([acceptedSig.signature]);
  const rivals: ActiveRivalRecord[] = [];
  for (const entry of scored) {
    if (rivals.length >= ACTIVE_RIVAL_COUNT) break;
    const sig = probeGridSignature(entry.program);
    rivalSignatureEvaluations += sig.evaluations;
    if (seenSignatures.has(sig.signature)) continue;
    seenSignatures.add(sig.signature);
    rivals.push({ program: entry.program, totalAbsError: entry.error });
  }

  const blocked = new Set<string>();
  for (const ex of examples) blocked.add(`${ex.x},${ex.z}`);
  for (const ex of excludedInputs) blocked.add(`${ex.x},${ex.z}`);
  const pool: Array<{ x: number; z: number; score: number }> = [];
  let probeSelectionEvaluations = 0;
  for (let x = -poolBound; x <= poolBound; x += 1) {
    for (let z = -poolBound; z <= poolBound; z += 1) {
      if (blocked.has(`${x},${z}`)) continue;
      probeSelectionEvaluations += 1;
      const acceptedPrediction = predictProgram(stage1.program, x, z);
      let score = 0;
      for (const rival of rivals) {
        probeSelectionEvaluations += 1;
        score += Math.abs(acceptedPrediction - predictProgram(rival.program, x, z));
      }
      pool.push({ x, z, score });
    }
  }
  pool.sort((u, v) => {
    activeSortComparisons += 1;
    if (u.score !== v.score) return v.score - u.score;
    if (u.x !== v.x) return u.x - v.x;
    return u.z - v.z;
  });
  const selected: Array<{ x: number; z: number; score: number }> = [];
  for (const point of pool) {
    if (selected.length >= ACTIVE_PROBE_BUDGET) break;
    const diverse = selected.every(
      (s) => Math.max(Math.abs(s.x - point.x), Math.abs(s.z - point.z))
        >= ACTIVE_PROBE_MIN_CHEBYSHEV,
    );
    if (diverse) selected.push(point);
  }
  if (selected.length < ACTIVE_PROBE_BUDGET) {
    for (const point of pool) {
      if (selected.length >= ACTIVE_PROBE_BUDGET) break;
      if (!selected.includes(point)) selected.push(point);
    }
  }

  const probes: ActiveProbeRecord[] = selected.map((point) => {
    const acceptedPrediction = predictProgram(stage1.program, point.x, point.z);
    const oracleAnswer = oracle(point.x, point.z);
    return {
      x: point.x,
      z: point.z,
      disagreementScore: point.score,
      acceptedPrediction,
      oracleAnswer,
      absError: Math.abs(oracleAnswer - acceptedPrediction),
    };
  });
  const probeMeanAbsError = probes.length
    ? probes.reduce((sum, p) => sum + p.absError, 0) / probes.length
    : null;
  return {
    ...base,
    rivals,
    probes,
    probeMeanAbsError,
    probeExactMatches: probes.filter((p) => p.absError === 0).length,
    oracleQueries: probes.length,
    probePoolSize: pool.length,
    rivalSearchEvaluations,
    rivalSignatureEvaluations,
    probeSelectionEvaluations,
    activeSortComparisons,
    activeEvaluations: stage1.evaluations + rivalSearchEvaluations
      + rivalSignatureEvaluations + probeSelectionEvaluations,
    finalAccept: probes.length === ACTIVE_PROBE_BUDGET
      && probeMeanAbsError !== null
      && probeMeanAbsError <= ACTIVE_PROBE_TOLERANCE,
  };
}

/**
 * Variant B near-fit ambiguity trigger (mainline consolidation of
 * docs/ACCEPTANCE_FALSIFIER_PREREG.md, prereg 6eb5136 on PR #69;
 * evidence docs/ACCEPTANCE_FALSIFIER_EVIDENCE.md, runner+evidence
 * 90215c5, raw results 4256aaa gzip+base64). Append-only port of
 * the registered near-fit path only: when the frozen stage-1
 * signature rule does not accept, signatureMargin === 0,
 * meanAbsError in (0, 0.5], and at least two distinct tied-best
 * prediction signatures exist, spend 8 pair-separating clean-oracle
 * probes in [-6,6]^2 (greedy maximum newly-separated pairs, then
 * maximum spread, then lexicographic input; acquisition and
 * caller-excluded inputs blocked) and final-accept only a unique
 * representative exactly consistent with every probe answer.
 * Representatives are the minimum-complexity, then
 * minimum-enumeration-index program per distinct tied-best
 * signature, ordered by complexity then index, mirroring the
 * registered runner. Every other case delegates to
 * induceProgramActiveDiscrimination unchanged (stage-1 acceptance
 * probing as before; exact-ambiguity and other abstentions spend
 * zero oracle queries here — the variant A exact-ambiguity /
 * octant-adaptive paths are NOT ported in this unit, so this entry
 * is not a re-verification of variant B as a whole).
 * Evidence label stays PARTIALLY VERIFIED scoped exactly as
 * registered on PR #69 (gate 448/448, OOG final FA 1/80, clean
 * 224/224, noisy 128/128 vs A 124/128); no upgrade, general native
 * learning NOT VERIFIED. Called only through the default-off
 * WORA_COGNITIVE_LOOP acceptance entry; shadow only.
 * Accounting note: signature evaluations count every tied-best
 * candidate actually signed here (the lab runner counted only
 * representatives from precomputed signatures); outcomes and
 * probe selection mirror the registered rule.
 */
export const NEAR_FIT_PROBE_BUDGET = 8;
export const NEAR_FIT_POOL_BOUND = 6;

export interface NearFitProbeRecord
  extends Omit<ActiveProbeRecord, 'disagreementScore'> {
  disagreementScore: number | null;
}

export type NearFitAmbiguityResult =
  Omit<ActiveDiscriminationResult, 'probes'> & {
    probes: NearFitProbeRecord[];
    path: 'stage1_active' | 'near_fit' | 'abstain';
    nearFitTriggered: boolean;
    nearFitRepresentatives: InducedProgram[];
    nearFitSurvivors: InducedProgram[];
    nearFitReason: 'unique_survivor' | 'no_exact_signature_survives'
      | 'unresolved_ambiguity' | 'not_triggered';
    nearFitPairsTotal: number;
    nearFitPairsSeparated: number;
    nearFitSearchEvaluations: number;
    nearFitSignatureEvaluations: number;
    nearFitSelectionEvaluations: number;
    acceptedProgramChanged: boolean;
  };

export function induceProgramNearFitAmbiguity(
  examples: RelationshipExample[],
  oracle: (x: number, z: number) => number,
  excludedInputs: Array<{ x: number; z: number }> = [],
  options: ActiveDiscriminationOptions = {},
): NearFitAmbiguityResult {
  const base = induceProgramActiveDiscrimination(
    examples, oracle, excludedInputs, options,
  );
  const notTriggered: NearFitAmbiguityResult = {
    ...base,
    path: base.signatureGradedAccept ? 'stage1_active' : 'abstain',
    nearFitTriggered: false,
    nearFitRepresentatives: [],
    nearFitSurvivors: [],
    nearFitReason: 'not_triggered',
    nearFitPairsTotal: 0,
    nearFitPairsSeparated: 0,
    nearFitSearchEvaluations: 0,
    nearFitSignatureEvaluations: 0,
    nearFitSelectionEvaluations: 0,
    acceptedProgramChanged: false,
  };
  const trigger = !base.signatureGradedAccept
    && base.signatureMargin === 0
    && base.meanAbsError > 0
    && base.meanAbsError <= GRADED_MEAN_ABS_ERROR_TOLERANCE;
  if (!trigger) return notTriggered;

  // Re-score the full grammar (counted) to recover every tied-best
  // candidate; stage-1 code stays unmodified.
  const candidates = enumerateCandidates();
  let nearFitSearchEvaluations = 0;
  const tied: Array<{ program: InducedProgram; index: number }> = [];
  candidates.forEach((program, index) => {
    let error = 0;
    for (const ex of examples) {
      nearFitSearchEvaluations += 1;
      error += Math.abs(predictProgram(program, ex.x, ex.z) - ex.y);
    }
    if (error === base.totalAbsError) tied.push({ program, index });
  });
  let nearFitSignatureEvaluations = 0;
  const bySignature = new Map<string, { program: InducedProgram; index: number }>();
  for (const entry of tied) {
    const sig = probeGridSignature(entry.program);
    nearFitSignatureEvaluations += sig.evaluations;
    const current = bySignature.get(sig.signature);
    if (current === undefined
      || programComplexity(entry.program) < programComplexity(current.program)
      || (programComplexity(entry.program) === programComplexity(current.program)
        && entry.index < current.index)) {
      bySignature.set(sig.signature, entry);
    }
  }
  if (bySignature.size < 2) return notTriggered;
  const representatives = [...bySignature.values()]
    .sort((u, v) => (programComplexity(u.program) - programComplexity(v.program))
      || (u.index - v.index))
    .map((entry) => entry.program);

  const blocked = new Set<string>();
  for (const ex of examples) blocked.add(`${ex.x},${ex.z}`);
  for (const ex of excludedInputs) blocked.add(`${ex.x},${ex.z}`);
  const pool: Array<{ x: number; z: number }> = [];
  for (let x = -NEAR_FIT_POOL_BOUND; x <= NEAR_FIT_POOL_BOUND; x += 1) {
    for (let z = -NEAR_FIT_POOL_BOUND; z <= NEAR_FIT_POOL_BOUND; z += 1) {
      if (!blocked.has(`${x},${z}`)) pool.push({ x, z });
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let a = 0; a < representatives.length; a += 1) {
    for (let b = a + 1; b < representatives.length; b += 1) pairs.push([a, b]);
  }
  let nearFitSelectionEvaluations = 0;
  const poolPredictions = pool.map((point) => representatives.map((program) => {
    nearFitSelectionEvaluations += 1;
    return predictProgram(program, point.x, point.z);
  }));
  const separated = new Set<number>();
  const selected: number[] = [];
  while (selected.length < NEAR_FIT_PROBE_BUDGET
    && selected.length < pool.length) {
    let bestJ = -1;
    let bestNew = -1;
    let bestSpread = -1;
    for (let j = 0; j < pool.length; j += 1) {
      if (selected.includes(j)) continue;
      let newly = 0;
      let spread = 0;
      pairs.forEach(([a, b], pairIndex) => {
        const diff = Math.abs(poolPredictions[j]![a]! - poolPredictions[j]![b]!);
        spread += diff;
        if (diff > 0 && !separated.has(pairIndex)) newly += 1;
      });
      const better = newly > bestNew
        || (newly === bestNew && spread > bestSpread)
        || (newly === bestNew && spread === bestSpread && bestJ >= 0
          && (pool[j]!.x < pool[bestJ]!.x
            || (pool[j]!.x === pool[bestJ]!.x && pool[j]!.z < pool[bestJ]!.z)));
      if (better) { bestJ = j; bestNew = newly; bestSpread = spread; }
    }
    selected.push(bestJ);
    pairs.forEach(([a, b], pairIndex) => {
      if (poolPredictions[bestJ]![a] !== poolPredictions[bestJ]![b]) {
        separated.add(pairIndex);
      }
    });
  }
  const probes: NearFitProbeRecord[] = selected.map((j) => {
    const point = pool[j]!;
    const acceptedPrediction = predictProgram(base.program, point.x, point.z);
    const oracleAnswer = oracle(point.x, point.z);
    return {
      x: point.x,
      z: point.z,
      disagreementScore: null,
      acceptedPrediction,
      oracleAnswer,
      absError: Math.abs(oracleAnswer - acceptedPrediction),
    };
  });
  const survivors = representatives.filter((program) => probes.every(
    (probe) => predictProgram(program, probe.x, probe.z) === probe.oracleAnswer,
  ));
  const finalAccept = probes.length === NEAR_FIT_PROBE_BUDGET
    && survivors.length === 1;
  const accepted = finalAccept ? survivors[0]! : base.program;
  return {
    ...base,
    path: 'near_fit',
    program: accepted,
    probes,
    probeMeanAbsError: probes.length
      ? probes.reduce((sum, probe) => sum + probe.absError, 0) / probes.length
      : null,
    probeExactMatches: probes.filter((probe) => probe.absError === 0).length,
    oracleQueries: probes.length,
    probePoolBound: NEAR_FIT_POOL_BOUND,
    probePoolSize: pool.length,
    activeEvaluations: base.evaluations + nearFitSearchEvaluations
      + nearFitSignatureEvaluations + nearFitSelectionEvaluations,
    finalAccept,
    nearFitTriggered: true,
    nearFitRepresentatives: representatives,
    nearFitSurvivors: survivors,
    nearFitReason: finalAccept ? 'unique_survivor'
      : survivors.length === 0 ? 'no_exact_signature_survives'
        : 'unresolved_ambiguity',
    nearFitPairsTotal: pairs.length,
    nearFitPairsSeparated: separated.size,
    nearFitSearchEvaluations,
    nearFitSignatureEvaluations,
    nearFitSelectionEvaluations,
    acceptedProgramChanged: finalAccept
      && JSON.stringify(accepted) !== JSON.stringify(base.program),
  };
}

/**
 * Variant B as a whole (mainline consolidation of the variant A
 * paths; prereg docs/OOG_NEARFIT_INCIDENCE_A_PATH_PORT_PREREG.md,
 * landed alone as 8a43fa8 before this code; B registered in
 * docs/ACCEPTANCE_FALSIFIER_PREREG.md, prereg 6eb5136 on PR #69,
 * evidence docs/ACCEPTANCE_FALSIFIER_EVIDENCE.md, gate 448/448,
 * OOG final false acceptance 1/80, clean 224/224, noisy 128/128
 * vs A 124/128, PARTIALLY VERIFIED scoped as registered, OOG
 * near-fit unexercised 0/80 and 0/16384 in the disjoint
 * incidence sample). Append-only: existing entries above are
 * unmodified. Frozen stage 1 (induceProgramSignatureGraded).
 * Stage-1 acceptance spends S3 octant-adaptive probes in
 * [-6,6]^2 (round 1 one per octant by summed rival
 * disagreement, same-octant follow-up up to 8 more iff a
 * round-1 error > 0, max 16 counted queries, finalAccept iff
 * probes in {8,16} and probeMeanAbsError <= 0.5, up to 4
 * signature-distinct rivals). Exact-ambiguity and near-fit
 * triggers each spend exactly 8 pair-separating probes in
 * [-6,6]^2 and final-accept only a unique representative
 * exactly consistent with every probe answer. Any other
 * abstention spends zero probes. Acquisition and
 * caller-excluded inputs are blocked from every pool.
 * Accounting: search re-scores are counted; signature
 * evaluations count every candidate actually signed here (the
 * lab runner counted representatives only from precomputed
 * signatures); outcomes and probe selection mirror the
 * registered runner. Called only through the default-off
 * WORA_COGNITIVE_LOOP acceptance entry; shadow only, no label
 * upgrade, general native learning NOT VERIFIED.
 */
export const ACCEPTANCE_B_POOL_BOUND = 6;
export const ACCEPTANCE_B_PROBE_BUDGET = 8;

export type AcceptanceBResult = Omit<NearFitAmbiguityResult, 'path'> & {
  path: 'stage1_octant' | 'exact_ambiguity' | 'near_fit' | 'abstain';
  ambiguityTriggered: boolean;
  ambiguityRepresentatives: InducedProgram[];
  ambiguitySurvivors: InducedProgram[];
  ambiguityReason: 'unique_survivor' | 'no_exact_signature_survives'
    | 'unresolved_ambiguity' | 'not_triggered';
  ambiguityPairsTotal: number;
  ambiguityPairsSeparated: number;
  ambiguitySearchEvaluations: number;
  ambiguitySignatureEvaluations: number;
  ambiguitySelectionEvaluations: number;
  probeRound1Count: number;
  probeFollowupTriggered: boolean;
  probeFollowupCount: number;
  probeFillCount: number;
  round1ProbeMeanAbsError: number | null;
};

interface AcceptanceBScored {
  program: InducedProgram;
  index: number;
  error: number;
  complexity: number;
}

function acceptanceBRescore(
  examples: RelationshipExample[],
): { scored: AcceptanceBScored[]; searchEvaluations: number } {
  let searchEvaluations = 0;
  const scored = enumerateCandidates().map((program, index) => {
    let error = 0;
    for (const ex of examples) {
      searchEvaluations += 1;
      error += Math.abs(predictProgram(program, ex.x, ex.z) - ex.y);
    }
    return { program, index, error, complexity: programComplexity(program) };
  });
  return { scored, searchEvaluations };
}

function acceptanceBRepresentatives(
  entries: AcceptanceBScored[],
): { representatives: InducedProgram[]; signatureEvaluations: number } {
  let signatureEvaluations = 0;
  const bySignature = new Map<string, AcceptanceBScored>();
  for (const entry of entries) {
    const sig = probeGridSignature(entry.program);
    signatureEvaluations += sig.evaluations;
    const current = bySignature.get(sig.signature);
    if (current === undefined
      || entry.complexity < current.complexity
      || (entry.complexity === current.complexity
        && entry.index < current.index)) {
      bySignature.set(sig.signature, entry);
    }
  }
  const representatives = [...bySignature.values()]
    .sort((u, v) => (u.complexity - v.complexity) || (u.index - v.index))
    .map((entry) => entry.program);
  return { representatives, signatureEvaluations };
}

function acceptanceBPairSeparating(
  representatives: InducedProgram[],
  examples: RelationshipExample[],
  excludedInputs: Array<{ x: number; z: number }>,
  oracle: (x: number, z: number) => number,
  baseProgram: InducedProgram,
): {
  probes: NearFitProbeRecord[];
  survivors: InducedProgram[];
  pairsTotal: number;
  pairsSeparated: number;
  selectionEvaluations: number;
  poolSize: number;
} {
  const blocked = new Set<string>();
  for (const ex of examples) blocked.add(`${ex.x},${ex.z}`);
  for (const ex of excludedInputs) blocked.add(`${ex.x},${ex.z}`);
  const pool: Array<{ x: number; z: number }> = [];
  for (let x = -ACCEPTANCE_B_POOL_BOUND; x <= ACCEPTANCE_B_POOL_BOUND; x += 1) {
    for (let z = -ACCEPTANCE_B_POOL_BOUND; z <= ACCEPTANCE_B_POOL_BOUND; z += 1) {
      if (!blocked.has(`${x},${z}`)) pool.push({ x, z });
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let a = 0; a < representatives.length; a += 1) {
    for (let b = a + 1; b < representatives.length; b += 1) pairs.push([a, b]);
  }
  let selectionEvaluations = 0;
  const poolPredictions = pool.map((point) => representatives.map((program) => {
    selectionEvaluations += 1;
    return predictProgram(program, point.x, point.z);
  }));
  const separated = new Set<number>();
  const selected: number[] = [];
  while (selected.length < ACCEPTANCE_B_PROBE_BUDGET
    && selected.length < pool.length) {
    let bestJ = -1;
    let bestNew = -1;
    let bestSpread = -1;
    for (let j = 0; j < pool.length; j += 1) {
      if (selected.includes(j)) continue;
      let newly = 0;
      let spread = 0;
      pairs.forEach(([a, b], pairIndex) => {
        const diff = Math.abs(poolPredictions[j]![a]! - poolPredictions[j]![b]!);
        spread += diff;
        if (diff > 0 && !separated.has(pairIndex)) newly += 1;
      });
      const better = newly > bestNew
        || (newly === bestNew && spread > bestSpread)
        || (newly === bestNew && spread === bestSpread && bestJ >= 0
          && (pool[j]!.x < pool[bestJ]!.x
            || (pool[j]!.x === pool[bestJ]!.x && pool[j]!.z < pool[bestJ]!.z)));
      if (better) { bestJ = j; bestNew = newly; bestSpread = spread; }
    }
    selected.push(bestJ);
    pairs.forEach(([a, b], pairIndex) => {
      if (poolPredictions[bestJ]![a] !== poolPredictions[bestJ]![b]) {
        separated.add(pairIndex);
      }
    });
  }
  const probes: NearFitProbeRecord[] = selected.map((j) => {
    const point = pool[j]!;
    const acceptedPrediction = predictProgram(baseProgram, point.x, point.z);
    const oracleAnswer = oracle(point.x, point.z);
    return {
      x: point.x,
      z: point.z,
      disagreementScore: null,
      acceptedPrediction,
      oracleAnswer,
      absError: Math.abs(oracleAnswer - acceptedPrediction),
    };
  });
  const survivors = representatives.filter((program) => probes.every(
    (probe) => predictProgram(program, probe.x, probe.z) === probe.oracleAnswer,
  ));
  return {
    probes,
    survivors,
    pairsTotal: pairs.length,
    pairsSeparated: separated.size,
    selectionEvaluations,
    poolSize: pool.length,
  };
}

export function induceProgramAcceptanceB(
  examples: RelationshipExample[],
  oracle: (x: number, z: number) => number,
  excludedInputs: Array<{ x: number; z: number }> = [],
): AcceptanceBResult {
  const stage1 = induceProgramSignatureGraded(examples);
  const base: AcceptanceBResult = {
    ...stage1,
    rivals: [],
    probes: [],
    probeMeanAbsError: null,
    probeExactMatches: 0,
    oracleQueries: 0,
    probePoolBound: ACCEPTANCE_B_POOL_BOUND,
    probePoolSize: 0,
    excludedInputCount: excludedInputs.length,
    rivalSearchEvaluations: 0,
    rivalSignatureEvaluations: 0,
    probeSelectionEvaluations: 0,
    activeSortComparisons: 0,
    activeEvaluations: stage1.evaluations,
    finalAccept: false,
    path: 'abstain',
    nearFitTriggered: false,
    nearFitRepresentatives: [],
    nearFitSurvivors: [],
    nearFitReason: 'not_triggered',
    nearFitPairsTotal: 0,
    nearFitPairsSeparated: 0,
    nearFitSearchEvaluations: 0,
    nearFitSignatureEvaluations: 0,
    nearFitSelectionEvaluations: 0,
    acceptedProgramChanged: false,
    ambiguityTriggered: false,
    ambiguityRepresentatives: [],
    ambiguitySurvivors: [],
    ambiguityReason: 'not_triggered',
    ambiguityPairsTotal: 0,
    ambiguityPairsSeparated: 0,
    ambiguitySearchEvaluations: 0,
    ambiguitySignatureEvaluations: 0,
    ambiguitySelectionEvaluations: 0,
    probeRound1Count: 0,
    probeFollowupTriggered: false,
    probeFollowupCount: 0,
    probeFillCount: 0,
    round1ProbeMeanAbsError: null,
  };

  if (stage1.signatureGradedAccept) {
    const { scored, searchEvaluations } = acceptanceBRescore(examples);
    let activeSortComparisons = 0;
    const ordered = [...scored].sort((u, v) => {
      activeSortComparisons += 1;
      if (u.error !== v.error) return u.error - v.error;
      if (u.complexity !== v.complexity) return u.complexity - v.complexity;
      return u.index - v.index;
    });
    let rivalSignatureEvaluations = 0;
    const acceptedSig = probeGridSignature(stage1.program);
    rivalSignatureEvaluations += acceptedSig.evaluations;
    const seenSignatures = new Set<string>([acceptedSig.signature]);
    const rivals: ActiveRivalRecord[] = [];
    for (const entry of ordered) {
      if (rivals.length >= ACTIVE_RIVAL_COUNT) break;
      const sig = probeGridSignature(entry.program);
      rivalSignatureEvaluations += sig.evaluations;
      if (seenSignatures.has(sig.signature)) continue;
      seenSignatures.add(sig.signature);
      rivals.push({ program: entry.program, totalAbsError: entry.error });
    }
    const blocked = new Set<string>();
    for (const ex of examples) blocked.add(`${ex.x},${ex.z}`);
    for (const ex of excludedInputs) blocked.add(`${ex.x},${ex.z}`);
    let probeSelectionEvaluations = 0;
    const pool: Array<{ x: number; z: number; score: number }> = [];
    for (let x = -ACCEPTANCE_B_POOL_BOUND; x <= ACCEPTANCE_B_POOL_BOUND; x += 1) {
      for (let z = -ACCEPTANCE_B_POOL_BOUND; z <= ACCEPTANCE_B_POOL_BOUND; z += 1) {
        if (blocked.has(`${x},${z}`)) continue;
        probeSelectionEvaluations += 1;
        const acceptedPrediction = predictProgram(stage1.program, x, z);
        let score = 0;
        for (const rival of rivals) {
          probeSelectionEvaluations += 1;
          score += Math.abs(acceptedPrediction
            - predictProgram(rival.program, x, z));
        }
        pool.push({ x, z, score });
      }
    }
    pool.sort((u, v) => {
      activeSortComparisons += 1;
      if (u.score !== v.score) return v.score - u.score;
      if (u.x !== v.x) return u.x - v.x;
      return u.z - v.z;
    });
    const octantOf = (p: { x: number; z: number }): string =>
      `${p.x >= 0 ? 1 : 0}${p.z >= 0 ? 1 : 0}${p.x >= p.z ? 1 : 0}`;
    let probeFillCount = 0;
    const round1: Array<{ x: number; z: number; score: number }> = [];
    const seenOctants = new Set<string>();
    for (const point of pool) {
      if (round1.length >= ACCEPTANCE_B_PROBE_BUDGET) break;
      const octant = octantOf(point);
      if (seenOctants.has(octant)) continue;
      seenOctants.add(octant);
      round1.push(point);
    }
    if (round1.length < ACCEPTANCE_B_PROBE_BUDGET) {
      for (const point of pool) {
        if (round1.length >= ACCEPTANCE_B_PROBE_BUDGET) break;
        if (!round1.includes(point)) { round1.push(point); probeFillCount += 1; }
      }
    }
    const query = (
      points: Array<{ x: number; z: number; score: number }>,
    ): NearFitProbeRecord[] => points.map((point) => {
      const acceptedPrediction = predictProgram(stage1.program, point.x, point.z);
      const oracleAnswer = oracle(point.x, point.z);
      return {
        x: point.x,
        z: point.z,
        disagreementScore: point.score,
        acceptedPrediction,
        oracleAnswer,
        absError: Math.abs(oracleAnswer - acceptedPrediction),
      };
    });
    let probes = query(round1);
    const probeRound1Count = probes.length;
    const round1ProbeMeanAbsError = probes.length
      ? probes.reduce((sum, p) => sum + p.absError, 0) / probes.length
      : null;
    const errorOctants = new Set<string>();
    probes.forEach((probe, i) => {
      if (probe.absError > 0) errorOctants.add(octantOf(round1[i]!));
    });
    let probeFollowupTriggered = false;
    let probeFollowupCount = 0;
    if (errorOctants.size > 0) {
      probeFollowupTriggered = true;
      const remaining = pool.filter((point) => !round1.includes(point));
      const follow: Array<{ x: number; z: number; score: number }> = [];
      for (const point of remaining) {
        if (follow.length >= ACCEPTANCE_B_PROBE_BUDGET) break;
        if (errorOctants.has(octantOf(point))) follow.push(point);
      }
      if (follow.length < ACCEPTANCE_B_PROBE_BUDGET) {
        for (const point of remaining) {
          if (follow.length >= ACCEPTANCE_B_PROBE_BUDGET) break;
          if (!follow.includes(point)) { follow.push(point); probeFillCount += 1; }
        }
      }
      probeFollowupCount = follow.length;
      probes = [...probes, ...query(follow)];
    }
    const probeMeanAbsError = probes.length
      ? probes.reduce((sum, p) => sum + p.absError, 0) / probes.length
      : null;
    return {
      ...base,
      path: 'stage1_octant',
      rivals,
      probes,
      probeMeanAbsError,
      probeExactMatches: probes.filter((p) => p.absError === 0).length,
      oracleQueries: probes.length,
      probePoolSize: pool.length,
      rivalSearchEvaluations: searchEvaluations,
      rivalSignatureEvaluations,
      probeSelectionEvaluations,
      activeSortComparisons,
      activeEvaluations: stage1.evaluations + searchEvaluations
        + rivalSignatureEvaluations + probeSelectionEvaluations,
      finalAccept: (probes.length === ACCEPTANCE_B_PROBE_BUDGET
        || probes.length === 2 * ACCEPTANCE_B_PROBE_BUDGET)
        && probeMeanAbsError !== null
        && probeMeanAbsError <= ACTIVE_PROBE_TOLERANCE,
      probeRound1Count,
      probeFollowupTriggered,
      probeFollowupCount,
      probeFillCount,
      round1ProbeMeanAbsError,
    };
  }

  const exactAmbiguity = stage1.status === 'ambiguous_exact_fits'
    && stage1.meanAbsError === 0
    && stage1.signatureMargin === 0
    && stage1.distinctExactSignatures >= 2;
  const nearFitCandidate = stage1.signatureMargin === 0
    && stage1.meanAbsError > 0
    && stage1.meanAbsError <= GRADED_MEAN_ABS_ERROR_TOLERANCE;
  if (!exactAmbiguity && !nearFitCandidate) return base;

  const { scored, searchEvaluations } = acceptanceBRescore(examples);
  const entries = exactAmbiguity
    ? scored.filter((entry) => entry.error === 0)
    : scored.filter((entry) => entry.error === stage1.totalAbsError);
  const { representatives, signatureEvaluations } =
    acceptanceBRepresentatives(entries);
  if (representatives.length < 2) {
    return {
      ...base,
      activeEvaluations: stage1.evaluations + searchEvaluations
        + signatureEvaluations,
      ...(exactAmbiguity
        ? {
          ambiguitySearchEvaluations: searchEvaluations,
          ambiguitySignatureEvaluations: signatureEvaluations,
        }
        : {
          nearFitSearchEvaluations: searchEvaluations,
          nearFitSignatureEvaluations: signatureEvaluations,
        }),
    };
  }
  const outcome = acceptanceBPairSeparating(
    representatives, examples, excludedInputs, oracle, stage1.program,
  );
  const finalAccept = outcome.probes.length === ACCEPTANCE_B_PROBE_BUDGET
    && outcome.survivors.length === 1;
  const accepted = finalAccept ? outcome.survivors[0]! : stage1.program;
  const reason = finalAccept ? 'unique_survivor' as const
    : outcome.survivors.length === 0
      ? 'no_exact_signature_survives' as const
      : 'unresolved_ambiguity' as const;
  const probeMeanAbsError = outcome.probes.length
    ? outcome.probes.reduce((sum, p) => sum + p.absError, 0)
      / outcome.probes.length
    : null;
  const shared: AcceptanceBResult = {
    ...base,
    program: accepted,
    probes: outcome.probes,
    probeMeanAbsError,
    probeExactMatches: outcome.probes.filter((p) => p.absError === 0).length,
    oracleQueries: outcome.probes.length,
    probePoolSize: outcome.poolSize,
    activeEvaluations: stage1.evaluations + searchEvaluations
      + signatureEvaluations + outcome.selectionEvaluations,
    finalAccept,
    acceptedProgramChanged: finalAccept
      && JSON.stringify(accepted) !== JSON.stringify(stage1.program),
    probeRound1Count: outcome.probes.length,
    round1ProbeMeanAbsError: probeMeanAbsError,
  };
  if (exactAmbiguity) {
    return {
      ...shared,
      path: 'exact_ambiguity',
      ambiguityTriggered: true,
      ambiguityRepresentatives: representatives,
      ambiguitySurvivors: outcome.survivors,
      ambiguityReason: reason,
      ambiguityPairsTotal: outcome.pairsTotal,
      ambiguityPairsSeparated: outcome.pairsSeparated,
      ambiguitySearchEvaluations: searchEvaluations,
      ambiguitySignatureEvaluations: signatureEvaluations,
      ambiguitySelectionEvaluations: outcome.selectionEvaluations,
    };
  }
  return {
    ...shared,
    path: 'near_fit',
    nearFitTriggered: true,
    nearFitRepresentatives: representatives,
    nearFitSurvivors: outcome.survivors,
    nearFitReason: reason,
    nearFitPairsTotal: outcome.pairsTotal,
    nearFitPairsSeparated: outcome.pairsSeparated,
    nearFitSearchEvaluations: searchEvaluations,
    nearFitSignatureEvaluations: signatureEvaluations,
    nearFitSelectionEvaluations: outcome.selectionEvaluations,
  };
}
