import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateRandomizedEffect, predictCounterfactual, type AssignmentEvidence, type TreatmentObservation } from '../os/counterfactual-reasoning.js';

const design: AssignmentEvidence = { status: 'verified-randomized-design', designId: 'mission8-development-randomized-design-v1' };
const declaredAssumptions = { consistency: true, noInterference: true, additiveConstantEffect: true, unitResidualInvariantAcrossTreatments: true, structuralRegimeMatched: true };

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (state + 0x6D2B79F5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function normal(next: () => number): number { const u = Math.max(next(), 1e-12); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next()); }
function runSeed(seed: number, split: 'development' | 'validation') {
  const next = rng(seed);
  const rows = Array.from({ length: 24 }, (_, task) => {
    const beta = 0.8 + next() * 1.5;
    const randomized: TreatmentObservation[] = Array.from({ length: 160 }, (_, i) => {
      const treatment = i % 2 ? 1 : -1;
      return { treatment, outcome: 2 + beta * treatment + normal(next) };
    });
    const estimate = estimateRandomizedEffect(randomized, design);
    const factual = Array.from({ length: 32 }, (_, i) => {
      const treatment = i % 2 ? 1 : -1;
      const alternative = -treatment;
      const latent = normal(next);
      const noise = normal(next) * 0.2;
      const outcome = 2 + beta * treatment + latent + noise;
      const target = 2 + beta * alternative + latent + noise;
      const prediction = predictCounterfactual({ estimate, factualTreatment: treatment, factualOutcome: outcome, alternativeTreatment: alternative, assumptions: declaredAssumptions });
      return { treatment, alternative, outcome, target, prediction: prediction.point, predictionStatus: prediction.status, interval95: prediction.interval95, persistence: outcome };
    });
    return {
      id: `${split}-${task + 1}`, beta, estimate: estimate.slope,
      counterfactualMae: factual.reduce((sum, row) => sum + Math.abs((row.prediction ?? Number.NaN) - row.target), 0) / factual.length,
      persistenceMae: factual.reduce((sum, row) => sum + Math.abs(row.persistence - row.target), 0) / factual.length,
      cases: factual,
    };
  });
  return rows;
}
const dev = runSeed(53011, 'development');
const validation = runSeed(53017, 'validation');
const summarize = (rows: ReturnType<typeof runSeed>) => ({
  tasks: rows.length,
  candidateMae: rows.reduce((sum, row) => sum + row.counterfactualMae, 0) / rows.length,
  persistenceMae: rows.reduce((sum, row) => sum + row.persistenceMae, 0) / rows.length,
  tasksBetterThanPersistence: rows.filter((row) => row.counterfactualMae < row.persistenceMae).length,
});
const body = {
  protocolId: 'wora-mission8-counterfactual-audit-v1',
  phase: 'development-and-same-family-validation-only',
  developmentSeed: 53011,
  validationSeed: 53017,
  family: 'binary randomized linear-additive effect; unseen residual held fixed for individual counterfactual target',
  development: dev,
  validation,
  summary: { development: summarize(dev), validation: summarize(validation) },
};
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/research/mission8/counterfactual-development.json');
writeFileSync(output, `${JSON.stringify(body, null, 2)}\n`);
console.log(JSON.stringify(body.summary));
