/**
 * Bounded randomized-effect estimation and assumption-conditioned counterfactual prediction.
 * Population effects and individual counterfactuals are different quantities: randomized data
 * can identify an average response without identifying any one person's alternate outcome.
 */
export interface TreatmentObservation { treatment: number; outcome: number }
export type AssignmentEvidence =
  | { status: 'verified-randomized-design'; designId: string }
  | { status: 'observational' | 'unknown'; reason: string };
export type EffectStatus = 'identified-linear-effect' | 'randomized-response-linear-misspecified' | 'not-identified';
export interface LinearEffectEstimate {
  status: EffectStatus;
  identified: boolean;
  reason: 'randomized-effect-estimate' | 'no-randomized-design-certificate' | 'insufficient-data' | 'insufficient-variation';
  slope: number | null;
  intercept: number | null;
  standardError: number | null;
  n: number;
  modelAdequate: boolean | null;
  lackOfFitZ: number | null;
  estimand: 'population-average-linear-effect' | 'best-linear-projection-only' | 'unidentified';
}

function notIdentified(reason: LinearEffectEstimate['reason'], n = 0): LinearEffectEstimate {
  return { status: 'not-identified', identified: false, reason, slope: null, intercept: null, standardError: null, n, modelAdequate: null, lackOfFitZ: null, estimand: 'unidentified' };
}

/**
 * Estimates the population linear dose effect only under an explicitly supplied randomized
 * design certificate. A caller-provided certificate is an assumption, not something inferred
 * from the response data. Residualized treatment-group means screen a three-or-more-level dose
 * design for gross nonlinearity; binary treatment is saturated by an intercept+slope.
 */
export function estimateRandomizedEffect(
  rows: TreatmentObservation[], design: AssignmentEvidence, minimumN = 20, lackOfFitZThreshold = 3,
): LinearEffectEstimate {
  if (design.status !== 'verified-randomized-design' || !design.designId.trim()) return notIdentified('no-randomized-design-certificate');
  const randomized = rows.filter((row) => Number.isFinite(row.treatment) && Number.isFinite(row.outcome));
  if (randomized.length < minimumN) return notIdentified('insufficient-data', randomized.length);
  const xBar = randomized.reduce((sum, row) => sum + row.treatment, 0) / randomized.length;
  const yBar = randomized.reduce((sum, row) => sum + row.outcome, 0) / randomized.length;
  const sxx = randomized.reduce((sum, row) => sum + (row.treatment - xBar) ** 2, 0);
  if (sxx < 1e-12) return notIdentified('insufficient-variation', randomized.length);
  const sxy = randomized.reduce((sum, row) => sum + (row.treatment - xBar) * (row.outcome - yBar), 0);
  const slope = sxy / sxx;
  const intercept = yBar - slope * xBar;
  const residuals = randomized.map((row) => row.outcome - intercept - slope * row.treatment);
  const residualSumSquares = residuals.reduce((sum, residual) => sum + residual ** 2, 0);
  const residualVariance = residualSumSquares / Math.max(1, randomized.length - 2);
  const standardError = Math.sqrt(residualVariance / sxx);
  const doseGroups = new Map<number, number[]>();
  randomized.forEach((row, index) => doseGroups.set(row.treatment, [...(doseGroups.get(row.treatment) ?? []), residuals[index]!]));
  let lackOfFitZ: number | null = null;
  let modelAdequate = true;
  if (doseGroups.size >= 3) {
    lackOfFitZ = 0;
    for (const group of doseGroups.values()) {
      const meanResidual = group.reduce((sum, value) => sum + value, 0) / group.length;
      const z = Math.abs(meanResidual) / Math.sqrt(Math.max(residualVariance, 1e-12) / group.length);
      lackOfFitZ = Math.max(lackOfFitZ, z);
    }
    modelAdequate = lackOfFitZ <= lackOfFitZThreshold;
  }
  return {
    status: modelAdequate ? 'identified-linear-effect' : 'randomized-response-linear-misspecified',
    identified: true,
    reason: 'randomized-effect-estimate',
    slope, intercept, standardError, n: randomized.length, modelAdequate, lackOfFitZ,
    estimand: modelAdequate ? 'population-average-linear-effect' : 'best-linear-projection-only',
  };
}

export interface CounterfactualAssumptions {
  consistency: boolean;
  noInterference: boolean;
  additiveConstantEffect: boolean;
  unitResidualInvariantAcrossTreatments: boolean;
  structuralRegimeMatched: boolean;
}
export interface IndividualCounterfactualPrediction {
  status: 'not-identified' | 'assumption-conditioned';
  point: number | null;
  interval95: [number, number] | null;
  uncertaintyScope: string;
  reason: string;
}

/**
 * This is explicitly not an RCT-identified individual outcome. It is a plug-in abduct-act-
 * predict value conditional on cross-world SCM assumptions. Its interval covers slope sampling
 * error only; it excludes individual-noise coupling and structural-model uncertainty.
 */
export function predictCounterfactual(input: {
  estimate: LinearEffectEstimate; factualTreatment: number; factualOutcome: number; alternativeTreatment: number;
  assumptions?: CounterfactualAssumptions;
}): IndividualCounterfactualPrediction {
  const assumptions = input.assumptions;
  const assumptionsHold = assumptions !== undefined
    && assumptions.consistency === true
    && assumptions.noInterference === true
    && assumptions.additiveConstantEffect === true
    && assumptions.unitResidualInvariantAcrossTreatments === true
    && assumptions.structuralRegimeMatched === true;
  if (!input.estimate.identified || !input.estimate.modelAdequate || input.estimate.slope === null
      || input.estimate.standardError === null || !assumptionsHold
      || !Number.isFinite(input.factualTreatment) || !Number.isFinite(input.factualOutcome) || !Number.isFinite(input.alternativeTreatment)) {
    return {
      status: 'not-identified', point: null, interval95: null,
      uncertaintyScope: 'No individual counterfactual is identified from randomized observations alone.',
      reason: !assumptionsHold ? 'cross-world SCM assumptions were not explicitly declared'
        : input.estimate.status === 'randomized-response-linear-misspecified' ? 'linear response model failed its adequacy screen'
          : 'population effect is not identified',
    };
  }
  const delta = input.alternativeTreatment - input.factualTreatment;
  const point = input.factualOutcome + input.estimate.slope * delta;
  const margin = 1.96 * input.estimate.standardError * Math.abs(delta);
  return {
    status: 'assumption-conditioned', point, interval95: [point - margin, point + margin],
    uncertaintyScope: '95% parameter-sampling interval only; excludes cross-world residual and SCM uncertainty.',
    reason: 'prediction follows only under the explicitly declared additive, no-interference, unit-residual-invariance, consistency, and regime-matching assumptions',
  };
}

/** If observationally compatible SCMs disagree, preserve the identified set and abstain. */
export function compareCompatibleCounterfactuals(predictions: number[], tolerance = 1e-9): {
  status: 'identified' | 'non-identifiable'; value: number | null; range: [number, number] | null;
} {
  if (!predictions.length || predictions.some((value) => !Number.isFinite(value))) return { status: 'non-identifiable', value: null, range: null };
  const low = Math.min(...predictions);
  const high = Math.max(...predictions);
  return high - low <= tolerance
    ? { status: 'identified', value: predictions.reduce((sum, value) => sum + value, 0) / predictions.length, range: [low, high] }
    : { status: 'non-identifiable', value: null, range: [low, high] };
}

export interface MechanismShift {
  status: 'not-identified' | 'shift' | 'stable' | 'inconclusive';
  detected: boolean;
  previous: LinearEffectEstimate;
  current: LinearEffectEstimate;
  difference: number | null;
  lower95: number | null;
  upper95: number | null;
}

/** Evidence-gated regime comparison; overlapping uncertainty cannot be called stable or shifted. */
export function detectLinearMechanismShift(
  previousRows: TreatmentObservation[], currentAuditRows: TreatmentObservation[], design: AssignmentEvidence,
  threshold = 0.5, minimumN = 20,
): MechanismShift {
  const previous = estimateRandomizedEffect(previousRows, design, minimumN);
  const current = estimateRandomizedEffect(currentAuditRows, design, minimumN);
  if (!previous.identified || !current.identified || !previous.modelAdequate || !current.modelAdequate
      || previous.slope === null || current.slope === null || previous.standardError === null || current.standardError === null) {
    return { status: 'not-identified', detected: false, previous, current, difference: null, lower95: null, upper95: null };
  }
  const signedDifference = current.slope - previous.slope;
  const difference = Math.abs(signedDifference);
  const margin = 1.96 * Math.hypot(previous.standardError, current.standardError);
  const lower95 = Math.max(0, difference - margin);
  const upper95 = difference + margin;
  const status = lower95 > threshold ? 'shift' : upper95 < threshold ? 'stable' : 'inconclusive';
  return { status, detected: status === 'shift', previous, current, difference, lower95, upper95 };
}
