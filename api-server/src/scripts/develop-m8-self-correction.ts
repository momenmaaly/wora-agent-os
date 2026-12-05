import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessAndCorrect, type CorrectionHypothesis } from '../os/self-correction.js';

function hypotheses(intercept: number, slope: number, basis: (x: number) => number): CorrectionHypothesis[] {
  return [
    { id: 'linear', prior: 0.8, requiresAssumptions: ['stable-scale'], predict: (x) => intercept + slope * x },
    { id: 'positive-deviation', prior: 0.1, requiresAssumptions: ['stable-scale'], predict: (x) => intercept + slope * x + 0.8 * basis(x) },
    { id: 'negative-deviation', prior: 0.1, requiresAssumptions: ['stable-scale'], predict: (x) => intercept + slope * x - 0.8 * basis(x) },
  ];
}
function run(family: 'polynomial-development' | 'sine-validation', seed: number) {
  let state = seed >>> 0;
  const next = () => { state = (state + 0x6D2B79F5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const basis = family === 'polynomial-development' ? (x: number) => x * (1 - x) : (x: number) => Math.sin(Math.PI * x);
  const rows = Array.from({ length: 12 }, (_, index) => {
    const intercept = 0.5 + next() * 2, slope = 0.8 + next() * 2.2, sign = index % 2 ? -1 : 1;
    const noise = () => (next() - 0.5) * 0.004;
    const f = (x: number) => intercept + slope * x + sign * 0.8 * basis(x);
    const evidence = [0, 1, 0.5].map((x, i) => ({ id: `${family}-${index}-e${i}`, x, y: f(x) + noise(), source: 'dev-sensor', trust: 'verified' as const }));
    const interceptFit = evidence[0]!.y, slopeFit = evidence[1]!.y - evidence[0]!.y;
    const result = assessAndCorrect({
      hypotheses: hypotheses(interceptFit, slopeFit, basis), activeHypothesisId: 'linear',
      assumptions: [{ id: 'stable-scale', statement: 'Measurement scale is stable.', supportedByEvidenceIds: [evidence[0]!.id] }], evidence,
      experimentOptions: [0.25, 0.75].map((x) => ({ id: `probe-${x}`, x, cost: 1 })), targetX: 0.75,
    });
    return { id: `${family}-${index + 1}`, trueMode: sign > 0 ? 'positive-deviation' : 'negative-deviation', corrected: result.updatedHypothesisId, status: result.status, targetPrediction: result.targetPrediction, baselinePrediction: interceptFit + slopeFit * 0.75, target: f(0.75), experiment: result.selectedExperiment?.x ?? null, posterior: result.posterior };
  });
  return { family, seed, tasks: rows.length, correctUpdates: rows.filter((row) => row.corrected === row.trueMode).length, mae: rows.reduce((sum, row) => sum + Math.abs((row.targetPrediction ?? row.target) - row.target), 0) / rows.length, linearPersistenceMae: rows.reduce((sum, row) => sum + Math.abs(row.baselinePrediction - row.target), 0) / rows.length, experimentSelectionRate: rows.reduce((sum, row) => sum + (row.experiment === null ? 0 : 1), 0) / rows.length, cases: rows };
}
const development = run('polynomial-development', 94007);
const validation = run('sine-validation', 94009);
const body = {
  protocolId: 'wora-mission8-evidence-correction-v1',
  phase: 'development-and-distinct-family-validation-only',
  claimBoundary: 'Case-local Bayesian model revision over a declared finite hypothesis set. Not open-ended hypothesis invention or calibrated real-world probability.',
  developmentFamily: 'polynomial endpoint-preserving deviations; basis x(1-x)',
  validationFamily: 'distinct sinusoidal endpoint-preserving deviations; basis sin(pi*x)',
  sealedFamily: 'unseen-frequency sinusoidal response sin(2*pi*x), with development-only local posterior updates',
  baselines: ['retain active linear hypothesis without correction', 'uniform/random choice among unobserved candidate experiments'],
  development, validation,
  artifactSha256: createHash('sha256').update(JSON.stringify({ development, validation })).digest('hex'),
};
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/research/mission8/self-correction-development.json');
writeFileSync(output, `${JSON.stringify(body, null, 2)}\n`);
console.log(JSON.stringify({ development: { correctUpdates: development.correctUpdates, mae: development.mae }, validation: { correctUpdates: validation.correctUpdates, mae: validation.mae } }));
