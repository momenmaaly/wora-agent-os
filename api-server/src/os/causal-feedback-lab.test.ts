import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matInv, matMul, matAdd, matSub, identity, zeros, spectralRadius, eigenvalues, stronglyConnected, loopEdges,
  generateFeedbackEnv, equivalenceTwin, reducedForm, trueTotalEffects, trueHardEffects,
  simulate, fitVar, estimateTotalEffects, recoverInstantaneous, fitRecursiveStructural,
  decomposeEffect, armEffects, FB_KINDS, FB_FAMILIES, buildFeedbackStream, evaluateStream,
  runFeedbackEvaluation, roundTripCheck,
} from './causal-feedback-lab.js';
import { mulberry32 } from './causal-lab.js';

const B2: number[][] = [[0, 0.7, 0], [0.6, 0, 0], [0, 0.5, 0]];
const A2: number[][] = [[0.2, 0, 0], [0, 0.15, 0], [0, 0, 0.1]];
const maxErr = (a: number[][], b: number[][]): number => Math.max(...a.flatMap((row, i) => row.map((v, j) => Math.abs(v - b[i]![j]!))));

test('the linear algebra round-trips', () => {
  const m = [[1.5, 0.4, -0.2], [0.3, 2.1, 0.5], [-0.1, 0.2, 1.7]];
  assert.ok(maxErr(matMul(m, matInv(m)), identity(3)) < 1e-10);
  assert.ok(maxErr(matMul(matInv(m), m), identity(3)) < 1e-10);
  assert.deepEqual(matSub(matAdd(m, m), m), m);
  assert.throws(() => matInv(zeros(2)), /singular/u, 'a singular matrix must throw, not invent an inverse');
});

test('spectral radius is right for a negative feedback pair, where the eigenvalues are complex', () => {
  // gains of opposite sign: the eigenvalues are conjugate, so iterating the matrix itself would
  // oscillate and report nothing. rho = sqrt(|ab|)
  const a = 0.8, b = -0.45;
  const m = [[0, a], [b, 0]];
  assert.ok(Math.abs(spectralRadius(m) - Math.sqrt(a * Math.abs(b))) < 1e-9, `expected ${Math.sqrt(a * Math.abs(b))}, got ${spectralRadius(m)}`);
  // a stable loop stays under 1, an explosive one goes over
  assert.ok(spectralRadius([[0, 0.9], [0.9, 0]]) < 1);
  assert.ok(spectralRadius([[0, 1.2], [1.1, 0]]) > 1);
});

test('eigenvalues are exact where power iteration silently fails', () => {
  // two eigenvalues of equal modulus: a damped negative-feedback loop. Power iteration on M^2
  // neither converges nor diverges here, and reported 0.03 for a true 0.15 in the first version
  const damped = [[0.116, -0.1], [0.098, 0.116]];
  const expected = Math.sqrt(0.116 ** 2 + 0.1 * 0.098);
  assert.ok(Math.abs(spectralRadius(damped) - expected) < 1e-9, `${spectralRadius(damped)} vs ${expected}`);
  const pair = eigenvalues([[0, 0.8], [-0.45, 0]]);
  assert.equal(pair.length, 2);
  assert.ok(pair.every((value) => Math.abs(Math.abs(value.im) - 0.6) < 1e-9), 'a pure rotation pair');
  assert.ok(pair.every((value) => Math.abs(value.re) < 1e-9));
});

test('a self-loop is persistence, not feedback', () => {
  const decay = [[0.5, 0], [0, 0.4]];
  assert.equal(loopEdges(decay).size, 0, 'a diagonal lag is not a loop');
  const pair = [[0, 0.6], [0.5, 0]];
  assert.deepEqual([...loopEdges(pair)].sort(), ['0->1', '1->0']);
  const dag = [[0, 0], [0.6, 0]];
  assert.equal(loopEdges(dag).size, 0);
});

test('strongly connected components find overlapping loops', () => {
  const b = zeros(4);
  b[1]![0] = 0.5; b[0]![1] = 0.5; // 0 <-> 1
  b[2]![1] = 0.5; b[1]![2] = 0.5; // 1 <-> 2
  b[3]![2] = 0.5;
  const components = stronglyConnected(b);
  assert.deepEqual(components, [[0, 1, 2]], 'the two loops form one strongly connected set');
});

test('the identification algebra recovers the instantaneous matrix exactly', () => {
  // M = (I-B)^{-1}A is what observation gives; G = (I-B-A)^{-1} is what intervention gives
  const m = matMul(matInv(matSub(identity(3), B2)), A2);
  const g = matInv(matSub(identity(3), matAdd(B2, A2)));
  const recovered = recoverInstantaneous(m, g);
  assert.ok(recovered, 'the system is invertible');
  assert.ok(maxErr(recovered!.b, B2) < 1e-9, `B not recovered: ${maxErr(recovered!.b, B2)}`);
  assert.ok(maxErr(recovered!.a, A2) < 1e-9, `A not recovered: ${maxErr(recovered!.a, A2)}`);
});

test('a genuine loop and its acyclic twin are the same distribution', () => {
  for (const seed of [3, 41, 97]) {
    const env = generateFeedbackEnv('equivalent-pair', seed);
    assert.ok(env.instantLoops.size > 0, 'the loop environment really has a loop');
    const twin = equivalenceTwin(env);
    const left = reducedForm(env);
    const right = reducedForm({ ...env, b: twin.b, a: twin.a, omega: twin.omega });
    assert.ok(maxErr(left.m, right.m) < 1e-12, 'the reduced form is identical');
    assert.ok(maxErr(left.sigma, right.sigma) < 1e-12, 'the noise covariance is identical');
    assert.equal(loopEdges(twin.b).size, 0, 'the twin has no loop at all');
  }
});

test('every generated environment satisfies the property it is labelled with', () => {
  for (const family of FB_FAMILIES) for (const kind of FB_KINDS) for (const seed of [11, 41, 67]) {
    const env = generateFeedbackEnv(kind, seed, family);
    const where = `${kind}/${family}/${seed}`;
    if (kind === 'hidden-confounder' || kind === 'delayed') {
      assert.equal(env.instantLoops.size, 0, `${where} must have no instantaneous loop`);
    }
    if (kind === 'delayed') assert.ok(env.delayedLoops.size > 0, `${where} must have a delayed loop`);
    if (kind === 'unstable') assert.ok(!env.stable, `${where} must not converge (rho ${env.dynamicRadius})`);
    if (kind !== 'unstable') assert.ok(env.stable, `${where} must converge (rho ${env.dynamicRadius})`);
    if (kind === 'hidden-confounder') assert.ok(env.latentPairs.length > 0, `${where} must have a latent pair`);
    if (kind === 'stable-positive' || kind === 'equivalent-pair') assert.ok(env.instantLoops.size > 0, `${where} must have a loop`);
  }
});

test('an unstable system diverges and a stable one does not', () => {
  const stable = generateFeedbackEnv('stable-positive', 41);
  const unstable = generateFeedbackEnv('unstable', 41);
  const sd = (windows: number[][][]): number => {
    const rows = windows.flat();
    const flat = rows.flat();
    const mean = flat.reduce((s, v) => s + v, 0) / flat.length;
    return Math.sqrt(flat.reduce((s, v) => s + (v - mean) ** 2, 0) / flat.length);
  };
  assert.ok(sd(simulate(stable, 1, 2000, mulberry32(1))) < 50, 'a converging system stays bounded');
  assert.ok(sd(simulate(unstable, 1, 400, mulberry32(1))) > 100, 'the same run diverges when the loop is explosive');
});

test('the VAR fit recovers a known reduced form', () => {
  const env = generateFeedbackEnv('stable-negative', 41);
  const fit = fitVar(simulate(env, 4, 2000, mulberry32(3)), env.nodes);
  assert.ok(maxErr(fit.m, reducedForm(env).m) < 0.05, `M error ${maxErr(fit.m, reducedForm(env).m)}`);
  assert.ok(Math.abs(fit.radius - env.dynamicRadius) < 0.05, 'the fitted radius matches the truth');
});

test('intervention means recover the total-effect matrix', () => {
  const env = generateFeedbackEnv('multi-loop', 41);
  const baseline = simulate(env, 1, 3000, mulberry32(5));
  const interventions = Array.from({ length: env.nodes }, (_, node) =>
    simulate(env, 1, 3000, mulberry32(90 + node), { intervention: { node, shift: 1 } }));
  const g = estimateTotalEffects(baseline, interventions, env.nodes);
  const truth = trueTotalEffects(env);
  const relative = Math.sqrt(g.flatMap((row, i) => row.map((v, j) => (v - truth[i]![j]!) ** 2)).reduce((s, v) => s + v, 0)
    / truth.flat().reduce((s, v) => s + v * v, 0));
  assert.ok(relative < 0.15, `relative G error ${relative.toFixed(3)}`);
});

test('a soft and a hard intervention are different objects, and both are reported correctly', () => {
  const env = generateFeedbackEnv('stable-positive', 41);
  const soft = trueTotalEffects(env);
  const hard = trueHardEffects(env, 0);
  // cutting the target's incoming edges removes the path that returns to it
  assert.notDeepEqual(hard, soft.map((row) => row[0]));
  assert.ok(Math.abs(hard[0]! - 1) < 1e-9, 'a hard intervention pins its own variable to one');
});

test('the effect decomposition attributes the loop to feedback', () => {
  // 0 -> 1 -> 0 with no other path: the direct effect is one edge, the rest is the loop
  const b = [[0, 0.5, 0], [0.6, 0, 0], [0, 0.4, 0]];
  const a = zeros(3);
  const direct = decomposeEffect(b, a, 0, 1);
  assert.equal(direct.direct, 0.6, 'the coefficient of the edge 0 -> 1');
  assert.ok(direct.total > direct.direct, 'the loop amplifies the effect beyond the edge');
  assert.ok(direct.feedback > 0, `feedback share ${direct.feedback}`);
  // b[0][1] is the coefficient of x0 given x1, so it is the edge 1 -> 0, and it is the weaker
  assert.equal(direct.removedEdge, '1->0', 'the weakest edge closing the loop is named');
});

test('without interventions the arm refuses, and the baselines do not', () => {
  const stream = buildFeedbackStream('stable-positive', 41, 'standard');
  const { arms } = evaluateStream(stream);
  const ours = arms.find((arm) => arm.arm === 'feedback-aware')!;
  const lag = arms.find((arm) => arm.arm === 'unrolled-var')!;
  assert.equal(ours.answersWithoutIntervention, false, 'a refusal is the honest answer');
  assert.equal(Number.isNaN(ours.effectErrorWithoutIntervention), true, 'nothing is scored for a refusal');
  assert.equal(lag.answersWithoutIntervention, true);
  assert.ok(lag.effectErrorWithoutIntervention > 0.1, 'and that answer is wrong, which is the point');
});

test('with interventions the arm identifies the loop the baselines cannot represent', () => {
  const stream = buildFeedbackStream('stable-positive', 41, 'standard');
  const { arms } = evaluateStream(stream);
  const ours = arms.find((arm) => arm.arm === 'feedback-aware')!;
  for (const arm of ['unrolled-var', 'svar-recursive'] as const) {
    const baseline = arms.find((entry) => entry.arm === arm)!;
    assert.equal(baseline.mechanismCycles.size, 0, `${arm} is acyclic by construction`);
    assert.ok(baseline.effectErrorRel > ours.effectErrorRel * 2, `${arm} must be worse: ${baseline.effectErrorRel} vs ${ours.effectErrorRel}`);
  }
  assert.ok(ours.effectErrorRel < 0.2, `ours: ${ours.effectErrorRel}`);
});

test('a hidden common cause is not turned into a loop', () => {
  // the confounded pair 0,1 must not be reported as a 2-cycle by the identified mechanism
  const stream = buildFeedbackStream('hidden-confounder', 41, 'dense');
  const { arms } = evaluateStream(stream);
  const ours = arms.find((arm) => arm.arm === 'feedback-aware')!;
  assert.equal(ours.mechanismCycles.size, 0, `claimed ${[...ours.mechanismCycles].join(',')}`);
});

test('the evaluation reports exact denominators and is reproducible', () => {
  const first = runFeedbackEvaluation({ workspaceId: 'w', seeds: [41], families: ['standard'] });
  const second = runFeedbackEvaluation({ workspaceId: 'w', seeds: [41], families: ['standard'] });
  assert.equal(first.streams, FB_KINDS.length);
  assert.equal(first.streams, first.stableStreams + first.unstableStreams);
  assert.deepEqual(first.table, second.table, 'the same seeds must give the same numbers');
  assert.equal(first.checks.length, 10);
  assert.equal(roundTripCheck().ok, true);
});
