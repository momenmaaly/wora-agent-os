export interface InvariantTransferCase {
  id: string;
  split: 'development' | 'validation' | 'sealed-confirmation';
  kind: 'identifiable-transfer' | 'underidentified-control';
  dimension: number;
  trainDeltas: number[][];
  before: number[];
  after: number[];
  hiddenIndex: number;
  oracleWeights: number[];
}

export interface BlindInvariantCase {
  trainDeltas: number[][];
  before: number[];
  afterVisible: Array<number | null>;
  hiddenIndex: number;
}

export function toBlindCase(item: InvariantTransferCase): BlindInvariantCase {
  return {
    trainDeltas: item.trainDeltas.map((row) => [...row]),
    before: [...item.before],
    afterVisible: item.after.map((value, index) => index === item.hiddenIndex ? null : value),
    hiddenIndex: item.hiddenIndex,
  };
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function int(next: () => number, low: number, high: number): number {
  return low + Math.floor(next() * (high - low + 1));
}

function basisFor(weights: number[]): number[][] {
  return weights.slice(0, -1).map((weight, index) => {
    const row = Array.from({ length: weights.length }, () => 0);
    row[index] = weights[index + 1]!;
    row[index + 1] = -weight;
    return row;
  });
}

function makeCase(input: {
  id: string; split: InvariantTransferCase['split']; kind: InvariantTransferCase['kind'];
  dimension: number; weights: number[]; next: () => number;
}): InvariantTransferCase {
  const { id, split, kind, dimension, weights, next } = input;
  const basis = basisFor(weights);
  const denseRows = basis.map((vector, rowIndex) => vector.map((value, column) => {
    const previous = rowIndex > 0 ? basis[rowIndex - 1]![column]! : 0;
    return value + previous;
  }));
  const trainDeltas = split === 'sealed-confirmation'
    ? kind === 'underidentified-control' ? denseRows.slice(0, dimension - 2) : denseRows
    : basis;
  let delta: number[] = [];
  if (split !== 'sealed-confirmation') {
    const edge = int(next, 0, basis.length - 1);
    const amount = int(next, 1, 4) * (int(next, 0, 1) === 0 ? -1 : 1);
    delta = basis[edge]!.map((value) => value * amount);
  } else {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const coefficients = basis.map(() => int(next, -2, 2));
      delta = Array.from({ length: dimension }, (_, column) => basis.reduce((total, row, index) => total + row[column]! * coefficients[index]!, 0));
      if (delta.some((value) => value !== 0)) break;
    }
  }
  const before = Array.from({ length: dimension }, () => int(next, 100, 300));
  const after = before.map((value, index) => value + delta[index]!);
  const hiddenIndex = int(next, 0, dimension - 1);
  return { id, split, kind, dimension, trainDeltas, before, after, hiddenIndex, oracleWeights: [...weights] };
}

/** Development and validation use four-component weighted adjacent exchanges. */
export function makeDevelopmentCases(seed: number, count: number, split: 'development' | 'validation'): InvariantTransferCase[] {
  const next = mulberry32(seed);
  const dimension = 4;
  return Array.from({ length: count }, (_, index) => {
    const weights = Array.from({ length: dimension }, () => int(next, 1, 5));
    return makeCase({
      id: `${split}-${String(index + 1).padStart(2, '0')}`, split,
      kind: 'identifiable-transfer', dimension, weights, next,
    });
  });
}

/** This function is called only by the frozen runner after the timestamp receipt is present. */
export function makeSealedConfirmationCases(seed: number): InvariantTransferCase[] {
  const next = mulberry32(seed);
  const dimension = 5;
  const positives = Array.from({ length: 24 }, (_, index) => {
    const weights = Array.from({ length: dimension }, () => int(next, 1, 5));
    return makeCase({ id: `transfer-${String(index + 1).padStart(2, '0')}`, split: 'sealed-confirmation', kind: 'identifiable-transfer', dimension, weights, next });
  });
  const controls = Array.from({ length: 12 }, (_, index) => {
    const weights = Array.from({ length: dimension }, () => int(next, 1, 5));
    return makeCase({ id: `underidentified-${String(index + 1).padStart(2, '0')}`, split: 'sealed-confirmation', kind: 'underidentified-control', dimension, weights, next });
  });
  return [...positives, ...controls];
}
