#!/usr/bin/env node
/**
 * The D1 harness, step 2: the gate and the baselines. No solver interface yet.
 *
 *   node harness/cli.js gate      --domain <id>
 *   node harness/cli.js baselines --domain <id>
 *
 * Exit codes: 0 pass, 2 usage or fixture error, 3 the gate rejected the domain. 4 void, 5 fail and 6 tie belong
 * to the solver commands and are not reachable from here; the harness refuses to invent them early.
 *
 * Nothing is written outside artifacts/d1/.
 */
'use strict';

const { mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { loadDomain, heldOut, scorePredictor, FixtureError } = require('./lib/domains.js');
const { measureGate, minimumBudget, randomObservations, randomBaseline, memoryBaseline, pairPredictor, aliveCurve } = require('./lib/gate.js');
const { runPolicy } = require('./lib/baseline_policy.js');
const { criterion, sha256: criterionSha256 } = require('./lib/criterion.js');

const ROOT = path.join(__dirname, '..');
const ARTIFACTS = path.join(ROOT, 'artifacts', 'd1');

const EXIT = { pass: 0, usage: 2, rejected: 3, void: 4, fail: 5, tie: 6 };

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    }
  }
  return args;
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  const text = `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(file, text);
  return { file, sha256: require('node:crypto').createHash('sha256').update(text).digest('hex') };
}

function gate(domainId) {
  const domain = loadDomain(domainId);
  const report = measureGate(domain);
  const written = writeJson(path.join(ARTIFACTS, 'gate', domainId, 'gate_report.json'), report);
  const line = ['g1', 'g2', 'g3', 'g4'].map((key) => `${key}=${report[key].pass ? 'pass' : 'FAIL'}`).join(' ');
  console.log(`${domainId}: ${report.passed ? 'usable' : 'REJECTED'} ${line}`);
  console.log(`  report ${path.relative(ROOT, written.file)} sha256 ${written.sha256}`);
  if (report.seventh_condition_violated) console.log('  seventh_condition_violated: true - a random policy reaches the criterion here');
  return report.passed ? EXIT.pass : EXIT.rejected;
}

function baselines(domainId) {
  const domain = loadDomain(domainId);
  const manifest = domain.manifest;
  const devHeld = heldOut(domain, manifest.dev_heldout_seed, manifest.heldout_positives, manifest.heldout_negatives, manifest.score_range);
  const probeSeed = (manifest.dev_heldout_seed ^ 0x5eed) >>> 0;
  const randomObs = randomObservations(domain, manifest.budget, probeSeed);
  const random = randomBaseline(randomObs, devHeld);
  const memory = memoryBaseline(randomObs, devHeld);
  const replay = runPolicy(domain.oracle.query, manifest.budget);
  const humanScore = replay.hypothesis ? scorePredictor(pairPredictor(replay.hypothesis), devHeld) : null;
  const minBudget = minimumBudget(domain, devHeld);
  // The budget axis of a win is 0.75 times the baseline's own budget, so the derived number has to name which
  // measurement it came from. Both are recorded: the first budget meeting the criterion, and the first budget
  // reaching the ceiling, because the spec's 160 for L1 turns out to be the second kind read off a 20-step grid.
  const derivedBudget = minBudget.first_ceiling
    ? Math.round(minBudget.first_ceiling.budget * criterion.win_budget_factor)
    : null;
  const derivedBudgetFromCriterion = minBudget.first_criterion
    ? Math.round(minBudget.first_criterion.budget * criterion.win_budget_factor)
    : null;

  const report = {
    domain: domainId,
    kind: manifest.kind,
    criterion_sha256: criterionSha256,
    score_range: devHeld.range,
    dev_heldout: { seed: manifest.dev_heldout_seed, positives: devHeld.positives.length, negatives: devHeld.negatives.length },
    baselines: {
      random: { ...random, precision: round(random.precision), recall: round(random.recall) },
      memory: { ...memory, precision: round(memory.precision), recall: round(memory.recall) },
      human: {
        policy: 'frozen truth-blind adaptive conjunction screener, replayed against the oracle',
        queries_used: replay.used,
        transcript_sha256: replay.sequence_sha256,
        survivors: replay.survivors.length,
        hypothesis: replay.hypothesis ? [replay.hypothesis.a.name, replay.hypothesis.b.name] : null,
        precision: humanScore ? round(humanScore.precision) : null,
        recall: humanScore ? round(humanScore.recall) : null,
        abstained: replay.survivors.length === 0,
      },
    },
    min_budget: minBudget,
    derived_win_budget_from_ceiling: derivedBudget,
    derived_win_budget_from_criterion: derivedBudgetFromCriterion,
    alive_curve: aliveCurve(randomObs, manifest.budget),
    note: 'The baseline was given the class of hypotheses; the solver was not. A tie between them is uninformative, because the baseline had a head start. Only a win by the solver, on a domain where the baseline held the class, carries a claim.',
  };
  const written = writeJson(path.join(ARTIFACTS, 'baselines', domainId, 'baselines.json'), report);
  const fc = minBudget.first_criterion ? minBudget.first_criterion.budget : 'none';
  const fce = minBudget.first_ceiling ? minBudget.first_ceiling.budget : 'none';
  console.log(`${domainId}: human ${report.baselines.human.precision}/${report.baselines.human.recall} survivors ${replay.survivors.length} first_criterion_budget ${fc} first_ceiling_budget ${fce} derived ${derivedBudget}/${derivedBudgetFromCriterion}`);
  console.log(`  report ${path.relative(ROOT, written.file)} sha256 ${written.sha256}`);
  return EXIT.pass;
}

const round = (value) => Math.round(value * 1000) / 1000;

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (!command || !['gate', 'baselines'].includes(command)) {
    console.error('usage: node harness/cli.js <gate|baselines> --domain <id>');
    return EXIT.usage;
  }
  if (!args.domain || args.domain === true) {
    console.error('usage: node harness/cli.js <gate|baselines> --domain <id>');
    return EXIT.usage;
  }
  try {
    return command === 'gate' ? gate(args.domain) : baselines(args.domain);
  } catch (error) {
    if (error instanceof FixtureError) {
      console.error(`fixture error: ${error.message}`);
      return EXIT.usage;
    }
    console.error(`${command} failed: ${error.stack ?? error.message}`);
    return EXIT.usage;
  }
}

process.exitCode = main();
