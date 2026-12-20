# Evidence — Extraction canonicalisation + retention reuse

Preregistration frozen alone at af0a29909a64af4df5ee29a0346af6573d2d378c
(experiments/extraction-retention/PREREG.md, sha256
4b236ebd08bd23b0c1428a3eb5025b32edc9d1aaf6eddbc21d79f137423269a6,
24,391 B) on base research/coverage-hybrid-reuse
7d5c0006a77e050c9db39125842580d922152aca. Implementation landed before
data at 10408c7d91ff803d3c99528c2b45ac54c9bdc6dc (one push attempt
interrupted by service restart, verified absent at head af0a299,
retried once). Reported run
extraction-retention-2026-12-20T18:56:11.568Z, node v24.22.1, linux
x64, 4 CPUs. Retained artifact
experiments/coverage-hybrid-reuse/results.json sha256 a5db577b.
results.json sha256
6e540eb7d87980f4e1484cf288da1882daf52823db36dee6a9b21995001ff5d7.
node test.mjs: all assertions passed (incl. parser round-trip
429/429, expansion examples fixed in PREREG.md, custom-atom library).
node verify.mjs: programs checked=395 mismatches=0. No merge,
activation, deployment, production change, or spending. Planner
Shadow dormant. llm_assisted NOT RUN (no-spending boundary, never
simulated); external-model contribution to every arm: none.
Experiment code and the canonicaliser algebra are external
scaffolding; only induced programs and extracted/canonicalised terms
are native output. PR #77 CI on head 7d5c000: at freeze latest-per-
name 10 success / 4 in progress / 0 failures; later check showed
latest-per-name 13 cancelled + 1 success (Vercel Preview Comments),
so final PR #77 CI is NOT VERIFIED here; cancelled is not a failure
from these files and no in-branch fix was made for it.

## Gate (printed before arm accuracy): PASS

- Certificates: 48/48 composition truths, 0/45,969 G0 matches each.
- Training/held-out overlap 0 and exact-key held-out hits 0, every seed.
- supplied_family abstains 48/48.
- Empty pooled held-out accuracy 0.00677 <= 0.025 (1920 points);
  per-pair max 0.025 <= 0.0625.
- Shuffled pooled mean excess-over-mode -0.07604 <= 0.025; per-pair
  max -0.04063 <= 0.05; shuffled abstains 48/48 >= 42/48; shuffled
  mean accuracy 0.00521 <= 0.25.
- Invariants: exact re-expression 11/11 programs 961/961; storage
  reload signature-verified; tamper copy rejected; hybrid identical
  to reuse_canonical on accept, fallback iff abstain; wrong/random/
  canonical cardinalities exactly equal (13/13/13); no cap exceeded
  (20M evaluations / 120 s per arm-seed, hybrid stages sharing one
  cap); seed derivation re-verified (audit first coefficients match
  PREREG.md exactly); verify 395 programs 0 mismatches. Exit 0.

## K — functional coverage: PARTIALLY VERIFIED scoped

Canonical library: 13 terms — (abs(x)*z), (abs(z)*x), (sq(x)*z),
(sq(z)*x), (x*z), 1, sq((x*z)), sq(max(x,z)), sq(min(x,z)), sq(x),
sq(z), x, z — from the 11 exact v2 acquisition programs, vs the
29-render library. All 8 core renders present, including (x*z),
which render extraction never produced in 8 quartic attempts.
Atoms added vs render library: (x*z), sq(x), sq(z). 19 compound/
linear renders removed (e.g. ((1+x)*z), ((x+x)*z), ((x*z)-x),
sq((abs(x)+z)), ((x-1)-1)). Canonicalisation cost 280,000
evaluations (429-term signature index 429*625 + distinct atom
signatures), 82 ms child wall. Scope: extraction of what v2 acquired,
given designer-supplied generic algebra; v2 acquisition D remains
NOT VERIFIED as scoped and is not repaired retroactively.

## S — storage/retrieval: PARTIALLY VERIFIED scoped (infrastructure)

Serialized canonical library 141 B (sha256 7824f10a), reload in a
fresh child process signature-verified 100% (16,250 evaluations),
tamper copy (first nonlinear render replaced by abs(x)) rejected,
exact-render retrieval agreement 429/429 over all v2 library renders
(13 hits). Infrastructure only, never learning evidence. Retention
here is file-based cross-process/cross-experiment reuse; no
forgetting or interference test was run.

## R — retention reuse: PARTIALLY VERIFIED scoped

Reuse_canonical exact-solves 47/48 (Wilson95 [0.891, 0.996]),
per-pair 8,7,8,8,8,8 (required >= 36/48 and >= 6/8 per pair);
margin over from-scratch 28/48 is 19 >= 18; ablation gain over
reuse_render 35/48 is 12 >= 4 (render per-pair 8,6,4,7,5,5);
wrong-library 0/48, random-library 0/48 (per-pair 0/8 everywhere);
supplied/retrieval/memorization mean accuracy
0.00885/0.00677/0.02969 aggregate, per-pair max 0.05938;
false acceptance 0/48. Representable: canonical 48/48 (solved
47/48), render 24/48 (solved 21/24 representable, 14/24
unrepresentable). Structural recovery 44/48 canonical vs 8/48
render vs 1/48 from-scratch. The single reuse failure is seed index
13 (cubic+maxmin), no_exact_fit abstention — a beam search miss at
depth 5, not a coverage gap; no false acceptance anywhere. Scope:
four designer-supplied-primitive families, additive core-pair
compositions, canonicaliser scaffolding, carried acquisition,
stated caps. Not evidence of general compositional/native learning
or general retention.

## H — hybrid: NOT VERIFIED as scoped (unexercised fallback)

Hybrid_canonical exact-solves 47/48 (Wilson95 [0.891, 0.996]),
>= reuse_canonical, margin over from-scratch 19 >= 18, false
acceptance 0 — but fallback triggered only 1/48 (< 2 exercised
minimum frozen in PREREG.md) and rescued 0/1 (the same cubic+maxmin
seed; fallback search also abstained no_exact_fit). Per the frozen
rule H is NOT VERIFIED as scoped in this run: near-perfect retention
reuse starved the fallback mechanism. This does not downgrade v2's
H PARTIALLY VERIFIED scoped (fallback 6/24, rescued 3/6); it means
this run adds no new fallback evidence. Classification: protocol
(exercised minimum unmet), with the single failure a learner beam
search miss in both stages.

## C — amortised cost: PARTIALLY VERIFIED scoped

Complete accounting: carried acquisition 166,359,198 evaluations /
70,466 ms (v2 results.json, counted, not re-spent);
canonicalisation 280,000 evaluations / 82 ms child wall; storage
16,250 evaluations / 59 ms; maintenance 89,843 evaluations / 25 ms
(carried v2 maintenance + exact re-expression verification + 429
retrieval lookups). Fixed cost 166,745,291 evaluations / 70,633 ms.
Hybrid marginal 973,633 evaluations / 339 ms per task; amortised
over the 48 retention tasks alone 4,447,493 evaluations / 1,810 ms
per task, below from-scratch 15,677,833 / 6,998 ms in both measures;
cumulative over 72 tasks 3,289,539 / 1,320 ms. Break-even 12 tasks
(evaluations), 11 (wall). Reuse_canonical marginal 643,320
evaluations / 180 ms, peak RSS max 109 MB; hybrid peak RSS max
597 MB (fallback full discovery); from-scratch 597 MB;
reuse_render marginal 1,236,812 / 450 ms. Wrong-library carried
construction 225,188,028 evaluations / 105,015 ms reported
separately as control construction. No memory-superiority claim
from evaluation counts.

## Labels and failure classification

Gate PASS. K PARTIALLY VERIFIED scoped. S PARTIALLY VERIFIED scoped
(infrastructure). R PARTIALLY VERIFIED scoped. H NOT VERIFIED as
scoped (protocol: fallback exercised minimum unmet; single failure
learner beam miss). C PARTIALLY VERIFIED scoped. Overall PARTIALLY
VERIFIED scoped per the frozen rule (gate + K + R + C; S/H labelled
separately). General compositional learning, general discovery,
general native learning, and general retention remain NOT VERIFIED.
Storage, retrieval, acquisition, and native learning are distinct:
acquisition carried from v2 (D NOT VERIFIED there), S infrastructure,
R native reuse/composition evidence scoped as above, H unexercised
here. Negatives preserved; no bound changed, no seed excluded or
re-drawn; no implementation defect or rerun in this cycle.

## Mainline integration decision

CONSOLIDATE as evidence on research/extraction-retention; do not
merge and do not spawn an isolated-branch continuation. Canonical
extraction is a candidate cognitive component for the mainline track
(PR #74) only after Instinct review (item25) and a separate
integration decision behind the default-off flag with measured
runtime use; PR #74 remains high-risk Instinct-first with momen's
merge decision, Planner Shadow dormant, no activation. Next step
(single mainline continuation): functional-coverage acquisition
replication — fresh-seed acquisition with canonical extraction and
functional (core-atom) coverage stopping, retesting v2's D failure
under the repaired extraction layer, preregistration first, same
controls/cost accounting; no activation.
