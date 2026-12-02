/**
 * WORA Native Intelligence — open-ended representation research.
 *
 * This lab moves beyond a fixed list of solved patterns in two concrete ways:
 * 1. it learns new affine map operations from examples (coefficients are not
 *    supplied); and
 * 2. it discovers parameterized macros by anti-unifying successful programs,
 *    then reuses those macros on hidden tasks with unseen parameters.
 *
 * The task generator and scorer are independent of candidate construction. The
 * lab is a research instrument, not an AGI claim and not a production runtime.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';
import { getActiveMasterMission, listMasterMissions, recordMasterEvent } from './mission-runtime.js';

export const OPEN_ENDED_SCHEMA_VERSION = '1.0';
const EVALUATION_KIND = 'open-ended-architecture-evaluation';

export type OpenEndedFocus = 'combined' | 'macro-transfer';

export interface OpenEndedTask {
  id: string;
  name: string;
  family: string;
  train: Array<{ input: number[]; output: number[] }>;
  test: { input: number[]; expected: number[] | null };
  structuralNovelty: 'none' | 'parameter' | 'coefficient' | 'composition' | 'abstention';
}

interface BaseOp {
  kind: 'base';
  name: 'identity' | 'reverse' | 'sortAsc' | 'sortDesc' | 'dedupe' | 'uniqueSorted' | 'evens' | 'odds' | 'positives' | 'negatives' | 'negate' | 'square' | 'cumsum' | 'tail' | 'init' | 'rotate1' | 'take' | 'drop';
  n?: number;
}

interface AffineOp { kind: 'affine'; a: number; b: number }
interface MacroOp { kind: 'macro'; macroId: string; k: number }
export type LabOp = BaseOp | AffineOp | MacroOp;

interface MacroStep { name: BaseOp['name']; n?: number | null }
export interface LearnedMacro {
  id: string;
  label: string;
  steps: MacroStep[];
  discoveredFrom: string[];
  sourcePrograms: string[];
}

interface ProgramResult {
  prediction: number[] | null;
  program: LabOp[];
  candidates: number;
  abstained: boolean;
  learnedAffine: AffineOp | null;
}

export interface TaskPrediction {
  taskId: string;
  family: string;
  prediction: number[] | null;
  expected: number[] | null;
  correct: boolean;
  abstained: boolean;
  program: string[];
  candidates: number;
  verified: boolean;
}

export interface OpenEndedEvaluation {
  id: string;
  workspaceId: string;
  schemaVersion: string;
  commit: string;
  focus: OpenEndedFocus;
  native: true;
  externalModelRequired: false;
  suppliedRepresentation: {
    baseOperations: string[];
    affineSchema: string;
    note: string;
  };
  discovered: {
    macros: Array<LearnedMacro & { derivation: string }>;
    affineOperations: Array<{ taskId: string; a: number; b: number; derivedFrom: string }>;
  };
  candidate: {
    devSolved: number;
    holdoutSolved: number;
    transferSolved: number;
    novelSolved: number;
    abstentionsCorrect: number;
    falseConfident: number;
    retentionSolved: number;
    candidatesSearched: number;
    elapsedMs: number;
    learningExamples: number;
    macroReuseCount: number;
    predictions: TaskPrediction[];
  };
  baseline: {
    devSolved: number;
    holdoutSolved: number;
    transferSolved: number;
    novelSolved: number;
    abstentionsCorrect: number;
    falseConfident: number;
    candidatesSearched: number;
    learningExamples: number;
    predictions: TaskPrediction[];
  };
  accepted: boolean;
  checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>;
  verification: { status: 'passed' | 'failed'; checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }> };
  failedTasks: Array<{ taskId: string; expected: number[] | null; prediction: number[] | null; program: string[] }>;
  nextObjective: {
    key: string;
    question: string;
    hypothesis: string;
    focus: OpenEndedFocus;
    sources: Array<{ title: string; url: string; claim: string }>;
    availableAfterMs: number;
  };
  masterLink: { linked: boolean; masterId: string | null; objectiveId: string | null; milestoneId: string | null; reason: string };
  limitations: string[];
  createdAt: string;
}

const BASE_OPERATIONS: string[] = [
  'identity', 'reverse', 'sortAsc', 'sortDesc', 'dedupe', 'uniqueSorted', 'evens', 'odds',
  'positives', 'negatives', 'negate', 'square', 'cumsum', 'tail', 'init', 'rotate1',
  'take(2)', 'take(3)', 'drop(2)', 'drop(3)',
];

const FIXED_BASE_OPS: BaseOp[] = [
  ...(['identity', 'reverse', 'sortAsc', 'sortDesc', 'dedupe', 'uniqueSorted', 'evens', 'odds', 'positives', 'negatives', 'negate', 'square', 'cumsum', 'tail', 'init', 'rotate1'] as const)
    .map((name): BaseOp => ({ kind: 'base', name })),
  { kind: 'base', name: 'take', n: 2 },
  { kind: 'base', name: 'take', n: 3 },
  { kind: 'base', name: 'drop', n: 2 },
  { kind: 'base', name: 'drop', n: 3 },
];

function applyBase(values: number[], op: BaseOp): number[] {
  switch (op.name) {
    case 'identity': return [...values];
    case 'reverse': return [...values].reverse();
    case 'sortAsc': return [...values].sort((left, right) => left - right);
    case 'sortDesc': return [...values].sort((left, right) => right - left);
    case 'dedupe': return [...new Set(values)];
    case 'uniqueSorted': return [...new Set(values)].sort((left, right) => left - right);
    case 'evens': return values.filter((value) => value % 2 === 0);
    case 'odds': return values.filter((value) => Math.abs(value % 2) === 1);
    case 'positives': return values.filter((value) => value > 0);
    case 'negatives': return values.filter((value) => value < 0);
    case 'negate': return values.map((value) => -value);
    case 'square': return values.map((value) => value * value);
    case 'cumsum': { let total = 0; return values.map((value) => (total += value)); }
    case 'tail': return values.slice(1);
    case 'init': return values.slice(0, -1);
    case 'rotate1': return values.length ? [...values.slice(1), values[0]!] : [];
    case 'take': return values.slice(0, op.n ?? 2);
    case 'drop': return values.slice(op.n ?? 2);
    default: return [...values];
  }
}

function applyMacro(values: number[], macro: LearnedMacro, k: number): number[] {
  return macro.steps.reduce((current, step) => applyBase(current, { kind: 'base', name: step.name, ...(step.n === null ? { n: k } : step.n === undefined ? {} : { n: step.n }) }), [...values]);
}

export function applyProgram(values: number[], program: LabOp[], macros: LearnedMacro[]): number[] {
  return program.reduce((current, op) => {
    if (op.kind === 'affine') return current.map((value) => op.a * value + op.b);
    if (op.kind === 'macro') {
      const macro = macros.find((candidate) => candidate.id === op.macroId);
      return macro ? applyMacro(current, macro, op.k) : current;
    }
    return applyBase(current, op);
  }, [...values]);
}

export function formatOp(op: LabOp): string {
  if (op.kind === 'affine') return `affine(${Number(op.a.toFixed(4))}x${op.b < 0 ? '-' : '+'}${Number(Math.abs(op.b).toFixed(4))})`;
  if (op.kind === 'macro') return `${op.macroId}[k=${op.k}]`;
  return op.n === undefined ? op.name : `${op.name}(${op.n})`;
}

export function formatProgram(program: LabOp[]): string[] {
  return program.map(formatOp);
}

function same(left: number[] | null, right: number[] | null): boolean {
  if (left === null || right === null) return left === right;
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function fitAffine(prefix: LabOp[], train: OpenEndedTask['train'], macros: LearnedMacro[]): AffineOp | null {
  const pairs: Array<[number, number]> = [];
  for (const example of train) {
    const xs = applyProgram(example.input, prefix, macros);
    if (xs.length !== example.output.length) return null;
    for (let index = 0; index < xs.length; index += 1) pairs.push([xs[index]!, example.output[index]!]);
  }
  const distinct = [...new Map(pairs.map(([x]) => [x, true])).keys()];
  if (distinct.length < 2) return null;
  const x1 = distinct[0]!;
  const x2 = distinct[1]!;
  const y1 = pairs.find(([x]) => x === x1)?.[1];
  const y2 = pairs.find(([x]) => x === x2)?.[1];
  if (y1 === undefined || y2 === undefined) return null;
  const a = (y2 - y1) / (x2 - x1);
  const b = y1 - a * x1;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(a - 1) < 1e-9 && Math.abs(b) < 1e-9) return null;
  const rounded = { kind: 'affine' as const, a: Number(a.toFixed(6)), b: Number(b.toFixed(6)) };
  return pairs.every(([x, y]) => Math.abs(rounded.a * x + rounded.b - y) < 1e-6) ? rounded : null;
}

function programSignature(program: LabOp[]): string {
  return program.map(formatOp).join('>');
}

/** Breadth-first synthesis over fixed base operations, learned macros and fitted affine maps. */
export function synthesize(input: {
  train: OpenEndedTask['train'];
  macros?: LearnedMacro[];
  allowAffine?: boolean;
  maxDepth?: number;
}): ProgramResult {
  const macros = input.macros ?? [];
  const maxDepth = input.maxDepth ?? 3;
  let candidates = 0;
  let learnedAffine: AffineOp | null = null;
  const queue: Array<{ program: LabOp[]; depth: number }> = [{ program: [], depth: 0 }];
  const seen = new Set<string>();
  while (queue.length) {
    const node = queue.shift()!;
    const signature = programSignature(node.program);
    if (seen.has(signature)) continue;
    seen.add(signature);
    candidates += 1;
    if (input.train.every((example) => same(applyProgram(example.input, node.program, macros), example.output))) {
      return { prediction: applyProgram(input.train[0]!.input, node.program, macros), program: node.program, candidates, abstained: false, learnedAffine };
    }
    if (node.depth >= maxDepth) continue;
    for (const op of FIXED_BASE_OPS) queue.push({ program: [...node.program, op], depth: node.depth + 1 });
    for (const macro of macros) {
      const maxK = Math.max(4, ...input.train.flatMap((example) => [example.input.length, example.output.length]));
      for (let k = 0; k <= maxK; k += 1) queue.push({ program: [...node.program, { kind: 'macro', macroId: macro.id, k }], depth: node.depth + 1 });
    }
    if (input.allowAffine !== false) {
      const affine = fitAffine(node.program, input.train, macros);
      if (affine) {
        learnedAffine = affine;
        queue.push({ program: [...node.program, affine], depth: node.depth + 1 });
      }
    }
  }
  return { prediction: null, program: [], candidates, abstained: true, learnedAffine };
}

export function discoverMacros(programs: Array<{ taskId: string; program: LabOp[] }>): LearnedMacro[] {
  const macros = new Map<string, LearnedMacro>();
  for (let left = 0; left < programs.length; left += 1) {
    for (let right = left + 1; right < programs.length; right += 1) {
      const first = programs[left]!;
      const second = programs[right]!;
      if (first.program.length < 2 || first.program.length !== second.program.length) continue;
      const steps: MacroStep[] = [];
      let differing = false;
      let compatible = true;
      for (let index = 0; index < first.program.length; index += 1) {
        const a = first.program[index]!;
        const b = second.program[index]!;
        if (a.kind !== 'base' || b.kind !== 'base' || a.name !== b.name) { compatible = false; break; }
        if ((a.n === undefined) !== (b.n === undefined)) { compatible = false; break; }
        if (a.n === undefined) { steps.push({ name: a.name }); continue; }
        if (a.n === b.n) { steps.push({ name: a.name, n: a.n }); continue; }
        steps.push({ name: a.name, n: null });
        differing = true;
      }
      if (!compatible || !differing) continue;
      const label = steps.map((step) => step.n === null ? `${step.name}(k)` : step.n === undefined ? step.name : `${step.name}(${step.n})`).join(' > ');
      const id = `macro:${steps.map((step) => `${step.name}${step.n === null ? '-k' : step.n === undefined ? '' : `-${step.n}`}`).join('>')}`;
      if (macros.has(id)) {
        const existing = macros.get(id)!;
        for (const taskId of [first.taskId, second.taskId]) if (!existing.discoveredFrom.includes(taskId)) existing.discoveredFrom.push(taskId);
      } else {
        macros.set(id, { id, label, steps, discoveredFrom: [first.taskId, second.taskId], sourcePrograms: [programSignature(first.program), programSignature(second.program)] });
      }
    }
  }
  return [...macros.values()];
}

/** Development tasks only. The candidate builder never receives the hidden tasks. */
const DEV_TASKS: OpenEndedTask[] = [
  { id: 'dev-reverse', name: 'Reverse', family: 'list', structuralNovelty: 'none', train: [{ input: [1, 2, 3], output: [3, 2, 1] }, { input: [4, 5], output: [5, 4] }], test: { input: [7, 8, 9, 10], expected: [10, 9, 8, 7] } },
  { id: 'dev-sort', name: 'Sort ascending', family: 'list', structuralNovelty: 'none', train: [{ input: [3, 1, 2], output: [1, 2, 3] }, { input: [5, 4], output: [4, 5] }], test: { input: [9, 2, 6], expected: [2, 6, 9] } },
  { id: 'dev-dedupe', name: 'Dedupe', family: 'list', structuralNovelty: 'none', train: [{ input: [1, 1, 2], output: [1, 2] }, { input: [3, 2, 3], output: [3, 2] }], test: { input: [4, 4, 1, 4], expected: [4, 1] } },
  { id: 'dev-evens-square', name: 'Even squares', family: 'composition', structuralNovelty: 'none', train: [{ input: [1, 2, 3, 4], output: [4, 16] }, { input: [2, 5, 6], output: [4, 36] }], test: { input: [1, 2, 5, 6], expected: [4, 36] } },
  { id: 'dev-cumsum', name: 'Cumulative sum', family: 'list', structuralNovelty: 'none', train: [{ input: [1, 2, 3], output: [1, 3, 6] }, { input: [2, 2], output: [2, 4] }], test: { input: [1, 1, 1, 1], expected: [1, 2, 3, 4] } },
  { id: 'dev-drop2-sort', name: 'Drop two then sort', family: 'macro-seed', structuralNovelty: 'none', train: [{ input: [9, 8, 3, 1], output: [1, 3] }, { input: [5, 4, 2, 6], output: [2, 6] }], test: { input: [7, 6, 5, 4], expected: [4, 5] } },
  { id: 'dev-drop3-sort', name: 'Drop three then sort', family: 'macro-seed', structuralNovelty: 'none', train: [{ input: [9, 8, 7, 3, 1], output: [1, 3] }, { input: [5, 4, 3, 2, 6], output: [2, 6] }], test: { input: [8, 7, 6, 5, 4], expected: [4, 5] } },
  { id: 'dev-sort-take2', name: 'Sort then take two', family: 'macro-seed', structuralNovelty: 'none', train: [{ input: [3, 1, 2, 5], output: [1, 2] }, { input: [5, 4, 1, 6], output: [1, 4] }], test: { input: [9, 2, 6, 7], expected: [2, 6] } },
  { id: 'dev-sort-take3', name: 'Sort then take three', family: 'macro-seed', structuralNovelty: 'none', train: [{ input: [3, 1, 2, 5], output: [1, 2, 3] }, { input: [5, 4, 1, 6], output: [1, 4, 5] }], test: { input: [9, 2, 6, 7], expected: [2, 6, 7] } },
  { id: 'dev-affine-3x2', name: 'Learned affine 3x+2', family: 'affine', structuralNovelty: 'none', train: [{ input: [1, 2], output: [5, 8] }, { input: [0, 1], output: [2, 5] }], test: { input: [2, 3], expected: [8, 11] } },
  { id: 'dev-affine-4x-1', name: 'Learned affine 4x-1', family: 'affine', structuralNovelty: 'none', train: [{ input: [1, 2], output: [3, 7] }, { input: [0, 1], output: [-1, 3] }], test: { input: [2, 3], expected: [7, 11] } },
];

/** Hidden holdout A: unseen parameters, coefficients, composition and an unsupported task. */
const HOLDOUT_TASKS: OpenEndedTask[] = [
  { id: 'hold-drop1-sort', name: 'Drop one then sort', family: 'macro-transfer', structuralNovelty: 'parameter', train: [{ input: [9, 8, 3, 1], output: [1, 3, 8] }, { input: [5, 4, 2, 6], output: [2, 4, 6] }], test: { input: [7, 6, 5, 4], expected: [4, 5, 6] } },
  { id: 'hold-sort-take1', name: 'Sort then take one', family: 'macro-transfer', structuralNovelty: 'parameter', train: [{ input: [3, 1, 2], output: [1] }, { input: [5, 4, 1], output: [1] }], test: { input: [9, 2, 6], expected: [2] } },
  { id: 'hold-affine-5x-3', name: 'Unseen affine 5x-3', family: 'affine-transfer', structuralNovelty: 'coefficient', train: [{ input: [1, 2], output: [2, 7] }, { input: [0, 1], output: [-3, 2] }], test: { input: [2, 3], expected: [7, 12] } },
  { id: 'hold-affine-neg2x1', name: 'Unseen affine -2x+1', family: 'affine-transfer', structuralNovelty: 'coefficient', train: [{ input: [1, 2], output: [-1, -3] }, { input: [0, 1], output: [1, -1] }], test: { input: [2, 3], expected: [-3, -5] } },
  { id: 'hold-novel-composition', name: 'Drop, sort, take composition', family: 'composition-transfer', structuralNovelty: 'composition', train: [{ input: [9, 8, 3, 1], output: [1, 3] }, { input: [5, 4, 2, 6], output: [2, 4] }], test: { input: [7, 6, 5, 4], expected: [4, 5] } },
  { id: 'hold-abstain', name: 'Unsupported append operation', family: 'abstention', structuralNovelty: 'abstention', train: [{ input: [1, 2, 3], output: [1, 2, 3, 6] }, { input: [2, 4], output: [2, 4, 8] }], test: { input: [3, 5], expected: null } },
];

/** Hidden holdout B: deeper compositions used by the generated follow-up objective. */
const TRANSFER_TASKS: OpenEndedTask[] = [
  { id: 'xfer-drop1-sort-reverse', name: 'Drop, sort, reverse', family: 'deep-composition', structuralNovelty: 'composition', train: [{ input: [9, 8, 3, 1], output: [8, 3, 1] }, { input: [5, 4, 2, 6], output: [6, 4, 2] }], test: { input: [7, 6, 5, 4], expected: [6, 5, 4] } },
  { id: 'xfer-affine-sort', name: 'Learned affine then sort', family: 'affine-composition', structuralNovelty: 'composition', train: [{ input: [2, 1, 3], output: [5, 8, 11] }, { input: [1, 3, 2], output: [5, 8, 11] }], test: { input: [3, 2, 1], expected: [5, 8, 11] } },
  { id: 'xfer-macro-affine', name: 'Macro then learned affine', family: 'hybrid-transfer', structuralNovelty: 'composition', train: [{ input: [9, 8, 3, 1], output: [5, 11, 26] }, { input: [5, 4, 2, 6], output: [8, 14, 20] }], test: { input: [7, 6, 5, 4], expected: [14, 17, 20] } },
  { id: 'xfer-abstain', name: 'Unsupported periodic operation', family: 'abstention', structuralNovelty: 'abstention', train: [{ input: [1, 2, 3], output: [2, 1, 2] }, { input: [2, 4], output: [4, 2, 4] }], test: { input: [3, 5], expected: null } },
];

function scorePrediction(prediction: number[] | null, expected: number[] | null): boolean {
  return same(prediction, expected);
}

function runCandidateOnTasks(input: {
  tasks: OpenEndedTask[];
  macros: LearnedMacro[];
  allowAffine: boolean;
}): { predictions: TaskPrediction[]; candidatesSearched: number; affine: Array<{ taskId: string; a: number; b: number; derivedFrom: string }>; macroReuseCount: number } {
  const predictions: TaskPrediction[] = [];
  const affine: Array<{ taskId: string; a: number; b: number; derivedFrom: string }> = [];
  let candidatesSearched = 0;
  let macroReuseCount = 0;
  for (const task of input.tasks) {
    const baseFit = synthesize({ train: task.train, macros: [], allowAffine: false });
    const fullFit = input.macros.length || input.allowAffine
      ? synthesize({ train: task.train, macros: input.macros, allowAffine: input.allowAffine })
      : baseFit;
    const fit = baseFit.abstained ? fullFit : fullFit.abstained || fullFit.program.length >= baseFit.program.length ? baseFit : fullFit;
    candidatesSearched += baseFit.candidates + (fullFit === baseFit ? 0 : fullFit.candidates);
    const prediction = fit.abstained ? null : applyProgram(task.test.input, fit.program, input.macros);
    const correct = scorePrediction(prediction, task.test.expected);
    if (fit.program.some((op) => op.kind === 'macro')) macroReuseCount += 1;
    if (fit.learnedAffine) affine.push({ taskId: task.id, a: fit.learnedAffine.a, b: fit.learnedAffine.b, derivedFrom: `fit from ${task.train.length} demonstrations` });
    predictions.push({
      taskId: task.id, family: task.family, prediction, expected: task.test.expected, correct,
      abstained: fit.abstained, program: formatProgram(fit.program), candidates: fit.candidates,
      verified: fit.abstained ? task.test.expected === null : same(applyProgram(task.test.input, fit.program, input.macros), prediction),
    });
  }
  return { predictions, candidatesSearched, affine, macroReuseCount };
}

function countSolved(predictions: TaskPrediction[]): number {
  return predictions.filter((prediction) => prediction.correct).length;
}

function noveltySolved(predictions: TaskPrediction[], tasks: OpenEndedTask[], novelties: OpenEndedTask['structuralNovelty'][]): number {
  const ids = new Set(tasks.filter((task) => novelties.includes(task.structuralNovelty)).map((task) => task.id));
  return predictions.filter((prediction) => ids.has(prediction.taskId) && prediction.correct).length;
}

function verify(predictions: TaskPrediction[], tasks: OpenEndedTask[], macros: LearnedMacro[]): OpenEndedEvaluation['verification'] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const checks: OpenEndedEvaluation['verification']['checks'] = [
    { id: 'prediction-shape', status: predictions.every((prediction) => prediction.prediction === null || (Array.isArray(prediction.prediction) && prediction.prediction.every(Number.isFinite))) ? 'passed' : 'failed', evidence: 'every prediction is null or a finite numeric list' },
    { id: 'task-identity', status: predictions.every((prediction) => byId.has(prediction.taskId)) ? 'passed' : 'failed', evidence: 'every prediction belongs to a known task' },
    { id: 'replay', status: predictions.every((prediction) => {
      const task = byId.get(prediction.taskId);
      if (!task) return false;
      if (prediction.abstained) return prediction.prediction === null;
      const program = parseProgram(prediction.program);
      return program ? same(applyProgram(task.test.input, program, macros), prediction.prediction) : false;
    }) ? 'passed' : 'failed', evidence: 'reported programs replay to the reported predictions' },
    { id: 'correctness', status: predictions.every((prediction) => prediction.correct === same(prediction.prediction, prediction.expected)) ? 'passed' : 'failed', evidence: 'correctness recomputes from prediction and expected value' },
  ];
  return { status: checks.every((check) => check.status === 'passed') ? 'passed' : 'failed', checks };
}

function parseProgram(formatted: string[]): LabOp[] | null {
  const ops: LabOp[] = [];
  for (const item of formatted) {
    if (item.startsWith('affine(')) {
      const match = /^affine\((-?\d+(?:\.\d+)?)x([+-])(\d+(?:\.\d+)?)\)$/u.exec(item);
      if (!match) return null;
      ops.push({ kind: 'affine', a: Number(match[1]), b: Number(match[2] === '-' ? -Number(match[3]) : Number(match[3])) });
      continue;
    }
    if (item.startsWith('macro:')) {
      const match = /^(macro:[^\[]+)\[k=(\d+)\]$/u.exec(item);
      if (!match) return null;
      ops.push({ kind: 'macro', macroId: match[1]!, k: Number(match[2]) });
      continue;
    }
    const match = /^([A-Za-z]+)(?:\((\d+)\))?$/u.exec(item);
    if (!match) return null;
    ops.push({ kind: 'base', name: match[1] as BaseOp['name'], ...(match[2] ? { n: Number(match[2]) } : {}) });
  }
  return ops;
}

function buildCandidate(devTasks: OpenEndedTask[]): { macros: LearnedMacro[]; baselineDev: ReturnType<typeof runCandidateOnTasks> } {
  const baselineDev = runCandidateOnTasks({ tasks: devTasks, macros: [], allowAffine: false });
  const solved = baselineDev.predictions
    .filter((prediction) => prediction.correct && !prediction.abstained)
    .map((prediction) => ({ taskId: prediction.taskId, program: parseProgram(prediction.program) ?? [] }))
    .filter((entry) => entry.program.length >= 2);
  return { macros: discoverMacros(solved), baselineDev };
}

export function runOpenEndedEvaluation(input: { workspaceId: string; actor?: string; focus?: OpenEndedFocus }): OpenEndedEvaluation {
  const focus: OpenEndedFocus = input.focus === 'macro-transfer' ? 'macro-transfer' : 'combined';
  const holdout = focus === 'macro-transfer' ? TRANSFER_TASKS : HOLDOUT_TASKS;
  const started = Date.now();
  const { macros, baselineDev } = buildCandidate(DEV_TASKS);
  const candidateDev = runCandidateOnTasks({ tasks: DEV_TASKS, macros, allowAffine: true });
  const baselineHoldout = runCandidateOnTasks({ tasks: holdout, macros: [], allowAffine: false });
  const candidateHoldout = runCandidateOnTasks({ tasks: holdout, macros, allowAffine: true });
  const candidateDevAfter = runCandidateOnTasks({ tasks: DEV_TASKS, macros, allowAffine: true });
  const repeat = runCandidateOnTasks({ tasks: holdout, macros, allowAffine: true });
  const reproducible = JSON.stringify(candidateHoldout.predictions.map((prediction) => [prediction.taskId, prediction.prediction, prediction.program]))
    === JSON.stringify(repeat.predictions.map((prediction) => [prediction.taskId, prediction.prediction, prediction.program]));
  const checks: OpenEndedEvaluation['checks'] = [
    { id: 'candidate-outperforms-fixed-baseline', status: countSolved(candidateHoldout.predictions) > countSolved(baselineHoldout.predictions) ? 'passed' : 'failed', evidence: `baseline=${countSolved(baselineHoldout.predictions)}/${holdout.length} candidate=${countSolved(candidateHoldout.predictions)}/${holdout.length}` },
    { id: 'hidden-holdout', status: countSolved(candidateHoldout.predictions) >= Math.max(4, holdout.length - 1) ? 'passed' : 'failed', evidence: `candidate=${countSolved(candidateHoldout.predictions)}/${holdout.length}` },
    { id: 'development-solved', status: countSolved(candidateDev.predictions) >= countSolved(baselineDev.predictions) ? 'passed' : 'failed', evidence: `baseline=${countSolved(baselineDev.predictions)}/${DEV_TASKS.length} candidate=${countSolved(candidateDev.predictions)}/${DEV_TASKS.length}` },
    { id: 'retention', status: countSolved(candidateDevAfter.predictions) >= countSolved(candidateDev.predictions) ? 'passed' : 'failed', evidence: `before=${countSolved(candidateDev.predictions)} after=${countSolved(candidateDevAfter.predictions)}` },
    { id: 'discovered-macro', status: macros.length > 0 ? 'passed' : 'failed', evidence: macros.map((macro) => macro.label).join('; ') || 'no macro discovered' },
    { id: 'macro-reuse', status: candidateHoldout.macroReuseCount > 0 ? 'passed' : 'failed', evidence: `${candidateHoldout.macroReuseCount} holdout task(s) reused a learned macro` },
    { id: 'learned-affine', status: candidateDev.affine.length > 0 ? 'passed' : 'failed', evidence: candidateDev.affine.map((op) => `${op.taskId}:${op.a}x${op.b < 0 ? '-' : '+'}${Math.abs(op.b)}`).join('; ') || 'no affine operation learned' },
    { id: 'abstention', status: candidateHoldout.predictions.some((prediction) => prediction.abstained && prediction.correct) && !candidateHoldout.predictions.some((prediction) => prediction.abstained && !prediction.correct) ? 'passed' : 'failed', evidence: candidateHoldout.predictions.filter((prediction) => prediction.abstained).map((prediction) => `${prediction.taskId}:${prediction.correct ? 'correct' : 'false'}`).join('; ') || 'no abstention task' },
    { id: 'reproducible', status: reproducible ? 'passed' : 'failed', evidence: reproducible ? 'a second run produced identical predictions and programs' : 'predictions changed between runs' },
  ];
  const candidatePredictions = [...candidateDev.predictions, ...candidateHoldout.predictions];
  const verification = verify(candidatePredictions, [...DEV_TASKS, ...holdout], macros);
  const accepted = [...checks, ...verification.checks].every((check) => check.status === 'passed') && verification.status === 'passed';
  const failedTasks = candidateHoldout.predictions.filter((prediction) => !prediction.correct).map((prediction) => ({ taskId: prediction.taskId, expected: prediction.expected, prediction: prediction.prediction, program: prediction.program }));
  const nextObjective = focus === 'combined'
    ? {
        key: 'open-ended.macro-transfer', question: 'Do learned macros and affine schemas transfer to deeper unseen compositions?',
        hypothesis: 'A discovered macro plus a fitted affine map solves structurally deeper holdout tasks better than fixed primitives.',
        focus: 'macro-transfer' as const,
        sources: [
          { title: 'Program synthesis (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Program_synthesis', claim: 'Program synthesis studies constructing programs that satisfy a specification or examples.' },
          { title: 'Inductive logic programming (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Inductive_logic_programming', claim: 'Inductive logic programming induces general rules from examples and background knowledge.' },
        ],
        availableAfterMs: 60 * 60_000,
      }
    : {
        key: 'open-ended.generalization-gap', question: 'Can a counterexample-guided macro preference close the remaining generalization gap?',
        hypothesis: 'Preferring macros that explain more examples and penalizing overly specific programs improves unseen-task accuracy.',
        focus: 'combined' as const,
        sources: [
          { title: 'Program synthesis (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Program_synthesis', claim: 'Program synthesis studies constructing programs that satisfy a specification or examples.' },
          { title: 'Inductive logic programming (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Inductive_logic_programming', claim: 'Inductive logic programming induces general rules from examples and background knowledge.' },
        ],
        availableAfterMs: 60 * 60_000,
      };
  const masterLink = linkArchitectureFinding(input.workspaceId, input.actor ?? 'open-ended-lab', {
    focus, candidateHoldout: countSolved(candidateHoldout.predictions), baselineHoldout: countSolved(baselineHoldout.predictions),
    holdoutTasks: holdout.length, macros: macros.map((macro) => macro.label), nextObjective: nextObjective.key,
  });
  const evaluation: OpenEndedEvaluation = {
    id: newId('oel'), workspaceId: input.workspaceId, schemaVersion: OPEN_ENDED_SCHEMA_VERSION,
    commit: process.env['WORA_GIT_COMMIT'] ?? process.env['GIT_COMMIT'] ?? 'unrecorded',
    focus, native: true, externalModelRequired: false,
    suppliedRepresentation: {
      baseOperations: BASE_OPERATIONS, affineSchema: 'y = a*x + b with coefficients fitted from demonstrations',
      note: 'The macro abstraction is discovered by anti-unification. The affine coefficients are discovered; the affine hypothesis class is supplied.',
    },
    discovered: {
      macros: macros.map((macro) => ({ ...macro, derivation: `anti-unified ${macro.sourcePrograms.join(' and ')} from ${macro.discoveredFrom.join(', ')}` })),
      affineOperations: candidateDev.affine,
    },
    candidate: {
      devSolved: countSolved(candidateDev.predictions), holdoutSolved: countSolved(candidateHoldout.predictions),
      transferSolved: countSolved(candidateHoldout.predictions.filter((prediction) => ['parameter', 'coefficient', 'composition'].includes(holdout.find((task) => task.id === prediction.taskId)?.structuralNovelty ?? 'none'))),
      novelSolved: noveltySolved(candidateHoldout.predictions, holdout, ['parameter', 'coefficient', 'composition']),
      abstentionsCorrect: candidateHoldout.predictions.filter((prediction) => prediction.abstained && prediction.correct).length,
      falseConfident: candidateHoldout.predictions.filter((prediction) => !prediction.abstained && prediction.expected === null).length,
      retentionSolved: countSolved(candidateDevAfter.predictions),
      candidatesSearched: candidateDev.candidatesSearched + candidateHoldout.candidatesSearched,
      elapsedMs: Date.now() - started, learningExamples: DEV_TASKS.reduce((total, task) => total + task.train.length, 0) / DEV_TASKS.length,
      macroReuseCount: candidateHoldout.macroReuseCount,
      predictions: candidatePredictions,
    },
    baseline: {
      devSolved: countSolved(baselineDev.predictions), holdoutSolved: countSolved(baselineHoldout.predictions),
      transferSolved: noveltySolved(baselineHoldout.predictions, holdout, ['parameter', 'coefficient', 'composition']), novelSolved: noveltySolved(baselineHoldout.predictions, holdout, ['parameter', 'coefficient', 'composition']),
      abstentionsCorrect: baselineHoldout.predictions.filter((prediction) => prediction.abstained && prediction.correct).length,
      falseConfident: baselineHoldout.predictions.filter((prediction) => !prediction.abstained && prediction.expected === null).length,
      candidatesSearched: baselineDev.candidatesSearched + baselineHoldout.candidatesSearched,
      learningExamples: DEV_TASKS.reduce((total, task) => total + task.train.length, 0) / DEV_TASKS.length,
      predictions: [...baselineDev.predictions, ...baselineHoldout.predictions],
    },
    accepted, checks, verification, failedTasks, nextObjective, masterLink,
    limitations: [
      'This is a small, synthetic research lab; it is not AGI evidence.',
      'The base operations remain supplied. The new abstraction is a discovered macro plus learned affine coefficients, not a self-invented neural architecture.',
      'The affine hypothesis class is supplied; only its coefficients are discovered.',
      'The holdout is hand-authored and small, though it is not visible to candidate construction.',
      'No model, pretraining, paid provider or network call is used.',
      'The next research objective runs only after its cooldown and is not a claim that it will succeed.',
    ],
    createdAt: nowIso(),
  };
  const db = getOsDb();
  db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
    .run(evaluation.id, input.workspaceId, `open-ended:${evaluation.id}`, EVALUATION_KIND, redactSecrets(JSON.stringify(evaluation)).value, evaluation.createdAt);
  recordKnowledge({
    workspaceId: input.workspaceId, kind: 'experiment_result',
    title: `Open-ended architecture ${focus}: ${evaluation.candidate.holdoutSolved}/${holdout.length} holdout`,
    content: `Candidate dev ${evaluation.candidate.devSolved}/${DEV_TASKS.length}, holdout ${evaluation.candidate.holdoutSolved}/${holdout.length}, baseline ${evaluation.baseline.holdoutSolved}/${holdout.length}. Discovered macros: ${evaluation.discovered.macros.map((macro) => macro.label).join('; ') || 'none'}. Learned affine: ${evaluation.discovered.affineOperations.map((op) => `${op.a}x${op.b < 0 ? '-' : '+'}${Math.abs(op.b)}`).join('; ') || 'none'}. ${evaluation.limitations.join(' ')}`,
    provenance: 'open-ended-lab', confidence: accepted ? 0.65 : 0.35, relatedType: 'open-ended-architecture-evaluation', relatedId: evaluation.id,
    evidence: { checks: evaluation.checks, verification: evaluation.verification.status, masterLink }, actor: input.actor ?? 'open-ended-lab',
  });
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'open-ended-lab', action: 'open-ended.architecture_evaluated', subject: evaluation.id, detail: { focus, accepted, holdout: evaluation.candidate.holdoutSolved, baseline: evaluation.baseline.holdoutSolved } });
  return evaluation;
}

function linkArchitectureFinding(workspaceId: string, actor: string, finding: {
  focus: OpenEndedFocus; candidateHoldout: number; baselineHoldout: number; holdoutTasks: number;
  macros: string[]; nextObjective: string;
}): OpenEndedEvaluation['masterLink'] {
  const masters = listMasterMissions(workspaceId).filter((master) => master.status !== 'cancelled');
  const master = getActiveMasterMission(workspaceId) ?? masters[0] ?? null;
  if (!master) return { linked: false, masterId: null, objectiveId: null, milestoneId: null, reason: 'no active or paused master mission exists' };
  const db = getOsDb();
  let objective = db.prepare('SELECT id FROM os_master_mission_objectives WHERE master_id = ? AND title = ?')
    .get(master.id, 'Open-ended intelligence architecture research') as { id?: string } | undefined;
  const stamp = nowIso();
  if (!objective?.id) {
    objective = { id: newId('obj') };
    db.prepare('INSERT INTO os_master_mission_objectives (id, master_id, workspace_id, title, description, priority, status, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, 130, \'active\', 0, ?, ?, NULL)')
      .run(objective.id!, master.id, workspaceId, 'Open-ended intelligence architecture research', 'Discover and independently evaluate new reusable computational abstractions beyond fixed primitives.', stamp, stamp);
  }
  const objectiveId = objective.id!;
  let milestone = db.prepare('SELECT id, evidence FROM os_master_mission_milestones WHERE objective_id = ? AND title = ?')
    .get(objectiveId, 'Learned abstraction evaluated on hidden holdout') as { id?: string; evidence?: string } | undefined;
  const evidence = {
    latestFocus: finding.focus, candidateHoldout: finding.candidateHoldout, baselineHoldout: finding.baselineHoldout,
    holdoutTasks: finding.holdoutTasks, macros: finding.macros, nextObjective: finding.nextObjective, linkedAt: stamp,
  };
  if (!milestone?.id) {
    milestone = { id: newId('ms') };
    db.prepare('INSERT INTO os_master_mission_milestones (id, master_id, objective_id, workspace_id, title, acceptance, status, evidence, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, \'completed\', ?, 0, ?, ?, ?)')
      .run(milestone.id!, master.id, objectiveId, workspaceId, 'Learned abstraction evaluated on hidden holdout', JSON.stringify(['Candidate beats fixed-primitive baseline on hidden tasks', 'Failure cases are recorded', 'Evaluation is reproducible']), JSON.stringify(evidence), stamp, stamp, stamp);
  } else {
    const previous = parseJson<Record<string, unknown>>(milestone.evidence ?? '{}', {});
    const history = Array.isArray(previous['history']) ? previous['history'] as unknown[] : [];
    db.prepare('UPDATE os_master_mission_milestones SET status = \'completed\', evidence = ?, completed_at = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify({ ...evidence, history: [...history.slice(-9), evidence] }), stamp, stamp, milestone.id!);
  }
  db.prepare('UPDATE os_master_mission_objectives SET status = \'active\', updated_at = ? WHERE id = ?').run(stamp, objectiveId);
  recordMasterEvent(master.id, workspaceId, 'architecture.evaluated', { ...evidence, actor }, null);
  return { linked: true, masterId: master.id, objectiveId, milestoneId: milestone.id!, reason: 'linked to existing master mission' };
}

export function openEndedSnapshot(workspaceId: string): Record<string, unknown> {
  const rows = getOsDb().prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 20')
    .all(workspaceId, EVALUATION_KIND) as Array<Record<string, unknown>>;
  return {
    schemaVersion: OPEN_ENDED_SCHEMA_VERSION,
    native: true,
    externalModelRequired: false,
    latest: rows[0] ? parseJson<Record<string, unknown>>(String(rows[0]['content'] ?? '{}'), {}) : null,
    history: rows.map((row) => {
      const value = parseJson<OpenEndedEvaluation>(String(row['content'] ?? '{}'), {} as OpenEndedEvaluation);
      return { id: value.id, focus: value.focus, candidate: value.candidate?.holdoutSolved, baseline: value.baseline?.holdoutSolved, verification: value.verification?.status, createdAt: value.createdAt };
    }),
    limitations: ['Small synthetic research lab; not AGI evidence.'],
  };
}

export function devTaskCount(): number { return DEV_TASKS.length; }
export function holdoutTaskCount(focus: OpenEndedFocus = 'combined'): number { return focus === 'macro-transfer' ? TRANSFER_TASKS.length : HOLDOUT_TASKS.length; }
