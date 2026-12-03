import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { discoverLinearInvariant, inferMissingState } from '../os/invariant-discovery.js';
import { makeDevelopmentCases, toBlindCase } from '../os/invariant-transfer-data.js';

const outputPath = new URL('../../docs/research/mission8/invariant-transfer-development.json', import.meta.url);
const rows = [...makeDevelopmentCases(132417, 24, 'development'), ...makeDevelopmentCases(132419, 12, 'validation')].map((item) => {
  const blind = toBlindCase(item);
  const discovery = discoverLinearInvariant(blind.trainDeltas);
  const prediction = discovery.weights ? inferMissingState({ ...blind, weights: discovery.weights }) : null;
  const persistence = blind.before[blind.hiddenIndex]!;
  const equalWeight = blind.before.reduce((total, value) => total + value, 0)
    - blind.afterVisible.reduce<number>((total, value) => total + (value ?? 0), 0);
  return {
    id: item.id, split: item.split, expected: item.after[item.hiddenIndex]!, prediction,
    persistence, equalWeight, learnedWeights: discovery.weights, rank: discovery.rank, nullity: discovery.nullity,
    correct: prediction !== null && Math.abs(prediction - item.after[item.hiddenIndex]!) <= 1e-8,
  };
});
const body = {
  protocolId: 'wora-mission8-invariant-transfer-v1',
  phase: 'development-and-same-family-validation-only',
  seeds: { development: 132417, validation: 132419 },
  sourceFamily: 'four-compartment weighted adjacent exchange with unknown per-task integer invariant',
  rows,
  summary: Object.fromEntries(['development', 'validation'].map((split) => {
    const subset = rows.filter((row) => row.split === split);
    return [split, {
      tasks: subset.length,
      learnerExact: subset.filter((row) => row.correct).length,
      persistenceExact: subset.filter((row) => Math.abs(row.persistence - row.expected) <= 1e-8).length,
      equalWeightExact: subset.filter((row) => Math.abs(row.equalWeight - row.expected) <= 1e-8).length,
    }];
  })),
};
const serialized = `${JSON.stringify(body, null, 2)}\n`;
writeFileSync(outputPath, serialized, { flag: 'w' });
console.log(JSON.stringify({ ...body.summary, developmentArtifactSha256: createHash('sha256').update(serialized).digest('hex') }));
