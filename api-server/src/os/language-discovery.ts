/**
 * WORA Personal — bounded language and representation discovery.
 *
 * Two small, inspectable representation prototypes are compared with a
 * JSON-plan baseline. This is deliberately not a claim that a new language is
 * superior: every comparison uses declared development and held-out tasks,
 * round-trip checks and malformed-input rejection.
 */
import { createHash } from 'node:crypto';

export const LANGUAGE_SCHEMA_VERSION = '1.0';
export type LanguageSplit = 'dev' | 'heldout';
export type LanguageRepresentation = 'json-plan' | 'wora-sx' | 'wora-graph';

export type LanguageOp =
  | { op: 'set'; name: string; value: number }
  | { op: 'add'; name: string; value: number }
  | { op: 'mul'; name: string; value: number }
  | { op: 'append'; name: string; value: string }
  | { op: 'assert'; name: string; value: number | string }
  | { op: 'emit'; name: string };

export interface LanguageTask {
  id: string;
  split: LanguageSplit;
  description: string;
  ops: LanguageOp[];
  expected: { memory: Record<string, number | string | string[]>; emitted: Array<number | string | string[]> };
  tags: string[];
}

export interface LanguagePriorArt {
  title: string;
  url: string;
  relation: string;
  limitation: string;
}

export const LANGUAGE_PRIOR_ART: LanguagePriorArt[] = [
  {
    title: 'Structure and Interpretation of Computer Programs (SICP)',
    url: 'https://mitpress.mit.edu/9780262510875/structure-and-interpretation-of-computer-programs/',
    relation: 'S-expression syntax and a small evaluator are the direct prior art for the wora-sx prototype.',
    limitation: 'SICP is an educational language foundation, not evidence that a new agent representation improves task performance.',
  },
  {
    title: 'RFC 8259 — The JavaScript Object Notation (JSON) Data Interchange Format',
    url: 'https://www.rfc-editor.org/rfc/rfc8259',
    relation: 'JSON is the strong, ubiquitous structured baseline used by the benchmark.',
    limitation: 'JSON is verbose and has no native execution semantics; the baseline executes a validated plan, not raw JSON.',
  },
  {
    title: 'LLVM Language Reference Manual',
    url: 'https://llvm.org/docs/LangRef.html',
    relation: 'Typed intermediate representations and explicit execution boundaries inform the graph prototype and its validation.',
    limitation: 'LLVM is a compiler IR, not an agent communication language; this benchmark does not implement compiler-grade optimization.',
  },
  {
    title: 'Graph Representation Learning (Hamilton)',
    url: 'https://www.cs.mcgill.ca/~wlh/grl_book/',
    relation: 'Graph-structured representations motivate the wora-graph prototype.',
    limitation: 'Graph learning is not the same as a hand-authored graph encoding; no learned graph model is trained here.',
  },
  {
    title: 'Language Models are Few-Shot Learners',
    url: 'https://arxiv.org/abs/2005.14165',
    relation: 'Natural-language prompting is the implicit baseline for many agent tasks.',
    limitation: 'This benchmark compares structured representations, not language-model quality; no model call is made.',
  },
];

export interface LanguageCandidateDesign {
  id: 'wora-sx' | 'wora-graph';
  name: string;
  encoding: string;
  semantics: string;
  compositionality: string;
  errorHandling: string;
  ambiguity: string;
  versioning: string;
  decoder: string;
  executionBoundary: string;
  priorArtSimilarity: number;
}

export const LANGUAGE_CANDIDATE_DESIGNS: LanguageCandidateDesign[] = [
  {
    id: 'wora-sx',
    name: 'WORA S-expression Plan (wora-sx)',
    encoding: 'A prefix S-expression: (seq (set x 2) (add x 3) (assert x 5) (emit x)). Strings are quoted; unknown nodes are rejected.',
    semantics: 'A deterministic register VM with typed set/add/mul/append/assert/emit operations.',
    compositionality: 'Every operation is a node; seq is the only composition form in this prototype.',
    errorHandling: 'Parser and validator return explicit errors for wrong arity, unknown op, wrong type and unbalanced parentheses.',
    ambiguity: 'No implicit coercion; numbers and strings are distinct.',
    versioning: 'Representation version is carried by the experiment manifest, not by an in-band mutable version.',
    decoder: 'parseSx + validateOps; decoder output is inspected before execution.',
    executionBoundary: 'Only the six declared VM operations execute; there is no eval, filesystem, network or shell access.',
    priorArtSimilarity: 0.7,
  },
  {
    id: 'wora-graph',
    name: 'WORA Graph Plan (wora-graph)',
    encoding: 'A JSON graph with typed nodes and ordered edges: {v, nodes:[{id,op,args}], edges:[[from,to]]}.',
    semantics: 'Nodes are VM operations; a single linear edge chain defines execution order.',
    compositionality: 'Composition is explicit through edges, which makes dependencies inspectable but increases encoding size.',
    errorHandling: 'Validation rejects cycles, missing nodes, duplicate ids, non-linear chains and unknown operations.',
    ambiguity: 'No implicit ordering; execution order must be explicit.',
    versioning: 'The v field is fixed at wora-graph/1 for this prototype.',
    decoder: 'parseGraphPlan validates the graph and materializes the ordered operation list before execution.',
    executionBoundary: 'Same six-operation VM; graph data cannot invoke arbitrary code or external services.',
    priorArtSimilarity: 0.45,
  },
];

const MAX_OPS = 64;
const MAX_ABS_VALUE = 1_000_000;
const MAX_STRING = 512;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function assertNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_ABS_VALUE) throw new Error(`${label} must be a finite bounded number`);
  return value;
}

function assertName(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/u.test(value)) throw new Error('variable name is invalid');
  if (value === '__proto__' || value === 'prototype' || value === 'constructor') throw new Error('variable name is reserved');
  return value;
}

function assertString(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_STRING) throw new Error('string value is invalid or too long');
  return value;
}

export function validateOps(value: unknown): LanguageOp[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OPS) throw new Error(`plan must contain 1..${MAX_OPS} operations`);
  return value.map((raw, index) => {
    if (!isRecord(raw)) throw new Error(`operation ${index} is not an object`);
    const op = raw['op'];
    if (op === 'set' || op === 'add' || op === 'mul') {
      return { op, name: assertName(raw['name']), value: assertNumber(raw['value'], `${op} value`) };
    }
    if (op === 'append') return { op, name: assertName(raw['name']), value: assertString(raw['value']) };
    if (op === 'assert') {
      const value = raw['value'];
      if (typeof value !== 'number' && typeof value !== 'string') throw new Error('assert value must be a number or string');
      return { op, name: assertName(raw['name']), value: typeof value === 'number' ? assertNumber(value, 'assert value') : assertString(value) };
    }
    if (op === 'emit') return { op, name: assertName(raw['name']) };
    throw new Error(`unknown operation "${String(op)}"`);
  });
}

export interface ExecutionResult {
  ok: boolean;
  memory: Record<string, number | string | string[]>;
  emitted: Array<number | string | string[]>;
  error: string | null;
}

export function executeOps(input: unknown): ExecutionResult {
  let ops: LanguageOp[];
  try { ops = validateOps(input); } catch (error) {
    return { ok: false, memory: {}, emitted: [], error: error instanceof Error ? error.message : String(error) };
  }
  const memory: Record<string, number | string | string[]> = {};
  const emitted: Array<number | string | string[]> = [];
  try {
    for (const op of ops) {
      if (op.op === 'set') memory[op.name] = op.value;
      else if (op.op === 'add') {
        const current = memory[op.name];
        if (typeof current !== 'number') throw new Error(`add requires numeric ${op.name}`);
        memory[op.name] = assertNumber(current + op.value, 'add result');
      } else if (op.op === 'mul') {
        const current = memory[op.name];
        if (typeof current !== 'number') throw new Error(`mul requires numeric ${op.name}`);
        memory[op.name] = assertNumber(current * op.value, 'mul result');
      } else if (op.op === 'append') {
        const current = memory[op.name];
        if (current === undefined) memory[op.name] = [op.value];
        else if (Array.isArray(current)) current.push(op.value);
        else throw new Error(`append requires array ${op.name}`);
      } else if (op.op === 'assert') {
        if (memory[op.name] !== op.value) throw new Error(`assert failed for ${op.name}`);
      } else if (op.op === 'emit') {
        const current = memory[op.name];
        if (current === undefined) throw new Error(`emit references undefined ${op.name}`);
        emitted.push(Array.isArray(current) ? [...current] : current);
      }
    }
    return { ok: true, memory, emitted, error: null };
  } catch (error) {
    return { ok: false, memory, emitted, error: error instanceof Error ? error.message : String(error) };
  }
}

function opToSx(op: LanguageOp): string {
  if (op.op === 'set' || op.op === 'add' || op.op === 'mul') return `(${op.op} ${op.name} ${op.value})`;
  if (op.op === 'append' || op.op === 'assert') return `(${op.op} ${op.name} ${JSON.stringify(op.value)})`;
  return `(emit ${op.name})`;
}

export function encodeSx(ops: LanguageOp[]): string {
  return `(seq ${validateOps(ops).map(opToSx).join(' ')})`;
}

type SxNode = string | SxNode[];

function tokenizeSx(text: string): string[] {
  if (text.length > 16_384) throw new Error('S-expression is too large');
  const tokens: string[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (/\s/u.test(char)) { index += 1; continue; }
    if (char === '(' || char === ')') { tokens.push(char); index += 1; continue; }
    if (char === '"') {
      let end = index + 1;
      let escaped = false;
      while (end < text.length) {
        const current = text[end]!;
        if (escaped) { escaped = false; end += 1; continue; }
        if (current === '\\') { escaped = true; end += 1; continue; }
        if (current === '"') break;
        end += 1;
      }
      if (end >= text.length) throw new Error('unterminated string');
      tokens.push(text.slice(index, end + 1));
      index = end + 1;
      continue;
    }
    let end = index;
    while (end < text.length && !/[\s()]/u.test(text[end]!)) end += 1;
    tokens.push(text.slice(index, end));
    index = end;
  }
  return tokens;
}

function parseSxNode(tokens: string[], cursor: { index: number }): SxNode {
  const token = tokens[cursor.index++];
  if (token === undefined) throw new Error('unexpected end of S-expression');
  if (token === '(') {
    const list: SxNode[] = [];
    while (tokens[cursor.index] !== ')') {
      if (cursor.index >= tokens.length) throw new Error('unbalanced S-expression');
      list.push(parseSxNode(tokens, cursor));
    }
    cursor.index += 1;
    return list;
  }
  if (token === ')') throw new Error('unexpected closing parenthesis');
  return token;
}

function atom(node: SxNode): string {
  if (typeof node !== 'string') throw new Error('expected atom');
  return node;
}

function numberAtom(node: SxNode): number {
  const text = atom(node);
  if (!/^-?\d+(?:\.\d+)?$/u.test(text)) throw new Error('expected number');
  return assertNumber(Number(text), 'number');
}

function stringAtom(node: SxNode): string {
  const text = atom(node);
  if (!text.startsWith('"')) throw new Error('expected quoted string');
  try { return assertString(JSON.parse(text)); } catch { throw new Error('invalid quoted string'); }
}

export function decodeSx(text: string): LanguageOp[] {
  const tokens = tokenizeSx(text);
  const cursor = { index: 0 };
  const root = parseSxNode(tokens, cursor);
  if (cursor.index !== tokens.length) throw new Error('trailing tokens');
  if (!Array.isArray(root) || atom(root[0] ?? '') !== 'seq') throw new Error('expected (seq ...)');
  return validateOps(root.slice(1).map((node) => {
    if (!Array.isArray(node) || !node.length) throw new Error('operation must be a list');
    const op = atom(node[0]!);
    if (op === 'set' || op === 'add' || op === 'mul') {
      if (node.length !== 3) throw new Error(`${op} expects 2 arguments`);
      return { op, name: atom(node[1]!), value: numberAtom(node[2]!) };
    }
    if (op === 'append') {
      if (node.length !== 3) throw new Error('append expects 2 arguments');
      return { op, name: atom(node[1]!), value: stringAtom(node[2]!) };
    }
    if (op === 'assert') {
      if (node.length !== 3) throw new Error('assert expects 2 arguments');
      const raw = node[2]!;
      return { op, name: atom(node[1]!), value: typeof raw === 'string' && raw.startsWith('"') ? stringAtom(raw) : numberAtom(raw) };
    }
    if (op === 'emit') {
      if (node.length !== 2) throw new Error('emit expects 1 argument');
      return { op, name: atom(node[1]!) };
    }
    throw new Error(`unknown operation "${op}"`);
  }));
}

export function encodeJson(ops: LanguageOp[]): string {
  return JSON.stringify(validateOps(ops));
}

export function decodeJson(text: string): LanguageOp[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('invalid JSON plan'); }
  return validateOps(parsed);
}

interface GraphNode { id: string; op: string; args: Record<string, unknown> }
interface GraphPlan { v: 'wora-graph/1'; nodes: GraphNode[]; edges: Array<[string, string]> }

export function encodeGraph(ops: LanguageOp[]): string {
  const valid = validateOps(ops);
  const nodes: GraphNode[] = valid.map((op, index) => ({
    id: `n${index + 1}`,
    op: op.op,
    args: op.op === 'emit' ? { name: op.name } : { name: op.name, value: op.value },
  }));
  const edges: Array<[string, string]> = nodes.slice(1).map((node, index) => [`n${index + 1}`, node.id]);
  const graph: GraphPlan = { v: 'wora-graph/1', nodes, edges };
  return JSON.stringify(graph);
}

export function decodeGraph(text: string): LanguageOp[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('invalid graph JSON'); }
  if (!isRecord(parsed) || parsed['v'] !== 'wora-graph/1' || !Array.isArray(parsed['nodes']) || !Array.isArray(parsed['edges'])) throw new Error('invalid graph header');
  const nodes = parsed['nodes'] as unknown[];
  const edges = parsed['edges'] as unknown[];
  if (!nodes.length || nodes.length > MAX_OPS) throw new Error('graph must contain bounded nodes');
  const byId = new Map<string, GraphNode>();
  for (const raw of nodes) {
    if (!isRecord(raw) || typeof raw['id'] !== 'string' || typeof raw['op'] !== 'string' || !isRecord(raw['args'])) throw new Error('invalid graph node');
    if (byId.has(raw['id'])) throw new Error('duplicate graph node id');
    byId.set(raw['id'], { id: raw['id'], op: raw['op'], args: raw['args'] });
  }
  if (edges.length !== nodes.length - 1) throw new Error('graph must be a linear chain');
  const next = new Map<string, string>();
  const incoming = new Set<string>();
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 2 || typeof edge[0] !== 'string' || typeof edge[1] !== 'string') throw new Error('invalid graph edge');
    if (!byId.has(edge[0]) || !byId.has(edge[1])) throw new Error('graph edge references missing node');
    if (next.has(edge[0]) || incoming.has(edge[1])) throw new Error('graph must be a single linear chain');
    next.set(edge[0], edge[1]);
    incoming.add(edge[1]);
  }
  const starts = [...byId.keys()].filter((id) => !incoming.has(id));
  if (starts.length !== 1) throw new Error('graph must have exactly one start node');
  const ordered: LanguageOp[] = [];
  let current: string | undefined = starts[0];
  while (current) {
    const node = byId.get(current)!;
    const args = node.args;
    if (node.op === 'set' || node.op === 'add' || node.op === 'mul') ordered.push({ op: node.op, name: assertName(args['name']), value: assertNumber(args['value'], `${node.op} value`) });
    else if (node.op === 'append') ordered.push({ op: 'append', name: assertName(args['name']), value: assertString(args['value']) });
    else if (node.op === 'assert') {
      const value = args['value'];
      if (typeof value !== 'number' && typeof value !== 'string') throw new Error('assert value must be a number or string');
      ordered.push({ op: 'assert', name: assertName(args['name']), value });
    } else if (node.op === 'emit') ordered.push({ op: 'emit', name: assertName(args['name']) });
    else throw new Error(`unknown graph operation "${node.op}"`);
    current = next.get(current);
  }
  if (ordered.length !== nodes.length) throw new Error('graph traversal did not cover every node');
  return validateOps(ordered);
}

export function encode(representation: LanguageRepresentation, ops: LanguageOp[]): string {
  if (representation === 'json-plan') return encodeJson(ops);
  if (representation === 'wora-sx') return encodeSx(ops);
  return encodeGraph(ops);
}

export function decode(representation: LanguageRepresentation, text: string): LanguageOp[] {
  if (representation === 'json-plan') return decodeJson(text);
  if (representation === 'wora-sx') return decodeSx(text);
  return decodeGraph(text);
}

export function executeRepresentation(representation: LanguageRepresentation, text: string): ExecutionResult {
  try { return executeOps(decode(representation, text)); } catch (error) {
    return { ok: false, memory: {}, emitted: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export const LANGUAGE_TASKS: LanguageTask[] = [
  {
    id: 'dev-arithmetic', split: 'dev', description: 'Two arithmetic updates and an assertion.',
    ops: [{ op: 'set', name: 'x', value: 2 }, { op: 'add', name: 'x', value: 3 }, { op: 'mul', name: 'x', value: 2 }, { op: 'assert', name: 'x', value: 10 }, { op: 'emit', name: 'x' }],
    expected: { memory: { x: 10 }, emitted: [10] }, tags: ['arithmetic', 'multi-step'],
  },
  {
    id: 'dev-knowledge', split: 'dev', description: 'Append two labels and emit the list.',
    ops: [{ op: 'set', name: 'count', value: 1 }, { op: 'add', name: 'count', value: 2 }, { op: 'append', name: 'tags', value: 'alpha' }, { op: 'append', name: 'tags', value: 'beta' }, { op: 'emit', name: 'tags' }],
    expected: { memory: { count: 3, tags: ['alpha', 'beta'] }, emitted: [['alpha', 'beta']] }, tags: ['knowledge', 'composition'],
  },
  {
    id: 'dev-transform', split: 'dev', description: 'Exact transformation with two registers.',
    ops: [{ op: 'set', name: 'a', value: 3 }, { op: 'mul', name: 'a', value: 4 }, { op: 'set', name: 'b', value: 2 }, { op: 'add', name: 'b', value: 5 }, { op: 'assert', name: 'a', value: 12 }, { op: 'emit', name: 'b' }],
    expected: { memory: { a: 12, b: 7 }, emitted: [7] }, tags: ['transformation', 'multi-step'],
  },
  {
    id: 'heldout-combination', split: 'heldout', description: 'Held-out arithmetic combination.',
    ops: [{ op: 'set', name: 'x', value: 5 }, { op: 'mul', name: 'x', value: 3 }, { op: 'set', name: 'y', value: 2 }, { op: 'add', name: 'y', value: 4 }, { op: 'assert', name: 'x', value: 15 }, { op: 'emit', name: 'y' }],
    expected: { memory: { x: 15, y: 6 }, emitted: [6] }, tags: ['heldout', 'combination'],
  },
  {
    id: 'heldout-knowledge', split: 'heldout', description: 'Held-out knowledge exchange.',
    ops: [{ op: 'set', name: 'count', value: 4 }, { op: 'add', name: 'count', value: 1 }, { op: 'append', name: 'notes', value: 'north' }, { op: 'append', name: 'notes', value: 'south' }, { op: 'emit', name: 'notes' }],
    expected: { memory: { count: 5, notes: ['north', 'south'] }, emitted: [['north', 'south']] }, tags: ['heldout', 'knowledge'],
  },
  {
    id: 'heldout-constraint', split: 'heldout', description: 'Held-out constraint preservation.',
    ops: [{ op: 'set', name: 'limit', value: 20 }, { op: 'set', name: 'value', value: 4 }, { op: 'mul', name: 'value', value: 5 }, { op: 'assert', name: 'value', value: 20 }, { op: 'assert', name: 'limit', value: 20 }, { op: 'emit', name: 'value' }],
    expected: { memory: { limit: 20, value: 20 }, emitted: [20] }, tags: ['heldout', 'constraint'],
  },
  {
    id: 'heldout-long-chain', split: 'heldout', description: 'Held-out longer chain.',
    ops: [{ op: 'set', name: 'a', value: 1 }, { op: 'add', name: 'a', value: 1 }, { op: 'mul', name: 'a', value: 3 }, { op: 'add', name: 'a', value: 2 }, { op: 'mul', name: 'a', value: 2 }, { op: 'emit', name: 'a' }],
    expected: { memory: { a: 16 }, emitted: [16] }, tags: ['heldout', 'long-chain'],
  },
];

const MALFORMED_CASES: Array<{ representation: LanguageRepresentation; text: string; id: string }> = [
  { representation: 'wora-sx', id: 'sx-missing-arg', text: '(seq (set x))' },
  { representation: 'wora-sx', id: 'sx-unbalanced', text: '(seq (set x 2)' },
  { representation: 'wora-sx', id: 'sx-unknown-op', text: '(seq (shell rm -rf /))' },
  { representation: 'wora-graph', id: 'graph-cycle', text: JSON.stringify({ v: 'wora-graph/1', nodes: [{ id: 'n1', op: 'emit', args: { name: 'x' } }, { id: 'n2', op: 'emit', args: { name: 'y' } }], edges: [['n1', 'n2'], ['n2', 'n1']] }) },
  { representation: 'wora-graph', id: 'graph-missing-node', text: JSON.stringify({ v: 'wora-graph/1', nodes: [{ id: 'n1', op: 'emit', args: { name: 'x' } }], edges: [['n1', 'missing']] }) },
  { representation: 'json-plan', id: 'json-unknown-op', text: JSON.stringify([{ op: 'shell', name: 'x' }]) },
  { representation: 'json-plan', id: 'json-unbounded', text: JSON.stringify([{ op: 'set', name: 'x', value: 1e12 }]) },
];

export interface LanguageRepresentationMetrics {
  representation: LanguageRepresentation;
  tasks: number;
  devTasks: number;
  heldoutTasks: number;
  taskAccuracy: number;
  heldoutAccuracy: number;
  roundTripRate: number;
  malformedRejectionRate: number;
  meanBytes: number;
  meanEncodeMs: number;
  meanDecodeMs: number;
  meanInterpretMs: number;
  interpretability: 'high' | 'medium' | 'low';
}

export interface LanguageBenchmarkReport {
  schemaVersion: typeof LANGUAGE_SCHEMA_VERSION;
  suiteVersion: string;
  generatedAt: string;
  tasks: Array<{ id: string; split: LanguageSplit; tags: string[] }>;
  metrics: Record<LanguageRepresentation, LanguageRepresentationMetrics>;
  comparisons: Array<{ candidate: LanguageRepresentation; baseline: 'json-plan'; heldoutDelta: number; bytesDelta: number; supported: boolean; reason: string }>;
  recommendation: 'reject' | 'continue-research' | 'promote-limited-pilot';
  priorArt: LanguagePriorArt[];
  designs: LanguageCandidateDesign[];
  limitations: string[];
}

function mean(values: number[]): number {
  return values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000 : 0;
}

function measure(representation: LanguageRepresentation): LanguageRepresentationMetrics {
  const dev = LANGUAGE_TASKS.filter((task) => task.split === 'dev');
  const heldout = LANGUAGE_TASKS.filter((task) => task.split === 'heldout');
  const bytes: number[] = [];
  const encodeMs: number[] = [];
  const decodeMs: number[] = [];
  const interpretMs: number[] = [];
  let taskOk = 0;
  let heldoutOk = 0;
  let roundTrips = 0;
  for (const task of LANGUAGE_TASKS) {
    const encodeStart = performance.now();
    const encoded = encode(representation, task.ops);
    encodeMs.push(performance.now() - encodeStart);
    bytes.push(Buffer.byteLength(encoded, 'utf8'));
    const decodeStart = performance.now();
    let decoded: LanguageOp[];
    try { decoded = decode(representation, encoded); } catch { continue; }
    decodeMs.push(performance.now() - decodeStart);
    if (JSON.stringify(decoded) === JSON.stringify(task.ops)) roundTrips += 1;
    const interpretStart = performance.now();
    const result = executeOps(decoded);
    interpretMs.push(performance.now() - interpretStart);
    const pass = result.ok && JSON.stringify(result.memory) === JSON.stringify(task.expected.memory) && JSON.stringify(result.emitted) === JSON.stringify(task.expected.emitted);
    if (pass) {
      taskOk += 1;
      if (task.split === 'heldout') heldoutOk += 1;
    }
  }
  const malformed = MALFORMED_CASES.filter((entry) => entry.representation === representation);
  const rejected = malformed.filter((entry) => {
    try { decode(representation, entry.text); return false; } catch { return true; }
  }).length;
  return {
    representation,
    tasks: LANGUAGE_TASKS.length,
    devTasks: dev.length,
    heldoutTasks: heldout.length,
    taskAccuracy: Math.round((taskOk / LANGUAGE_TASKS.length) * 1000) / 1000,
    heldoutAccuracy: heldout.length ? Math.round((heldoutOk / heldout.length) * 1000) / 1000 : 0,
    roundTripRate: Math.round((roundTrips / LANGUAGE_TASKS.length) * 1000) / 1000,
    malformedRejectionRate: malformed.length ? Math.round((rejected / malformed.length) * 1000) / 1000 : 0,
    meanBytes: mean(bytes),
    meanEncodeMs: mean(encodeMs),
    meanDecodeMs: mean(decodeMs),
    meanInterpretMs: mean(interpretMs),
    interpretability: representation === 'wora-sx' ? 'high' : representation === 'json-plan' ? 'high' : 'medium',
  };
}

export function runLanguageBenchmark(): LanguageBenchmarkReport {
  const metrics = {
    'json-plan': measure('json-plan'),
    'wora-sx': measure('wora-sx'),
    'wora-graph': measure('wora-graph'),
  } as Record<LanguageRepresentation, LanguageRepresentationMetrics>;
  const baseline = metrics['json-plan'];
  const comparisons = (['wora-sx', 'wora-graph'] as const).map((candidate) => {
    const current = metrics[candidate];
    const supported = current.heldoutAccuracy >= baseline.heldoutAccuracy
      && current.roundTripRate === 1
      && current.malformedRejectionRate === 1
      && current.meanBytes < baseline.meanBytes;
    const reasons = [
      `held-out ${current.heldoutAccuracy} vs ${baseline.heldoutAccuracy}`,
      `round-trip ${current.roundTripRate}`,
      `malformed rejection ${current.malformedRejectionRate}`,
      `mean bytes ${current.meanBytes} vs ${baseline.meanBytes}`,
    ];
    return {
      candidate, baseline: 'json-plan' as const,
      heldoutDelta: Math.round((current.heldoutAccuracy - baseline.heldoutAccuracy) * 1000) / 1000,
      bytesDelta: Math.round((current.meanBytes - baseline.meanBytes) * 1000) / 1000,
      supported,
      reason: `${supported ? 'meets' : 'does not meet'} the pre-declared promotion gate (${reasons.join('; ')})`,
    };
  });
  const anySupported = comparisons.some((entry) => entry.supported);
  return {
    schemaVersion: LANGUAGE_SCHEMA_VERSION,
    suiteVersion: 'wora-language-benchmark-v1',
    generatedAt: new Date().toISOString(),
    tasks: LANGUAGE_TASKS.map((task) => ({ id: task.id, split: task.split, tags: task.tags })),
    metrics,
    comparisons,
    recommendation: anySupported ? 'continue-research' : 'reject',
    priorArt: LANGUAGE_PRIOR_ART,
    designs: LANGUAGE_CANDIDATE_DESIGNS,
    limitations: [
      'The suite is small and hand-authored; it is a regression and design harness, not a general language benchmark.',
      'No language model is trained or called; the baseline is a JSON plan executed by the same VM.',
      'Held-out tasks were declared before measurement, but the candidate designs and VM were authored by the same agent.',
      'Interpretability labels are declared design properties, not independently measured human ratings.',
      'A size or accuracy advantage on this suite is not evidence of a superior machine-native language, AGI or ASI.',
    ],
  };
}

export function languageBenchmarkDigest(report: LanguageBenchmarkReport): string {
  return createHash('sha256').update(JSON.stringify({ suite: report.suiteVersion, tasks: report.tasks, metrics: report.metrics })).digest('hex');
}
