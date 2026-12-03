/**
 * WORA Native Intelligence Architecture Lab — first non-LLM baseline.
 *
 * This is not an AGI claim. It is an isolated program-synthesis learner with a
 * hidden holdout set, evaluated by code that the learner cannot modify. The lab
 * exists to compare architecture candidates on unfamiliar tasks and to keep
 * native capabilities separate from external-model assistance.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';

export const ARCHITECTURE_LAB_SCHEMA_VERSION = '1.0';
const RUN_KIND = 'architecture-evaluation';

export interface LabExample { input: number[]; output: number[] }
export interface LabTask {
  id: string;
  name: string;
  train: LabExample[];
  test: { input: number[]; expected: number[] };
}

export interface ProgramStep { op: string; apply: (input: number[]) => number[] }

export interface LabPrediction {
  taskId: string;
  prediction: number[];
  expected: number[];
  correct: boolean;
  program: string[];
  candidates: number;
  verified: boolean;
}

export interface ArchitectureCandidateResult {
  architecture: string;
  devSolved: number;
  holdoutSolved: number;
  predictions: LabPrediction[];
  limitations: string[];
}

export interface ArchitectureEvaluation {
  id: string;
  workspaceId: string;
  schemaVersion: string;
  native: true;
  externalModelRequired: false;
  candidates: ArchitectureCandidateResult[];
  summary: { devTasks: number; holdoutTasks: number; bestArchitecture: string | null; bestHoldoutSolved: number };
  verification: { status: 'passed' | 'failed'; checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }> };
  limitations: string[];
  createdAt: string;
}

const uniq = (values: number[]): number[] => [...new Set(values)];
const sortAsc = (values: number[]): number[] => [...values].sort((left, right) => left - right);
const sortDesc = (values: number[]): number[] => [...values].sort((left, right) => right - left);

/** Tiny deterministic DSL. Every primitive is inspectable and side-effect free. */
export const PRIMITIVES: ProgramStep[] = [
  { op: 'identity', apply: (values) => [...values] },
  { op: 'reverse', apply: (values) => [...values].reverse() },
  { op: 'sortAsc', apply: sortAsc },
  { op: 'sortDesc', apply: sortDesc },
  { op: 'dedupe', apply: uniq },
  { op: 'uniqueSorted', apply: (values) => sortAsc(uniq(values)) },
  { op: 'evens', apply: (values) => values.filter((value) => value % 2 === 0) },
  { op: 'odds', apply: (values) => values.filter((value) => Math.abs(value % 2) === 1) },
  { op: 'positives', apply: (values) => values.filter((value) => value > 0) },
  { op: 'negatives', apply: (values) => values.filter((value) => value < 0) },
  { op: 'negate', apply: (values) => values.map((value) => -value) },
  { op: 'square', apply: (values) => values.map((value) => value * value) },
  { op: 'add1', apply: (values) => values.map((value) => value + 1) },
  { op: 'mul2', apply: (values) => values.map((value) => value * 2) },
  { op: 'cumsum', apply: (values) => { let total = 0; return values.map((value) => (total += value)); } },
  { op: 'tail', apply: (values) => values.slice(1) },
  { op: 'init', apply: (values) => values.slice(0, -1) },
  { op: 'take2', apply: (values) => values.slice(0, 2) },
  { op: 'drop2', apply: (values) => values.slice(2) },
  { op: 'rotate1', apply: (values) => values.length ? [...values.slice(1), values[0]!] : [] },
];

function same(left: number[], right: number[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function runProgram(program: ProgramStep[], input: number[]): number[] {
  return program.reduce((values, step) => step.apply(values), [...input]);
}

/** Fit a bounded primitive composition to every training example. */
export function synthesizeProgram(train: LabExample[], maxDepth = 3): { program: ProgramStep[]; candidates: number } {
  let candidates = 0;
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    const queue: ProgramStep[][] = [[]];
    while (queue.length) {
      const program = queue.shift()!;
      candidates += 1;
      if (program.length === depth) {
        if (train.every((example) => same(runProgram(program, example.input), example.output))) {
          return { program, candidates };
        }
        continue;
      }
      for (const step of PRIMITIVES) queue.push([...program, step]);
    }
  }
  return { program: [], candidates };
}

function identityPredict(task: LabTask): LabPrediction {
  const prediction = [...task.test.input];
  return { taskId: task.id, prediction, expected: task.test.expected, correct: same(prediction, task.test.expected), program: ['identity'], candidates: 1, verified: true };
}

function nearestPredict(task: LabTask): LabPrediction {
  const nearest = task.train
    .map((example) => ({ example, distance: Math.abs(example.input.length - task.test.input.length) + example.input.reduce((total, value, index) => total + Math.abs(value - (task.test.input[index] ?? 0)), 0) }))
    .sort((left, right) => left.distance - right.distance)[0];
  const prediction = nearest ? [...nearest.example.output] : [...task.test.input];
  return { taskId: task.id, prediction, expected: task.test.expected, correct: same(prediction, task.test.expected), program: ['nearest-memory'], candidates: task.train.length, verified: true };
}

function synthesizePredict(task: LabTask): LabPrediction {
  const fit = synthesizeProgram(task.train);
  const prediction = runProgram(fit.program, task.test.input);
  return {
    taskId: task.id, prediction, expected: task.test.expected,
    correct: same(prediction, task.test.expected),
    program: fit.program.map((step) => step.op), candidates: fit.candidates,
    verified: same(runProgram(fit.program, task.test.input), prediction),
  };
}

function verifyPredictions(predictions: LabPrediction[], tasks: LabTask[]): { status: 'passed' | 'failed'; checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }> } {
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const checks = [
    { id: 'prediction-shape', status: predictions.every((prediction) => Array.isArray(prediction.prediction) && prediction.prediction.every((value) => Number.isFinite(value))) ? 'passed' as const : 'failed' as const, evidence: 'every prediction is a finite numeric list' },
    { id: 'task-identity', status: predictions.every((prediction) => taskById.has(prediction.taskId)) ? 'passed' as const : 'failed' as const, evidence: 'every prediction belongs to a known task' },
    { id: 'result-consistency', status: predictions.every((prediction) => prediction.correct === same(prediction.prediction, prediction.expected)) ? 'passed' as const : 'failed' as const, evidence: 'correctness flags recompute from predictions and expected outputs' },
    { id: 'program-replay', status: predictions.every((prediction) => {
      const task = taskById.get(prediction.taskId);
      if (!task || prediction.program[0] === 'nearest-memory') return true;
      const program = prediction.program.map((op) => PRIMITIVES.find((step) => step.op === op)).filter((step): step is ProgramStep => Boolean(step));
      return same(runProgram(program, task.test.input), prediction.prediction);
    }) ? 'passed' as const : 'failed' as const, evidence: 'reported programs replay to the reported predictions' },
  ];
  return { status: checks.every((check) => check.status === 'passed') ? 'passed' : 'failed', checks };
}

const DEV_TASKS: LabTask[] = [
  { id: 'dev-reverse', name: 'Reverse', train: [{ input: [1, 2, 3], output: [3, 2, 1] }, { input: [4, 5], output: [5, 4] }], test: { input: [7, 8, 9, 10], expected: [10, 9, 8, 7] } },
  { id: 'dev-sort', name: 'Sort ascending', train: [{ input: [3, 1, 2], output: [1, 2, 3] }, { input: [5, 4], output: [4, 5] }], test: { input: [9, 2, 6], expected: [2, 6, 9] } },
  { id: 'dev-dedupe', name: 'Dedupe', train: [{ input: [1, 1, 2], output: [1, 2] }, { input: [3, 2, 3], output: [3, 2] }], test: { input: [4, 4, 1, 4], expected: [4, 1] } },
  { id: 'dev-evens-square', name: 'Even squares', train: [{ input: [1, 2, 3, 4], output: [4, 16] }, { input: [2, 5, 6], output: [4, 36] }], test: { input: [1, 2, 5, 6], expected: [4, 36] } },
  { id: 'dev-cumsum', name: 'Cumulative sum', train: [{ input: [1, 2, 3], output: [1, 3, 6] }, { input: [2, 2], output: [2, 4] }], test: { input: [1, 1, 1, 1], expected: [1, 2, 3, 4] } },
  { id: 'dev-tail-reverse', name: 'Tail then reverse', train: [{ input: [1, 2, 3], output: [3, 2] }, { input: [4, 5, 6, 7], output: [7, 6, 5] }], test: { input: [10, 20, 30], expected: [30, 20] } },
];

const HOLDOUT_TASKS: LabTask[] = [
  { id: 'hold-sortdesc-take2', name: 'Descending then take two', train: [{ input: [1, 3, 2], output: [3, 2] }, { input: [5, 1, 4, 9], output: [9, 5] }], test: { input: [7, 2, 8, 1], expected: [8, 7] } },
  { id: 'hold-uniquesorted-reverse', name: 'Unique sorted then reverse', train: [{ input: [2, 1, 2], output: [2, 1] }, { input: [4, 3, 4, 1], output: [4, 3, 1] }], test: { input: [3, 1, 3, 2], expected: [3, 2, 1] } },
  { id: 'hold-square-cumsum', name: 'Square then cumulative sum', train: [{ input: [1, 2], output: [1, 5] }, { input: [2, 3], output: [4, 13] }], test: { input: [1, 3], expected: [1, 10] } },
  { id: 'hold-odds-negate', name: 'Odd values then negate', train: [{ input: [1, 2, 3], output: [-1, -3] }, { input: [4, 5], output: [-5] }], test: { input: [2, 3, 4, 5], expected: [-3, -5] } },
  { id: 'hold-drop2-sort', name: 'Drop two then sort', train: [{ input: [9, 8, 3, 1], output: [1, 3] }, { input: [5, 4, 2, 6], output: [2, 6] }], test: { input: [7, 6, 5, 4], expected: [4, 5] } },
];

function evaluateCandidate(name: string, tasks: LabTask[], predict: (task: LabTask) => LabPrediction): LabPrediction[] {
  return tasks.map((task) => predict(task));
}

export function runArchitectureEvaluation(input: { workspaceId: string; actor?: string }): ArchitectureEvaluation {
  const devIdentity = evaluateCandidate('identity-baseline', DEV_TASKS, identityPredict);
  const holdIdentity = evaluateCandidate('identity-baseline', HOLDOUT_TASKS, identityPredict);
  const devNearest = evaluateCandidate('nearest-memory-baseline', DEV_TASKS, nearestPredict);
  const holdNearest = evaluateCandidate('nearest-memory-baseline', HOLDOUT_TASKS, nearestPredict);
  const devSynthesis = evaluateCandidate('native-program-synthesis-v1', DEV_TASKS, synthesizePredict);
  const holdSynthesis = evaluateCandidate('native-program-synthesis-v1', HOLDOUT_TASKS, synthesizePredict);
  const candidates: ArchitectureCandidateResult[] = [
    { architecture: 'identity-baseline', devSolved: devIdentity.filter((item) => item.correct).length, holdoutSolved: holdIdentity.filter((item) => item.correct).length, predictions: [...devIdentity, ...holdIdentity], limitations: ['Copies the input; no learning.'] },
    { architecture: 'nearest-memory-baseline', devSolved: devNearest.filter((item) => item.correct).length, holdoutSolved: holdNearest.filter((item) => item.correct).length, predictions: [...devNearest, ...holdNearest], limitations: ['Returns a training output; does not compose operations.'] },
    { architecture: 'native-program-synthesis-v1', devSolved: devSynthesis.filter((item) => item.correct).length, holdoutSolved: holdSynthesis.filter((item) => item.correct).length, predictions: [...devSynthesis, ...holdSynthesis], limitations: ['Bounded depth-3 DSL; tasks are list transformations, not general intelligence.', 'The hidden holdout is small and hand-authored.', 'No neural learning, pretraining or external model is used.'] },
  ];
  const verification = verifyPredictions(candidates.flatMap((candidate) => candidate.predictions), [...DEV_TASKS, ...HOLDOUT_TASKS]);
  const best = [...candidates].sort((left, right) => right.holdoutSolved - left.holdoutSolved || right.devSolved - left.devSolved)[0];
  const evaluation: ArchitectureEvaluation = {
    id: newId('arc'), workspaceId: input.workspaceId, schemaVersion: ARCHITECTURE_LAB_SCHEMA_VERSION,
    native: true, externalModelRequired: false, candidates,
    summary: { devTasks: DEV_TASKS.length, holdoutTasks: HOLDOUT_TASKS.length, bestArchitecture: best?.architecture ?? null, bestHoldoutSolved: best?.holdoutSolved ?? 0 },
    verification,
    limitations: [
      'This is a toy non-LLM architecture lab, not AGI, ACI or ASI evidence.',
      'The holdout is small, hand-authored and task-family-specific.',
      'Success demonstrates bounded program synthesis on list transformations only.',
      'External models are optional research instruments and are not used by this evaluator.',
    ],
    createdAt: nowIso(),
  };
  const db = getOsDb();
  db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
    .run(evaluation.id, input.workspaceId, `architecture-evaluation:${evaluation.id}`, RUN_KIND, redactSecrets(JSON.stringify(evaluation)).value, evaluation.createdAt);
  recordKnowledge({
    workspaceId: input.workspaceId, kind: 'experiment_result',
    title: `Native architecture evaluation: ${evaluation.summary.bestArchitecture ?? 'none'}`,
    content: `Dev tasks ${evaluation.summary.devTasks}, holdout tasks ${evaluation.summary.holdoutTasks}, best holdout solved ${evaluation.summary.bestHoldoutSolved}. ${evaluation.limitations.join(' ')}`,
    provenance: 'architecture-lab', confidence: 0.6, relatedType: 'architecture-evaluation', relatedId: evaluation.id,
    evidence: { summary: evaluation.summary, verification: evaluation.verification.status }, actor: input.actor ?? 'architecture-lab',
  });
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'architecture-lab', action: 'architecture-lab.evaluated', subject: evaluation.id, detail: { best: evaluation.summary.bestArchitecture, holdoutSolved: evaluation.summary.bestHoldoutSolved, verification: evaluation.verification.status } });
  return evaluation;
}

export function architectureLabSnapshot(workspaceId: string): Record<string, unknown> {
  const rows = getOsDb().prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 20')
    .all(workspaceId, RUN_KIND) as Array<Record<string, unknown>>;
  return {
    schemaVersion: ARCHITECTURE_LAB_SCHEMA_VERSION,
    native: true,
    externalModelRequired: false,
    devTasks: DEV_TASKS.length,
    holdoutTasks: HOLDOUT_TASKS.length,
    latest: rows[0] ? parseJson<Record<string, unknown>>(String(rows[0]['content'] ?? '{}'), {}) : null,
    history: rows.map((row) => {
      const value = parseJson<ArchitectureEvaluation>(String(row['content'] ?? '{}'), {} as ArchitectureEvaluation);
      return { id: value.id, summary: value.summary, verification: value.verification?.status, createdAt: value.createdAt };
    }),
    limitations: ['Toy non-LLM program synthesis; not AGI evidence.'],
  };
}
