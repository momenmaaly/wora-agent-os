# Evidence — Functional-coverage acquisition replication

Preregistration frozen alone at 999c6a6aebc51ec10cb4aa830e4864ba606f095b
(experiments/functional-coverage/PREREG.md as frozen, sha256
e916bf0e8a0c2ef674cf291c334e3bc6ad8fac77994ac07012fd908b55677a84,
30,947 B) on base research/extraction-retention
20dc8c543aa224c6eca9041e85758e604c5c1e51 (draft PR #78 head; PR #78
CI on that exact head latest-per-name 14/14 success, verified
2026-12-21). One dated amendment appended before data (audit
transcription correction: abs+quartic first coefficient 1, not -1;
seeds formula-frozen regardless), landed with the implementation;
amended PREREG.md sha256
5ae02734c1c9e1ec66bdf9ec4a8a31dfe10177a50a3a2f1ef0b0d1543322d7ae,
31,562 B. Implementation landed before data at
1418e9fe1b3c24fd542bc9d1656f915e5ac8fdc1 (several push attempts
interrupted by service restart / approval timeout, each verified
absent at head 999c6a6 before retry; no experiment rerun, no
implementation defect found after data). Reported run
functional-coverage-2026-12-21T12:07:49.636Z, node v24.22.1, linux
x64, 4 CPUs. results.json sha256
f1793a3bac1befd88beff113779c91eaae8ec5f7571923e3aef0e68d5ddad9f8;
run.log sha256
0eff287dbc439c658ab3875943334106c8a177c8a7137380d8ecb7a2d7772e52.
node test.mjs: all assertions passed (incl. parser round-trip
429/429, expansion examples, functional-vs-render synthetic
coverage, audit values). node verify.mjs: programs checked=393
mismatches=0. No merge, activation, deployment, production change,
or spending. Planner Shadow dormant. llm_assisted NOT RUN
(no-spending boundary, never simulated); external-model
contribution to every arm: none. Experiment code, the
canonicaliser algebra, and coverage stopping are external/evaluator
scaffolding; only induced programs and extracted/canonicalised
terms are native output.

## Gate (printed before arm accuracy): PASS

- Certificates: 52/52 truths (4 acquisition presented + 48
  composition), 0/45,969 G0 matches each.
- Training/held-out overlap 0 and exact-key held-out hits 0, every
  task.
- supplied_family abstains 4/4 acquisition and 48/48 composition.
- Empty pooled held-out accuracy 0.00677 <= 0.025 (1920 points);
  per-pair max 0.015625 <= 0.0625.
- Shuffled pooled mean excess-over-mode -0.075 <= 0.025; per-pair
  max -0.0375 <= 0.05; shuffled abstains 48/48 >= 42/48; shuffled
  mean accuracy 0.0026 <= 0.25.
- Invariants: exact re-expression 4/4 exact acquisition programs
  961/961; storage reload signature-verified; tamper copy
  rejected; hybrid identical to reuse_canonical on accept,
  fallback iff abstain; wrong/random/canonical cardinalities
  exactly equal (11/11/11; render 17); no cap exceeded (20M
  evaluations / 120 s per attempt and arm-seed, hybrid stages
  sharing one cap); seed derivation and audit values re-verified
  (162/162 distinct derived seeds, audit matches amended
  preregistration); parser round-trip 429/429; verify 393 programs
  0 mismatches. Exit 0.

## D — functional acquisition coverage: PARTIALLY VERIFIED scoped

All four families functionally core-covered on their first attempt:
cubic 1 attempt / 1 exact, abs 1/1, maxmin 1/1, quartic 1/1
(4 attempts total, 4 exact, all exact-solve grid 961/961; cap was
8/family). Render-rule coverage in parallel (descriptive, censored
at functional stopping): cubic/abs/maxmin render-covered on
attempt 1; quartic NOT render-covered — its exact program
[((1+1)+x), ((x*z)-z) x-1, (1+1), sq((x*z)) x-2] renders no (x*z)
term, but canonical extraction of ((x*z)-z) yields atom (x*z), so
its canonical atoms {(x*z), sq((x*z))} include both quartic cores.
This is the v2 D contrast replicated on fresh seeds: v2 quartic
took 8 attempts (7 exact) and never render-covered; under
functional stopping quartic covered in 1 attempt. Scope: coverage
stopping and family scheduling are evaluator scaffolding; the
learner received examples only, no family/coverage feedback. One
attempt per family is a small sample — D says coverage was reached
within cap on these fresh seeds, not a coverage-rate estimate.

## K — canonical library cores: PARTIALLY VERIFIED scoped

Canonical library: 11 terms — exactly the 8 core renders
(abs(x)*z), (abs(z)*x), (sq(x)*z), (sq(z)*x), (x*z), sq((x*z)),
sq(max(x,z)), sq(min(x,z)) plus x, z, 1 — from the 4 exact
acquisition programs of this run, vs the 17-render library from
the same programs. Atoms added vs render library: (x*z) only.
7 compound/linear renders removed (((1+1)+x), ((x*z)-z), ((x+z)-1),
((x-1)-1), ((z-1)-1), (1+1), (z-1)). Canonicalisation cost
278,750 evaluations (429-term signature index counted once plus
distinct atom signatures), 28 ms runner wall. Scope: extraction
given designer-supplied generic algebra; no claim the system
invented canonicalisation.

## S — storage/retrieval: PARTIALLY VERIFIED scoped (infrastructure)

Serialized canonical library 125 B (sha256 fbd4acee), reload in a
fresh child process signature-verified 100% (13,750 evaluations),
tamper copy (first nonlinear render replaced by abs(x)) rejected,
exact-render retrieval agreement 429/429 over all library renders
(11 hits). Infrastructure only, never learning evidence. No
forgetting or interference test was run.

## R — retention reuse: PARTIALLY VERIFIED scoped

Reuse_canonical (fresh-process reloaded library) exact-solves
48/48 (Wilson95 [0.926, 1.000]), per-pair 8,8,8,8,8,8 (required
>= 36/48 and >= 6/8 per pair); margin over from-scratch 30/48 is
18, exactly at the required >= 18 bound; ablation gain over
reuse_render 30/48 is 18 >= 4 (render per-pair 8,8,1,8,3,2 — all
render failures in quartic pairs); wrong-library 0/48,
random-library 0/48 (per-pair 0/8 everywhere);
supplied/retrieval/memorization mean accuracy
0.0099/0.0068/0.0260 aggregate, per-pair max 0.05; false
acceptance 0/48. Representable: canonical 48/48 (solved 48/48),
render 24/48 (solved 24/24 representable, 6/24 unrepresentable).
Structural recovery 40/48 canonical vs 16/48 render vs 1/48
from-scratch. Scope: four designer-supplied-primitive families,
additive core-pair compositions, canonicaliser and coverage
scaffolding, stated caps. Not evidence of general
compositional/native learning or general retention. The margin
clause passing exactly at its bound is reported as such.

## H — hybrid: NOT VERIFIED as scoped (unexercised fallback)

Hybrid_canonical exact-solves 48/48 (Wilson95 [0.926, 1.000]),
>= reuse_canonical, margin over from-scratch 18, false acceptance
0 — but fallback triggered 0/48 (< 2 exercised minimum frozen in
PREREG.md) and rescued 0/0: perfect retention reuse starved the
fallback mechanism, as priced in advance. Per the frozen rule H is
NOT VERIFIED as scoped in this run. This does not downgrade v2's
H PARTIALLY VERIFIED scoped (fallback 6/24, rescued 3/6); this run
adds no new fallback evidence. Classification: protocol (exercised
minimum unmet).

## C — amortised cost: PARTIALLY VERIFIED scoped

Complete accounting of this run: acquisition 44,695,270
evaluations / 20,001 ms child wall over 4 attempts;
canonicalisation 278,750 evaluations / 28 ms; storage 13,750
evaluations / 43 ms; maintenance 33,126 evaluations / 8 ms
(extraction examinations + exact re-expression verification + 429
retrieval lookups). Fixed cost 45,020,896 evaluations / 20,081 ms.
Hybrid marginal 549,579 evaluations / 146 ms per task; amortised
over the 48 composition tasks 1,487,514 evaluations / 564 ms per
task, below from-scratch 15,021,899 / 6,846 ms in both measures.
Break-even 4 tasks (evaluations), 3 (wall). Reuse_canonical
marginal 549,579 evaluations / 151 ms, peak RSS max 101 MB;
hybrid peak RSS max 101 MB (no fallback ran); from-scratch
592 MB; reuse_render marginal 800,199 / 283 ms. Wrong-library
construction 64,339,776 evaluations / 31,477 ms reported
separately as control construction. No memory-superiority claim
from evaluation counts.

## Labels and failure classification

Gate PASS. D PARTIALLY VERIFIED scoped. K PARTIALLY VERIFIED
scoped. S PARTIALLY VERIFIED scoped (infrastructure).
R PARTIALLY VERIFIED scoped (margin exactly at bound).
H NOT VERIFIED as scoped (protocol: fallback exercised minimum
unmet, 0/48). C PARTIALLY VERIFIED scoped. Overall PARTIALLY
VERIFIED scoped per the frozen rule (gate + D + K + R + C; S/H
labelled separately). General compositional learning, general
discovery, general native learning, and general retention remain
NOT VERIFIED. Storage, retrieval, acquisition, and native learning
are distinct: D is acquisition under evaluator coverage
scaffolding, S infrastructure, R native reuse/composition evidence
scoped as above, H unexercised here. Negatives preserved; no bound
changed, no seed excluded or re-drawn; the only pre-data change
was the dated audit-transcription amendment above; no
implementation defect or rerun in this cycle.

## Mainline integration decision

CONSOLIDATE as evidence on research/functional-coverage; do not
merge and do not spawn an isolated-branch continuation. Canonical
extraction + functional-coverage acquisition are candidate
cognitive components for the mainline track (PR #74) only after
Instinct review (item26) and a separate integration decision
behind the default-off flag with measured runtime use; PR #74
remains high-risk Instinct-first with momen's merge decision,
Planner Shadow dormant, no activation. Next step (single mainline
continuation, parent-owned): runtime-integration design for the
canonical-extraction/reuse loop behind the default-off flag, or a
harder transfer test (unfamiliar structures beyond additive
core-pairs) if Instinct prefers evidence before integration;
hybrid fallback remains scoped-tested only in v2 and needs an
exercised design (e.g. deliberately incomplete library) before any
new H claim.
