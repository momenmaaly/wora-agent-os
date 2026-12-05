import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  auditEnvironmentApplicability, discoverSharedMechanism, fitEnvironmentMechanism, MECHANISM_GRAMMAR,
  predictWithMechanism, type MechanismEnvironment, type MechanismSample,
} from '../os/reusable-mechanism-discovery.js';

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
function samples(next: () => number, n: number, a: number, b: number, c: number, shape: 'sine-of-square' | 'cosine-of-square'): MechanismSample[] {
  return Array.from({ length: n }, () => { const x = -2 + 4 * next(); const shared = shape === 'sine-of-square' ? Math.sin(x * x) : Math.cos(x * x); return { x, y: a + b * x + c * shared + (next() - 0.5) * 0.025 }; });
}
function environmentFamilies(seed: number, shape: 'sine-of-square' | 'cosine-of-square'): { sources: MechanismEnvironment[]; targetCalibration: MechanismSample[]; targetAudit: MechanismSample[] } {
  const next = rng(seed);
  const sources = Array.from({ length: 4 }, (_, index) => {
    const a = -1 + next() * 2, b = -1.6 + next() * 3.2, c = 0.5 + next() * 1.8;
    return { id: `source-${index + 1}`, training: samples(next, 64, a, b, c, shape), validation: samples(next, 32, a, b, c, shape) };
  });
  const target = { a: -2 + next() * 4, b: -2 + next() * 4, c: 0.5 + next() * 2 };
  return { sources, targetCalibration: samples(next, 48, target.a, target.b, target.c, shape), targetAudit: samples(next, 40, target.a, target.b, target.c, shape) };
}
function mae(rows: MechanismSample[], predict: (x: number) => number): number { return rows.reduce((sum, row) => sum + Math.abs(predict(row.x) - row.y), 0) / rows.length; }
function solve(matrix: number[][], vector: number[]): number[] | null {
  const n = matrix.length, a = matrix.map((row, i) => [...row, vector[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col; for (let r = col + 1; r < n; r += 1) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    if (Math.abs(a[pivot]![col]!) < 1e-9) return null;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const scale = a[col]![col]!; for (let j = col; j <= n; j += 1) a[col]![j] = a[col]![j]! / scale;
    for (let r = 0; r < n; r += 1) { if (r === col) continue; const factor = a[r]![col]!; for (let j = col; j <= n; j += 1) a[r]![j] = a[r]![j]! - factor * a[col]![j]!; }
  }
  return a.map((row) => row[n]!);
}
function polynomialFit(rows: MechanismSample[]): ((x: number) => number) | null {
  const basis = (x: number) => [1, x, x ** 2, x ** 3];
  const x = rows.map((row) => basis(row.x));
  const xtx = Array.from({ length: 4 }, (_, i) => Array.from({ length: 4 }, (_, j) => x.reduce((sum, row) => sum + row[i]! * row[j]!, 0)));
  const xty = Array.from({ length: 4 }, (_, i) => x.reduce((sum, row, k) => sum + row[i]! * rows[k]!.y, 0));
  const beta = solve(xtx, xty);
  return beta ? (value) => basis(value).reduce((sum, term, i) => sum + term * beta[i]!, 0) : null;
}
function evaluate(seed: number, shape: 'sine-of-square' | 'cosine-of-square') {
  const data = environmentFamilies(seed, shape);
  const discovery = discoverSharedMechanism(data.sources);
  const selected = MECHANISM_GRAMMAR.find((candidate) => candidate.id === discovery.mechanism);
  const candidate = selected ? auditEnvironmentApplicability({ mechanism: selected, calibration: data.targetCalibration, audit: data.targetAudit }) : null;
  const localLinear = fitEnvironmentMechanism(data.targetCalibration);
  const fixedSquare = fitEnvironmentMechanism(data.targetCalibration, MECHANISM_GRAMMAR.find((item) => item.id === 'square'));
  const localPolynomial = polynomialFit(data.targetCalibration);
  const targetMae = candidate?.status === 'applicable' && selected && candidate.fit
    ? mae(data.targetAudit, (x) => predictWithMechanism(x, candidate.fit!, selected)) : null;
  const baselines = {
    nearestNeighborMemorization: mae(data.targetAudit, (x) => data.targetCalibration.reduce((best, row) => Math.abs(row.x - x) < Math.abs(best.x - x) ? row : best).y),
    taskSpecificLinearRegression: localLinear ? mae(data.targetAudit, (x) => predictWithMechanism(x, localLinear)) : null,
    taskSpecificCubicRegression: localPolynomial ? mae(data.targetAudit, localPolynomial) : null,
    fixedPredefinedSquareMechanism: fixedSquare ? mae(data.targetAudit, (x) => predictWithMechanism(x, fixedSquare, MECHANISM_GRAMMAR.find((item) => item.id === 'square'))) : null,
  };
  return { seed, discovery, targetStatus: candidate?.status ?? 'not-identified', targetMae, baselines, sourceEnvironmentCount: data.sources.length, targetCalibrationN: data.targetCalibration.length, targetAuditN: data.targetAudit.length };
}
const development = evaluate(83017, 'sine-of-square');
const validation = evaluate(83023, 'cosine-of-square');
const body = {
  protocolId: 'wora-mission8-reusable-mechanism-discovery-v1',
  status: 'development-and-same-family-validation-only',
  interpretation: 'Finite-grammar evidence-derived mechanism selection and transfer demonstration. This is not open-ended discovery, a physical mechanism claim, or sealed confirmation.',
  developmentFamily: 'four source environments and a new target environment with shared sin(x squared) shape and environment-specific affine effects/amplitude',
  validationFamily: 'four source environments and a new target environment with the distinct shared cos(x squared) composition and independently varied affine effects/amplitude; not merely new seeds from the development function family',
  baselineDefinitions: {
    nearestNeighborMemorization: 'Nearest observed calibration x in target; stores examples, no mechanism.',
    taskSpecificLinearRegression: 'Fit intercept and slope on target calibration only.',
    taskSpecificCubicRegression: 'OLS cubic polynomial fit on target calibration only.',
    fixedPredefinedSquareMechanism: 'Target fit constrained to the predefined square feature; does not select a shape from cross-environment evidence.',
  },
  development, validation,
  developmentSeed: 83017, validationSeed: 83023,
  artifactSha256: createHash('sha256').update(JSON.stringify({ development, validation })).digest('hex'),
};
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/research/mission8/mechanism-discovery-development.json');
writeFileSync(output, `${JSON.stringify(body, null, 2)}\n`);
console.log(JSON.stringify({ development: { mechanism: development.discovery.mechanism, mae: development.targetMae, baselines: development.baselines }, validation: { mechanism: validation.discovery.mechanism, mae: validation.targetMae, baselines: validation.baselines } }));
