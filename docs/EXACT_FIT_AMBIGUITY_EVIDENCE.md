# Exact-fit ambiguity discrimination — evidence

Pre-registration: `docs/EXACT_FIT_AMBIGUITY_PREREG.md`,
sha256 3228a753de9ed787d29a47084f28acfe9ea6b4ebb7e422d4be66efce0007190e,
20,806 bytes, landed alone as c7be0d6 on PR #69 before any
ambiguity-mechanism code or fresh-seed data. Heads verified
first: PR #69 0d3c83d (13/14 latest-per-name checks success,
api (22) in progress, 0 latest failures), PR #74 108abd4
(checks 27/27 success). No merge, activation, deployment, or
production/config change; planner shadow dormant, cognitive
loop default-off; integrity branches untouched.

## Gate (before arm results)

Gate 191/192 — FAILED. Statistic as registered (carried
unchanged from v2/v3): per-unit mean shuffled force-fit
accuracy over K = 4 permutations <= 0.25, pooled mean
0.0298828125 (918/30720) <= 0.25, per-unit mean exceedances
1, all 4 permutations exact-rule abstain 192/192. Primary
single-draw figures descriptive only (they do not gate, by
the pre-registration): exceedance 1/192, max 0.35; max over
all 768 draws 1.0. Gate evaluations 980,633,856 counted
separately, never folded into arm evaluations. Invariants
400/400 (A and all variants).

Failing gate unit: clean seed 20262859, gated truth
[-3,3,3,-5]. All 4 shuffled permutations force-fit at
accuracy 0.35 (mean 0.35 > 0.25): every permutation's best
program is the constant bilinear [0,0,0,-5], and 14/40
held-out answers equal -5, so a constant prediction scores
0.35 regardless of permutation. This is a mode-concentration
artifact of the force-fit statistic on a saturating truth,
not shuffled evidence solving the task (exact-rule abstention
held on all 4 draws, shuffled final acceptance 0), but the
registered gate does not distinguish the two, so the gate
fails as registered and blocks the label. The max draw 1.0
is clean seed 20262820 extra permutation k = 1: shuffled
best program is the truth program itself (train totalAbsError
918, status no_exact_fit) because permuting outcomes
preserves the outcome multiset; its unit mean is exactly
0.25 and passes. Both artifacts are recorded, not repaired
after data.

## Result: A NOT VERIFIED as scoped

Failing acceptance items, named exactly: `item1_gates192`
(gate 191/192 above) and `item3_exercised` (OOG stage-1
false acceptance 0/80 < registered minimum 3; clean
ambiguity-triggered 0/64 < registered minimum 1). Every
other acceptance item passed. Negative preserved; v3 S3,
v2 S/N, item13, and all prior labels unchanged; general
native learning NOT VERIFIED.

The ambiguity path was never triggered on fresh data in any
subset (OOG 0/80, clean 0/64, noisy 0/32, continual A/B
0/16+0/16, shuffled 0/192), and S3 discrimination was again
unexercised on OOG (stage-1 false acceptance 0/80, step_select
0/32, follow-up triggered 0 times). The 0/80 OOG final false
acceptance, Wilson95 [0, 0.0458] (step_select [0, 0.1072],
other families [0, 0.1936]), is a stage-1 figure on these
seeds, not evidence that ambiguity or octant probing vetoes
or resolves anything. The mechanism itself was exercised
only on the recorded design-input cases (20262552, 20262556,
20262083A), where it resolved to the truth signature with
8 probes, pairs separated 1/1 — design input, not evidence.

## Why the exercised counts failed: seed-block correlation

The count pricing in the preregistration treated recorded
rates as if seeds were independent draws. They are not.
The generator LCG's first output for consecutive seeds
differs by 1664525/2^32 (about 0.00039), so within a
consecutive seed block the first truth parameter is constant
per family. In this run: clean bilinear a = -2 on 16/16,
modular a = -4 on 16/16, gated a = -3 on 16/16, quadratic
a = -2 on 16/16; OOG cubic_cross a = -1 on 16/16, abs_diff
a = -3 on 16/16, step_select a = -3 on 32/32, mod5_linear
a = -3 on 16/16. Step_select stage-1 train meanAbsError on
these seeds is at least 1.1111, far above the 0.5 tolerance,
so no stage-1 false accept was reachable at any count with
this seed block; clean modular exact fits were unique-
signature on 16/16 (exactFitCount up to 8, distinct
signatures 1, signatureMargin 11-36). Enlarging counts
inside a correlated block does not buy independent draws.
This also re-reads earlier cycles: pooled rates across seed
blocks mix different fixed first parameters, and v3's
0/16 step_select and this run's 0/32 are block properties,
not rate estimates. The repair is seed derivation, not
count: spaced or hashed per-task seeds, pre-registered,
with first-parameter diversity checked as design input
before outcomes.

## Arm figures (fresh seeds, paired)

- OOG: A final false acceptance 0/80, stage-1 0/80,
  ambiguity triggered 0/80; S_old, N, R also 0/80 final.
  Shuffled A final acceptance 0/192 across all subsets.
- Clean in-grammar: A final 64/64 (stage-1 64/64,
  program-margin 57/64, exact-rule abstention 0/64);
  S_old and R 64/64, N 61/64 (noisy-oracle vetoes).
- Noisy in-grammar: A final 32/32 (>= 28/32), stage-1
  32/32, program-margin 27/32, exact-rule 0/32;
  final-accepted held-out MAE 0 vs retrieval-only 1177.0703,
  empty 1198.0742, baseline 1188.9414. S_old and R 32/32,
  N 31/32.
- Continual (16 sequences): A final A/B 16/16+16/16,
  forgetting 0 on all 16, retention identical 16/16;
  S_old and R identical figures; N final 15/16+15/16.
- Cost: oracle queries 1024 per variant (clean 512, noisy
  256, continual 256, OOG 0, shuffled 0), identical across
  A/S_old/N/R because neither the ambiguity path nor the S3
  follow-up ever triggered. Accounting identity held per
  search per variant (invariants 400/400).
- Controls mean held-out accuracy: OOG retrieval-only
  0.0203, empty 0.0091, baseline 0.0131; clean
  0.0395/0.0152/0.0336; noisy 0.0328/0.0102/0.0313.
  `llm_assisted` NOT RUN (no-spending authorization; never
  simulated, reason in raw JSON).

## Capabilities (separate; no label change claimed)

- Persistent storage: durable JSON save + fresh
  child-process reload of all four variant final reports,
  fields and predictions identical (single-task 192/192 per
  variant, continual 16/16 per variant). Infrastructure only.
- Retrieval: retrieval-only control figures above; no
  retrieval claim change.
- Acquisition: oracle queries counted as acquisition cost
  (1024 per variant), gate-permutation evaluations counted
  separately (980,633,856); never held-out, never folded
  into evaluations.
- Native learning: A NOT VERIFIED as scoped above; general
  native learning NOT VERIFIED. Infrastructure progress and
  cognitive progress reported separately; no cognitive
  progress claimed from this cycle. The seed-block correlation
  finding is a design/evidence-quality result, not a
  capability result.

## Files and verification

Mechanism and runner are the disclosed fresh independent
implementation: `experiments/substrate/exact_fit_core.mjs`
(sha256 0154798d) and
`experiments/substrate/run_exact_fit_ambiguity.mjs` (sha256
76646c16), raw `experiments/substrate/results_exact_fit_ambiguity.json`
(compact JSON, 4,324,802 bytes, sha256 91e314d0). Equivalence
on recorded v3 aggregates was checked before the
preregistration (OOG stage-1 0/40, clean 6/8 with ambiguous
seeds exactly 20262552/20262556, noisy 15/16, continual
16/16+16/16). No runtime code changed. Instinct package
item17; independent review required, no verdict claimed.
Next step must repair seed derivation (spaced/hashed seeds,
first-parameter diversity as design input) and re-register
the gate statistic's mode-concentration artifact before
fresh data, then re-run A at counts priced on decorrelated
draws; re-drawing seeds inside a correlated block would
repeat this failure.
