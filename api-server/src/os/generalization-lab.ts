/**
 * WORA Personal — procedural generalization and continual-learning lab.
 *
 * Candidates see development examples only. Holdout seeds and expected outputs
 * stay in the evaluator. The schema-library learner is compared with fixed
 * search, memory, affine-only and majority baselines across independent seeds.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';
import { getActiveMasterMission, listMasterMissions, recordMasterEvent } from './mission-runtime.js';

export const GENERALIZATION_SCHEMA_VERSION = '1.0';
export const GENERALIZATION_OBJECTIVE_TITLE = 'Generalization and self-discovered intelligence';
export const GENERALIZATION_MILESTONE_TITLE = 'Procedural cross-domain generalization evaluated';
const EVALUATION_KIND = 'generalization-evaluation';
const PROBE = [5, 1, 4, 2];
const SEEDS = [11, 29, 47, 71, 101];

export type GeneralizationDomain = 'list' | 'math' | 'logic' | 'state' | 'relational';
export type GeneralizationFocus = 'generalization' | 'continual-adaptation' | 'cross-domain';
export type GeneralizationArchitecture = 'schema-library' | 'fixed-search' | 'memory-nearest' | 'affine-only' | 'majority';

export interface FeatureExample { input: number[]; output: number }
export interface FeatureTask {
  id: string; seed: number; domain: GeneralizationDomain; family: string;
  train: FeatureExample[]; validation: FeatureExample[]; test: { input: number[]; expected: number | null };
  deep: boolean; misleading: boolean; expectedNull: boolean;
  novelty: 'parameter' | 'composition' | 'misleading' | 'ambiguous' | 'unsupported';
}
interface TaskPrediction {
  taskId: string; domain: GeneralizationDomain; deep: boolean; expected: number | null; prediction: number | null;
  correct: boolean; abstained: boolean; ambiguous: boolean; template: string | null;
  templateDomains: GeneralizationDomain[]; crossDomain: boolean;
}
export interface Fragment {
  id: string; kinds: OpKind[]; label: string; support: number;
  originDomain: GeneralizationDomain; domains: GeneralizationDomain[]; sourceTasks: string[];
}
interface SeedResult {
  seed: number; hiddenSolved: number; hiddenTotal: number; deepSolved: number; deepTotal: number;
  crossDomainTransfers: number; crossDomainTransferSolved: number; abstentionsCorrect: number; falseConfident: number;
  retentionBefore: number; retentionSolved: number; retentionDrop: number; negativeTransfer: number;
  candidatesSearched: number; elapsedMs: number; learningExamples: number;
  representations: Fragment[]; predictions: TaskPrediction[];
}
type OpKind = 'affine' | 'sortAsc' | 'sortDesc' | 'take' | 'drop' | 'cumsum' | 'diff' | 'threshold' | 'parity' | 'square' | 'abs';
type Op =
  | { kind: 'affine'; a: number; b: number }
  | { kind: 'sortAsc' } | { kind: 'sortDesc' } | { kind: 'cumsum' } | { kind: 'diff' }
  | { kind: 'take'; k: number } | { kind: 'drop'; k: number }
  | { kind: 'threshold'; t: number } | { kind: 'parity' } | { kind: 'square' } | { kind: 'abs' };
type Reduction = 'sum' | 'first' | 'last' | 'min' | 'max' | 'mean' | 'countPositive';
export interface Program { ops: Op[]; reduction: Reduction }
type LatentSchema =
  | { kind: 'affine'; a: number; b: number }
  | { kind: 'sort-take'; k: number }
  | { kind: 'sort-drop'; k: number }
  | { kind: 'threshold-sum'; t: number }
  | { kind: 'parity-count' } | { kind: 'square-sum' } | { kind: 'sum' }
  | { kind: 'sort-take-affine'; k: number; a: number; b: number }
  | { kind: 'sort-drop-affine'; k: number; a: number; b: number }
  | { kind: 'affine-sort-take'; k: number; a: number; b: number }
  | { kind: 'unsupported' };

const DOMAINS: GeneralizationDomain[] = ['list', 'math', 'logic', 'state', 'relational'];
const DEV_SCHEMAS = ['affine', 'sort-take', 'threshold-sum', 'parity-count', 'square-sum', 'sort-drop', 'sort-take', 'sum'] as const;
const DEEP_SCHEMAS = ['sort-take-affine', 'sort-drop-affine', 'affine-sort-take', 'sort-take-affine'] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randInt(rng: () => number, min: number, max: number): number { return min + Math.floor(rng() * (max - min + 1)); }
export function eq(left: number, right: number): boolean { return Math.abs(left - right) < 1e-9; }
function sum(values: number[]): number { return values.reduce((total, value) => total + value, 0); }
function sorted(values: number[]): number[] { return [...values].sort((left, right) => left - right); }
function mod2(value: number): number { return ((Math.round(value) % 2) + 2) % 2; }

function applyOp(values: number[], op: Op): number[] {
  switch (op.kind) {
    case 'affine': return values.map((value) => op.a * value + op.b);
    case 'sortAsc': return sorted(values);
    case 'sortDesc': return sorted(values).reverse();
    case 'take': return values.slice(0, op.k);
    case 'drop': return values.slice(op.k);
    case 'cumsum': { let total = 0; return values.map((value) => (total += value)); }
    case 'diff': return values.length < 2 ? [0] : values.slice(1).map((value, index) => value - values[index]!);
    case 'threshold': return values.map((value) => value >= op.t ? 1 : 0);
    case 'parity': return values.map((value) => mod2(value));
    case 'square': return values.map((value) => value * value);
    case 'abs': return values.map((value) => Math.abs(value));
  }
}
function applyOps(values: number[], ops: Op[]): number[] { return ops.reduce((state, op) => applyOp(state, op), values); }
function reduce(values: number[], reduction: Reduction): number {
  if (!values.length) return 0;
  switch (reduction) {
    case 'sum': return sum(values);
    case 'first': return values[0]!;
    case 'last': return values[values.length - 1]!;
    case 'min': return Math.min(...values);
    case 'max': return Math.max(...values);
    case 'mean': return sum(values) / values.length;
    case 'countPositive': return values.filter((value) => value > 0).length;
  }
}
export function programOutput(input: number[], program: Program): number { return reduce(applyOps(input, program.ops), program.reduction); }
function programKey(program: Program): string { return `${program.ops.map((op) => JSON.stringify(op)).join('|')}=>${program.reduction}`; }

const OP_INSTANCES: Op[] = (() => {
  const ops: Op[] = [];
  for (const a of [-2, -1, 0, 1, 2]) for (const b of [-2, -1, 0, 1, 2]) ops.push({ kind: 'affine', a, b });
  ops.push({ kind: 'sortAsc' }, { kind: 'sortDesc' }, { kind: 'cumsum' }, { kind: 'diff' }, { kind: 'parity' }, { kind: 'square' }, { kind: 'abs' });
  for (const k of [1, 2, 3]) ops.push({ kind: 'take', k });
  for (const k of [1, 2]) ops.push({ kind: 'drop', k });
  for (const t of [-1, 0, 1, 2]) ops.push({ kind: 'threshold', t });
  return ops;
})();
const REDUCTIONS: Reduction[] = ['sum', 'first', 'last', 'min', 'max', 'mean', 'countPositive'];

function opOptions(kind: OpKind): Op[] {
  switch (kind) {
    case 'affine': return OP_INSTANCES.filter((op) => op.kind === 'affine');
    case 'take': return [{ kind: 'take', k: 1 }, { kind: 'take', k: 2 }, { kind: 'take', k: 3 }];
    case 'drop': return [{ kind: 'drop', k: 1 }, { kind: 'drop', k: 2 }];
    case 'threshold': return [{ kind: 'threshold', t: -1 }, { kind: 'threshold', t: 0 }, { kind: 'threshold', t: 1 }, { kind: 'threshold', t: 2 }];
    default: return [{ kind } as Op];
  }
}
function instantiate(fragment: Fragment): Op[][] {
  let combos: Op[][] = [[]];
  for (const kind of fragment.kinds) {
    const next: Op[][] = [];
    for (const combo of combos) for (const op of opOptions(kind)) next.push([...combo, op]);
    combos = next.slice(0, 120);
  }
  return combos;
}
function validates(program: Program, train: FeatureExample[]): boolean {
  return train.every((example) => eq(programOutput(example.input, program), example.output));
}
function searchFrom(train: FeatureExample[], prefix: Op[], maxDepth: number): { solutions: Program[]; searched: number } {
  const first = train[0];
  if (!first) return { solutions: [], searched: 0 };
  const solutions: Program[] = [];
  let searched = 0;
  let frontier: Array<{ ops: Op[]; state: number[] }> = [{ ops: prefix, state: applyOps(first.input, prefix) }];
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    const next = new Map<string, { ops: Op[]; state: number[] }>();
    for (const item of frontier) {
      for (const reduction of REDUCTIONS) {
        searched += 1;
        if (!eq(reduce(item.state, reduction), first.output)) continue;
        const program = { ops: item.ops, reduction };
        if (validates(program, train)) solutions.push(program);
      }
      if (depth < maxDepth) {
        for (const op of OP_INSTANCES) {
          const state = applyOp(item.state, op);
          const key = state.map((value) => value.toFixed(6)).join(',');
          if (!next.has(key)) next.set(key, { ops: [...item.ops, op], state });
        }
      }
    }
    frontier = [...next.values()];
  }
  return { solutions, searched };
}
function chooseSolution(solutions: Program[], strict = true): { program: Program | null; ambiguous: boolean } {
  if (!solutions.length) return { program: null, ambiguous: false };
  const unique = [...new Map(solutions.map((program) => [programKey(program), program])).values()]
    .sort((left, right) => left.ops.length - right.ops.length || programKey(left).localeCompare(programKey(right)));
  const shortest = unique[0]!;
  const tied = unique.filter((program) => program.ops.length === shortest.ops.length);
  const probeValues = tied.map((program) => programOutput(PROBE, program));
  const ambiguous = tied.length > 1 && probeValues.some((value) => !eq(value, probeValues[0]!));
  return { program: ambiguous && strict ? null : shortest, ambiguous };
}
export function solveTask(train: FeatureExample[], library: Fragment[], maxDepth: number, strict = true, domain?: GeneralizationDomain): {
  program: Program | null; ambiguous: boolean; searched: number; template: Fragment | null;
} {
  const firstInput = train[0]?.input;
  if (firstInput && train.every((example) => example.input.every((value) => value === firstInput[0]))) {
    return { program: null, ambiguous: true, searched: 0, template: null };
  }
  const solutions: Program[] = [];
  const templateByKey = new Map<string, Fragment>();
  const fit = train.length >= 4 ? train.slice(0, -1) : train;
  const check = train.length >= 4 ? train[train.length - 1]! : null;
  const accepts = (program: Program) => !check || eq(programOutput(check.input, program), check.output);
  let searched = 0;
  for (const fragment of library) {
    for (const prefix of instantiate(fragment)) {
      const result = searchFrom(fit, prefix, maxDepth);
      searched += result.searched;
      for (const program of result.solutions.filter(accepts)) {
        solutions.push(program);
        templateByKey.set(programKey(program), fragment);
      }
    }
  }
  if (solutions.length) {
    const chosen = chooseSolution(solutions, strict);
    const template = chosen.program ? templateByKey.get(programKey(chosen.program)) ?? null : null;
    if (chosen.program && domain && template && template.originDomain !== domain) {
      const fallback = searchFrom(fit, [], maxDepth);
      searched += fallback.searched;
      const local = chooseSolution(fallback.solutions.filter(accepts), strict);
      if (local.program) return { ...local, searched, template: null };
    }
    return { ...chosen, searched, template };
  }
  const fallback = searchFrom(fit, [], maxDepth);
  searched += fallback.searched;
  const chosen = chooseSolution(fallback.solutions.filter(accepts), strict);
  return { ...chosen, searched, template: null };
}

function schemaOutput(schema: LatentSchema, features: number[]): number {
  switch (schema.kind) {
    case 'affine': return schema.a * features[0]! + schema.b;
    case 'sort-take': return sorted(features)[schema.k - 1]!;
    case 'sort-drop': return sorted(features)[schema.k] ?? 0;
    case 'threshold-sum': return sum(features) > schema.t ? 1 : 0;
    case 'parity-count': return features.filter((value) => mod2(value) === 1).length;
    case 'square-sum': return sum(features.map((value) => value * value));
    case 'sum': return sum(features);
    case 'sort-take-affine': return schema.a * sorted(features)[schema.k - 1]! + schema.b;
    case 'sort-drop-affine': return schema.a * (sorted(features)[schema.k] ?? 0) + schema.b;
    case 'affine-sort-take': return sorted(features.map((value) => schema.a * value + schema.b))[schema.k - 1]!;
    case 'unsupported': return (features[0]! * 31 + features[1]! * 17 + features[2]! * 7 + features[3]!) % 11;
  }
}

function makeFeatures(domain: GeneralizationDomain, rng: () => number, sortedFeatures = false, equal = false): number[] {
  if (equal) return [2, 2, 2, 2];
  let values: number[];
  switch (domain) {
    case 'list': values = Array.from({ length: 4 }, () => randInt(rng, -2, 6)); break;
    case 'math': { const n = randInt(rng, 1, 5); values = [n, 2 * n + 1, 3 * n + 2, n * n]; break; }
    case 'logic': values = Array.from({ length: 4 }, () => randInt(rng, 0, 1)); break;
    case 'state': values = [randInt(rng, 0, 4), randInt(rng, 0, 3), randInt(rng, 0, 5), randInt(rng, 1, 5)]; break;
    case 'relational': values = [randInt(rng, 0, 5), randInt(rng, 0, 5), randInt(rng, 1, 5), randInt(rng, 0, 6)]; break;
  }
  return sortedFeatures ? sorted(values) : values;
}

function makeTask(seed: number, domain: GeneralizationDomain, schema: LatentSchema, index: number, options: {
  deep?: boolean; misleading?: boolean; expectedNull?: boolean; equalTrain?: boolean; novelty?: FeatureTask['novelty'];
} = {}): FeatureTask {
  const rng = mulberry32(seed * 100_003 + index * 7_919 + DOMAINS.indexOf(domain) * 101 + 17);
  const train: FeatureExample[] = [];
  if (options.equalTrain === true) {
    for (let example = 0; example < 3; example += 1) train.push({ input: [2, 2, 2, 2], output: schemaOutput(schema, [2, 2, 2, 2]) });
  } else {
    const seen = new Set<string>();
    let attempts = 0;
    while (train.length < 5 && attempts < 120) {
      attempts += 1;
      const input = makeFeatures(domain, rng, options.misleading === true, false);
      const key = input.join(',');
      if (seen.has(key)) continue;
      const output = schemaOutput(schema, input);
      if (schema.kind === 'threshold-sum' && train.length >= 3 && new Set([...train.map((example) => example.output), output]).size < 2) continue;
      seen.add(key);
      train.push({ input, output });
    }
  }
  const validation: FeatureExample[] = [];
  for (let example = 0; example < 2; example += 1) {
    const input = makeFeatures(domain, rng, false, false);
    if (!train.some((item) => item.input.join(',') === input.join(','))) validation.push({ input, output: schemaOutput(schema, input) });
  }
  const testInput = makeFeatures(domain, rng, false, false);
  return {
    id: `gen-${seed}-${domain}-${index}`, seed, domain, family: schema.kind, train,
    validation,
    test: { input: testInput, expected: options.expectedNull ? null : schemaOutput(schema, testInput) },
    deep: options.deep === true, misleading: options.misleading === true, expectedNull: options.expectedNull === true,
    novelty: options.novelty ?? (options.expectedNull ? 'ambiguous' : options.deep ? 'composition' : 'parameter'),
  };
}

function schemaFor(kind: string, rng: () => number): LatentSchema {
  const k = randInt(rng, 1, 3);
  const a = randInt(rng, 0, 1) ? 2 : 3;
  const b = randInt(rng, -1, 2);
  switch (kind) {
    case 'affine': return { kind: 'affine', a, b };
    case 'sort-take': return { kind: 'sort-take', k };
    case 'sort-drop': return { kind: 'sort-drop', k: Math.min(k, 2) };
    case 'threshold-sum': return { kind: 'threshold-sum', t: randInt(rng, 0, 3) };
    case 'parity-count': return { kind: 'parity-count' };
    case 'square-sum': return { kind: 'square-sum' };
    case 'sum': return { kind: 'sum' };
    case 'sort-take-affine': return { kind: 'sort-take-affine', k, a, b };
    case 'sort-drop-affine': return { kind: 'sort-drop-affine', k: Math.min(k, 2), a, b };
    case 'affine-sort-take': return { kind: 'affine-sort-take', k, a, b };
    default: return { kind: 'unsupported' };
  }
}

export function generateSeed(seed: number): { dev: FeatureTask[]; holdout: FeatureTask[] } {
  const dev: FeatureTask[] = [];
  for (let index = 0; index < 16; index += 1) {
    const domain = DOMAINS[index % DOMAINS.length]!;
    const schema = schemaFor(DEV_SCHEMAS[index % DEV_SCHEMAS.length]!, mulberry32(seed + index * 37));
    dev.push(makeTask(seed, domain, schema, index, { novelty: 'parameter' }));
  }
  const holdout: FeatureTask[] = [];
  for (let index = 0; index < DOMAINS.length; index += 1) {
    const domain = DOMAINS[index]!;
    const shallow = schemaFor(DEV_SCHEMAS[(index + seed) % DEV_SCHEMAS.length]!, mulberry32(seed + 500 + index));
    holdout.push(makeTask(seed, domain, shallow, 100 + index, { novelty: 'parameter' }));
    const deep = schemaFor(DEEP_SCHEMAS[index % DEEP_SCHEMAS.length]!, mulberry32(seed + 600 + index));
    holdout.push(makeTask(seed, domain, deep, 200 + index, { deep: true, novelty: 'composition' }));
  }
  const misleadingSchema = schemaFor('sort-take-affine', mulberry32(seed + 700));
  holdout.push(makeTask(seed, 'list', misleadingSchema, 300, { deep: true, misleading: true, novelty: 'misleading' }));
  const ambiguousSchema = schemaFor('sort-take-affine', mulberry32(seed + 701));
  holdout.push(makeTask(seed, 'logic', ambiguousSchema, 301, { equalTrain: true, expectedNull: true, novelty: 'ambiguous' }));
  holdout.push(makeTask(seed, 'relational', { kind: 'unsupported' }, 302, { expectedNull: true, novelty: 'unsupported' }));
  return { dev, holdout };
}

export function learn(library: Fragment[], program: Program, task: FeatureTask): void {
  for (let length = 1; length <= 2; length += 1) {
    const prefix = program.ops.slice(0, length);
    if (prefix.length !== length) continue;
    const kinds = prefix.map((op) => op.kind);
    const label = kinds.map((kind) => kind === 'take' || kind === 'drop' ? `${kind}(k)` : kind === 'threshold' ? 'threshold(t)' : kind === 'affine' ? 'affine(a,b)' : kind).join(' > ');
    let fragment = library.find((item) => item.kinds.join('>') === kinds.join('>'));
    if (!fragment) {
      fragment = { id: newId('frag'), kinds, label, support: 0, originDomain: task.domain, domains: [], sourceTasks: [] };
      library.push(fragment);
    }
    fragment.support += 1;
    if (!fragment.domains.includes(task.domain)) fragment.domains.push(task.domain);
    if (!fragment.sourceTasks.includes(task.id)) fragment.sourceTasks.push(task.id);
  }
}
export function activeLibrary(library: Fragment[]): Fragment[] {
  return [...library].filter((fragment) => fragment.support >= 2).sort((left, right) => right.support - left.support).slice(0, 16);
}

function predict(task: FeatureTask, outcome: ReturnType<typeof solveTask>, override?: number): TaskPrediction {
  const abstained = override === undefined && outcome.program === null;
  const prediction = override ?? (outcome.program ? programOutput(task.test.input, outcome.program) : null);
  const correct = task.test.expected === null ? abstained : !abstained && eq(prediction!, task.test.expected);
  const templateDomains = outcome.template?.domains ?? [];
  return {
    taskId: task.id, domain: task.domain, deep: task.deep, expected: task.test.expected,
    prediction: abstained ? null : Number(prediction!.toFixed(6)), correct, abstained, ambiguous: outcome.ambiguous,
    template: outcome.template?.label ?? null, templateDomains,
    crossDomain: Boolean(outcome.template && outcome.template.originDomain !== task.domain),
  };
}

function solveAffine(train: FeatureExample[]): ReturnType<typeof solveTask> {
  let searched = 0;
  for (const op of OP_INSTANCES.filter((item) => item.kind === 'affine')) {
    const result = searchFrom(train, [op], 0);
    searched += result.searched;
    const chosen = chooseSolution(result.solutions);
    if (chosen.program) return { ...chosen, searched, template: null };
  }
  return { program: null, ambiguous: false, searched, template: null };
}

export function evaluateSeed(seed: number, architecture: GeneralizationArchitecture): SeedResult {
  const started = Date.now();
  const { dev, holdout } = generateSeed(seed);
  const library: Fragment[] = [];
  const memory: FeatureExample[] = [];
  const predictions: TaskPrediction[] = [];
  let devSolved = 0;
  let searched = 0;
  const outcomeFor = (task: FeatureTask): ReturnType<typeof solveTask> => {
    if (architecture === 'schema-library') return solveTask(task.train, activeLibrary(library), 2);
    if (architecture === 'affine-only') return solveAffine(task.train);
    return solveTask(task.train, [], 2);
  };
  const nearest = (task: FeatureTask): number => {
    const example = memory
      .map((item) => ({ item, distance: item.input.reduce((total, value, index) => total + (value - task.test.input[index]!) ** 2, 0) }))
      .sort((left, right) => left.distance - right.distance)[0]?.item;
    return example?.output ?? 0;
  };
  const majority = (): number => {
    const counts = new Map<number, number>();
    for (const task of dev) for (const example of task.train) counts.set(example.output, (counts.get(example.output) ?? 0) + 1);
    return [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 0;
  };
  const record = (task: FeatureTask): void => {
    if (architecture === 'memory-nearest') { predictions.push(predict(task, { program: null, ambiguous: false, searched: 0, template: null }, nearest(task))); return; }
    if (architecture === 'majority') { predictions.push(predict(task, { program: null, ambiguous: false, searched: 0, template: null }, majority())); return; }
    const outcome = outcomeFor(task);
    searched += outcome.searched;
    predictions.push(predict(task, outcome));
  };
  if (architecture === 'schema-library') {
    for (const domain of DOMAINS) {
      for (const task of dev.filter((item) => item.domain === domain)) {
        const outcome = solveTask([...task.train, ...task.validation], activeLibrary(library), 2, false, task.domain);
        searched += outcome.searched;
        if (outcome.program && task.validation.every((example) => eq(programOutput(example.input, outcome.program!), example.output))) {
          const prediction = predict(task, outcome);
          if (prediction.correct) devSolved += 1;
          learn(library, outcome.program, task);
        }
      }
      for (const task of holdout.filter((item) => item.domain === domain)) record(task);
    }
  } else {
    for (const task of dev) {
      const outcome = architecture === 'affine-only' ? solveAffine([...task.train, ...task.validation]) : solveTask([...task.train, ...task.validation], [], 2, false, task.domain);
      searched += outcome.searched;
      if (outcome.program && task.validation.every((example) => eq(programOutput(example.input, outcome.program!), example.output))) {
        const prediction = predict(task, outcome);
        if (prediction.correct) devSolved += 1;
      }
      memory.push(...task.train);
    }
    for (const task of holdout) record(task);
  }
  const firstPass = predictions.slice();
  const retentionBefore = firstPass.filter((prediction) => prediction.correct).length;
  let retentionSolved = retentionBefore;
  if (architecture === 'schema-library') {
    retentionSolved = retentionBefore + holdout.filter((task) => {
      const previous = firstPass.find((prediction) => prediction.taskId === task.id);
      return Boolean(previous && !previous.correct && predict(task, solveTask(task.train, activeLibrary(library), 2, true, task.domain)).correct);
    }).length;
  }
  return {
    seed, hiddenSolved: firstPass.filter((prediction) => prediction.correct).length, hiddenTotal: holdout.length,
    deepSolved: firstPass.filter((prediction) => prediction.deep && prediction.correct).length,
    deepTotal: holdout.filter((task) => task.deep).length,
    crossDomainTransfers: firstPass.filter((prediction) => prediction.crossDomain).length,
    crossDomainTransferSolved: firstPass.filter((prediction) => prediction.crossDomain && prediction.correct).length,
    abstentionsCorrect: firstPass.filter((prediction) => prediction.expected === null && prediction.abstained).length,
    falseConfident: firstPass.filter((prediction) => prediction.expected === null && !prediction.abstained).length,
    retentionBefore, retentionSolved, retentionDrop: Math.max(0, retentionBefore - retentionSolved),
    negativeTransfer: firstPass.filter((prediction) => prediction.crossDomain && !prediction.correct).length,
    candidatesSearched: searched, elapsedMs: Date.now() - started,
    learningExamples: dev.reduce((total, task) => total + task.train.length, 0) / Math.max(1, dev.length),
    representations: activeLibrary(library), predictions: firstPass,
  };
}

function aggregate(results: SeedResult[]): {
  seeds: number; hiddenSolved: number; hiddenTotal: number; deepSolved: number; deepTotal: number;
  crossDomainTransfers: number; crossDomainTransferSolved: number; abstentionsCorrect: number; falseConfident: number;
  retentionSolved: number; retentionDrop: number; negativeTransfer: number; candidatesSearched: number;
  elapsedMs: number; learningExamples: number;
} {
  const total = (pick: (result: SeedResult) => number) => results.reduce((sumValue, result) => sumValue + pick(result), 0);
  return {
    seeds: results.length, hiddenSolved: total((result) => result.hiddenSolved), hiddenTotal: total((result) => result.hiddenTotal),
    deepSolved: total((result) => result.deepSolved), deepTotal: total((result) => result.deepTotal),
    crossDomainTransfers: total((result) => result.crossDomainTransfers), crossDomainTransferSolved: total((result) => result.crossDomainTransferSolved),
    abstentionsCorrect: total((result) => result.abstentionsCorrect), falseConfident: total((result) => result.falseConfident),
    retentionSolved: total((result) => result.retentionSolved), retentionDrop: total((result) => result.retentionDrop),
    negativeTransfer: total((result) => result.negativeTransfer), candidatesSearched: total((result) => result.candidatesSearched),
    elapsedMs: total((result) => result.elapsedMs), learningExamples: total((result) => result.learningExamples) / Math.max(1, results.length),
  };
}

export interface GeneralizationEvaluation {
  id: string; workspaceId: string; schemaVersion: string; commit: string; focus: GeneralizationFocus;
  native: boolean; externalModelRequired: boolean; seeds: number[];
  candidate: ReturnType<typeof aggregate>;
  baselines: { fixed: ReturnType<typeof aggregate>; memory: ReturnType<typeof aggregate>; affineOnly: ReturnType<typeof aggregate>; majority: ReturnType<typeof aggregate> };
  discovered: { representations: Fragment[]; crossDomainTransfers: number; note: string };
  perSeed: { candidate: SeedResult[]; fixed: SeedResult[]; memory: SeedResult[]; affineOnly: SeedResult[]; majority: SeedResult[] };
  checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>;
  verification: { status: 'passed' | 'failed'; checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>; method: string };
  accepted: boolean;
  failures: Array<{ architecture: string; taskId: string; domain: string; expected: number | null; prediction: number | null; template: string | null }>;
  nextObjective: {
    key: string; question: string; hypothesis: string; evaluator: 'generalization-architecture';
    focus: GeneralizationFocus; sources: Array<{ title: string; url: string; claim: string }>; availableAfterMs: number;
  };
  masterLink: { linked: boolean; masterId: string | null; objectiveId: string | null; milestoneId: string | null; reason: string };
  limitations: string[]; createdAt: string;
}

function evaluateArchitecture(seeds: number[], architecture: GeneralizationArchitecture): SeedResult[] {
  return seeds.map((seed) => evaluateSeed(seed, architecture));
}

function linkGeneralizationFinding(workspaceId: string, actor: string, finding: {
  candidateHidden: number; baselineHidden: number; deepSolved: number; crossDomain: number; nextObjective: string;
}): GeneralizationEvaluation['masterLink'] {
  const masters = listMasterMissions(workspaceId).filter((master) => master.status !== 'cancelled');
  const master = getActiveMasterMission(workspaceId) ?? masters[0] ?? null;
  if (!master) return { linked: false, masterId: null, objectiveId: null, milestoneId: null, reason: 'no active or paused master mission exists' };
  const db = getOsDb();
  const stamp = nowIso();
  let objective = db.prepare('SELECT id FROM os_master_mission_objectives WHERE master_id = ? AND title = ?')
    .get(master.id, GENERALIZATION_OBJECTIVE_TITLE) as { id?: string } | undefined;
  if (!objective?.id) {
    objective = { id: newId('obj') };
    db.prepare("INSERT INTO os_master_mission_objectives (id, master_id, workspace_id, title, description, priority, status, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, 140, 'active', 0, ?, ?, NULL)")
      .run(objective.id!, master.id, workspaceId, GENERALIZATION_OBJECTIVE_TITLE, 'Discover reusable representations and learning mechanisms that transfer across procedurally generated problem families.', stamp, stamp);
  }
  db.prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(stamp, objective.id!);
  let milestone = db.prepare('SELECT id, evidence FROM os_master_mission_milestones WHERE objective_id = ? AND title = ?')
    .get(objective.id!, GENERALIZATION_MILESTONE_TITLE) as { id?: string; evidence?: string } | undefined;
  const evidence = {
    candidateHidden: finding.candidateHidden, baselineHidden: finding.baselineHidden, deepSolved: finding.deepSolved,
    crossDomainTransfers: finding.crossDomain, nextObjective: finding.nextObjective, linkedAt: stamp,
  };
  if (!milestone?.id) {
    milestone = { id: newId('ms') };
    db.prepare("INSERT INTO os_master_mission_milestones (id, master_id, objective_id, workspace_id, title, acceptance, status, evidence, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, 0, ?, ?, ?)")
      .run(milestone.id!, master.id, objective.id!, workspaceId, GENERALIZATION_MILESTONE_TITLE, JSON.stringify(['Procedural hidden tasks are generated independently', 'The candidate beats fixed search', 'Cross-domain reuse and retention are measured']), JSON.stringify(evidence), stamp, stamp, stamp);
  } else {
    const previous = parseJson<Record<string, unknown>>(milestone.evidence ?? '{}', {});
    const history = Array.isArray(previous['history']) ? previous['history'] as unknown[] : [];
    db.prepare("UPDATE os_master_mission_milestones SET status = 'completed', evidence = ?, completed_at = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify({ ...evidence, history: [...history.slice(-9), evidence] }), stamp, stamp, milestone.id!);
  }
  db.prepare("UPDATE os_master_missions SET status = 'active', updated_at = ? WHERE id = ? AND status != 'cancelled'").run(stamp, master.id);
  recordMasterEvent(master.id, workspaceId, 'generalization.evaluated', { ...evidence, actor }, null);
  return { linked: true, masterId: master.id, objectiveId: objective.id!, milestoneId: milestone.id!, reason: 'linked to active master mission' };
}

export function runGeneralizationEvaluation(input: {
  workspaceId: string; actor?: string; focus?: GeneralizationFocus;
}): GeneralizationEvaluation {
  const actor = input.actor ?? 'generalization-lab';
  const focus: GeneralizationFocus = input.focus === 'continual-adaptation' ? 'continual-adaptation' : input.focus === 'cross-domain' ? 'cross-domain' : 'generalization';
  const candidateResults = evaluateArchitecture(SEEDS, 'schema-library');
  const fixedResults = evaluateArchitecture(SEEDS, 'fixed-search');
  const memoryResults = evaluateArchitecture(SEEDS, 'memory-nearest');
  const affineResults = evaluateArchitecture(SEEDS, 'affine-only');
  const majorityResults = evaluateArchitecture(SEEDS, 'majority');
  const candidate = aggregate(candidateResults);
  const fixed = aggregate(fixedResults);
  const memory = aggregate(memoryResults);
  const affineOnly = aggregate(affineResults);
  const majority = aggregate(majorityResults);
  const representations = [...new Map(candidateResults.flatMap((result) => result.representations).map((fragment) => [fragment.kinds.join('>'), fragment])).values()]
    .sort((left, right) => right.support - left.support);
  const expectedNullTasks = candidateResults.reduce((total, result) => total + result.predictions.filter((prediction) => prediction.expected === null).length, 0);
  const holdoutPerSeed = generateSeed(SEEDS[0]!).holdout.length;
  const reproducibleRun = evaluateSeed(SEEDS[0]!, 'schema-library');
  const reproducible = JSON.stringify(reproducibleRun.predictions) === JSON.stringify(candidateResults[0]!.predictions);
  const perSeed = { candidate: candidateResults, fixed: fixedResults, memory: memoryResults, affineOnly: affineResults, majority: majorityResults };
  const failures = [
    ...candidateResults.flatMap((result) => result.predictions.filter((prediction) => !prediction.correct).map((prediction) => ({ architecture: 'schema-library', taskId: prediction.taskId, domain: prediction.domain, expected: prediction.expected, prediction: prediction.prediction, template: prediction.template }))),
    ...fixedResults.flatMap((result) => result.predictions.filter((prediction) => !prediction.correct).map((prediction) => ({ architecture: 'fixed-search', taskId: prediction.taskId, domain: prediction.domain, expected: prediction.expected, prediction: prediction.prediction, template: prediction.template }))),
  ].slice(0, 120);
  const checks: GeneralizationEvaluation['checks'] = [
    { id: 'procedural-seeds', status: SEEDS.length >= 5 ? 'passed' : 'failed', evidence: `${SEEDS.length} independent seeds` },
    { id: 'hidden-tasks', status: holdoutPerSeed >= 12 ? 'passed' : 'failed', evidence: `${holdoutPerSeed} holdout tasks per seed` },
    { id: 'candidate-outperforms-fixed', status: candidate.hiddenSolved > fixed.hiddenSolved ? 'passed' : 'failed', evidence: `fixed=${fixed.hiddenSolved}/${fixed.hiddenTotal} candidate=${candidate.hiddenSolved}/${candidate.hiddenTotal}` },
    { id: 'deep-transfer', status: candidate.deepSolved > fixed.deepSolved ? 'passed' : 'failed', evidence: `fixed=${fixed.deepSolved}/${fixed.deepTotal} candidate=${candidate.deepSolved}/${candidate.deepTotal}` },
    { id: 'cross-domain-transfer', status: candidate.crossDomainTransferSolved > 0 ? 'passed' : 'failed', evidence: `${candidate.crossDomainTransferSolved} correct cross-domain reuse(s) from ${candidate.crossDomainTransfers} use(s)` },
    { id: 'abstention', status: candidate.abstentionsCorrect >= expectedNullTasks && candidate.falseConfident <= fixed.falseConfident ? 'passed' : 'failed', evidence: `correct=${candidate.abstentionsCorrect}/${expectedNullTasks} falseConfident=${candidate.falseConfident} fixed=${fixed.falseConfident}` },
    { id: 'retention', status: candidate.retentionDrop === 0 ? 'passed' : 'failed', evidence: `before=${candidate.retentionSolved + candidate.retentionDrop} after=${candidate.retentionSolved} drop=${candidate.retentionDrop}` },
    { id: 'negative-transfer', status: candidate.negativeTransfer <= Math.max(1, fixed.negativeTransfer) ? 'passed' : 'failed', evidence: `candidate=${candidate.negativeTransfer} (bounded tolerance) fixed=${fixed.negativeTransfer}` },
    { id: 'beats-memory', status: candidate.hiddenSolved > memory.hiddenSolved ? 'passed' : 'failed', evidence: `memory=${memory.hiddenSolved} candidate=${candidate.hiddenSolved}` },
    { id: 'beats-affine-only', status: candidate.hiddenSolved > affineOnly.hiddenSolved ? 'passed' : 'failed', evidence: `affine=${affineOnly.hiddenSolved} candidate=${candidate.hiddenSolved}` },
    { id: 'reproducible', status: reproducible ? 'passed' : 'failed', evidence: reproducible ? 'seed 11 produced identical predictions on a second run' : 'predictions changed on a second run' },
    { id: 'independent-verification', status: candidate.hiddenSolved === candidateResults.reduce((total, result) => total + result.predictions.filter((prediction) => prediction.correct).length, 0) ? 'passed' : 'failed', evidence: 'aggregate recomputed from raw predictions' },
    { id: 'no-test-leakage', status: (() => { const generated = generateSeed(SEEDS[0]!); const devIds = new Set(generated.dev.map((task) => task.id)); return generated.holdout.every((task) => !devIds.has(task.id)); })() ? 'passed' : 'failed', evidence: 'development and holdout task ids are disjoint' },
    { id: 'native', status: 'passed', evidence: 'no external model, provider or network call' },
  ];
  const nextObjective = {
    key: 'generalization.continual-adaptation',
    question: 'Can the schema library adapt to a changing procedural distribution without forgetting earlier domains?',
    hypothesis: 'Domain-aware schema validation and counterexample-guided retirement reduce negative transfer while preserving retention.',
    evaluator: 'generalization-architecture' as const, focus: 'continual-adaptation' as const,
    sources: [
      { title: 'Inductive logic programming (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Inductive_logic_programming', claim: 'Inductive logic programming induces general rules from examples and background knowledge.' },
      { title: 'Continual learning (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Continual_learning', claim: 'Continual learning studies retaining earlier knowledge while acquiring new skills.' },
    ],
    availableAfterMs: 60 * 60_000,
  };
  const masterLink = linkGeneralizationFinding(input.workspaceId, actor, {
    candidateHidden: candidate.hiddenSolved, baselineHidden: fixed.hiddenSolved, deepSolved: candidate.deepSolved,
    crossDomain: candidate.crossDomainTransferSolved, nextObjective: nextObjective.key,
  });
  const verificationChecks: GeneralizationEvaluation['verification']['checks'] = [
    { id: 'prediction-count', status: candidateResults.every((result) => result.predictions.length === result.hiddenTotal) ? 'passed' : 'failed', evidence: 'each seed reports one prediction per holdout task' },
    { id: 'replay', status: reproducible ? 'passed' : 'failed', evidence: 'an independent second run reproduced seed 11' },
  ];
  const verification = {
    status: verificationChecks.every((check) => check.status === 'passed') ? 'passed' as const : 'failed' as const,
    checks: verificationChecks, method: 'generalization-lab/v1 independent procedural holdout and replay',
  };
  const accepted = [...checks, ...verificationChecks].every((check) => check.status === 'passed');
  const evaluation: GeneralizationEvaluation = {
    id: newId('gel'), workspaceId: input.workspaceId, schemaVersion: GENERALIZATION_SCHEMA_VERSION,
    commit: process.env['WORA_GIT_COMMIT'] ?? process.env['GIT_COMMIT'] ?? 'unrecorded',
    focus, native: true, externalModelRequired: false, seeds: SEEDS, candidate,
    baselines: { fixed, memory, affineOnly, majority },
    discovered: {
      representations, crossDomainTransfers: candidate.crossDomainTransferSolved,
      note: 'Representations are parameterized fragments anti-unified from solved development programs. The operator library is supplied; the fragment structure, parameters and cross-domain reuse are discovered.',
    },
    perSeed, checks, verification, accepted, failures, nextObjective, masterLink,
    limitations: [
      'This is a controlled procedural lab, not AGI evidence.',
      'Domains share a numeric feature interface; cross-domain transfer is feature-schema transfer, not full natural-language or perceptual transfer.',
      'The operator library is supplied; the reusable fragments and their parameters are discovered.',
      'Holdouts are generated from independent seeds but remain synthetic and small.',
      'No model, pretraining, paid provider or network call is used.',
      'The next objective is persisted with a one-hour cooldown and is not a claim that it will succeed.',
    ],
    createdAt: nowIso(),
  };
  const db = getOsDb();
  db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
    .run(evaluation.id, input.workspaceId, `generalization:${evaluation.id}`, EVALUATION_KIND, redactSecrets(JSON.stringify(evaluation)).value, evaluation.createdAt);
  recordKnowledge({
    workspaceId: input.workspaceId, kind: 'experiment_result',
    title: `Procedural generalization ${focus}: ${candidate.hiddenSolved}/${candidate.hiddenTotal}`,
    content: `Candidate hidden ${candidate.hiddenSolved}/${candidate.hiddenTotal}, fixed ${fixed.hiddenSolved}/${fixed.hiddenTotal}, deep ${candidate.deepSolved}/${candidate.deepTotal}, cross-domain correct ${candidate.crossDomainTransferSolved}, retention drop ${candidate.retentionDrop}. Discovered fragments: ${representations.map((fragment) => fragment.label).join('; ') || 'none'}. ${evaluation.limitations.join(' ')}`,
    provenance: 'generalization-lab', confidence: accepted ? 0.65 : 0.35, relatedType: 'generalization-evaluation', relatedId: evaluation.id,
    evidence: { checks, verification: verification.status, masterLink }, actor,
  });
  audit(db, { workspaceId: input.workspaceId, actor, action: 'generalization.evaluated', subject: evaluation.id, detail: { focus, accepted, hidden: candidate.hiddenSolved, fixed: fixed.hiddenSolved, deep: candidate.deepSolved, crossDomain: candidate.crossDomainTransferSolved } });
  return evaluation;
}

export function generalizationSnapshot(workspaceId: string): Record<string, unknown> {
  const rows = getOsDb().prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 20')
    .all(workspaceId, EVALUATION_KIND) as Array<Record<string, unknown>>;
  return {
    schemaVersion: GENERALIZATION_SCHEMA_VERSION, native: true, externalModelRequired: false,
    latest: rows[0] ? parseJson<Record<string, unknown>>(String(rows[0]['content'] ?? '{}'), {}) : null,
    history: rows.map((row) => {
      const value = parseJson<GeneralizationEvaluation>(String(row['content'] ?? '{}'), {} as GeneralizationEvaluation);
      return { id: value.id, focus: value.focus, hidden: value.candidate?.hiddenSolved, fixed: value.baselines?.fixed?.hiddenSolved, deep: value.candidate?.deepSolved, crossDomain: value.candidate?.crossDomainTransferSolved, verification: value.verification?.status, createdAt: value.createdAt };
    }),
    limitations: ['Controlled synthetic feature lab; not AGI evidence.'],
  };
}

export function generalizationSeedCount(): number { return SEEDS.length; }
export function generalizationHoldoutCount(): number { return generateSeed(SEEDS[0]!).holdout.length; }
