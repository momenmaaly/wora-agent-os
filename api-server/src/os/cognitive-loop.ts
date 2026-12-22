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
 * - Single-writer store. Day-4 runtime-learning wiring
 *   (docs/RUNTIME_LEARNING_DAY4_PREREG.md): durable persistence via
 *   substrate-persistence.ts only when WORA_COGNITIVE_LOOP=1 AND
 *   WORA_COGNITIVE_STORE_PATH is set; corrupt load fails closed to
 *   shadow-off with the file untouched; capacity-bounded with
 *   counted drops; one store identity shared with the planner
 *   shadow (dormant by default); one honest operator-fed example
 *   producer (no LLM-authored examples as native evidence);
 *   shadow use measured against retrieval-only / empty-store /
 *   shuffled-store baselines, never altering a plan; contradiction
 *   on verified ground truth demotes, history kept. No
 *   concurrent-write, power-loss, or authenticity claim.
 */
import { existsSync, readFileSync } from 'node:fs';
import { SubstrateStore, emptyShadowReport } from './substrate.js';
import { loadSubstrateStore, saveSubstrateStore } from './substrate-persistence.js';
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
export const COGNITIVE_STORE_PATH_FLAG = 'WORA_COGNITIVE_STORE_PATH';
export const COGNITIVE_EXAMPLES_PATH_FLAG = 'WORA_COGNITIVE_EXAMPLES_PATH';
export const COGNITIVE_STORE_CAPACITY_FLAG = 'WORA_COGNITIVE_STORE_CAPACITY';
export const COGNITIVE_STORE_DEFAULT_CAPACITY = 10_000;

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
  storeLoads: number;
  storeLoadFailures: number;
  storeSaves: number;
  storeSaveFailures: number;
  captureDroppedCapacity: number;
  producerIngests: number;
  producerFailures: number;
  producerSkippedExisting: number;
  producerExamples: number;
  shadowQueries: number;
  shadowCorrect: number;
  shadowAbstentions: number;
  demotions: number;
}

export interface LearnOutcome {
  learned: boolean;
  abstained: boolean;
  family: string | null;
  evaluations: number;
  droppedCapacity?: boolean;
  failedClosed?: boolean;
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
  storeLoads: 0, storeLoadFailures: 0, storeSaves: 0, storeSaveFailures: 0,
  captureDroppedCapacity: 0,
  producerIngests: 0, producerFailures: 0, producerSkippedExisting: 0,
  producerExamples: 0,
  shadowQueries: 0, shadowCorrect: 0, shadowAbstentions: 0,
  demotions: 0,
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
  runtimeState = next ? 'in-memory' : 'uninitialized';
  configuredStorePath = null;
}

/** Test seam: clear store, wiring state, producer attempts, counters. */
export function resetCognitiveLoopForTest(): void {
  store = null;
  runtimeState = 'uninitialized';
  configuredStorePath = null;
  producerAttemptedPaths.clear();
  for (const key of Object.keys(counters) as Array<keyof CognitiveLoopCounters>) {
    counters[key] = 0;
  }
}

export type RuntimeLearningState =
  | 'uninitialized' | 'in-memory' | 'durable' | 'failed-closed';

let runtimeState: RuntimeLearningState = 'uninitialized';
let configuredStorePath: string | null = null;
const producerAttemptedPaths = new Set<string>();

export interface RuntimeLearningStatus {
  state: RuntimeLearningState;
  storePath: string | null;
  entries: number;
}

/** Read-only status; never initializes, reads a file, or moves counters. */
export function cognitiveLoopRuntimeStatus(): RuntimeLearningStatus {
  return {
    state: runtimeState,
    storePath: configuredStorePath,
    entries: store ? store.entries().length : 0,
  };
}

function storeCapacity(env: NodeJS.ProcessEnv): number {
  const raw = Number(env[COGNITIVE_STORE_CAPACITY_FLAG]);
  return Number.isInteger(raw) && raw > 0
    ? raw
    : COGNITIVE_STORE_DEFAULT_CAPACITY;
}

function atCapacityForNewKey(
  active: SubstrateStore, key: string, env: NodeJS.ProcessEnv,
): boolean {
  return active.getByKey(key) === null
    && active.entries().length >= storeCapacity(env);
}

function saveDurable(): void {
  if (runtimeState !== 'durable' || !configuredStorePath || !store) return;
  try {
    saveSubstrateStore(store, configuredStorePath);
    counters.storeSaves += 1;
  } catch {
    counters.storeSaveFailures += 1;
  }
}

/**
 * Lazy wiring on first flag-on hook. Flag off is handled by callers
 * (no file read, no store created). With a store path: load and
 * verify an existing file, or start fresh when missing; any load
 * failure fails closed to shadow-off (null store, writes refused,
 * file untouched, failure counted) and never crashes the runtime.
 * Initialization is sticky per process per path. Single-writer:
 * one process owns the path; concurrent writers are unsupported.
 */
function ensureRuntimeStore(env: NodeJS.ProcessEnv): SubstrateStore | null {
  const path = (env[COGNITIVE_STORE_PATH_FLAG] ?? '').trim() || null;
  if (path && (runtimeState === 'uninitialized' || configuredStorePath !== path)) {
    configuredStorePath = path;
    if (existsSync(path)) {
      try {
        store = loadSubstrateStore(path);
        runtimeState = 'durable';
        counters.storeLoads += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          if (!store) store = new SubstrateStore();
          runtimeState = 'durable';
        } else {
          store = null;
          runtimeState = 'failed-closed';
          counters.storeLoadFailures += 1;
          return null;
        }
      }
    } else {
      if (!store) store = new SubstrateStore();
      runtimeState = 'durable';
    }
  } else if (!path && runtimeState === 'uninitialized') {
    if (!store) store = new SubstrateStore();
    runtimeState = 'in-memory';
  }
  if (runtimeState === 'failed-closed') return null;
  if (!store) store = new SubstrateStore();
  return store;
}

/**
 * Initialize runtime learning (flag-on only): durable store wiring
 * plus, when WORA_COGNITIVE_EXAMPLES_PATH is set, one operator-fed
 * producer ingest per process per path. Flag off: returns null,
 * reads nothing, creates nothing, counters do not move.
 */
export function initializeRuntimeLearning(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeLearningStatus | null {
  if (!cognitiveLoopEnabled(env)) return null;
  const active = ensureRuntimeStore(env);
  const examplesPath = (env[COGNITIVE_EXAMPLES_PATH_FLAG] ?? '').trim();
  if (active && examplesPath && !producerAttemptedPaths.has(examplesPath)) {
    producerAttemptedPaths.add(examplesPath);
    ingestOperatorExamplesFile(examplesPath, env);
  }
  return cognitiveLoopRuntimeStatus();
}

/**
 * One store identity: the planner shadow reads this same
 * integrity-verified store, only when the flag is on. Flag off (or
 * failed-closed) returns null, so the planner shadow stays dormant
 * with its empty report exactly as before.
 */
export function sharedCognitiveLoopStore(
  env: NodeJS.ProcessEnv = process.env,
): SubstrateStore | null {
  if (!cognitiveLoopEnabled(env)) return null;
  return ensureRuntimeStore(env);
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
  const active = ensureRuntimeStore(env);
  if (!active) {
    return {
      learned: false, abstained: false, family: null, evaluations: 0,
      failedClosed: true,
    };
  }
  if (atCapacityForNewKey(active, key, env)) {
    counters.captureDroppedCapacity += 1;
    return {
      learned: false, abstained: false, family: null, evaluations: 0,
      droppedCapacity: true,
    };
  }
  counters.experienceRecords += examples.length;
  counters.inductionRuns += 1;
  const result = induceProgram(examples);
  counters.evaluations += result.evaluations;
  if (result.abstain || result.status !== 'exact') {
    counters.abstentions += 1;
    return { learned: false, abstained: true, family: null, evaluations: result.evaluations };
  }
  storeInducedProgram(active, key, result, sourceRef);
  counters.schemasLearned += 1;
  saveDurable();
  return { learned: true, abstained: false, family: result.program.family, evaluations: result.evaluations };
}

/**
 * Generalization: predict from the learned representation.
 * Returns null when no exact learned schema exists (abstain), which
 * is distinct from a retrieval miss. Demoted/revoked schemas never
 * predict. Shadow only: the prediction never alters a plan.
 */
export function predictFromLearned(
  key: string, x: number, z: number,
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  if (!cognitiveLoopEnabled(env)) return null;
  const active = ensureRuntimeStore(env);
  if (!active) return null;
  const entry = active.getByKey(key);
  if (!entry || entry.evidenceStatus === 'demoted'
    || entry.evidenceStatus === 'revoked') return null;
  const status = readStoredProgramStatus(active, key);
  if (!status || status.abstain || status.status !== 'exact') return null;
  const program = readStoredProgram(active, key);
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
 * First flag-on call also performs lazy durable initialization, so
 * the existing orchestrator hook is the boot wiring point.
 */
export function cognitiveShadowReport(
  objective: string,
  env: NodeJS.ProcessEnv = process.env,
): SubstrateShadowReport {
  if (!cognitiveLoopEnabled(env)) return emptyShadowReport();
  const active = ensureRuntimeStore(env);
  if (!active) return emptyShadowReport();
  try {
    const report = active.shadowQuery(objective);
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
 * only — no learning claim is made from a capture record. Bounded
 * objective tokens are tags so shadow retrieval can actually hit.
 */
export function captureRuntimeExperience(
  record: { missionId: string; objective: string; plannerSource: string },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!cognitiveLoopEnabled(env)) return false;
  const active = ensureRuntimeStore(env);
  if (!active) return false;
  const key = `experience:${record.missionId}`;
  if (atCapacityForNewKey(active, key, env)) {
    counters.captureDroppedCapacity += 1;
    return false;
  }
  const tokens = [...new Set(
    record.objective.toLowerCase().split(/[^a-z0-9_-]+/)
      .filter((token) => token.length >= 3 && token.length <= 32),
  )].slice(0, 8);
  active.acquire({
    id: record.missionId,
    key,
    kind: 'fragment',
    tags: ['runtime-experience', record.plannerSource, ...tokens],
    outcome: record.plannerSource,
    payload: { objective: record.objective, plannerSource: record.plannerSource },
  });
  counters.experienceRecords += 1;
  saveDurable();
  return true;
}

export interface ShadowArmResult {
  queries: number;
  predicted: number;
  correct: number;
  abstained: number;
  accuracy: number;
}

export interface ShadowUseReport {
  key: string;
  total: number;
  native: ShadowArmResult;
  retrievalOnly: ShadowArmResult;
  emptyStore: ShadowArmResult;
  shuffledStore: ShadowArmResult;
  shuffledEvaluations: number;
  shuffledAbstained: boolean;
}

function armResult(
  total: number, predicted: number, correct: number,
): ShadowArmResult {
  return {
    queries: total,
    predicted,
    correct,
    abstained: total - predicted,
    accuracy: total > 0 ? correct / total : 0,
  };
}

/**
 * Shadow use, measured: native prediction vs retrieval-only
 * (exact training-input memorization) vs empty-store vs
 * shuffled-store (training y rotated by one, same induction),
 * every arm queried on exactly the same held-out inputs. Report
 * and counters only; nothing here alters a plan or a decision.
 */
export function measureShadowUse(
  key: string,
  training: RelationshipExample[],
  heldOut: RelationshipExample[],
  env: NodeJS.ProcessEnv = process.env,
): ShadowUseReport | null {
  if (!cognitiveLoopEnabled(env)) return null;
  if (!ensureRuntimeStore(env)) return null;
  let nativePredicted = 0;
  let nativeCorrect = 0;
  for (const example of heldOut) {
    const predicted = predictFromLearned(key, example.x, example.z, env);
    if (predicted === null) continue;
    nativePredicted += 1;
    if (predicted === example.y) nativeCorrect += 1;
  }
  const memorized = new Map<string, number>();
  for (const example of training) {
    memorized.set(`${example.x},${example.z}`, example.y);
  }
  let retrievalPredicted = 0;
  let retrievalCorrect = 0;
  for (const example of heldOut) {
    const predicted = memorized.get(`${example.x},${example.z}`);
    if (predicted === undefined) continue;
    retrievalPredicted += 1;
    if (predicted === example.y) retrievalCorrect += 1;
  }
  const shuffled = training.map((example, index) => ({
    x: example.x,
    z: example.z,
    y: training[(index + 1) % training.length]!.y,
  }));
  const shuffledResult = training.length > 1
    ? induceProgram(shuffled)
    : null;
  counters.evaluations += shuffledResult?.evaluations ?? 0;
  let shuffledPredicted = 0;
  let shuffledCorrect = 0;
  if (shuffledResult && !shuffledResult.abstain
    && shuffledResult.status === 'exact') {
    for (const example of heldOut) {
      shuffledPredicted += 1;
      if (predictProgram(shuffledResult.program, example.x, example.z)
        === example.y) shuffledCorrect += 1;
    }
  }
  counters.shadowQueries += heldOut.length;
  counters.shadowCorrect += nativeCorrect;
  counters.shadowAbstentions += heldOut.length - nativePredicted;
  return {
    key,
    total: heldOut.length,
    native: armResult(heldOut.length, nativePredicted, nativeCorrect),
    retrievalOnly: armResult(
      heldOut.length, retrievalPredicted, retrievalCorrect),
    emptyStore: armResult(heldOut.length, 0, 0),
    shuffledStore: armResult(
      heldOut.length, shuffledPredicted, shuffledCorrect),
    shuffledEvaluations: shuffledResult?.evaluations ?? 0,
    shuffledAbstained: !shuffledResult || shuffledResult.abstain,
  };
}

export interface DemotionReport {
  key: string;
  checked: number;
  predicted: number;
  contradictions: number;
  demoted: boolean;
}

/**
 * Minimal outdated-detection wiring: one or more contradictions
 * against a verified ground-truth batch demotes the schema via
 * setEvidenceStatus. The entry and its history are kept, the
 * demoted schema no longer predicts, and the demotion is saved
 * durably when wiring is on. Abstention is not a contradiction.
 */
export function verifyLearnedAgainstGroundTruth(
  key: string,
  verified: RelationshipExample[],
  env: NodeJS.ProcessEnv = process.env,
): DemotionReport | null {
  if (!cognitiveLoopEnabled(env)) return null;
  const active = ensureRuntimeStore(env);
  if (!active) return null;
  if (verified.length < 1 || verified.length > 256
    || !verified.every((example) => Number.isInteger(example.x)
      && Number.isInteger(example.z) && Number.isInteger(example.y))) {
    return null;
  }
  let predicted = 0;
  let contradictions = 0;
  for (const example of verified) {
    const value = predictFromLearned(key, example.x, example.z, env);
    if (value === null) continue;
    predicted += 1;
    if (value !== example.y) contradictions += 1;
  }
  let demoted = false;
  const entry = active.getByKey(key);
  if (contradictions >= 1 && entry
    && entry.evidenceStatus !== 'demoted'
    && entry.evidenceStatus !== 'revoked') {
    active.setEvidenceStatus(key, 'demoted');
    counters.demotions += 1;
    demoted = true;
    saveDurable();
  }
  return {
    key, checked: verified.length, predicted, contradictions, demoted,
  };
}

export interface OperatorIngestReport {
  ingested: boolean;
  learned: boolean;
  abstained: boolean;
  skippedExisting: boolean;
  failed: boolean;
  key: string | null;
  examples: number;
  heldOut: number;
  evaluations: number;
  shadow: ShadowUseReport | null;
}

const OPERATOR_KEY_PATTERN = /^learned:operator:[a-z0-9][a-z0-9_-]{0,63}$/;

function validExampleList(
  value: unknown, min: number, max: number,
): RelationshipExample[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    return null;
  }
  const examples: RelationshipExample[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const { x, z, y } = item as Record<string, unknown>;
    if (!Number.isInteger(x) || !Number.isInteger(z)
      || !Number.isInteger(y)
      || Math.abs(x as number) > 100 || Math.abs(z as number) > 100) {
      return null;
    }
    examples.push({ x: x as number, z: z as number, y: y as number });
  }
  return examples;
}

/**
 * One honest example producer: an operator-fed JSON file
 * {key, sourceRef, examples, heldOut} (schema and key discipline
 * frozen in docs/RUNTIME_LEARNING_DAY4_PREREG.md §4). This is
 * operator-fed acquisition, labelled as such — not autonomous
 * runtime experience, and never LLM-authored examples presented
 * as native evidence. Validation failure is a counted producer
 * failure with nothing learned and no throw into the runtime.
 * Re-ingesting the same key+sourceRef is skipped and counted;
 * bump sourceRef to change examples. Held-out examples, when
 * present, are shadow-measured after learning and are never
 * shown to induction (overlap with training is rejected).
 */
export function ingestOperatorExamplesFile(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): OperatorIngestReport | null {
  if (!cognitiveLoopEnabled(env)) return null;
  const failure: OperatorIngestReport = {
    ingested: false, learned: false, abstained: false,
    skippedExisting: false, failed: true, key: null,
    examples: 0, heldOut: 0, evaluations: 0, shadow: null,
  };
  const active = ensureRuntimeStore(env);
  if (!active) return failure;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    counters.producerFailures += 1;
    return failure;
  }
  const key = typeof parsed['key'] === 'string' ? parsed['key'] : '';
  const sourceRef = typeof parsed['sourceRef'] === 'string'
    ? parsed['sourceRef'].trim() : '';
  const examples = validExampleList(parsed['examples'], 1, 256);
  const heldOut = parsed['heldOut'] === undefined
    ? [] : validExampleList(parsed['heldOut'], 0, 256);
  if (!OPERATOR_KEY_PATTERN.test(key) || !sourceRef || !examples || !heldOut) {
    counters.producerFailures += 1;
    return failure;
  }
  const trainInputs = new Map<string, number>();
  for (const example of examples) {
    const input = `${example.x},${example.z}`;
    const prior = trainInputs.get(input);
    if (prior !== undefined && prior !== example.y) {
      counters.producerFailures += 1;
      return failure;
    }
    trainInputs.set(input, example.y);
  }
  if (heldOut.some((example) => trainInputs.has(`${example.x},${example.z}`))) {
    counters.producerFailures += 1;
    return failure;
  }
  const existing = active.getByKey(key);
  if (existing && existing.provenance.sourceRef === sourceRef) {
    counters.producerSkippedExisting += 1;
    return {
      ingested: false, learned: false, abstained: false,
      skippedExisting: true, failed: false, key,
      examples: examples.length, heldOut: heldOut.length,
      evaluations: 0, shadow: null,
    };
  }
  const outcome = learnFromExperience(key, examples, sourceRef, env);
  counters.producerIngests += 1;
  counters.producerExamples += examples.length;
  const shadow = outcome?.learned && heldOut.length > 0
    ? measureShadowUse(key, examples, heldOut, env)
    : null;
  return {
    ingested: true,
    learned: outcome?.learned ?? false,
    abstained: outcome?.abstained ?? false,
    skippedExisting: false,
    failed: false,
    key,
    examples: examples.length,
    heldOut: heldOut.length,
    evaluations: outcome?.evaluations ?? 0,
    shadow,
  };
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
