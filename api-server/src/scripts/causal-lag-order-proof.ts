import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { LAG_EVAL_SEEDS, LAG_FAMILIES, runLagOrderEvaluation } from '../os/causal-lag-order-lab.js';

const result = runLagOrderEvaluation();
for (const check of result.checks) console.log(`[${check.passed ? 'PASS' : 'FAIL'}] ${check.id}: ${check.evidence}`);
console.log(`Mission 7 verdict: ${result.accepted ? 'ACCEPTED' : 'NOT ACCEPTED'} (${result.rows.length} seed-family rows)`);
const output = process.argv[2] ?? 'docs/causal/causal-lag-order-evaluation.json';
const paths = {
  'src/os/causal-lag-order-lab.ts': new URL('../os/causal-lag-order-lab.ts', import.meta.url),
  'src/scripts/causal-lag-order-proof.ts': new URL('./causal-lag-order-proof.ts', import.meta.url),
  'src/scripts/verify-causal-lag-order-evaluation.ts': new URL('./verify-causal-lag-order-evaluation.ts', import.meta.url),
};
const sourceDigests = Object.fromEntries(Object.entries(paths).map(([name, path]) => [name, createHash('sha256').update(readFileSync(path)).digest('hex')]));
writeFileSync(output, `${JSON.stringify({ sourceDigests, evaluation: result }, null, 2)}\n`);
console.log(`wrote ${output}`);
process.exitCode = result.accepted ? 0 : 1;
