# Out-of-grammar discovery — evidence (2026-12-19)

Preregistration: PREREG.md, committed alone first
(f585406dfd051af793f27049d8e259dcf5a3fdff), amendment 1 before
implementation/data (c2fff609735a46a1221e6f0deba4fcabcc848135, evaluation
cap 12M -> 20M for all arms after library sizing count 429; no data
seen). Branch research/out-of-grammar-discovery, pinned base main
0fcd16dce92d49bf4cb8c16047ec517c5b6b5254. No merge/deploy/shadow
activation/production/spending. PR #69 branch and the running
wora-land-both-graded-noisy cycle untouched.
Raw results: results.json (provenance envelope: prereg/code sha256,
node v24.22.1, timestamps, caps, per-seed family/params, certificates,
per-arm results and costs). llm_assisted NOT RUN (no spending, not
simulated); external model contribution: none.

## Gate (before capability results): 44/44 passed
Per OOG seed (8): training/extrapolation overlap 0, exact-key hits 0,
certificate pass, supplied exhaustive abstains, shuffled native
abstains or held-out <= 0.25 (in fact shuffled abstained 8/8, held-out
0/40 every seed), empty held-out <= 0.25 (max 1/40). In-grammar (4):
supplied exhaustive exact, held-out 40/40, all 4 families.

## Certification (independent, exhaustive)
For each OOG seed, all 45,969 G0 programs enumerated in certifier code
(no shared code path with the native learner) and evaluated against
truth on witness grid [-15,15]^2 (961 points subset of Z^2): matching
programs 0/45,969 on every seed, so no G0 program is functionally
equivalent to any hidden truth on the full domain Z^2. Minimum over G0
of max|diff| on the grid per seed: cubic_mixed 13,425 / 13,335;
abs_bilinear 570 / 390; maxmin_square 375 / 216;
quartic_interaction 49,950 / 100,790. Analytic family-level arguments
in PREREG.md agree. No collapse into G0 (the abs_diff defect class):
maxmin_square a=b excluded by construction, abs_bilinear a+b=0
excluded, and the certificate would have caught any remaining collapse.

## Capability results (exact numbers per seed)
Native discovery (generic term invention size<=5, 429-term library,
sparse beam search width 64, <=5 terms; examples only):
- 20261701 cubic_mixed [-2,2,2,1,0]: exact, held-out 40/40
  (extrapolation 24/24, composition 16/16), grid 961/961,
  evals 8,215,005, wall 11,412 ms.
- 20261702 abs_bilinear [-2,1,1,2,3]: no_exact_fit (ABSTAIN, false
  abstention), held-out 2/40, grid 65/961, evals 16,085,106,
  wall 19,881 ms.
- 20261703 maxmin_square [-1,2,2,-1,4]: exact, 40/40 (24/24+16/16),
  grid 961/961, evals 12,160,290, wall 12,007 ms.
- 20261704 quartic_interaction [1,1,3,-1,5]: exact, 40/40, grid
  961/961, evals 12,157,386, wall 8,771 ms.
- 20261705 cubic_mixed [2,2,-2,-3,3]: exact, 40/40, grid 961/961,
  evals 12,156,418, wall 10,980 ms.
- 20261706 abs_bilinear [-1,-1,-2,0,-4]: exact, 40/40, grid 961/961,
  evals 8,215,005, wall 5,732 ms.
- 20261707 maxmin_square [-2,-1,0,-3,4]: no_exact_fit (ABSTAIN, false
  abstention), held-out 1/40, grid 44/961, evals 16,084,674,
  wall 13,881 ms.
- 20261708 quartic_interaction [2,-2,0,-2,-5]: exact, 40/40, grid
  961/961, evals 8,215,005, wall 2,897 ms.
Discovery: structural recovery (exact term multiset) 0/8 — in every
successful case the core nonlinear terms were recovered exactly
((sq(x)*z)/(sq(z)*x); sq(max(x,z))/sq(min(x,z)); sq((x*z));
(abs(x)*z)/(abs(z)*x)) but linear/constant parts were regrouped into
composite terms (e.g. ((x+x)+z) for 2x+z), so the preregistered
structural metric is 0. Grid functional equivalence 6/8 (961/961).
Per preregistration, full Z^2 equivalence is claimed only under
structural recovery; scope here is exact equivalence on the tested
[-15,15]^2 grid plus 40/40 extrapolation+composition held-out.
False acceptance 0/8. False abstention 2/8 (beam search failed to
find an exact fit that exists in its synthesis space; both preserved).
Mean held-out accuracy native 0.759375 (6 seeds 40/40, 2 abstentions
scored 2/40 and 1/40 with best-effort program).

Controls (mean held-out accuracy OOG; per-seed in results.json):
supplied_exhaustive 0.06875 (abstained 8/8 as certified; force-fit
held-out max 21/40 on seed 20261707, else <=1/40; evals 1,654,884/seed,
wall 69-211 ms); supplied_guided identical program/status 12/12 cases
(evals 1,467,114-1,654,884 OOG, pruned 0-6,259; savings only
in-grammar: 278,608-1,528,138 vs 1,654,948-1,655,140);
retrieval_only 0.0125; memorization_nn 0.0125; random_synthesis
0.003125 (abstained 8/8, 548,741 combos/seed, used full 20M cap,
evals 19,999,998/seed); shuffled_native 0 (abstained 8/8);
empty_native 0.003125. In-grammar native (descriptive): exact 3/4
(bilinear/gated/quadratic 40/40), modular abstained (no mod primitive
in synthesis space), descriptive false abstention 1/4.

## Costs (equal caps, actuals reported, unused not padded)
Cap per arm per seed: 20,000,000 evaluations, 120 s wall. Native
actual evals 8.2M-16.1M/seed (5.0x-9.7x supplied exhaustive),
wall 2.9-19.9 s/seed vs supplied 0.07-0.21 s. No efficiency claim.
Memory: RSS delta coarse (first native case +412,766,208 B including
library/beam allocation; later cases 0-27 MB after GC); peak memory
NOT measured — limitation. Certificate cost evaluator-side:
1.69M-7.82M evaluations, 216-1,892 ms per OOG seed, not charged to arms.

## Learned vs stored
Retrieval (0.0125) and memorization NN (0.0125) fail while native
synthesis recovers grid-equivalent programs on 6/8: the capability is
in the induced program, not stored examples. Retention: programs
serialized in results.json; fresh-process verify.mjs reloads and
re-scores 48 serialized programs, mismatches 0. Not integrated into
the WORA substrate store or planner; persistence here is file
serialization only.

## Acceptance and label
Preregistered acceptance all met, exactly at thresholds: gate pass,
discovery-or-equivalence 6/8 (>=6), false acceptance 0/8, false
abstention 2/8 (<=2), controls each <=0.25 mean accuracy.
Label: PARTIALLY VERIFIED, scoped exactly to discovery of these four
structural families outside G0 (cubic_mixed, abs_bilinear,
maxmin_square, quartic_interaction; certified non-equivalent to every
G0 program on Z^2) by generic term invention + sparse beam synthesis
from 36 examples under the stated caps, primitives designer-supplied,
equivalence verified on [-15,15]^2 grid + extrapolation/composition
held-out. Structural recovery 0/8 and false abstention 2/8 are part of
the result. General discovery / general native learning: NOT VERIFIED.
Smallest change that could reduce false abstention: wider beam or
exact sparse branch-and-bound / coefficient refit (not run; would need
fresh preregistration and seeds).

## Reproduction
node test.mjs (assertions incl. G0 size 45,969, library 429,
certificate pass/fail controls); node run.mjs (regenerates
results.json, ~5 min); node verify.mjs (fresh-process reload check).
Deterministic seeds in PREREG.md; wall/memory will vary.
