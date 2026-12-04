import type { CorrectionEvidence, CorrectionCandidateExperiment } from './self-correction.js';

export type CorrectionFamily = 'positive' | 'stable' | 'unsupported-model' | 'unsupported-assumption' | 'repeated-exposure';
export type CorrectionTruth = 'wave-positive' | 'wave-negative' | 'linear' | 'unmodeled-harmonic';
export interface CorrectionScenario {
  id: string;
  family: CorrectionFamily;
  truth: { mode: CorrectionTruth; intercept: number; slope: number; amplitude: number; harmonic: number };
  baseEvidence: CorrectionEvidence[];
  correctionEvidence: CorrectionEvidence;
  repeatedEvidence?: CorrectionEvidence;
  experimentOptions: CorrectionCandidateExperiment[];
  experimentOutcomes: Array<{ x: number; y: number; evidenceId: string }>;
  targetX: number;
  targetY: number;
}
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (state + 0x6D2B79F5) | 0; let value = Math.imul(state ^ (state >>> 15), 1 | state); value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value; return ((value ^ (value >>> 14)) >>> 0) / 4294967296; };
}
function truthValue(truth: CorrectionScenario['truth'], x: number): number {
  const base = truth.intercept + truth.slope * x;
  if (truth.mode === 'wave-positive') return base + truth.amplitude * Math.sin(2 * Math.PI * x);
  if (truth.mode === 'wave-negative') return base - truth.amplitude * Math.sin(2 * Math.PI * x);
  if (truth.mode === 'unmodeled-harmonic') return base + truth.amplitude * Math.sin(truth.harmonic * 2 * Math.PI * x);
  return base;
}
function create(seed: number, index: number, family: CorrectionFamily, mode: CorrectionTruth): CorrectionScenario {
  const next = random(seed ^ Math.imul(index + 1, 0x9e3779b1));
  const intercept = 0.5 + next() * 2;
  const slope = 0.8 + next() * 2.2;
  const amplitude = mode === 'unmodeled-harmonic' ? 0.9 : 0.8;
  const truth = { mode, intercept, slope, amplitude, harmonic: mode === 'unmodeled-harmonic' ? 2 : 1 };
  const correctionX = mode === 'unmodeled-harmonic' ? 0.125 : 0.25;
  const clean = (x: number) => truthValue(truth, x) + (next() - 0.5) * 0.004;
  const baseEvidence: CorrectionEvidence[] = [0, 1].map((x, point) => ({
    id: `${family}-${index + 1}-base-${point}`, x, y: clean(x), source: `verified-sensor-${index + 1}`, trust: 'verified',
  }));
  const correctionEvidence = { id: `${family}-${index + 1}-counterexample`, x: correctionX, y: clean(correctionX), source: `verified-sensor-${index + 1}`, trust: 'verified' as const };
  const experimentOptions = [0.0625, 0.125, 0.375, 0.625, 0.875, 0.9375].map((x) => ({ id: `${family}-${index + 1}-probe-${x}`, x, cost: 1 }));
  const experimentOutcomes = experimentOptions.map((option) => ({ x: option.x, y: clean(option.x), evidenceId: `${family}-${index + 1}-experiment-${option.x}` }));
  const targetX = 0.75;
  const repeatedEvidence = family === 'repeated-exposure' ? { ...correctionEvidence } : undefined;
  return { id: `${family}-${index + 1}`, family, truth, baseEvidence, correctionEvidence, ...(repeatedEvidence ? { repeatedEvidence } : {}), experimentOptions, experimentOutcomes, targetX, targetY: truthValue(truth, targetX) };
}
export function makeCorrectionScenario(seed: number, index: number, family: CorrectionFamily): CorrectionScenario {
  const mode: CorrectionTruth = family === 'positive' ? index % 2 ? 'wave-negative' : 'wave-positive'
    : family === 'stable' || family === 'unsupported-assumption' || family === 'repeated-exposure' ? 'linear' : 'unmodeled-harmonic';
  return create(seed, index, family, mode);
}
export function makeSealedCorrectionCases(seed: number) {
  return {
    positives: Array.from({ length: 24 }, (_, index) => makeCorrectionScenario(seed, index, 'positive')),
    stable: Array.from({ length: 12 }, (_, index) => makeCorrectionScenario(seed, index + 100, 'stable')),
    unsupportedModel: Array.from({ length: 12 }, (_, index) => makeCorrectionScenario(seed, index + 200, 'unsupported-model')),
    unsupportedAssumption: Array.from({ length: 12 }, (_, index) => makeCorrectionScenario(seed, index + 300, 'unsupported-assumption')),
    repeatedExposure: Array.from({ length: 12 }, (_, index) => makeCorrectionScenario(seed, index + 400, 'repeated-exposure')),
  };
}
