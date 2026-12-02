# 12. Mission 6 charter — causal representation discovery

Status: **charter only. No benchmark has been run and no result is claimed here.** This document
fixes the question, the criterion and the falsifier *before* the run, which is the lesson mission 1
taught the hard way (`07-next-mission.md` §7.2a: the primary test was mis-specified after the data
was in).

## 12.1 What every existing lab assumes

Missions 1–5 reason about variables that are handed to them. `causal-lab.ts` receives a
`CausalGraph`; `causal-latent-lab.ts` receives a DAG plus the promise that some nodes are hidden;
`causal-nonstationary-lab.ts` receives the split points; `causal-feedback-lab.ts` receives the
delay structure. In each case the *units* of the system — which variables exist, at what lag, and
what counts as one mechanism — are inputs.

`generalization-lab.ts` is the nearest thing to discovery: it anti-unifies parameterized fragments
from solved development programs and measures cross-domain reuse. But it discovers **programs over
a supplied operator library**, on **supplied features**. It discovers structure, not the variables
the structure is over.

So the gap is narrow and specific: *can the system recover the variables and the lag structure of a
dynamical system from its observations, well enough that the causal reasoning already validated in
missions 1–5 works on the recovered representation?*

## 12.2 Why this is the right next mission

- It is the binding constraint on everything already built. A causal learner that needs the
  variable set is a tool for a world someone else has already described.
- It has a measurable, honest failure mode. Recovering the wrong number of variables, or the wrong
  lag, must make the downstream causal verdict *worse*, not merely different — and that is
  checkable against the ground-truth generator.
- It is falsifiable without new infrastructure: procedural generators, CPU only, the existing
  SQLite queue, no provider calls.

## 12.3 The question, operationally

Given only a multivariate time series `X[t]` sampled from a known generative system, recover:

1. the **number and identity** of the latent causal variables (a partition of observed channels,
   or identified mixtures — the generator decides which is meaningful), and
2. the **lag structure** between them,

then run interventional causal discovery on the recovered representation and compare its structural
error against running it on the true variables.

The candidate is a representation learner: lagged embedding → dimensionality/partition selection →
mechanism estimation. The baselines are the honest ones, including *the true variables*, which no
candidate can beat and every candidate must be compared against.

## 12.4 Pre-registered criteria

Fixed before the first run, at 12 seeds per family, CPU only:

```
primary    : paired t-test, per-seed downstream SHD(recovered) vs SHD(observed-channels baseline),
             alpha = 0.05, 12 seeds, families pre-declared
secondary  : sign test, reported, not decisive
tertiary   : recovered-variable count error, lag error, and the gap to the true-variable ceiling
falsifier  : on the family where the observed channels ARE the causal variables, the candidate
             must not claim extra structure: |SHD(recovered) - SHD(true)| <= 0.25, and the
             recovered count must equal the true count on at least 10 of 12 seeds
refusal    : systems the representation cannot support must be reported as unsupported, not
             given a confident wrong graph — a confident wrong answer scores worse than abstention
```

A candidate that "wins" by producing a representation the downstream learner cannot use has not
won; the primary criterion is measured **after** the causal stage, not on reconstruction error.

## 12.5 Entry point and cost

| Item | Decision |
| --- | --- |
| Module | new `src/os/causal-representation-lab.ts`, reusing `causal-lab.ts` primitives |
| Integration | same contract as the other labs: evaluation record, master-mission link, evidence, durable job through `os_research_jobs` |
| Runtime | dispatched to a child process, like every other evaluation — a lab that blocks the worker is now a bug, not a trade-off |
| Cost | CPU only, no GPU, no provider call, no paid resource |

## 12.6 What would make me abandon it

If, after the falsifier and the control family are in place, the candidate's downstream SHD is not
distinguishable from the observed-channel baseline on **any** family, then the honest conclusion is
that representation recovery is out of reach at this scale and the mission reports NOT ACCEPTED
with that evidence — the same way mission 4 did.

## 12.7 Known obstacle carried into this mission

The causal self-improvement candidate is evaluated with a 4-seed, budget-1 smoke run
(`self-improvement.ts:628`) but judged against full-study criteria — "4 seeds (pre-registered
minimum 12)". That candidate can therefore essentially never be accepted, which means the research
loop cannot promote a causal finding on its own. This is a criterion/coverage mismatch, recorded
here because Mission 6 will produce a new candidate of exactly this shape and would inherit it.
