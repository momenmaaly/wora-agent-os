/**
 * Bounded evidence-derived shared-mechanism discovery across environments.
 * The grammar is explicit and finite: a selected form is not open-ended discovery.
 * Environment-specific intercept/slope/amplitude are calibrated separately.
 */
export interface MechanismSample { x: number; y: number }
export interface MechanismEnvironment {
  id: string;
  training: MechanismSample[];
  validation: MechanismSample[];
}
export type MechanismId = 'square' | 'cube' | 'sine' | 'absolute' | 'sine-of-square' | 'cosine-of-square' | 'sine-of-absolute' | 'cosine-of-absolute';
export interface MechanismCandidate { id: MechanismId; description: string; composed: boolean; apply(x: number): number }
export const MECHANISM_GRAMMAR: readonly MechanismCandidate[] = [
  { id: 'square', description: 'x squared', composed: false, apply: (x) => x * x },
  { id: 'cube', description: 'x cubed', composed: false, apply: (x) => x * x * x },
  { id: 'sine', description: 'sine of x', composed: false, apply: Math.sin },
  { id: 'absolute', description: 'absolute value of x', composed: false, apply: Math.abs },
  { id: 'sine-of-square', description: 'sine composed with square: sin(x squared)', composed: true, apply: (x) => Math.sin(x * x) },
  { id: 'cosine-of-square', description: 'cosine composed with square: cos(x squared)', composed: true, apply: (x) => Math.cos(x * x) },
  { id: 'sine-of-absolute', description: 'sine composed with absolute value: sin(abs(x))', composed: true, apply: (x) => Math.sin(Math.abs(x)) },
  { id: 'cosine-of-absolute', description: 'cosine composed with absolute value: cos(abs(x))', composed: true, apply: (x) => Math.cos(Math.abs(x)) },
];

export interface MechanismFit { intercept: number; linearEffect: number; mechanismEffect: number }
export interface MechanismScore { id: MechanismId | 'linear-only'; normalizedRmse: number; environments: number; perEnvironment: number[] }
export interface SharedMechanismDiscovery {
  status: 'discovered-bounded' | 'abstain';
  mechanism: MechanismId | null;
  description: string | null;
  composed: boolean;
  support: number;
  validationNormalizedRmse: number | null;
  linearBaselineNormalizedRmse: number | null;
  marginToNext: number | null;
  reason: string;
  scores: MechanismScore[];
}

function solveNormalEquations(matrix: number[][], vector: number[]): number[] | null {
  const size = matrix.length;
  const a = matrix.map((row, index) => [...row, vector[index]!]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
    if (Math.abs(a[pivot]![column]!) < 1e-10) return null;
    [a[column], a[pivot]] = [a[pivot]!, a[column]!];
    const divisor = a[column]![column]!;
    for (let j = column; j <= size; j += 1) a[column]![j] = a[column]![j]! / divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = a[row]![column]!;
      for (let j = column; j <= size; j += 1) a[row]![j] = a[row]![j]! - factor * a[column]![j]!;
    }
  }
  return a.map((row) => row[size]!);
}

export function fitEnvironmentMechanism(rows: MechanismSample[], feature?: MechanismCandidate): MechanismFit | null {
  const clean = rows.filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y));
  if (clean.length < 8) return null;
  const basis = (x: number) => feature?.apply(x) ?? 0;
  const design = clean.map((row) => feature ? [1, row.x, basis(row.x)] : [1, row.x]);
  const columns = design[0]!.length;
  const xtx = Array.from({ length: columns }, (_, i) => Array.from({ length: columns }, (_, j) => design.reduce((sum, r) => sum + r[i]! * r[j]!, 0)));
  const xty = Array.from({ length: columns }, (_, i) => design.reduce((sum, r, index) => sum + r[i]! * clean[index]!.y, 0));
  const beta = solveNormalEquations(xtx, xty);
  return beta ? { intercept: beta[0]!, linearEffect: beta[1]!, mechanismEffect: feature ? beta[2]! : 0 } : null;
}

export function predictWithMechanism(x: number, fit: MechanismFit, feature?: MechanismCandidate): number {
  return fit.intercept + fit.linearEffect * x + fit.mechanismEffect * (feature?.apply(x) ?? 0);
}

function normalizedRmse(rows: MechanismSample[], fit: MechanismFit | null, feature?: MechanismCandidate): number {
  if (!fit || rows.length === 0) return Number.POSITIVE_INFINITY;
  const mean = rows.reduce((sum, row) => sum + row.y, 0) / rows.length;
  const variance = rows.reduce((sum, row) => sum + (row.y - mean) ** 2, 0) / rows.length;
  if (variance < 1e-12) return Number.POSITIVE_INFINITY;
  const mse = rows.reduce((sum, row) => sum + (row.y - predictWithMechanism(row.x, fit, feature)) ** 2, 0) / rows.length;
  return Math.sqrt(mse / variance);
}

export function discoverSharedMechanism(
  environments: MechanismEnvironment[], grammar: readonly MechanismCandidate[] = MECHANISM_GRAMMAR,
): SharedMechanismDiscovery {
  const empty = (reason: string): SharedMechanismDiscovery => ({ status: 'abstain', mechanism: null, description: null, composed: false, support: 0, validationNormalizedRmse: null, linearBaselineNormalizedRmse: null, marginToNext: null, reason, scores: [] });
  if (environments.length < 3 || new Set(environments.map((environment) => environment.id)).size !== environments.length) return empty('at least three uniquely identified environments are required');
  if (environments.some((environment) => environment.training.length < 12 || environment.validation.length < 8)) return empty('each source environment requires at least twelve training and eight validation observations');
  const score = (feature?: MechanismCandidate): MechanismScore => {
    const perEnvironment = environments.map((environment) => normalizedRmse(environment.validation, fitEnvironmentMechanism(environment.training, feature), feature));
    return { id: feature?.id ?? 'linear-only', normalizedRmse: perEnvironment.reduce((sum, value) => sum + value, 0) / perEnvironment.length, environments: environments.length, perEnvironment };
  };
  const baseline = score();
  const scores = grammar.map((candidate) => score(candidate)).sort((left, right) => left.normalizedRmse - right.normalizedRmse);
  const best = scores[0];
  const next = scores[1];
  if (!best || !next || !Number.isFinite(baseline.normalizedRmse)) return empty('candidate library could not be evaluated');
  const marginToNext = next.normalizedRmse - best.normalizedRmse;
  const supported = best.perEnvironment.filter((error, index) => error < baseline.perEnvironment[index]! * 0.8 && error <= 0.08).length;
  const requiredSupport = Math.ceil(environments.length * 0.75);
  if (!(best.normalizedRmse < baseline.normalizedRmse * 0.8) || supported < requiredSupport || marginToNext < 0.03) {
    return { ...empty('shared mechanism is unsupported, insufficiently discriminating, or fails to improve over environment-specific linear effects'), support: supported, validationNormalizedRmse: best.normalizedRmse, linearBaselineNormalizedRmse: baseline.normalizedRmse, marginToNext, scores: [baseline, ...scores] };
  }
  const candidate = grammar.find((item) => item.id === best.id)!;
  return {
    status: 'discovered-bounded', mechanism: candidate.id, description: candidate.description, composed: candidate.composed,
    support: supported, validationNormalizedRmse: best.normalizedRmse, linearBaselineNormalizedRmse: baseline.normalizedRmse,
    marginToNext, reason: 'finite-grammar mechanism selected from source-environment training evidence and independently supported on held-out source observations',
    scores: [baseline, ...scores],
  };
}

export interface EnvironmentApplicability {
  status: 'applicable' | 'drift-or-mismatch' | 'not-identified';
  fit: MechanismFit | null;
  normalizedAuditRmse: number | null;
  reason: string;
}
export function auditEnvironmentApplicability(input: {
  mechanism: MechanismCandidate; calibration: MechanismSample[]; audit: MechanismSample[]; maximumNormalizedRmse?: number;
}): EnvironmentApplicability {
  if (input.calibration.length < 12 || input.audit.length < 8) return { status: 'not-identified', fit: null, normalizedAuditRmse: null, reason: 'insufficient calibration or audit observations' };
  const fit = fitEnvironmentMechanism(input.calibration, input.mechanism);
  if (!fit) return { status: 'not-identified', fit: null, normalizedAuditRmse: null, reason: 'environment parameters are rank-deficient' };
  const error = normalizedRmse(input.audit, fit, input.mechanism);
  const limit = input.maximumNormalizedRmse ?? 0.08;
  return error <= limit
    ? { status: 'applicable', fit, normalizedAuditRmse: error, reason: 'held-out audit supports this mechanism and environment calibration' }
    : { status: 'drift-or-mismatch', fit: null, normalizedAuditRmse: error, reason: 'held-out audit contradicts the calibrated mechanism; transfer is blocked' };
}
