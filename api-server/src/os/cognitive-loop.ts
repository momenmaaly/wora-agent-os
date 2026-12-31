/**
 * WORA Personal — integrated cognitive learning loop (v1, flag-gated).
 *
 * Connects, in the actual runtime path, the reconciled research
 * components: sequence-integrity substrate (storage), bounded shadow
 * retrieval, native program induction (acquisition of a reusable
 * representation from experience examples), prediction/generalization
 * from the learned representation, and independent evaluation records.
 *
 * Boundaries, explicit:
 * - Default OFF. Enabled only by WORA_COGNITIVE_LOOP=1 (exact '1',
 *   unset is off, following the notify.ts idiom). Flag off: every
 *   hook returns immediately, no store is created, no writes occur,
 *   planner/orchestrator behaviour is unchanged.
 * - Flag on: shadow/candidate only. Learned schemas are stored as
 *   candidate evidence, predictions are reported to callers that ask
 *   for them, and nothing here alters planner tasks, prompts,
 *   provider choice, tool execution, or mission outcomes.
 * - Storage != retrieval != acquisition != generalization. Counters
 *   keep them separate; a retrieval hit is never counted as learning,
 *   and learning is counted only when induction returns an exact,
 *   non-abstaining fit that is then evaluated on held-out cases.
 * - Native vs external contribution: this module calls no external
 *   model. External planner usage stays in the existing usage ledger;
 *   counters here record native evaluations and bytes scanned so the
 *   two contributions can be compared, not conflated.
 * - Single-writer, in-process store. Durable persistence is via
 *   substrate-persistence.ts (sequence commitment verified on load);
 *   no concurrent-write, power-loss, or authenticity claim.
 */
import { SubstrateStore, emptyShadowReport } from './substrate.js';
import type { SubstrateShadowReport } from './substrate.js';
import {
  induceProgram, induceProgramAcceptanceB, predictProgram,
  readStoredProgram, readStoredProgramStatus, storeInducedProgram,
} from './substrate-learning.js';
import type {
  AcceptanceBResult, ActiveDiscriminationOptions,
  RelationshipExample,
} from './substrate-learning.js';

export const COGNITIVE_LOOP_FLAG = 'WORA_COGNITIVE_LOOP';

export function cognitiveLoopEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[COGNITIVE_LOOP_FLAG] ?? '').trim() === '1';
}

export interface CognitiveLoopCounters {
  experienceRecords: number;
  inductionRuns: number;
  schemasLearned: number;
  abstentions: number;
  predictionsFromLearned: number;
  retrievalQueries: number;
  retrievalHits: number;
  evaluations: number;
  bytesScanned: number;
  heldOutEvaluated: number;
  heldOutCorrect: number;
  externalModelCalls: number;
  acceptanceRuns: number;
  oracleQueries: number;
  acceptanceFinalAccepts: number;
  acceptanceNearFitTriggers: number;
  acceptanceNearFitAccepts: number;
  acceptanceAmbiguityTriggers: number;
  acceptanceAmbiguityAccepts: number;
  acceptanceOctantFollowups: number;
}

export interface LearnOutcome {
  learned: boolean;
  abstained: boolean;
  family: string | null;
  evaluations: number;
}

export interface HeldOutEvaluation {
  total: number;
  correct: number;
  abstained: boolean;
}

let store: SubstrateStore | null = null;
const counters: CognitiveLoopCounters = {
  experienceRecords: 0, inductionRuns: 0, schemasLearned: 0, abstentions: 0,
  predictionsFromLearned: 0, retrievalQueries: 0, retrievalHits: 0,
  evaluations: 0, bytesScanned: 0, heldOutEvaluated: 0, heldOutCorrect: 0,
  externalModelCalls: 0,
  acceptanceRuns: 0, oracleQueries: 0, acceptanceFinalAccepts: 0,
  acceptanceNearFitTriggers: 0, acceptanceNearFitAccepts: 0,
  acceptanceAmbiguityTriggers: 0, acceptanceAmbiguityAccepts: 0,
  acceptanceOctantFollowups: 0,
};

export function cognitiveLoopCounters(): Readonly<CognitiveLoopCounters> {
  return { ...counters };
}

/** Test/operator seam: inject an integrity-verified store, or null. */
export function setCognitiveLoopStore(next: SubstrateStore | null): void {
  if (next !== null && (!(next instanceof SubstrateStore) || !next.verifyIntegrity())) {
    throw new Error('cognitive loop store must be an integrity-verified SubstrateStore');
  }
  store = next;
}

function ensureStore(): SubstrateStore {
  if (!store) store = new SubstrateStore();
  return store;
}

/**
 * Experience -> native learning -> representation.
 * Induces a program from examples only; stores it as candidate
 * evidence only on an exact non-abstaining fit. Abstention is a
 * recorded outcome, never a forced fit.
 */
export function learnFromExperience(
  key: string,
  examples: RelationshipExample[],
  sourceRef: string,
  env: NodeJS.ProcessEnv = process.env,
): LearnOutcome | null {
  if (!cognitiveLoopEnabled(env)) return null;
  counters.experienceRecords += examples.length;
  counters.inductionRuns += 1;
  const result = induceProgram(examples);
  counters.evaluations += result.evaluations;
  if (result.abstain || result.status !== 'exact') {
    counters.abstentions += 1;
    return { learned: false, abstained: true, family: null, evaluations: result.evaluations };
  }
  storeInducedProgram(ensureStore(), key, result, sourceRef);
  counters.schemasLearned += 1;
  return { learned: true, abstained: false, family: result.program.family, evaluations: result.evaluations };
}

/**
 * Generalization: predict from the learned representation.
 * Returns null when no exact learned schema exists (abstain), which
 * is distinct from a retrieval miss.
 */
export function predictFromLearned(
  key: string, x: number, z: number,
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  if (!cognitiveLoopEnabled(env) || !store) return null;
  const status = readStoredProgramStatus(store, key);
  if (!status || status.abstain || status.status !== 'exact') return null;
  const program = readStoredProgram(store, key);
  if (!program) return null;
  counters.predictionsFromLearned += 1;
  return predictProgram(program, x, z);
}

/** Independent evaluation on held-out cases the learner never saw. */
export function evaluateHeldOut(
  key: string, heldOut: RelationshipExample[],
  env: NodeJS.ProcessEnv = process.env,
): HeldOutEvaluation | null {
  if (!cognitiveLoopEnabled(env)) return null;
  let correct = 0;
  let abstained = false;
  for (const example of heldOut) {
    const predicted = predictFromLearned(key, example.x, example.z, env);
    if (predicted === null) { abstained = true; continue; }
    if (predicted === example.y) correct += 1;
  }
  counters.heldOutEvaluated += heldOut.length;
  counters.heldOutCorrect += correct;
  return { total: heldOut.length, correct, abstained };
}

/**
 * Bounded shadow retrieval for the planner path. Read-only, result
 * discarded by the planner; counted as retrieval, never as learning.
 */
export function cognitiveShadowReport(
  objective: string,
  env: NodeJS.ProcessEnv = process.env,
): SubstrateShadowReport {
  if (!cognitiveLoopEnabled(env) || !store) return emptyShadowReport();
  try {
    const report = store.shadowQuery(objective);
    counters.retrievalQueries += 1;
    counters.retrievalHits += report.hitCount;
    counters.bytesScanned += report.bytesScanned;
    return report;
  } catch {
    return {
      ...emptyShadowReport(), queried: true, error: 'shadow_query_failed',
    };
  }
}

/**
 * Runtime experience capture hook (orchestrator). Records that an
 * experience occurred and its provenance; mechanical acquisition
 * only — no learning claim is made from a capture record.
 */
export function captureRuntimeExperience(
  record: { missionId: string; objective: string; plannerSource: string },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!cognitiveLoopEnabled(env)) return false;
  counters.experienceRecords += 1;
  ensureStore().acquire({
    id: record.missionId,
    key: `experience:${record.missionId}`,
    kind: 'fragment',
    tags: ['runtime-experience', record.plannerSource],
    outcome: record.plannerSource,
    payload: { objective: record.objective, plannerSource: record.plannerSource },
  });
  return true;
}

/**
 * Signature + active-discrimination acceptance stack (mainline
 * integration, default-off). Flag off: returns null immediately —
 * the oracle is never called, zero evaluations are spent, no
 * counter moves, no store is touched; runtime behaviour is
 * identical to before this entry existed. Flag on: shadow only.
 * Runs the frozen stage-1 signature rule and, only on stage-1
 * acceptance, up to 8 counted oracle probes; the report is
 * returned to the caller and counted, but nothing is stored as
 * learned, and planner/orchestrator behaviour is unchanged.
 * Evidence status: item13 clean-oracle/[-10,10]^2 label PARTIALLY
 * VERIFIED scoped; falsifier variants N (noisy oracle) and S
 * (square pool) NOT VERIFIED as scoped on gate 71/72
 * (docs/ACTIVE_FALSIFIERS_EVIDENCE.md on PR #69). Variant B
 * near-fit ambiguity trigger (item20, gate 448/448, OOG final
 * FA 1/80, clean 224/224, noisy 128/128 vs A 124/128, PARTIALLY
 * VERIFIED scoped as registered) is consolidated here behind the
 * same default-off flag, shadow counted only. The variant A
 * exact-ambiguity and octant-adaptive S3 paths are now ported
 * (prereg docs/OOG_NEARFIT_INCIDENCE_A_PATH_PORT_PREREG.md,
 * landed alone 8a43fa8; OOG near-fit incidence 0/16384 on a
 * disjoint domain, too low to exercise, so no fresh falsifier
 * was run), making this entry variant B as a whole modulo the
 * signature-accounting disclosure; still no label upgrade,
 * OOG near-fit unexercised, and general native learning NOT
 * VERIFIED. The options.poolBound parameter is retained for
 * call compatibility and ignored: B's pool is fixed [-6,6]^2
 * as registered. Activation /
 * measured runtime use remains gated on Instinct re-review
 * (items 11-20) and momen's merge decision; not activation.
 */
export function evaluateProgramAcceptance(
  examples: RelationshipExample[],
  oracle: (x: number, z: number) => number,
  excludedInputs: Array<{ x: number; z: number }> = [],
  env: NodeJS.ProcessEnv = process.env,
  options: ActiveDiscriminationOptions = {},
): AcceptanceBResult | null {
  if (!cognitiveLoopEnabled(env)) return null;
  void options;
  const result = induceProgramAcceptanceB(examples, oracle, excludedInputs);
  counters.acceptanceRuns += 1;
  counters.oracleQueries += result.oracleQueries;
  counters.evaluations += result.activeEvaluations;
  if (result.finalAccept) counters.acceptanceFinalAccepts += 1;
  if (result.nearFitTriggered) {
    counters.acceptanceNearFitTriggers += 1;
    if (result.finalAccept) counters.acceptanceNearFitAccepts += 1;
  }
  if (result.ambiguityTriggered) {
    counters.acceptanceAmbiguityTriggers += 1;
    if (result.finalAccept) counters.acceptanceAmbiguityAccepts += 1;
  }
  if (result.probeFollowupTriggered) {
    counters.acceptanceOctantFollowups += 1;
  }
  return result;
}
