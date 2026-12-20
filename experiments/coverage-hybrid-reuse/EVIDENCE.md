# Evidence — Coverage-first acquisition + hybrid compositional reuse (v2)

Preregistration frozen alone at 8cbf4a654303363cf1c577f70b773dd415bc81b1
(experiments/coverage-hybrid-reuse/PREREG.md, sha256
daca6e1caeeb5a0347a236bd19a3cc2e1ffb9926d5be8303a052bb74a0e2e8c5,
23,850 B), base research/compositional-reuse 7db673e. Implementation
landed before data at c05d3be; two implementation fixes landed before
the reported run: d489c25 (acquisition-loop termination, below) and
ab8b4d4 (peak-RSS property, below). Reported run implementation commit
ab8b4d4b324a7316d51ff44df803d02f3f0d1b3f, run
coverage-hybrid-v2-2026-12-20T17:26:19.144Z, node v24.22.1, linux x64,
4 CPUs. results.json sha256
a5db577bdd834a4c92d706e457b54137b432e909291233878a02d0b1c3840609.
node test.mjs: all assertions passed. node verify.mjs: programs
checked=185 mismatches=0. No merge, activation, deployment, production
change, or spending. Planner Shadow dormant. llm_assisted NOT RUN
(no-spending boundary, never simulated); external-model contribution to
every arm: none. Experiment code is external scaffolding; only induced
programs and extracted terms are native output.

Implementation defects, disclosed, protocol unchanged: (1) first run
aborted after 14 acquisition presentations (progress counts only, no
status/accuracy printed, no composition data) when the acquisition
while-loop spun forever once the uncovered family had exhausted its 8
attempts while covered families had attempts < 8; fixed at d489c25,
rerun with identical frozen seeds. (2) first complete run recorded
peakRssBytes=0 for every child (process.resourceUsage().maxrss instead
of .maxRSS); fixed at ab8b4d4 and the whole experiment rerun with
identical frozen seeds. Deterministic outcomes (statuses, solves,
evaluations) are identical between the two complete runs; only wall
time and peak memory differ. Numbers below are the rerun. (3) Seed
audit: acquisition first-parameter audit matches the preregistration
exactly and 114/114 derived seeds are distinct; composition
first-coefficient distinct counts computed by the runner are
3,2,3,3,3,2 vs preregistration audit text 3,2,3,2,3,2
(abs_bilinear+maxmin_square pair). Seeds are frozen by formula
regardless of audit values; no outcome selection.

## Gate (printed before arm accuracy): PASS

- Certificates: 38/38 truths (14 acquisition presented + 24
  composition), 0/45,969 G0 programs matching each on [-15,15]^2.
- Training/held-out overlap 0 and exact-key held-out hits 0, every task.
- supplied_family abstains on 14/14 acquisition and 24/24 composition.
- Empty pooled held-out accuracy 0.00625 <= 0.025 (960 points);
  per-pair 0.0125/0.00625/0/0.0125/0/0.00625 <= 0.0625.
- Shuffled pooled mean excess-over-mode -0.08021 <= 0.025; per-pair
  mean excess -0.09375/-0.05625/-0.125/-0.0625/-0.09375/-0.05 <= 0.05;
  shuffled abstains 24/24 >= 21/24; shuffled mean accuracy 0.00625
  <= 0.25.
- Invariants: hybrid output identical to reuse output on every seed
  where reuse accepts, fallback iff reuse abstains; wrong/random/reuse
  cardinalities exactly equal (29/29/29; wrong raw 60, seeded subsample
  adjustment); no cap exceeded (20M evaluations / 120 s per attempt
  and arm-seed, hybrid stages sharing one cap); seed derivation
  re-verified in-runner; storage reload-verified; serialized programs
  re-scored fresh-process 185 checked, 0 mismatches.
- Exit status 0 (gate pass).

## D — discovery coverage: NOT VERIFIED as scoped

Attempts/exact/core-covered per family: cubic_mixed 1/1/yes,
abs_bilinear 2/2/yes (first exact program missed a core render,
extraction gap, acquisition correctly continued), maxmin_square
3 attempts (no_exact_fit, no_exact_fit, exact)/yes,
quartic_interaction 8 attempts (ambiguous_exact_fits once, exact 7
times)/NO. Total 14 presentations. D falsified as scoped: quartic was
never core-covered within 8 attempts — not a search failure (7/8 exact,
grid 961/961, held-out 24/24 each) but an extraction/representation
gap: every exact quartic program contained sq((x*z)) and encoded the
b*(x*z) component through compound terms such as ((1+x)*z),
((x+x)*z), ((x*z)-x); the core render (x*z) was never extracted.
Structural recovery 0/14 acquisition programs. Width-256 diagnostic
(descriptive, separate cost 174,607,738 evaluations / 92.3 s, peak RSS
959–999 MB): maxmin attempts 0 and 1 still no_exact_fit at width 256
(deeper search limit; representation excluded by construction);
quartic attempt 0 still ambiguous_exact_fits (identifiability).
Diagnostic triggered 3 times, rescued 0.

## R — reuse: NOT VERIFIED as scoped

Reuse-only exact-solves 18/24 (Wilson95 [0.551, 0.880]), meeting the
>=18/24 count, wrong-library 0/24, random-library 0/24 (per-pair 0/4
everywhere), supplied/retrieval/memorization mean accuracy
0.00417/0.00625/0.03854 aggregate and <=0.075 per pair, reuse false
acceptance 0/24. Two clauses fail: per-pair reuse is
cubic+abs 4/4, cubic+maxmin 4/4, cubic+quartic 3/4, abs+maxmin 4/4,
abs+quartic 2/4, maxmin+quartic 1/4 (required >=3/4 every pair), and
reuse minus from-scratch is 18-12=6 < 9 required (from-scratch 12/24,
Wilson95 [0.314, 0.686], was stronger than the v1 prior). Representable
seeds 12/24 by the pre-registered render rule (quartic uncovered, as
priced: exactly the 12 quartic-pair seeds); reuse solved 12/12
representable and 6/12 unrepresentable — the render-based
representability rule understates functional representability, since
compound library terms span the missing (x*z) component on half the
quartic-pair seeds. All 6 reuse failures are quartic-pair
no_exact_fit abstentions; no false acceptance anywhere. Reuse
structural recovery 6/24. Reuse library: 29 terms extracted from 11
exact acquisition programs.

## H — hybrid miss-recovery: PARTIALLY VERIFIED scoped

Hybrid exact-solves 21/24 (Wilson95 [0.690, 0.957]) >= 20/24 and
>= reuse-only 18/24; hybrid minus from-scratch 21-12=9, meeting the
>=9 clause exactly; fallback triggered 6/24 (>=2 exercised minimum),
rescued 3/6 (the other 3 fallback searches abstained no_exact_fit,
matching from-scratch on those seeds); hybrid false acceptance 0/24.
Per-pair hybrid: 4/4, 4/4, 4/4, 4/4, 2/4, 3/4. The abstention-triggered
fallback mechanism was genuinely exercised and recovered half its
misses; the 3 unrescued seeds are full-library search misses, not
fallback-trigger failures. Scope: four designer-supplied-primitive
families, additive core-pair compositions, stated caps. This is not
evidence of general compositional or native learning.

## C — amortised cost: PARTIALLY VERIFIED scoped

Complete accounting (library construction 229,878 evaluations counted
once in every native arm-seed child; wall is child end-to-end; peak
RSS is child maxRSS): acquisition 166,359,198 evaluations / 70,466 ms
child wall over 14 attempts (peak RSS max 588.5 MB); storage 343 bytes
serialized library, 0.24 ms write+read+reload-verify, 29 evaluations
(renders verified); maintenance 41 term examinations / 0.40 ms over 11
additions. Fixed cost 166,359,268 evaluations / 70,467 ms. Hybrid
marginal 5,042,131 evaluations / 2,094 ms per task; amortised hybrid
at 24 tasks 11,973,767 evaluations / 5,030 ms per task, below
from-scratch 15,432,058 evaluations / 6,804 ms per task in both
measures. Break-even N* = 17 tasks (evaluations), 15 tasks (wall).
Reuse-only marginal 1,241,662 evaluations / 437 ms per task, peak RSS
max 167.6 MB; hybrid peak RSS max 633.8 MB; from-scratch 592.5 MB;
wrong/random/shuffled ~167–170 MB. Wrong-library construction cost
225,188,028 evaluations / 105.4 s reported separately (control
construction, not learner cost). No memory-superiority claim: hybrid
peak memory exceeds reuse-only because fallback runs full discovery.

## Labels and failure classification

Gate PASS. D NOT VERIFIED as scoped (learner extraction/representation
gap on quartic; maxmin deeper search limit and quartic identifiability
per diagnostic). R NOT VERIFIED as scoped (per-pair quartic clauses and
margin clause; learner search miss on unrepresentable quartic pairs,
compounded by D's extraction gap; from-scratch stronger than prior).
H PARTIALLY VERIFIED scoped. C PARTIALLY VERIFIED scoped. Overall NOT
VERIFIED as scoped (overall requires gate + D + R + H). General
compositional learning, general discovery, and general native learning
remain NOT VERIFIED. Storage/retrieval/acquisition/native learning are
distinct: acquisition D failed as scoped, library storage is
infrastructure under C, reuse/hybrid composition R/H labelled above;
no retrieval-as-learning claim. Negatives preserved; no bound changed,
no seed excluded or re-drawn.

## Mainline integration decision

CONSOLIDATE as evidence on research/coverage-hybrid-reuse; do not merge
and do not spawn an isolated-branch continuation. The hybrid
abstention-triggered fallback is a candidate cognitive mechanism for
the mainline track only after Instinct review (item24) and an
extraction-canonicalisation repair, because D shows extracted terms
are not yet canonical mechanisms: exact programs encode components
through compound terms, so a library keyed by renders both misses
coverage (quartic (x*z)) and understates functional representability.
Next step (single mainline continuation): pre-registered
extraction-canonicalisation + retention test — canonicalise extracted
terms by signature/algebraic normal form so coverage is functional,
reload the serialized library in a fresh process, and run fresh-seed
compositions (retention/reuse unseen) with the same controls and
complete cumulative cost accounting; no activation, Planner Shadow
dormant, PR #74 remains high-risk Instinct-first.
