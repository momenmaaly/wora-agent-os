# Seed-derivation + gate-statistic repair — evidence

Preregistration docs/SEED_DERIVATION_GATE_REPAIR_PREREG.md
(sha256 2f85c04762d291557f41660cb17642ccd6e30058bf378bd2da
e41559da54fd2d, 20,818 B) landed alone first on PR #69 as
9246fbcff9c0243bfd4067f95ba6d998e6426599, before runner
code or outcome data. Runner
experiments/substrate/run_seed_derivation_repair.mjs
(sha256 0ed098273ca87cc8465833f53c714d2c57381a61c8a79055c0
0e515f7c250a19, 42,192 B) differs from item17's runner only
in seed derivation, gate statistic/reporting,
provenance/labels, and store tags;
experiments/substrate/exact_fit_core.mjs reused
byte-identical (sha256 0154798d71af7b6f03997709b340b58b60d
9d59ee85948f7040fe3cdb82bbe77). Raw results
experiments/substrate/results_seed_derivation_repair.json
(sha256 96c0bea19eb670bd0189c1aae039403d165bb828c56bd3c81
f891b2d23edf4db, 4,351,935 B). Gate figures printed before
arm aggregates. No runtime code changed; planner shadow
dormant, cognitive loop default-off, no merge/activation/
deployment/production/config change, no spending.

Heads verified before prereg: PR #69 a2a7d1f (latest-per-
name 13/14 success, latest api (24) failure with an earlier
api (24) success in the same listing, undiagnosed), PR #74
108abd4 (latest-per-name 14/14 success). CI on the new
head is reported in the PR comment / cycle state; a red
check is fixed only in-branch.

## Gate (before arm results)

192/192 gate units passed under the re-registered
excess-over-mode statistic: per-unit excess exceedances
0/192, excess max 0.05, pooled excess -0.0613932292
(pooled mean shuffled force-fit 0.0288411458, 886/30720;
mean mode accuracy 0.090234375), all 4 permutations
exact-rule abstain 192/192 units, shuffled A final
acceptance 0/192, gate evaluations 980,720,600 (separate
from arm evaluations). Old statistic, descriptive only and
not gating under this registration: per-unit mean
exceedances over 0.25 = 1/192, primary single-draw
exceedances 2/192, primary max 0.5, max over 768 draws
0.5. The old-statistic exceedance unit is clean index 2
(derived seed 2706410045): all 4 permutations force-fit
accuracy 0.5, mode accuracy 0.45, excess 0.05 — again a
mode-concentration unit, exact abstention held. The other
primary exceedance is clean index 61 (seed 591065632,
primary 0.325, mean 0.13125, mode 0.175, excess -0.04375).
Invariants 400/400, including derived seeds matching the
registered SHA-256 formula 192/192, distinct 192/192, and
first-parameter counts matching the preregistration
design-input table for OOG and clean.

## Acceptance (A only)

Label: NOT VERIFIED as scoped. Item 3 (exercised) failed;
all other items passed.

1. Gates 192/192, pooled excess -0.0613932292 <= 0.25,
   shuffled A final 0/192: pass.
2. Invariants 400/400 + seed/diversity checks: pass.
3. Exercised: OOG stage-1 false acceptance 3/80 (minimum
   3, met exactly, all step_select, all vetoed by A) but
   clean ambiguity-triggered 0/64 (minimum 1): FAIL. The
   ambiguity path was exercised once in the run, on
   continual task A (below), not on clean data, so the
   registered clean minimum is unmet and no re-scoping is
   applied after data.
4. OOG A final false acceptance 0/80, Wilson95 [0, 0.0458];
   step_select 0/32 Wilson95 [0, 0.1072]; cubic_cross,
   abs_diff, mod5_linear each 0/16; shuffled A final 0/192:
   pass. Stage-1 false accepts (all gated programs with
   truth parameters, all follow-up-triggered, all vetoed):
   index 22 seed 1072563487 step_select [2,3,2,-4] train
   MAE 0.3611 margins 28/28 probeMAE 1.125 pool 120
   queries 16; index 64 seed 3505237781 step_select
   [1,2,2,5] train MAE 0.1111 margins 29/29 probeMAE
   1.8125 pool 127 queries 16; index 67 seed 1260031535
   step_select [1,2,-1,-5] train MAE 0.0556 margins 36/36
   probeMAE 1.875 pool 125 queries 16. Paired references on
   the same seeds: S_old final false acceptance 2/80, N
   2/80, R 2/80 (each 8 queries/search; A spent 16 on each
   of the 3 spending searches, follow-up triggered 3/3).
   Ambiguity triggered 0/80 OOG.
5. Clean A final acceptance 64/64 (stage-1 64/64,
   program-margin 56/64, exact abstain 0/64, distinct exact
   signatures 1 on all 64, ambiguity triggered 0/64,
   queries 512): pass on acceptance; the trigger count is
   the item-3 failure above. S_old/R 64/64, N 62/64
   descriptive.
6. Noisy A final acceptance 31/32 (>= 28), stage-1 31/32,
   program-margin 28/32, exact abstain 32/32, ambiguity
   triggered 0/32, queries 248; accepted held-out MAE A 0
   vs retrieval-only 557.6573, empty 572.4347, baseline
   567.1056 over accepted tasks: pass. Sole A reject: noisy
   index 1 seed 269564763 modular [3,-3,5,11,-2], best
   modular [3,-3,4,11,-1], train MAE 0.2778, margins 0/0,
   zero probes (near-fit ambiguity, out of trigger scope).
   S_old/R 31/32, N 29/32 descriptive.
7. Continual A final A-task 16/16, B-task 16/16,
   forgetting 0 on 16/16, retention identical 16/16,
   queries 256. Ambiguity triggered once: sequence index
   14 seed 879824750 task A, truth modular [-2,3,-2,11,-3],
   representatives modular [-2,3,-3,11,-2] and
   [-2,3,-2,11,-3], 8 probes, pairs separated 1/1, unique
   survivor = truth, accepted program changed from stage-1
   best, held-out exact 40/40 before and after B. S_old/R
   A-task 15/16 (that sequence abstained), B-task 16/16;
   N 15/16 + 14/16. Shuffled-B A final 0/16. Continual
   label remains as previously scoped.
8. Descriptive rates/costs: oracle queries total A 1064
   (OOG 48, clean 512, noisy 248, continual 256) vs S_old
   1032, N 1032, R 1032. Native evaluations (incl. held-out
   applications) A 569,221,561, S_old 567,566,429, N
   567,734,468, R 567,734,724; gate evaluations
   980,720,600 separate. Controls mean held-out accuracy:
   OOG retrieval 0.0228 / empty 0.0163 / baseline 0.0113;
   clean 0.0437 / 0.0156 / 0.0379; noisy 0.0289 / 0.0125 /
   0.025. llm_assisted NOT RUN (no-spending; never
   simulated, reason in raw JSON).

## Reading

Seed decorrelation worked as designed for the OOG side:
first parameters varied in every family group, stage-1
false accepts appeared at 3/80 (item17 correlated block:
0/80), and A's octant-adaptive follow-up vetoed all 3
where S_old/N/R each finally accepted 2/80 on the same
seeds — the S3 discrimination half of A is now exercised,
at 16 queries per spending search vs 8. The clean
ambiguity half remains unexercised on clean data for the
second consecutive cycle (0/64 here, 0/64 item17) despite
clean modular first parameters spanning all 6 values and
exactFitCount up to 8 with a single distinct signature on
every clean task: ambiguous distinct-signature exact fits
are rarer in this generator than the recorded 2/11 clean
modular rate suggested, or depend on parameters beyond the
first. The single continual trigger resolved exactly as
registered (unique survivor = truth, 40/40), which is
mechanism evidence but does not meet the registered clean
minimum. Per the preregistration, the next mainline step
changes question — acceptance-rule falsifier or
refoundation thin-host design, pre-registered — rather
than another seed re-draw. The excess-over-mode gate
passed with max excess 0.05 while the old statistic would
again have failed 1/192 units on a mode-concentration
unit; whether that repair is legitimate is Instinct's
call (item18), with both statistics reported.

Four capabilities, separately: storage/retrieval labels
unchanged (retention identical 16/16 continual and all
single-task retentions identical, infrastructure only);
acquisition: probe/oracle cost counted above, mechanical;
native learning: NOT VERIFIED, no upgrade from this cycle.
Infrastructure progress: seed-derivation and gate-statistic
repairs are evaluation-infrastructure fixes, not cognitive
progress. Cognitive progress: none claimed beyond the
scoped, still-unverified A mechanism.
