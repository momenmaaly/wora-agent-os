/**
 * A narrow abduct-act-predict capability for additive linear structural equations.
 * Identification is deliberately separated from prediction: observational records alone
 * do not license a causal slope, and a stale structural equation is not reused after drift.
 */
export interface TreatmentObservation {
  treatment: number;
  outcome: number;
  randomized: boolean;
}
export interface LinearEffectEstimate {
  identified: boolean;
  reason: 'randomized-effect-estimate' | 'no-randomized-evidence' | 'insufficient-variation';
  slope: number | null;
  intercept: number | null;
  standardError: number | null;
  n: number;
}

export function estimateRandomizedEffect(rows: TreatmentObservation[], minimumN = 20): LinearEffectEstimate {
  const randomized = rows.filter((row) => row.randomized && Number.isFinite(row.treatment) && Number.isFinite(row.outcome));
  if (!randomized.length) return { identified: false, reason: 'no-randomized-evidence', slope: null, intercept: null, standardError: null, n: 0 };
  if (randomized.length < minimumN) return { identified: false, reason: 'insufficient-variation', slope: null, intercept: null, standardError: null, n: randomized.length };
  const xBar = randomized.reduce((sum, row) => sum + row.treatment, 0) / randomized.length;
  const yBar = randomized.reduce((sum, row) => sum + row.outcome, 0) / randomized.length;
  const sxx = randomized.reduce((sum, row) => sum + (row.treatment - xBar) ** 2, 0);
  if (sxx < 1e-12) return { identified: false, reason: 'insufficient-variation', slope: null, intercept: null, standardError: null, n: randomized.length };
  const sxy = randomized.reduce((sum, row) => sum + (row.treatment - xBar) * (row.outcome - yBar), 0);
  const slope = sxy / sxx;
  const intercept = yBar - slope * xBar;
  const residualSumSquares = randomized.reduce((sum, row) => sum + (row.outcome - intercept - slope * row.treatment) ** 2, 0);
  const residualVariance = residualSumSquares / Math.max(1, randomized.length - 2);
  const standardError = Math.sqrt(residualVariance / sxx);
  return { identified: true, reason: 'randomized-effect-estimate', slope, intercept, standardError, n: randomized.length };
}

/** Abduction retains the factual individual's additive residual while replacing treatment. */
export function predictCounterfactual(input: {
  estimate: LinearEffectEstimate; factualTreatment: number; factualOutcome: number; alternativeTreatment: number;
}): number | null {
  if (!input.estimate.identified || input.estimate.slope === null || !Number.isFinite(input.factualTreatment)
      || !Number.isFinite(input.factualOutcome) || !Number.isFinite(input.alternativeTreatment)) return null;
  return input.factualOutcome + input.estimate.slope * (input.alternativeTreatment - input.factualTreatment);
}

export interface MechanismShift {
  detected: boolean;
  previous: LinearEffectEstimate;
  current: LinearEffectEstimate;
  difference: number | null;
  reason: 'not-identifiable' | 'mechanism-stable' | 'mechanism-shift';
}

/** Compare two independently randomized regimes before reusing an abducted mechanism. */
export function detectLinearMechanismShift(
  previousRows: TreatmentObservation[], currentAuditRows: TreatmentObservation[], threshold = 0.5, minimumN = 20,
): MechanismShift {
  const previous = estimateRandomizedEffect(previousRows, minimumN);
  const current = estimateRandomizedEffect(currentAuditRows, minimumN);
  if (!previous.identified || !current.identified || previous.slope === null || current.slope === null) {
    return { detected: false, previous, current, difference: null, reason: 'not-identifiable' };
  }
  const difference = Math.abs(previous.slope - current.slope);
  const detected = difference > threshold;
  return { detected, previous, current, difference, reason: detected ? 'mechanism-shift' : 'mechanism-stable' };
}
