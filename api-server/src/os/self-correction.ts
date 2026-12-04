/**
 * Evidence-driven self-correction with explicit uncertainty and experiment discrimination.
 * This updates a case-local posterior only; it never treats a user confirmation or a single
 * correction as ground truth and does not adapt shared priors from sealed evaluations.
 */
export interface CorrectionHypothesis {
  id: string;
  prior: number;
  requiresAssumptions: string[];
  predict(x: number): number;
}
export interface CorrectionAssumption { id: string; statement: string; supportedByEvidenceIds: string[] }
export interface CorrectionEvidence {
  id: string;
  x: number;
  y: number;
  source: string;
  trust: 'verified' | 'unverified';
}
export interface CorrectionCandidateExperiment { id: string; x: number; cost: number }
export interface PosteriorHypothesis { id: string; probability: number; predictionAtTarget: number | null }
export interface CorrectionAssessment {
  status: 'corrected' | 'consistent' | 'ambiguous' | 'unsupported-assumptions' | 'no-supported-hypothesis' | 'invalid-evidence';
  activeHypothesisId: string | null;
  updatedHypothesisId: string | null;
  targetPrediction: number | null;
  targetInterval95: [number, number] | null;
  posterior: PosteriorHypothesis[];
  contradictions: Array<{ hypothesisId: string; evidenceId: string; residual: number; zScore: number }>;
  unsupportedAssumptionIds: string[];
  rejectedHypothesisIds: string[];
  selectedExperiment: { id: string; x: number; expectedDisagreement: number; score: number } | null;
  correction: { fromHypothesisId: string; toHypothesisId: string; evidenceIds: string[]; confirmationRequired: false } | null;
  evidenceCount: number;
  duplicateEvidenceIgnored: number;
  reason: string;
}

function normalise(weights: number[]): number[] {
  const total = weights.reduce((sum, value) => sum + value, 0);
  return total > 0 && Number.isFinite(total) ? weights.map((value) => value / total) : weights.map(() => 0);
}
function entropy(probabilities: number[]): number {
  return -probabilities.reduce((sum, probability) => probability > 0 ? sum + probability * Math.log(probability) : sum, 0);
}
function distinctEvidence(evidence: CorrectionEvidence[]): { rows: CorrectionEvidence[]; duplicates: number; invalid: boolean } {
  const byId = new Map<string, CorrectionEvidence>();
  let duplicates = 0;
  for (const row of evidence) {
    if (!row.id.trim() || !Number.isFinite(row.x) || !Number.isFinite(row.y) || !row.source.trim()) return { rows: [], duplicates, invalid: true };
    const prior = byId.get(row.id);
    if (prior) {
      if (prior.x !== row.x || prior.y !== row.y || prior.source !== row.source || prior.trust !== row.trust) return { rows: [], duplicates, invalid: true };
      duplicates += 1;
    } else byId.set(row.id, row);
  }
  return { rows: [...byId.values()], duplicates, invalid: false };
}

export function assessAndCorrect(input: {
  hypotheses: CorrectionHypothesis[];
  activeHypothesisId: string;
  assumptions: CorrectionAssumption[];
  evidence: CorrectionEvidence[];
  experimentOptions: CorrectionCandidateExperiment[];
  targetX: number;
  measurementSigma?: number;
  contradictionZ?: number;
  minimumPosterior?: number;
  minimumEvidenceLikelihood?: number;
  minimumExperimentScore?: number;
}): CorrectionAssessment {
  const empty = (status: CorrectionAssessment['status'], reason: string, extra: Partial<CorrectionAssessment> = {}): CorrectionAssessment => ({
    status, activeHypothesisId: input.activeHypothesisId || null, updatedHypothesisId: null, targetPrediction: null, targetInterval95: null,
    posterior: [], contradictions: [], unsupportedAssumptionIds: [], rejectedHypothesisIds: [], selectedExperiment: null,
    correction: null, evidenceCount: 0, duplicateEvidenceIgnored: 0, reason, ...extra,
  });
  if (!Number.isFinite(input.targetX) || !input.hypotheses.length || new Set(input.hypotheses.map((row) => row.id)).size !== input.hypotheses.length
      || input.hypotheses.some((row) => !row.id.trim() || !Number.isFinite(row.prior) || row.prior < 0 || !Number.isFinite(row.predict(0)))) {
    return empty('invalid-evidence', 'hypothesis set, priors, or target are invalid');
  }
  const unique = distinctEvidence(input.evidence);
  if (unique.invalid) return empty('invalid-evidence', 'evidence is malformed or an evidence ID was reused with conflicting content');
  const evidenceIds = new Set(unique.rows.map((row) => row.id));
  const assumptionsById = new Map(input.assumptions.map((assumption) => [assumption.id, assumption]));
  const supportedAssumptionIds = new Set(input.assumptions
    .filter((assumption) => assumption.supportedByEvidenceIds.length > 0
      && assumption.supportedByEvidenceIds.every((id) => evidenceIds.has(id) && unique.rows.find((row) => row.id === id)?.trust === 'verified'))
    .map((assumption) => assumption.id));
  const unsupportedAssumptionIds = [...new Set(input.hypotheses.flatMap((hypothesis) => hypothesis.requiresAssumptions)
    .filter((id) => !assumptionsById.has(id) || !supportedAssumptionIds.has(id)))].sort();
  const rejectedHypothesisIds = input.hypotheses.filter((hypothesis) => hypothesis.requiresAssumptions.some((id) => !supportedAssumptionIds.has(id))).map((hypothesis) => hypothesis.id);
  const supported = input.hypotheses.filter((hypothesis) => !rejectedHypothesisIds.includes(hypothesis.id) && hypothesis.prior > 0);
  if (!supported.length) return empty('unsupported-assumptions', 'no hypothesis has its required assumptions supported by cited verified evidence', {
    unsupportedAssumptionIds, rejectedHypothesisIds, evidenceCount: unique.rows.length, duplicateEvidenceIgnored: unique.duplicates,
  });
  const sigma = input.measurementSigma ?? 0.05;
  if (!(sigma > 0) || !Number.isFinite(sigma)) return empty('invalid-evidence', 'measurement noise scale must be positive');
  const priorWeights = normalise(supported.map((hypothesis) => hypothesis.prior));
  const logWeights = supported.map((hypothesis, index) => {
    const logPrior = Math.log(Math.max(priorWeights[index]!, 1e-300));
    const logLikelihood = unique.rows.reduce((sum, row) => {
      const effectiveSigma = sigma * (row.trust === 'verified' ? 1 : 2);
      const z = (row.y - hypothesis.predict(row.x)) / effectiveSigma;
      return sum - 0.5 * z * z;
    }, 0);
    return logPrior + logLikelihood;
  });
  const maximumLogWeight = Math.max(...logWeights);
  const posteriorWeights = normalise(logWeights.map((weight) => Math.exp(weight - maximumLogWeight)));
  const likelihoods = supported.map((hypothesis) => unique.rows.reduce((sum, row) => {
    const effectiveSigma = sigma * (row.trust === 'verified' ? 1 : 2);
    const z = (row.y - hypothesis.predict(row.x)) / effectiveSigma;
    return sum + 0.5 * z * z;
  }, 0));
  const evidenceLikelihood = Math.min(...likelihoods);
  const active = input.hypotheses.find((hypothesis) => hypothesis.id === input.activeHypothesisId);
  const contradictions = active ? unique.rows.flatMap((row) => {
    const residual = row.y - active.predict(row.x);
    const zScore = Math.abs(residual) / (sigma * (row.trust === 'verified' ? 1 : 2));
    return zScore >= (input.contradictionZ ?? 2) ? [{ hypothesisId: active.id, evidenceId: row.id, residual, zScore }] : [];
  }) : [];
  const ranked = supported.map((hypothesis, index) => ({ hypothesis, probability: posteriorWeights[index]! }))
    .sort((left, right) => right.probability - left.probability);
  const best = ranked[0]!;
  const minPosterior = input.minimumPosterior ?? 0.9;
  const minEvidenceLikelihood = input.minimumEvidenceLikelihood ?? 2;
  const acceptedBest = best.probability >= minPosterior && evidenceLikelihood <= minEvidenceLikelihood;
  const updatedHypothesisId = acceptedBest ? best.hypothesis.id : null;
  const changed = Boolean(updatedHypothesisId && updatedHypothesisId !== input.activeHypothesisId
    && (contradictions.length > 0 || unsupportedAssumptionIds.some((id) => active?.requiresAssumptions.includes(id))));
  const targetPrediction = acceptedBest ? best.hypothesis.predict(input.targetX) : null;
  const targetVariance = acceptedBest ? ranked.reduce((sum, row) => sum + row.probability * (row.hypothesis.predict(input.targetX) - targetPrediction!) ** 2, 0) : null;
  const targetMargin = targetVariance === null ? null : 1.96 * Math.sqrt(targetVariance + sigma ** 2);
  const observedX = new Set(unique.rows.map((row) => row.x));
  const options = input.experimentOptions.filter((option) => option.id.trim() && Number.isFinite(option.x) && Number.isFinite(option.cost) && option.cost > 0 && !observedX.has(option.x));
  const currentEntropy = entropy(ranked.map((row) => row.probability));
  const experimentScores = options.map((option) => {
    const predictions = ranked.map((row) => row.hypothesis.predict(option.x));
    const mean = predictions.reduce((sum, value, index) => sum + value * ranked[index]!.probability, 0);
    const disagreement = predictions.reduce((sum, value, index) => sum + ranked[index]!.probability * (value - mean) ** 2, 0);
    const distinctOutcomes = new Set(predictions.map((value) => value.toFixed(6))).size;
    const score = distinctOutcomes > 1 ? disagreement / option.cost : 0;
    return { id: option.id, x: option.x, expectedDisagreement: disagreement, score };
  }).sort((left, right) => right.score - left.score || left.x - right.x);
  const chosenExperiment = experimentScores[0];
  const selectedExperiment = chosenExperiment && chosenExperiment.score >= (input.minimumExperimentScore ?? 1e-8) && currentEntropy > 1e-9 ? chosenExperiment : null;
  const correction = changed && updatedHypothesisId ? {
    fromHypothesisId: input.activeHypothesisId, toHypothesisId: updatedHypothesisId,
    evidenceIds: unique.rows.filter((row) => contradictions.some((item) => item.evidenceId === row.id)).map((row) => row.id),
    confirmationRequired: false as const,
  } : null;
  const status: CorrectionAssessment['status'] = evidenceLikelihood > minEvidenceLikelihood ? 'no-supported-hypothesis'
    : !acceptedBest ? 'ambiguous' : changed ? 'corrected' : 'consistent';
  const entropyNote = currentEntropy > 1e-9 ? `posterior entropy ${currentEntropy.toFixed(4)} nats remains represented` : 'posterior is concentrated by the supplied model and evidence; this is not an empirical calibration guarantee';
  return {
    status, activeHypothesisId: input.activeHypothesisId || null, updatedHypothesisId,
    targetPrediction, targetInterval95: targetMargin === null ? null : [targetPrediction! - targetMargin, targetPrediction! + targetMargin],
    posterior: ranked.map((row) => ({ id: row.hypothesis.id, probability: row.probability, predictionAtTarget: row.hypothesis.predict(input.targetX) })),
    contradictions, unsupportedAssumptionIds, rejectedHypothesisIds, selectedExperiment,
    correction, evidenceCount: unique.rows.length, duplicateEvidenceIgnored: unique.duplicates,
    reason: changed ? 'updated locally from traceable contradictory observations without asking for confirmation; prior hypothesis remains in audit history'
      : !acceptedBest ? 'evidence does not support a sufficiently decisive update; abstain and preserve competing hypotheses'
        : `the evidence is consistent with the retained hypothesis; ${entropyNote}`,
  };
}
