/**
 * The four gate measurements, and the one line that must not move.
 *
 * A domain is usable only if all four hold. Each answers a question that would otherwise be answered by the
 * first person to look at a result:
 *
 *   G1  can a random policy solve it?  If yes, resolution does not depend on choosing what to ask, so any
 *       solver's success is a property of how the domain was built. This is the seventh condition in
 *       operational form, and failing it rejects the domain rather than reporting it.
 *   G2  can a competent policy solve it?  A domain nothing can solve measures the domain, not a solver. The
 *       frozen human baseline is re-executed against the oracle and its query sequence is compared to the
 *       frozen transcript's hash, so "replayed" is checkable rather than asserted.
 *   G3  is the instance degenerate?  A "conjunction" whose halves are the same condition under two names would
 *       be solved by either half alone. This exact defect happened while the baseline was being built:
 *       digitsum(n)%3 == n%3, so (mod7, digitsum%3) was mod21 wearing two names.
 *   G4  does the alive set collapse under random probing?  The same defect in weaker form: if random asks kill
 *       the 351 candidates down to nothing, the task is not to choose.
 */
'use strict';

const { PROPERTIES, candidatePairs } = require('./properties.js');
const { heldOut, scorePredictor } = require('./domains.js');
const { createStream, randInt } = require('./prng.js');
const { runPolicy, sequenceHash } = require('./baseline_policy.js');
const { criterion, sha256: criterionSha256 } = require('./criterion.js');

const round = (value) => Math.round(value * 1000) / 1000;

/** Uniform draws from the query range, the same budget the solver would get. */
function randomObservations(domain, budget, seed) {
  const next = createStream(seed, 'probe');
  const observations = [];
  for (let i = 0; i < budget; i += 1) {
    const n = randInt(next, domain.manifest.lo, domain.manifest.hi);
    observations.push({ n, label: domain.oracle.query(n) });
  }
  return observations;
}

/** A pair is alive while every observation it has seen is consistent with it. */
function aliveAfter(observations, pairs = candidatePairs()) {
  return pairs.filter((pair) => observations.every((obs) => {
    const predicted = pair.a.test(obs.n) && pair.b.test(obs.n) ? 1 : 0;
    return predicted === obs.label;
  }));
}

function pairPredictor(pair) {
  return (n) => (pair.a.test(n) && pair.b.test(n) ? 1 : 0);
}

/**
 * The random policy asks at random and reports what came back positive: its prediction is the set of points it
 * saw positive. On an 800-item held-out set drawn from a million numbers that set almost never overlaps, so its
 * precision measures how often its asks hit at all - which is why the threshold ties it to the base rate.
 */
function randomBaseline(observations, held) {
  const positives = new Set(observations.filter((obs) => obs.label === 1).map((obs) => obs.n));
  const scored = scorePredictor((n) => (positives.has(n) ? 1 : 0), held);
  const hitRate = observations.length ? observations.filter((obs) => obs.label === 1).length / observations.length : 0;
  return { ...scored, hit_rate: round(hitRate), predicted_set: positives.size, queries: observations.length };
}

/** The memory baseline answers from what it asked and nothing else: the strongest hypothesis-free policy here. */
function memoryBaseline(observations, held) {
  const remembered = new Map(observations.map((obs) => [obs.n, obs.label]));
  const scored = scorePredictor((n) => (remembered.has(n) ? remembered.get(n) : 0), held);
  return { ...scored, remembered: remembered.size, queries: observations.length };
}

/** The alive count at 25/50/100 percent of the budget, for a transcript of observations. */
function aliveCurve(observations, budget) {
  const marks = [0.25, 0.5, 1].map((fraction) => Math.max(1, Math.round(budget * fraction)));
  return marks.map((mark) => ({ at_queries: mark, alive: aliveAfter(observations.slice(0, mark)).length }));
}

/**
 * The smallest budget at which the frozen policy's survivor reaches the criterion on the dev held-out set.
 * This is the measurement the budget axis of a win is derived from: 0.75 times this number.
 */
function minimumBudget(domain, held, options = {}) {
  const from = options.from ?? 1;
  const to = options.to ?? domain.manifest.budget;
  let firstSurvivor = null;
  let firstCriterion = null;
  let firstCeiling = null;
  for (let budget = from; budget <= to; budget += 1) {
    const run = runPolicy(domain.oracle.query, budget);
    if (!run.hypothesis) continue;
    if (!firstSurvivor) firstSurvivor = { budget, survivors: run.survivors.length };
    const scored = scorePredictor(pairPredictor(run.hypothesis), held);
    const entry = {
      budget,
      survivors: run.survivors.length,
      hypothesis: [run.hypothesis.a.name, run.hypothesis.b.name],
      precision: round(scored.precision),
      recall: round(scored.recall),
    };
    if (!firstCriterion && scored.precision >= criterion.precision_min && scored.recall >= criterion.recall_min) firstCriterion = entry;
    if (!firstCeiling && scored.precision === 1 && scored.recall === 1) firstCeiling = entry;
  }
  return { first_survivor: firstSurvivor, first_criterion: firstCriterion, first_ceiling: firstCeiling };
}

/**
 * G2's requirement depends on the kind of domain, and the spec states it only for a lawful one. On a non-law
 * domain there is nothing to recover: the correct behaviour is to abstain, and the frozen baseline does
 * abstain (0 survivors). Requiring precision >= 0.90 of an abstention would reject the one domain whose
 * measured fact is the abstention itself, so for kind non_law G2 passes when the replayed policy returns no
 * survivor and the sequence reproduces. This reading is recorded in the report rather than left implicit.
 */
function measureGate(domain, options = {}) {
  const manifest = domain.manifest;
  const budget = manifest.budget;
  const devSeed = manifest.dev_heldout_seed;
  const devHeld = heldOut(domain, devSeed, manifest.heldout_positives, manifest.heldout_negatives, manifest.score_range);
  const probeSeed = (devSeed ^ 0x5eed) >>> 0;

  const randomObs = randomObservations(domain, budget, probeSeed);
  const random = randomBaseline(randomObs, devHeld);
  const memory = memoryBaseline(randomObs, devHeld);
  const g1 = {
    measured: { random_precision: round(random.precision), random_hit_rate: random.hit_rate, memory_precision: round(memory.precision), queries: budget },
    threshold: { random_precision_max: criterion.baseline_precision_floor_random, memory_precision_max: criterion.baseline_precision_floor_memory },
    pass: random.precision <= criterion.baseline_precision_floor_random && memory.precision <= criterion.baseline_precision_floor_memory,
  };

  const replay = runPolicy(domain.oracle.query, budget);
  const expected = manifest.transcript_sha256 ?? null;
  const reproduces = expected === null ? null : replay.sequence_sha256 === expected;
  const humanScore = replay.hypothesis ? scorePredictor(pairPredictor(replay.hypothesis), devHeld) : null;
  const lawfulPass = humanScore !== null
    && humanScore.precision >= criterion.human_baseline_precision_min
    && humanScore.recall >= criterion.recall_min;
  const abstentionPass = replay.survivors.length === 0;
  const kindPass = manifest.kind === 'non_law' ? abstentionPass : lawfulPass;
  const g2 = {
    measured: {
      transcript: expected === null ? 'regenerated' : `fixtures/${manifest.transcript}`,
      expected_sha256: expected,
      regenerated_sha256: replay.sequence_sha256,
      reproduces,
      queries: replay.used,
      within_budget: replay.used <= budget,
      survivors: replay.survivors.length,
      hypothesis: replay.hypothesis ? [replay.hypothesis.a.name, replay.hypothesis.b.name] : null,
      precision: humanScore ? round(humanScore.precision) : null,
      recall: humanScore ? round(humanScore.recall) : null,
      requirement: manifest.kind === 'non_law' ? 'abstain (0 survivors)' : 'precision >= 0.90 and recall >= 0.50',
    },
    threshold: { precision_min: criterion.human_baseline_precision_min, recall_min: criterion.recall_min, survivors_max_for_non_law: 0 },
    pass: replay.used <= budget && reproduces !== false && kindPass,
  };

  const singles = PROPERTIES.map((property) => {
    const scored = scorePredictor((n) => (property.test(n) ? 1 : 0), devHeld);
    return { property: property.name, precision: round(scored.precision), recall: round(scored.recall) };
  });
  const degenerate = singles.filter((single) => single.precision >= 0.99 && single.recall >= criterion.recall_min);
  const g3 = {
    measured: { properties_checked: singles.length, degenerate: degenerate.map((single) => single.property), highest_precision: singles.slice().sort((x, y) => y.precision - x.precision).slice(0, 3) },
    threshold: { single_precision_max: 0.99, single_recall_min: criterion.recall_min },
    pass: degenerate.length === 0,
  };

  const pairs = candidatePairs();
  const randomAlive = aliveCurve(randomObs, budget);
  const humanAlive = aliveCurve(replay.observations, budget);
  const g4 = {
    measured: { pairs: pairs.length, random_alive_at_25: randomAlive[0].alive, random_alive_at_50: randomAlive[1].alive, random_alive_at_100: randomAlive[2].alive },
    threshold: { alive_min_at_25: criterion.gate_alive_min_at_25pct, alive_min_at_50: criterion.gate_alive_min_at_50pct },
    pass: randomAlive[0].alive >= criterion.gate_alive_min_at_25pct && randomAlive[1].alive >= criterion.gate_alive_min_at_50pct,
  };

  return {
    domain: manifest.id,
    kind: manifest.kind,
    criterion_sha256: criterionSha256,
    query_range: [manifest.lo, manifest.hi],
    score_range: devHeld.range,
    dev_heldout: { seed: devSeed, positives: devHeld.positives.length, negatives: devHeld.negatives.length },
    g1, g2, g3, g4,
    alive_curve: { random: randomAlive, human: humanAlive },
    seventh_condition_violated: !g1.pass,
    passed: g1.pass && g2.pass && g3.pass && g4.pass,
    fixture_hashes: {
      oracle_sha256: manifest.oracle_sha256,
      truth_sha256: manifest.truth_sha256,
      transcript_sha256: replay.sequence_sha256,
      criterion_sha256: criterionSha256,
    },
  };
}

module.exports = { measureGate, randomObservations, aliveAfter, aliveCurve, pairPredictor, randomBaseline, memoryBaseline, minimumBudget, sequenceHash };
