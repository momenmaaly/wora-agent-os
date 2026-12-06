# The research loop, as it actually runs

This document describes the loop that already exists in the code, names the file
and table behind each step, and says what is missing before it can be called
self-directed in the way the gate requires. It is written against the code, not
against an intention.

## What runs on every worker cycle

`os/worker.ts` calls, in this order: `missionRuntimeTick`, `autonomyTick`,
`briefingTick`, `experimentTick`, `asiExperimentTick`, `researchLoopTick`,
`selfImprovementTick`. Each one is guarded so a failure in one does not stop the
others.

`autonomyTick` (`os/autonomy.ts`) is the part that decides what to work on. Its
checks, in order, are the reason it does not run away:

1. autonomy enabled (`os_autonomy_state`) - off by default;
2. execution budget (`execution-budget.ts`) - if the mission or spend budget is
   spent, the tick returns without doing anything;
3. resource pressure - memory, disk, load, active containers;
4. cooldown - `next_tick_at`, set after every tick;
5. active mission limit (`settings.maxActive`);
6. daily mission limit (`settings.maxDaily`).

Only then does it look for work.

## Where missions come from

Proposed discoveries (`os_discoveries`, status `proposed`) that have at least one
source. If there are none, it runs a discovery cycle (`runDiscoveryCycle`), which
searches public sources and writes new rows. Selection is scored
(`selectObjective`), and the top few candidates are tried in order, with
verified-experiment follow-ups first.

For each candidate it reads the sources, then `createResearchDossier` creates the
mission and the dossier. The discovery is marked `mission_created` with its
mission id. A discovery whose sources all fail to read is marked `failed` and the
tick moves to the next candidate rather than stalling.

## How results are scored

Three layers, all already in the repo:

- `evaluation-engine.ts` - `evaluateMission` scores a finished mission on its
  dimensions and classifies the failure (`model`, `infrastructure`, `tool`,
  `verification`, `policy`, `unknown`), writing a lesson.
- `research-loop.ts` / `experiment.ts` - a dossier becomes experiments
  (`os_research_experiments`: question, hypothesis, design, metrics, result,
  reproducible, limitations).
- `benchmarks.ts`, `alpha-benchmarks.ts` - suite runs into `os_benchmark_runs`.

## Where results are stored

`os_discoveries` (what was proposed and why), `os_research_jobs` and
`os_research_experiments` (what was asked and what came back), `os_benchmark_runs`
(scores), `os_improvement_cycles` (baseline, candidate, evidence),
`os_verifications`, `os_lessons`, and the per-mission evidence bundle written by
the mission finalizer (patch 0007).

## How it avoids loops and runaway spend

Budget stop, resource pressure stop, cooldown between ticks, active and daily
mission caps, a retry cap with backoff for owner missions (patch 0001), and an
approval gate for anything that spends money. The failure counter in
`os_autonomy_state` backs off the next tick when nothing usable came back.

## What is missing for the gate

The loop generates, executes, scores and records. What it does not do yet is
prove that a change made it better. That is what the frozen eval harness
(`os/eval-harness.ts`, `docs/EVAL_HARNESS.md`) adds:

- a frozen suite with a tree hash, so a score cannot be redefined after the fact;
- a run record with the commit, the harness version and every raw item result;
- a comparison rule: worst candidate against best baseline, with the noise band
  measured by running the baseline twice, and any regression a hard fail.

The first suite shipped here (`api-server/eval-suites/smoke-v1`) is a smoke suite.
It proves the runner works and gives a baseline number. It does not measure
intelligence, and nobody should quote it as if it did.

## The honest line on AGI

No bundle of patches makes a system that discovers the foundations of AGI. What
this bundle builds is the machinery that would make such a claim checkable: a loop
that picks its own work, runs it in a sandbox, scores it against a frozen set,
keeps the raw evidence, and refuses to call a change an improvement when it is
inside the noise.

That is a real and useful thing, and it is not the same thing. A system that can
measure its own progress honestly is a precondition for the larger claim, not
evidence of it. The gate in `docs/GATE.md` exists so that when the claim is made,
somebody can check it.
