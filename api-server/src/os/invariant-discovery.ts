/**
 * Discover an exactly-one-dimensional linear invariant from observed state deltas.
 * The row vectors are transitions; an invariant w satisfies delta · w = 0.
 * Ambiguous systems deliberately return no candidate rather than choosing a
 * convenient null-space vector.
 */
export interface InvariantDiscovery {
  weights: number[] | null;
  rank: number;
  nullity: number;
  reason: 'unique-linear-invariant' | 'no-data' | 'invalid-dimensions' | 'non-unique' | 'no-invariant';
}

export function discoverLinearInvariant(deltas: number[][], tolerance = 1e-9): InvariantDiscovery {
  if (!deltas.length) return { weights: null, rank: 0, nullity: 0, reason: 'no-data' };
  const dimension = deltas[0]?.length ?? 0;
  if (!dimension || deltas.some((row) => row.length !== dimension || row.some((value) => !Number.isFinite(value)))) {
    return { weights: null, rank: 0, nullity: dimension || 0, reason: 'invalid-dimensions' };
  }

  const matrix = deltas.map((row) => [...row]);
  const pivots: number[] = [];
  let rank = 0;
  for (let column = 0; column < dimension && rank < matrix.length; column += 1) {
    let pivot = rank;
    for (let row = rank + 1; row < matrix.length; row += 1) {
      if (Math.abs(matrix[row]![column]!) > Math.abs(matrix[pivot]![column]!)) pivot = row;
    }
    if (Math.abs(matrix[pivot]![column]!) <= tolerance) continue;
    [matrix[rank], matrix[pivot]] = [matrix[pivot]!, matrix[rank]!];
    const divisor = matrix[rank]![column]!;
    for (let c = column; c < dimension; c += 1) matrix[rank]![c] = matrix[rank]![c]! / divisor;
    for (let row = 0; row < matrix.length; row += 1) {
      if (row === rank) continue;
      const factor = matrix[row]![column]!;
      if (Math.abs(factor) <= tolerance) continue;
      for (let c = column; c < dimension; c += 1) matrix[row]![c] = matrix[row]![c]! - factor * matrix[rank]![c]!;
    }
    pivots.push(column);
    rank += 1;
  }
  const nullity = dimension - rank;
  if (nullity === 0) return { weights: null, rank, nullity, reason: 'no-invariant' };
  if (nullity !== 1) return { weights: null, rank, nullity, reason: 'non-unique' };

  const pivotSet = new Set(pivots);
  const freeColumn = Array.from({ length: dimension }, (_, index) => index).find((index) => !pivotSet.has(index));
  if (freeColumn === undefined) return { weights: null, rank, nullity, reason: 'no-invariant' };
  const weights = Array.from({ length: dimension }, () => 0);
  weights[freeColumn] = 1;
  pivots.forEach((column, row) => { weights[column] = -matrix[row]![freeColumn]!; });
  const first = weights.find((value) => Math.abs(value) > tolerance);
  if (first === undefined) return { weights: null, rank, nullity, reason: 'no-invariant' };
  const normalized = weights.map((value) => Math.abs(value / first) <= tolerance ? 0 : value / first);
  if (!deltas.every((delta) => Math.abs(delta.reduce((total, value, index) => total + value * normalized[index]!, 0)) <= tolerance * 100)) {
    return { weights: null, rank, nullity, reason: 'no-invariant' };
  }
  return { weights: normalized, rank, nullity, reason: 'unique-linear-invariant' };
}

export function inferMissingState(input: {
  weights: number[]; before: number[]; afterVisible: Array<number | null>; hiddenIndex: number;
}): number | null {
  const { weights, before, afterVisible, hiddenIndex } = input;
  if (weights.length !== before.length || before.length !== afterVisible.length
      || hiddenIndex < 0 || hiddenIndex >= weights.length
      || afterVisible.some((value, index) => index !== hiddenIndex && (value === null || !Number.isFinite(value)))) return null;
  const coefficient = weights[hiddenIndex]!;
  if (Math.abs(coefficient) < 1e-12) return null;
  const invariantTotal = weights.reduce((total, weight, index) => total + weight * before[index]!, 0);
  const observedTotal = weights.reduce((total, weight, index) => total + (index === hiddenIndex ? 0 : weight * afterVisible[index]!), 0);
  return (invariantTotal - observedTotal) / coefficient;
}
