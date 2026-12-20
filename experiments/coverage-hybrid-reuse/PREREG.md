# Preregistration — Coverage-first acquisition + hybrid compositional reuse (v2)

Frozen 2026-12-20 (Africa/Cairo), Sprint Day 1, before implementation
and before any data from this experiment is generated or observed.
Repo momenmaaly/wora-agent-os, new isolated branch
research/coverage-hybrid-reuse off research/compositional-reuse head
7db673efc7d8d5008e70de16231f8b0e58d94a80 (verified live 2026-12-20;
research/out-of-grammar-discovery head
a8a6b5c0643cb6a0dac1a37563dd3aaa9d311d90 also verified unchanged).
This file is committed alone. No implementation, no data collection
on Day 1. No merge, deploy, activation, production change, spending.
Planner Shadow dormant. PR #69/#74/#75 and b-consolidation untouched.
Amendments, if any, are appended dated notes before data; earlier text
is never rewritten. A design decision this preregistration does not
anticipate stops the run for a decision; it is not chosen silently.

## Evidence this design builds on (preserved, not reinterpreted)

- Out-of-grammar discovery (item4, PARTIALLY VERIFIED scoped): term
  invention + sparse beam synthesis, grid-equivalent programs 6/8
  certified OOG truths, false acceptance 0/8, false abstention 2/8
  (abs_bilinear seed 20261702, maxmin_square seed 20261707; beam
  missed an existing exact fit), controls near zero, native
  8.2M–16.1M evaluations/seed, peak memory not measured.
- Compositional reuse v1 (item18, PR #76, NOT VERIFIED as scoped):
  gate FAILED (empty_reuse max held-out 4/40 > frozen 1/40);
  prediction failed (reuse 4/8 = fresh 4/8, margin 0; required
  >=6/8 and >=3); wrong/random library 0/8; supplied/retrieval/
  memorization mean accuracy 0.025/0.0125/0.0375; false acceptance 0;
  llm NOT RUN. Descriptive only: reuse 4/5 representable, 0/3
  unrepresentable, ~26x fewer per-task evaluations (0.48M–0.63M vs
  12.2M–16.1M), phase-A acquisition 109,072,740 evaluations not
  amortized at 8 tasks. Binding constraint: phase-A coverage —
  maxmin_square discovered 0/2, so 3/8 compositions were
  unrepresentable in the reuse library by construction.

## Choice justification: combined design, and why not the alternatives

Three candidates were weighed for the Day-2 experiment.

1. Coverage-first reuse v2 alone (more acquisition attempts until
   coverage, then reuse-only compositions). Fixes v1's binding
   constraint, but treats coverage as a granted precondition: if
   maxmin_square again never appears, the run cannot distinguish
   "reuse fails" from "discovery never supplied the mechanism", and
   it never tests whether the system can recognise a missing
   mechanism and acquire it on demand — the identify-and-discover
   capability the sprint names explicitly.
2. Discovery-coverage repair alone (why maxmin_square was missed:
   wider beam / exact sparse search on that family). Diagnoses one
   family's search failure, but a wider beam is search optimisation;
   it tests no retention, composition, or reuse, and leaves the
   largest gap — discovered mechanisms are never reused — untouched
   for another cycle. The Strategic Mission Reset warns against
   confusing search optimisation with native learning.
3. Combined design (chosen): acquisition-until-coverage is itself
   the discovery test (attempts-to-coverage per family, capped,
   counted, with a search-vs-representation diagnostic on failures),
   and the composition phase tests reuse-only against a hybrid
   reuse+discovery-on-miss arm. One run therefore falsifies or
   supports three separable claims — discovery coverage (D), reuse
   (R), hybrid miss-recovery (H) — plus a cost-amortisation claim
   (C), each labelled separately, so a failure localises instead of
   collapsing the whole result as v1's did. It is the strongest
   potential because hybrid miss-detection + fallback is the first
   test in this line of a system knowing what it does not know
   (abstention on an unrepresentable composition) and repairing it
   by discovery, which is a cognitive capability neither candidate
   1 nor 2 exercises at all.

## Research question

Can a learner that (i) acquires mechanisms by its own discovery
until every component family is covered or a capped attempt budget
is exhausted, (ii) retains the discovered terms as a library, and
(iii) on a new composition task first tries reuse and, only on its
own abstention, falls back to full discovery — solve unseen
compositions of its own discovered mechanisms materially better
than from-scratch discovery and equal-cardinality wrong/random
libraries, at a total cost that amortises over the tasks served?

## Hypotheses and falsifiable predictions (all rates >= v1 rates)

Sub-claims are labelled separately; no sub-claim borrows another's
evidence. "Exact solve" = status exact, held-out 40/40, and grid
agreement 961/961 on [-15,15]^2 (structural recovery reported
separately, never conflated with grid equivalence).

- D (discovery coverage): every one of the 4 families is
  core-covered (definition below) within <= 8 acquisition attempts
  per family; in particular maxmin_square is covered. Falsified if
  any family is uncovered after 8 attempts.
- R (reuse): reuse-only exact-solves >= 18/24 composition seeds
  (75%, v1's 6/8 rate) and >= 3/4 within every component pair
  (per-pair rate no looser); reuse minus from-scratch >= 9/24
  (37.5 points, v1's 3/8 rate); wrong-library <= 6/24 and
  random-library <= 6/24 (25%, v1 rate) and <= 1/4 per pair;
  supplied/retrieval/memorization mean held-out accuracy <= 0.25
  aggregate and per pair (v1 rate); reuse false acceptance 0/24.
- H (hybrid): hybrid exact-solves >= 20/24 and >= reuse-only count;
  hybrid minus from-scratch >= 9/24; fallback is actually exercised
  (triggered >= 2/24, priced below — if triggered < 2, H is
  unexercised and NOT VERIFIED even if the count passes, since the
  mechanism was not tested); hybrid false acceptance 0/24.
- C (cost): amortised hybrid cost per composition task (acquisition
  + storage + maintenance divided by 24 tasks served, plus marginal
  hybrid cost) is below from-scratch cost per task, in both
  evaluations and end-to-end wall time. Break-even task count N*
  reported for both measures. Peak memory reported per arm; no
  memory-superiority claim is made from evaluation counts.

Gate failure (below) => overall NOT VERIFIED as scoped regardless of
D/R/H/C. Any prediction clause failing falsifies that sub-claim as
scoped; negatives preserved, no post-hoc bound changes, no seed
exclusion, no re-draws.

## Families, truths, data (unchanged from item4/item18 where stated)

Component families (evaluator/generator only; learner receives
examples only — no family identity, rule, seed, or parameters):
cubic_mixed a*x^2*z+b*z^2*x+c*x+d*z+e; abs_bilinear
a*|x|*z+b*|z|*x+c*x+d*z+e (a+b != 0); maxmin_square
a*max(x,z)^2+b*min(x,z)^2+c*x+d*z+e (a != b, collapse excluded);
quartic_interaction a*(x*z)^2+b*x*z+c*x+d*z+e. Coefficient ranges,
non-collapse constraints, and draw order exactly as the item18
generator (a,b in {-2,-1,1,2} with the stated rejection loops,
quartic b in [-3,3] in acquisition; c,d in [-3,3]; e in [-5,5]).
Core term-pairs (evaluator-side): cubic {(sq(x)*z),(sq(z)*x)};
abs {(abs(x)*z),(abs(z)*x)}; maxmin {sq(max(x,z)),sq(min(x,z))};
quartic {sq((x*z)),(x*z)}.

Acquisition phase: attempts are presented in fixed round-robin
family order (cubic, abs, maxmin, quartic), skipping a family once
core-covered, until all 4 are covered or each family has had 8
attempts (max 32 tasks). Each attempt: 36 training examples,
distinct (x,z) uniform in [-6,6]^2; held-out 24 extrapolation
(max(|x|,|z|) in [7,12]) disjoint from training, used only for
scoring. Coverage/stopping is evaluator-side protocol scaffolding,
disclosed as such: the learner receives no family label, no coverage
feedback, and no signal about which mechanism is missing; it sees a
sequence of example sets. No claim is made that the learner itself
judges coverage — learner-side miss recognition is tested only by
the hybrid arm's abstention-triggered fallback. Core-covered =
at least one exact-status discovery on that family whose extracted
nonlinear terms include both core renders of that family
(evaluator-side check). Exact-status counts and core-covered counts
are both reported per family; an exact program missing a core render
is an extraction/representation gap, counted and classified, and
does not stop acquisition for that family.

Composition phase: 24 seeds, 4 per component pair over all 6 pairs
of distinct families. Truth = sum of the two families' core
term-pairs with fresh coefficients in {-2,-1,1,2} (abs a+b != 0,
maxmin a != b rejection as item18) plus fresh constant in [-5,5];
no linear terms (depth-5 sufficiency by construction, disclosed as
in v1). 36 training examples in [-6,6]^2; held-out 40 = 24
extrapolation + 16 unseen interpolation in [-6,6]^2, all disjoint
from training. Held-out data is never used in search, selection,
abstention, or fallback triggering.

Certification: every acquisition truth presented and every
composition truth is certified not in supplied grammar G0 (45,969
programs, item4 definition) by exhaustive enumeration in certifier
code sharing no path with the learner, witness grid [-15,15]^2;
certificate passes iff 0 G0 programs match truth on the grid.
A failed certificate is a generator defect: kept, counted as gate
failure, seed never re-drawn.

## Learner and library (unchanged mechanism, v1/item4)

Generic term invention (expressions size <= 5 over {x,z,1}, unary
{abs,sq}, binary {+,-,*,max,min}, signature-deduped on [-8,8]^2
step 2; 429 terms) + sparse beam synthesis (width 64, <= 5 terms,
coefficients {-2,-1,1,2}, constant term coefficient [-5,5] excluding
0 by omission, each term at most once, deterministic tie-breaks as
item4). Accept only exact fit with all beam-found exact fits
agreeing on probe grid [-15,15]^2 step 3; otherwise abstain
(no_exact_fit / ambiguous_exact_fits / no_examples). Representability
in principle: every acquisition truth and every composition truth is
a <=5-term sum of library terms with in-range coefficients (core
terms size <= 5), so an exact fit exists in the full library by
construction; a no_exact_fit abstention is therefore a search miss,
an ambiguous_exact_fits abstention an identifiability limit of the
36 examples under the beam — the status breakdown per family is the
pre-registered search-vs-identifiability diagnostic. Primitives are
designer-supplied; family structure is not. Claims are scoped to
exactly that.

Reuse library: deduplicated union of nonlinear terms (render not
x, z, or 1) extracted mechanically from ALL exact-status acquisition
programs, plus x, z, 1 (v1 extraction rule unchanged). Abstained
attempts contribute nothing. No pruning, no size cap applied post
hoc; library size reported. Representability rule (pre-registered):
a composition seed is representable iff all 4 of its core renders
are in the reuse library. Unrepresentable seeds count against
reuse-only in the headline rate and are also reported separately;
no exclusion. If coverage completes, unrepresentable = 0/24 by
construction; if family F is uncovered, exactly the 12/24 seeds
whose pair includes F are unrepresentable (each family appears in
3 pairs x 4 seeds) — priced here so the consequence is known before
data.

## Arms (composition phase; identical examples per seed)

1. from_scratch: full 429-term library (v1 "fresh").
2. reuse_only: reuse library.
3. hybrid: reuse library first; iff reuse abstains, full-library
   discovery on the same examples. Combined evaluations and wall
   across both stages share the single per-seed cap below; fallback
   receives the remaining budget. If reuse accepts, no fallback runs
   and hybrid output is byte-identical to reuse output (invariant).
4. wrong_library: nonlinear terms extracted by the same rule from
   the best returned program (regardless of status) of discovery on
   shuffled-y versions of every acquisition task actually presented,
   plus x, z, 1; then deterministically adjusted to exactly the
   reuse-library cardinality (seeded subsample if larger, seeded
   padding from terms not in the reuse library if smaller; both
   cardinalities and the adjustment reported).
5. random_library: seeded uniform sample without replacement from
   the 429 terms, cardinality exactly the reuse library, forced to
   include x, z, 1.
6. supplied_family: exhaustive G0 induction (item4 arm 2).
7. retrieval_only: exact (x,z) key lookup; abstain/predict 0 on miss.
8. memorization_nn: nearest training example (Manhattan,
   lexicographic tie-break), predict its y; never abstains.
9. shuffled: reuse library, composition training y permuted
   (seeded); scored against true held-out.
10. empty: reuse library, zero examples, predict 0.
11. llm_assisted: NOT RUN — no-spending boundary; never simulated.
    External-model contribution to every arm: none. Experiment code
    is external scaffolding by Pax/Muse, not WORA capability; only
    induced programs and extracted terms are native output.

Diagnostic (descriptive, not claim-bearing, not fed into any
library): each failed acquisition attempt (abstention) is re-run
once at beam width 256 under a separate 80M-evaluation / 480 s cap.
If width-256 finds an exact fit, the width-64 miss is classified a
beam-width search limit; if it also abstains no_exact_fit, a deeper
search limit (representation is excluded by construction above);
ambiguous_exact_fits at either width is identifiability. Diagnostic
cost is reported on its own line and excluded from learner cost
accounting, disclosed.

## Seeds: hashed derivation, audit, no outcome selection

New domain string. seed(kind,id,i) =
uint32BE(SHA256("wora-coverage-hybrid-v2:<kind>:<id>:<i>")), fed to
mulberry32 exactly as item18; parameter draws then input draws in
item18 generator order. Kinds: acq (id=family, i=0..7), comp
(id="<famA>+<famB>" in pair order cubic<abs<maxmin<quartic as listed
above, i=0..3), shuffle-acq (id=all, i=presentation index),
shuffle-comp (id=all, i=composition index 0..23 in pair-major
order), random-library (id=all, i=0), wrong-adjust (id=all, i=0).
Composition index order is pair-major over the 6 pairs in the order
(cubic,abs),(cubic,maxmin),(cubic,quartic),(abs,maxmin),
(abs,quartic),(maxmin,quartic), 4 seeds each.

Seed audit performed before freezing, generator parameters only, no
learner run, no outcome seen, seeds frozen as derived regardless of
audit values (no selection): 114 derived seeds, 114 distinct.
Acquisition first-parameter (a) values across attempts 0..7:
cubic [-2,-1,2,-2,-2,-1,2,2] (3 distinct), abs [-2,-2,1,2,-1,-1,2,2]
(4), maxmin [-1,1,-2,2,-2,1,-2,1] (4), quartic [2,-2,2,-2,1,-2,2,-1]
(4); full parameter tuples 8/8 distinct within every family.
Composition first-coefficient distinct counts per pair: 3,2,3,2,3,2
of 4; coefficient+constant tuples 4/4 distinct within every pair.
No family block has a constant first parameter (the seed-block
correlation defect of the exact-fit cycle is absent by construction
of hashed derivation and verified here as design input).

## Exercised-mechanism counts, priced in advance

Priors from item4+item18 pooled per-attempt exact rates: cubic 4/4,
quartic 4/4, abs 2/4, maxmin 1/4 (small samples, disclosed).
- Acquisition continuation: P(at least one family uncovered after
  cycle 1) ~= 1-(1)(0.5)(0.25)(1) = 0.875 under those priors;
  expected attempts to coverage ~= 1+1+2+4 = 8, cap 32. The stopping
  rule is evaluated after every attempt, so early coverage is the
  success case, not an unexercised mechanism; attempts per family
  and continuation count are reported. P(maxmin covered within 8)
  ~= 1-0.75^8 = 0.90 under the prior — D is genuinely falsifiable,
  not priced to pass.
- Hybrid fallback: if coverage completes, reuse representable
  24/24 and v1 representable solve rate 4/5 implies fallback
  triggers ~= 5/24 expected, P(>=2) ~= 0.96; if a family is
  uncovered, >= 12/24 seeds are unrepresentable and fallback
  triggers on at least those reuse abstentions. Minimum exercised
  count for H: >= 2 triggers (above).
- Unrepresentable count: 0 if D passes; exactly 12 per uncovered
  family if D fails (rule above). Reported either way.
- Diagnostic width-256 triggers = number of failed acquisition
  attempts; 0 triggers means no acquisition failure to diagnose
  (reported as unexercised, not as evidence about beam width).

## Budgets and complete cost accounting

Equal caps, actuals reported, unused budget never padded: every
acquisition attempt and every composition arm-seed is capped at
20,000,000 candidate-example evaluations (one evaluation = scoring
one candidate/term against one example or probe point; library
construction, screening, ordering, extraction, verification all
counted where they occur) and 120 s wall. Hybrid's two stages share
one cap. No arm receives more examples, evaluations, or wall than
another on the same seed.

Costs reported end-to-end, per phase and total: acquisition
(evaluations, wall, peak memory per attempt and summed); storage
(serialized reuse-library bytes, write+read+reload-verify wall and
evaluations); maintenance (extraction + dedupe + library update
wall/evaluations per acquisition addition, final library size);
reuse/hybrid marginal cost per composition task; diagnostic cost
separately. Amortisation: (acquisition+storage+maintenance)/24
tasks served, added to marginal cost, compared against from-scratch
per-task cost; break-even N* = ceil(fixed cost / (from-scratch
per-task - hybrid marginal per-task)) when the denominator is
positive, else reported as no break-even. Evaluation counts are
descriptive alongside wall; no efficiency claim from counts alone.

Measurement: each acquisition attempt and each arm-seed runs in a
fresh child process; wall is child end-to-end (startup, library
build, search, extraction/storage I/O, serialization) and peak
memory is child peak RSS (resourceUsage maxrss). Library-build cost
is counted in every arm-seed that builds it; no cross-arm cache
sharing. Environment (node version, OS, CPU count) recorded.

## Gate (evaluated and printed before any arm accuracy)

Gate-first: gate figures print before arm results; on gate failure
the run still completes and reports all numbers, label NOT VERIFIED
as scoped, exit status reflects gate failure. Gate clauses:
- Certificates pass on every acquisition truth presented and 24/24
  composition truths (0/45,969 G0 matches each).
- Training/held-out input overlap 0 and exact-key held-out hits 0,
  every task.
- supplied_family abstains on every acquisition task presented and
  24/24 composition seeds.
- Empty arm degenerate gate as a RATE bound accounting truth mass
  at 0: empty predicts 0, so its accuracy is exactly the held-out
  truth mass at y=0. Design-input simulation on a disjoint domain
  string ("wora-coverage-hybrid-v2-design-input", generator only,
  2000 truths/pair, no learner, no frozen-seed outcomes): mean mass
  at 0 per pair 0.0041–0.0124; P(a single seed exceeds v1's 1/40
  per-seed count bound) 0.018–0.092 per pair — v1's count bound was
  breakable by construction, which is how v1's gate failed at 4/40.
  Frozen bound, same 0.025 rate as v1 but pooled: empty pooled
  held-out accuracy <= 0.025 over 960 points (design-input
  P(pooled > 0.025) ~= 0.005). Per-pair empty rates reported;
  per-pair gate bound <= 0.0625 (mass-accounted, priced: a 0.025
  per-pair bound would fail with probability ~= 0.44 under the
  design-input distribution, i.e. it would test the generator's
  zero mass, not the learner).
- Shuffled excess-over-mode gate: per seed, mode accuracy =
  max over constant c of held-out accuracy of predicting c
  (evaluator-side gate statistic only); excess = shuffled accuracy
  - mode accuracy. Pooled mean excess <= 0.025 and per-pair mean
  excess <= 0.05; shuffled abstains >= 21/24 (87.5%, v1's 7/8 rate)
  and shuffled mean held-out accuracy <= 0.25.
- Invariants: hybrid output identical to reuse output on every
  seed where reuse accepts; fallback runs iff reuse abstains;
  wrong/random/reuse library cardinalities exactly equal; no cap
  exceeded; seed derivation re-verified in-runner against the
  formula above; serialized programs re-scored in a fresh process
  (verify) with 0 mismatches.

## Metrics, labels, failure classification

Per attempt/arm/seed: status and abstention reason, exact solve,
held-out correct/40 split extrapolation/interpolation, grid
agreement 961 for exact programs, structural recovery (term
multiset equals truth up to rendering commutativity), false
acceptance (exact status, held-out < 40/40), false abstention
(abstain where exact fit exists by construction — all acquisition
and composition tasks for full library; composition for reuse only
when representable), evaluations, wall ms, peak RSS, program terms,
library size, fallback triggered/rescued (hybrid), representable
flag (evaluator-side). Rates reported aggregate and per family/pair
with Wilson intervals; an aggregate at its bound hiding one pair
carrying all failures is reported as such.

Labels: D/R/H/C each VERIFIED-scoped (stated as PARTIALLY VERIFIED
scoped to these four families, designer-supplied primitives,
additive core-pair compositions, stated caps), NOT VERIFIED, or
FAILED per clause, exactly as the numbers fall; overall
PARTIALLY VERIFIED scoped only if gate + D + R + H all pass.
General compositional learning, general discovery, and general
native learning remain NOT VERIFIED regardless of outcome.
Storage/retrieval/acquisition/native-learning reported as distinct
capabilities: this experiment tests acquisition (D) and native
learning via reuse/composition (R/H); library storage is
infrastructure, reported under C, never as learning evidence.

Failure classification, applied to every failed clause: learner
(beam search miss, false abstention/acceptance, fallback failure),
generator (certificate failure, degenerate truth parameters,
zero-mass gate exceedance), protocol (exercised minimum unmet,
budget cap binding before depth 5, gate statistic misspecified),
implementation (invariant violation, verify mismatch, crash,
seed-derivation mismatch). The classification is reported with the
numbers; it does not change any label.

## Limitations declared in advance

Designer-supplied primitives and family set; compositions are
additive core-pairs plus constant with no linear terms; coverage
stopping and family scheduling are evaluator scaffolding (learner
miss-recognition tested only via hybrid abstention); reuse-library
restriction is both mechanism and search-space reduction, hence
equal-cardinality wrong/random controls are mandatory; ambiguity
check covers beam-found exact fits only; priors for exercised
counts rest on 4 attempts/family; 24 composition seeds is still a
small sample (Wilson intervals reported); equivalence is
grid-scoped unless structural recovery holds.

## Reproducibility and provenance (Day-2 implementation must satisfy)

Standalone .mjs, no dependencies, Python-3.10-style portability
rules do not apply but no syntax beyond the recorded node version.
node test.mjs (assertions incl. seed formula, library size 429,
certificate pass/fail controls, hybrid invariant on synthetic
cases), node run.mjs regenerates results.json gate-first,
node verify.mjs re-scores serialized programs fresh-process.
Results artifact records inside itself: this preregistration's
sha256 and commit, implementation commit, run id, environment,
seeds, timestamps, per-arm actual costs. Instinct independently
reviews design (item21) and evidence; no Instinct verdict is
claimed here. Integration decision path: CONSOLIDATE as evidence;
any mainline component only after Instinct review and a separate
integration decision; no competing continuation created.
