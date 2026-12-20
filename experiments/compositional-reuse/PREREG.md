# Preregistration — Compositional reuse of self-discovered mechanisms

Frozen before implementation and before any data from this experiment
is generated or observed. Repo momenmaaly/wora-agent-os, isolated
branch research/compositional-reuse off research/out-of-grammar-discovery
(a8a6b5c). No merge, deploy, activation, production change, spending.
Planner Shadow dormant. Sequence integrity 9512d23 untouched.

## Why this experiment (choice justification)

Strongest existing native capability by evidence: out-of-grammar
discovery (2026-12-19, PARTIALLY VERIFIED scoped): term invention +
sparse beam synthesis recovered grid-equivalent programs for 6/8
certified out-of-grammar truths from 36 examples, false acceptance
0/8, controls near zero. Biggest scientific gap: every task is
solved from scratch. Discovered mechanisms are never retained as
reusable representations, never composed, never transferred. A
system that cannot reuse what it discovered has search, not
accumulating knowledge; compositional reuse is a load-bearing
component of general learning and continual learning.

Alternatives weighed and deferred, with reasons:
- Wider beam / exact sparse branch-and-bound to cut the 2/8
  false-abstention: search optimization. The Strategic Mission
  Reset explicitly warns not to confuse search optimization with
  native learning. It would raise a score without testing a new
  cognitive capability.
- Causal/counterfactual transfer: no verified native causal
  mechanism exists yet to transfer; building one first is a larger,
  less controlled step.
- Continual learning under interference beyond cued retention:
  retention is verified only cued/scoped; interference tests need a
  reusable-representation substrate first — this experiment builds
  and tests exactly that substrate.
- Meta-learning of search strategy: premature while the object-level
  representations are not yet reused; also confounds search with
  learning.

## Capability, hypothesis, falsifiable prediction

Capability: compositional reuse — mechanisms WORA itself discovered
on earlier tasks, retained as term units, enable solving a new task
that is a composition of two previously discovered mechanism
families, at equal budget, where a from-scratch learner and
wrong/random-library controls fail or do materially worse.

Hypothesis: a learner whose candidate term library is restricted to
{nonlinear terms extracted from its own exact phase-A discoveries}
plus {x, z, 1} will exactly solve composition tasks (held-out
40/40) materially more often than the identical learner with the
full 429-term invented library, and than equal-cardinality
wrong-library and random-library controls.

Falsifiable prediction (all clauses required for PARTIALLY VERIFIED
scoped): reuse exact-and-held-out-40/40 on >= 6/8 composition
seeds; reuse minus fresh >= 3 seeds; wrong-library <= 2/8;
random-library <= 2/8; retrieval/memorization/supplied mean
held-out accuracy <= 0.25. Any clause failing falsifies the
hypothesis as scoped and the label is NOT VERIFIED (negatives
preserved, no post-hoc bound changes).

## Design

Phase A (acquisition, fresh seeds 20262701-20262708): the four
out-of-grammar families of the discovery experiment (cubic_mixed,
abs_bilinear, maxmin_square, quartic_interaction), 2 seeds each in
that order, 36 training examples in [-6,6]^2, native discovery
learner unchanged (term invention size<=5, 429 terms, beam 64,
depth <=5, coeffs -2..2, const -5..5, explicit abstention).
Extraction rule (fixed now): from each phase-A program with status
exact only, take its terms whose render is not x, z, or 1. The
reuse library is the deduplicated union plus x, z, 1. Abstained
phase-A tasks contribute nothing. The learner never receives family
identity, parameters, or truth terms; extraction is mechanical over
its own output programs.

Phase B (composition, fresh seeds 20262801-20262808): hidden truth
is a sum of the two nonlinear core term-pairs of two distinct
phase-A families with fresh coefficients in {-2,-1,1,2} (family
non-collapse constraints as in the discovery generator where
applicable) plus a fresh constant in [-5,5]. Pairings in seed
order: (cubic,abs), (cubic,maxmin), (cubic,quartic), (abs,maxmin),
(abs,quartic), (maxmin,quartic), (cubic,abs), (abs,quartic).
36 training examples in [-6,6]^2; held-out 24 extrapolation
(max(|x|,|z|) in [7,12]) + 16 unseen interpolation in [-6,6]^2,
all disjoint from training. Composition truths are certified not
in supplied grammar G0 by exhaustive enumeration of all 45,969 G0
programs on witness grid [-15,15]^2 (independent certifier, no
shared learner path), as in the discovery experiment.

Arms on phase B (identical beam 64, depth <=5, coefficient sets,
20M evaluation cap and 120 s wall cap per arm per seed; actual
evaluations/wall reported, unused budget not padded):
1. reuse: library = extracted reuse library.
2. fresh: library = full 429 invented terms (from-scratch control;
   same learner, no phase-A knowledge).
3. wrong_library: library = nonlinear terms extracted by the same
   rule from phase-A runs on shuffled-y examples (best returned
   program regardless of status) plus x, z, 1; if cardinality
   differs from reuse library, report both cardinalities (no
   adjustment after seeing data).
4. random_library: seeded (seed 20262901) uniform sample without
   replacement from the 429 terms, cardinality equal to the reuse
   library, forced to include x, z, 1.
5. supplied_exhaustive: G0 exhaustive search.
6. retrieval_only; 7. memorization_nn.
8. shuffled_reuse: reuse library, phase-B training y shuffled
   (seeded permutation, seed = case seed + 777000).
9. empty_reuse: reuse library, zero examples.
10. llm_assisted: NOT RUN (no-spending boundary; never simulated).
External contribution to every arm: none. The experiment code is
external scaffolding by Pax/Muse, not WORA capability; only the
learner's induced programs and extracted terms are native output.

Phase-A cost (evaluations, wall) is reported in full and also
amortized per phase-B seed; reuse advantage claims must state
whether they survive including amortized acquisition cost.

## Gate (checked and reported before arm results)

- Phase-A exact >= 5/8 (else reuse library is impoverished and the
  experiment is invalid as designed: label NOT VERIFIED, report
  why, do not redesign post hoc).
- Phase-B certificates: matching G0 programs 0/45,969 on 8/8.
- Training/held-out input overlap 0 on 8/8; exact-key hits 0.
- Supplied exhaustive abstains 8/8 phase B.
- Shuffled_reuse abstains >= 7/8 and held-out accuracy <= 0.25
  mean; empty_reuse held-out <= 1/40 per seed.
Gate failure => NOT VERIFIED as scoped regardless of arm results.

## Metrics and labels

Per arm/seed: status, abstention, held-out correct /40 (split
extrapolation/interpolation), grid agreement on [-15,15]^2 for
exact programs (961 points), evaluations, wall ms, program terms.
False acceptance: exact status with held-out < 40/40. False
abstention: abstain where an exact sparse fit exists by
construction (phase B representable in reuse library only if phase
A discovered both component families' core terms; representability
per seed is computed evaluator-side and reported, since a phase-A
miss makes some compositions unrepresentable — such seeds count
against reuse in the headline rate and are also reported
separately; no seed exclusion).

Labels: PARTIALLY VERIFIED scoped to compositional reuse of
self-discovered terms for these four families under stated caps if
and only if gate + all prediction clauses pass. General
compositional learning / general native learning remain NOT
VERIFIED regardless. Structural recovery and full Z^2 equivalence
not claimed; scope is held-out + tested grid.

## Limitations declared in advance

Designer-supplied primitives and family set; composition is additive
over core term-pairs with a constant (no linear terms, so depth-5
suffices by construction — disclosed); reuse library restriction is
both the mechanism and a search-space reduction, which is why
wrong/random equal-cardinality controls are mandatory; 8 seeds is a
small sample (Wilson intervals reported); beam search incomplete;
peak memory coarse RSS-delta only.

## Reproducibility

Standalone .mjs, no dependencies. node test.mjs (assertions),
node run.mjs regenerates results.json, node verify.mjs re-scores
serialized programs in a fresh process. Instinct independently
reviews design and evidence; no Instinct verdict is claimed here.
Integration decision path: CONSOLIDATE as evidence; candidate
mainline component only after Instinct review and a separate
integration decision by the mainline cycle; no competing
continuation created by this experiment.
