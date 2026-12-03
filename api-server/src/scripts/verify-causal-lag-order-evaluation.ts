import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

interface Model { order: number; edges: Array<[number, number, number]>; mse: number }
interface Row { family: string; seed: number; trueOrder: number; trueEdges: Array<[number, number, number]>; candidate: Model; fixedLag1: Model; meanMse: number }
interface Artifact { sourceDigests: Record<string, string>; evaluation: { accepted: boolean; seeds: number[]; families: string[]; rows: Row[]; replay: Row | null; checks: Array<{ id: string; passed: boolean; evidence: string }> } }
const path = process.argv[2] ?? 'docs/causal/causal-lag-order-evaluation.json';
const artifact = JSON.parse(readFileSync(path, 'utf8')) as Artifact;
const errors: string[] = [];
const assert = (ok: boolean, message: string) => { if (!ok) errors.push(message); };
const sourcePaths = {
  'src/os/causal-lag-order-lab.ts': new URL('../os/causal-lag-order-lab.ts', import.meta.url),
  'src/scripts/causal-lag-order-proof.ts': new URL('./causal-lag-order-proof.ts', import.meta.url),
  'src/scripts/verify-causal-lag-order-evaluation.ts': new URL('./verify-causal-lag-order-evaluation.ts', import.meta.url),
};
for (const [name, url] of Object.entries(sourcePaths)) assert(artifact.sourceDigests?.[name] === createHash('sha256').update(readFileSync(url)).digest('hex'), `source fingerprint mismatch: ${name}`);
const expectedSeeds = [8303, 8311, 8321, 8333, 8347, 8353, 8363, 8377, 8387, 8393, 8401, 8419];
const expectedFamilies = ['order-1', 'order-2', 'order-3', 'order-3-no-lag1'];
const { evaluation } = artifact;
assert(JSON.stringify(evaluation.seeds) === JSON.stringify(expectedSeeds), 'evaluation seed list differs from preregistration');
assert(JSON.stringify(evaluation.families) === JSON.stringify(expectedFamilies), 'family list differs from preregistration');
assert(evaluation.rows.length === 48, `expected 48 rows; found ${evaluation.rows.length}`);
assert(new Set(evaluation.rows.map(r => `${r.family}:${r.seed}`)).size === 48, 'duplicate or missing seed-family cells');
const firstRow = evaluation.rows.find(r => r.family === expectedFamilies[0] && r.seed === expectedSeeds[0]);
assert(Boolean(firstRow && evaluation.replay && JSON.stringify(firstRow) === JSON.stringify(evaluation.replay)), 'saved deterministic replay does not match the first evaluated row');
const replayCheck = evaluation.checks.find(c => c.id === 'reproducible');
assert(Boolean(replayCheck?.passed && replayCheck.evidence.includes('replayed exactly')), 'reproducibility check missing or failed');
const edgeKey = (e: [number, number, number]) => e.join(':');
const shd = (a: Array<[number, number, number]>, b: Array<[number, number, number]>) => { const aa = new Set(a.map(edgeKey)), bb = new Set(b.map(edgeKey)); return [...aa].filter(x => !bb.has(x)).length + [...bb].filter(x => !aa.has(x)).length; };
const order3 = evaluation.rows.filter(r => r.family === 'order-3');
const gains = order3.map(r => shd(r.fixedLag1.edges, r.trueEdges) - shd(r.candidate.edges, r.trueEdges));
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const avg = mean(gains), variance = gains.reduce((s, x) => s + (x - avg) ** 2, 0) / (gains.length - 1), t = avg / Math.sqrt(variance / gains.length);
assert(gains.length === 12 && avg >= 1 && t > 2.201, `order-3 paired SHD criterion failed: mean=${avg}, t=${t}`);
const wins = gains.filter(x => x > 1e-9).length, losses = gains.filter(x => x < -1e-9).length;
let choose = 1, tail = 0;
for (let k = 0; k <= Math.min(wins, losses); k++) { if (k) choose = choose * (wins + losses - k + 1) / k; tail += choose; }
const signP = Math.min(1, 2 * tail / 2 ** (wins + losses));
const signCheck = evaluation.checks.find(c => c.id === 'secondary-sign-test');
assert(Boolean(signCheck?.passed && signCheck.evidence.includes(`${wins}W/${losses}L`) && signCheck.evidence.includes(signP.toFixed(6))), 'secondary sign-test summary missing or inconsistent');
const exactCounts = expectedFamilies.map(f => [f, evaluation.rows.filter(r => r.family === f && r.candidate.order === r.trueOrder).length] as const);
assert(exactCounts.every(([f, n]) => n >= 10), `exact order counts below 10/12: ${JSON.stringify(exactCounts)}`);
const order1FalseHigh = evaluation.rows.filter(r => r.family === 'order-1' && r.candidate.order > 1).length;
assert(order1FalseHigh <= 2, `order-1 false high-order count ${order1FalseHigh} > 2`);
const mseGain = mean(order3.map(r => (r.fixedLag1.mse - r.candidate.mse) / r.fixedLag1.mse));
assert(mseGain >= 0.05, `held-out MSE gain ${mseGain} < 0.05`);
assert(order3.every(r => Number.isFinite(r.meanMse) && r.candidate.mse < r.meanMse), 'candidate held-out MSE must beat the training-mean baseline on each order-3 cell');
assert(evaluation.checks.every(c => c.passed) === evaluation.accepted, 'stored verdict differs from checks');
if (errors.length) { console.error(`INDEPENDENT VERIFICATION FAILED\n${errors.map(e => `- ${e}`).join('\n')}`); process.exitCode = 1; }
else console.log(`INDEPENDENT VERIFICATION PASSED · 48 rows · order-3 gain ${avg.toFixed(3)}, t(11)=${t.toFixed(3)} · exact order ${exactCounts.map(([f,n])=>`${f} ${n}/12`).join(', ')} · order-1 false-high ${order1FalseHigh}/12 · held-out MSE gain ${(100*mseGain).toFixed(2)}%`);
