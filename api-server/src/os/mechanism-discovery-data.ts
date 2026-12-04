import type { MechanismEnvironment, MechanismSample } from './reusable-mechanism-discovery.js';

export type SealedMechanism = 'cosine-of-absolute';
export type DataFamily = 'positive' | 'no-shared' | 'drift' | 'low-evidence';
export interface MechanismTrial {
  id: string;
  family: DataFamily;
  truth: { sourceMechanisms: string[]; targetMechanism: string; targetCoefficients: [number, number, number]; };
  sources: MechanismEnvironment[];
  target: { calibration: MechanismSample[]; audit: MechanismSample[]; test: MechanismSample[] };
}
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (state + 0x6D2B79F5) | 0; let value = Math.imul(state ^ (state >>> 15), 1 | state); value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value; return ((value ^ (value >>> 14)) >>> 0) / 4294967296; };
}
function shapeValue(shape: string, x: number): number {
  switch (shape) {
    case 'square': return x * x;
    case 'cube': return x * x * x;
    case 'sine': return Math.sin(x);
    case 'cosine-of-square': return Math.cos(x * x);
    case 'sine-of-square': return Math.sin(x * x);
    case 'sine-of-absolute': return Math.sin(Math.abs(x));
    case 'cosine-of-absolute': return Math.cos(Math.abs(x));
    default: return Math.abs(x);
  }
}
function makeRows(seed: number, n: number, shape: string, coefficients: [number, number, number], xRange: [number, number], noiseScale = 0.006): MechanismSample[] {
  const next = mulberry32(seed);
  return Array.from({ length: n }, () => {
    const x = xRange[0] + (xRange[1] - xRange[0]) * next();
    return { x, y: coefficients[0] + coefficients[1] * x + coefficients[2] * shapeValue(shape, x) + (next() - 0.5) * noiseScale };
  });
}
function params(next: () => number): [number, number, number] { return [-2 + next() * 4, -1.8 + next() * 3.6, 0.6 + next() * 1.8]; }
function build(seed: number, index: number, family: DataFamily, options: { sourceShapes: string[]; targetCalibrationShape: string; targetAuditShape: string; sparse?: boolean }): MechanismTrial {
  const next = mulberry32(seed ^ Math.imul(index + 1, 0x9e3779b1));
  const sourceShapes = options.sourceShapes;
  const count = options.sparse ? 2 : 4;
  const sources = Array.from({ length: count }, (_, env) => {
    const coefficients = params(next);
    const nTrain = options.sparse ? 10 : 64;
    const nValidation = options.sparse ? 6 : 32;
    const train = makeRows(seed + index * 7919 + env * 104729 + 1, nTrain, sourceShapes[env % sourceShapes.length]!, coefficients, [-2, 2]);
    const validation = makeRows(seed + index * 7919 + env * 104729 + 2, nValidation, sourceShapes[env % sourceShapes.length]!, coefficients, [-2, 2]);
    return { id: `source-${env + 1}`, training: train, validation };
  });
  const targetCoefficients = params(next);
  const nCal = options.sparse ? 10 : 48;
  const nAudit = options.sparse ? 6 : 40;
  const target = {
    calibration: makeRows(seed + index * 104729 + 70001, nCal, options.targetCalibrationShape, targetCoefficients, [-1.5, 2.5]),
    audit: makeRows(seed + index * 104729 + 90001, nAudit, options.targetAuditShape, targetCoefficients, [-1.3, 2.7]),
    test: makeRows(seed + index * 104729 + 110003, options.sparse ? 6 : 40, options.targetAuditShape, targetCoefficients, [-1.3, 2.7]),
  };
  return { id: `${family}-${index + 1}`, family, truth: { sourceMechanisms: sourceShapes, targetMechanism: options.targetAuditShape, targetCoefficients }, sources, target };
}
export function makeMechanismTrial(seed: number, index: number, family: DataFamily): MechanismTrial {
  if (family === 'positive') return build(seed, index, family, { sourceShapes: Array(4).fill('cosine-of-absolute'), targetCalibrationShape: 'cosine-of-absolute', targetAuditShape: 'cosine-of-absolute' });
  if (family === 'no-shared') return build(seed, index, family, { sourceShapes: ['square', 'sine', 'cube', 'cosine-of-absolute'], targetCalibrationShape: 'sine-of-absolute', targetAuditShape: 'sine-of-absolute' });
  if (family === 'drift') return build(seed, index, family, { sourceShapes: Array(4).fill('sine-of-absolute'), targetCalibrationShape: 'sine-of-absolute', targetAuditShape: 'cosine-of-absolute' });
  return build(seed, index, family, { sourceShapes: Array(4).fill('sine-of-absolute'), targetCalibrationShape: 'sine-of-absolute', targetAuditShape: 'sine-of-absolute', sparse: true });
}
export function makeSealedMechanismCases(seed: number) {
  return {
    positives: Array.from({ length: 24 }, (_, index) => makeMechanismTrial(seed, index, 'positive')),
    noShared: Array.from({ length: 12 }, (_, index) => makeMechanismTrial(seed, index + 100, 'no-shared')),
    drift: Array.from({ length: 12 }, (_, index) => makeMechanismTrial(seed, index + 200, 'drift')),
    lowEvidence: Array.from({ length: 12 }, (_, index) => makeMechanismTrial(seed, index + 300, 'low-evidence')),
  };
}
