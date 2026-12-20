# Preregistration — Extraction canonicalisation + retention reuse

Frozen 2026-12-20 (Africa/Cairo), 7-day sprint Day 2/3, before
implementation and before any data from this experiment is generated
or observed. Repo momenmaaly/wora-agent-os, new isolated branch
research/extraction-retention off research/coverage-hybrid-reuse head
7d5c0006a77e050c9db39125842580d922152aca (draft PR #77 head, verified
live 2026-12-20; PR #77 CI on that exact head at freeze: latest-per-
name 10 success, 4 in progress — api (22), api (24), os (4), os (5) —
0 failures; final CI not claimed here). This file is committed alone
before code. No merge to main, no activation, no deployment, no
production/config change, no spending. Planner Shadow dormant.
PR #74 remains high-risk, Instinct-first, untouched; integrity
branches untouched. Amendments, if any, are appended dated notes
before data; earlier text is never rewritten. A design decision this
preregistration does not anticipate stops the run for a decision; it
is not chosen silently.

## Evidence this design builds on (preserved, not reinterpreted)

Coverage-hybrid reuse v2 (Instinct item24, draft PR #77, comment
7891437397): gate PASS (certificates 38/38, empty pooled 0.00625,
shuffled excess-over-mode -0.08021, shuffled abstain 24/24, verify
185 programs 0 mismatches). D NOT VERIFIED: cubic/abs/maxmin
core-covered in 1/2/3 attempts, quartic 8 attempts, 7 exact
(grid 961/961), never core-covered — the core render (x*z) was never
extracted; compound terms such as ((1+x)*z), ((x+x)*z), ((x*z)-x)
encoded it. R NOT VERIFIED: reuse 18/24, per-pair 4,4,3,4,2,1,
margin over from-scratch 12/24 is 6 < 9; representable (render rule)
12/12 solved, unrepresentable 6/12 solved — the render rule
understates functional representability. H PARTIALLY VERIFIED scoped:
hybrid 21/24, margin 9 exactly, fallback 6/24 rescued 3/6, false
acceptance 0. C PARTIALLY VERIFIED scoped: amortised hybrid
11,973,767 evaluations / 5,030 ms per task vs from-scratch
15,432,058 / 6,804 ms; break-even 17 evaluation / 15 wall tasks;
acquisition 166,359,198 evaluations / 70,466 ms over 14 attempts;
reuse library 29 renders extracted from 11 exact acquisition
programs; storage 343 B. Overall NOT VERIFIED as scoped; general
compositional/native learning NOT VERIFIED; llm NOT RUN.

Binding gap this cycle attacks: extracted terms are not canonical
mechanisms. A library keyed by renders both misses coverage
(quartic (x*z)) and understates functional representability, and
retention of the acquired library across a fresh process / fresh
unseen compositions has never been tested as such (v2 reuse was
same-run). Alternatives weighed: (1) more acquisition attempts —
treats an extraction defect as a search problem; quartic search
already succeeded 7/8 exact. (2) Wider beam — search optimisation,
tests no retention. (3) Chosen: canonicalise extraction by generic
algebraic expansion + signature identity, retain the previously
acquired library from the serialized v2 results artifact, reload it
in a fresh process, and test reuse/hybrid on fresh-seed unseen
compositions against the uncanonicalised retained library (ablation)
and the full v2 control set. This is the strongest step because it
can falsify or support three separable claims — functional coverage
(K), retention reuse (R), amortised cost with carried acquisition
(C) — plus storage/retrieval (S, infrastructure) and hybrid outcome
(H, secondary; fallback mechanism already scoped-tested in v2).

## Research question

Does canonicalising the terms extracted from previously discovered
exact programs — by algebraic normal-form expansion and signature
identity, with no family knowledge — produce a retained library that
functionally covers every component mechanism and, after
serialization and fresh-process reload, solves fresh unseen
compositions materially better than from-scratch discovery, the
uncanonicalised retained library, and equal-cardinality wrong/random
libraries, at a total cost (carried acquisition + canonicalisation +
storage + maintenance + marginal reuse/hybrid) that amortises below
from-scratch?

## Canonicalisation (learner-side, fully specified here)

Input: the 11 exact-status acquisition programs recorded in
experiments/coverage-hybrid-reuse/results.json (sha256 a5db577b,
read from that artifact; no new acquisition is run). The learner
side receives program term renders and coefficients only — no family
identity, truth, seed, or core list. Core renders below are
evaluator-side checks only.

Render parser: renders are parsed back to expression trees over
{x, z, 1}, unary {abs, sq}, binary {+, -, *, max, min} exactly as
rendered by the v2 library (e.g. ((1+x)*z), sq(max(x,z)),
(abs(x)*z)). Parser round-trip on all 429 v2 library renders is a
test assertion.

Expansion expand(node) returns a finite map atom -> integer
coefficient (zero coefficients dropped), where an atom is a
canonicalised non-additive expression:
- leaf x, z, 1: {leaf: 1}.
- a + b: sum of expansions; a - b: difference.
- a * b: convolution — every pair of atoms (p, q) with coefficients
  (cp, cq) contributes cp*cq to atom product(p, q).
- sq(a): convolution of expand(a) with itself.
- abs(a): if expand(a) is a single atom p with coefficient c,
  {|c| * absAtom(p)} where absAtom(abs(p)) = abs(p),
  absAtom(sq(p)) = sq(p), absAtom(1) = 1, else abs(p); if expand(a)
  has multiple atoms, the single atom abs(a) with a as written.
- max(a, b) / min(a, b): if render(a) == render(b), expand(a);
  else the single atom max/min with operands sorted by render
  (commutativity), operands as written.
- product(p, q): if p is 1 return q; if q is 1 return p; if
  render(p) == render(q) return sq(p); else the node (p*q) with
  operands sorted by render.
Atom identity is functional: every atom is signature-matched
against the 429-term v2 library on the dense grid [-12,12]^2 (625
points, counted as evaluations); if a library term has the identical
signature, the atom's canonical render/node is that library term
(smallest size, then lexicographic, as built); otherwise the atom
keeps its constructed render/node and is still usable as a reuse
term (the reuse search operates on term nodes, not renders). Atoms
are deduplicated by canonical render. Examples fixed by these rules
from recorded v2 renders: ((1+x)*z) -> {z:1, (x*z):1};
((x+x)*z) -> {(x*z):2}; ((x*z)-x) -> {(x*z):1, x:-1};
sq((abs(x)+z)) -> {sq(x):1, (abs(x)*z):2, sq(z):1} up to signature
identity (sq(abs(x)) is signature-identical to sq(x)).

Canonical library: deduplicated union of nonlinear atoms (render
not x, z, or 1) appearing with nonzero coefficient in the expansion
of any term of any of the 11 exact programs, plus x, z, 1. No
pruning, no size cap, no coefficient-magnitude filter. Library size,
atoms added vs the 29-render library, and renders removed are
reported. Exact re-expression invariant: for each of the 11 exact
programs, sum over terms of coeff * expand(term) must equal the
program function on [-15,15]^2 (961/961); any mismatch is an
implementation defect and a gate failure.

The canonicaliser is designer-supplied generic algebra (distributivity,
square expansion, commutativity, signature identity) — scaffolding,
disclosed. It contains no family, core, or truth information. Any
capability claim is scoped to extraction/retention given that
scaffolding; it is not evidence the system invented canonicalisation.

## Retention / storage protocol

The retained artifact is the v2 results.json on this branch's base.
A fresh child process loads it, extracts the 11 exact programs,
canonicalises, and serializes the canonical library (renders only)
to a JSON file; a second fresh child process reloads that file,
parses every render, signature-verifies each atom against the
canonicalisation output, and returns the library used by all
canonical arms. Tamper check: one render in a copy is altered
deterministically (first nonlinear render replaced by a render not
in the library); signature verification must reject it. Storage
bytes, write/read/reload wall, and evaluations (signature points
scored) are measured. Storage/retrieval is infrastructure (S),
never learning evidence. No time-based forgetting is claimed: the
library is a file; retention here means cross-process,
cross-experiment reuse of previously acquired mechanisms on unseen
tasks, with carried acquisition cost.

## Fresh composition tasks (unseen)

48 composition seeds, 8 per component pair over all 6 pairs of the
same 4 families, generator and truth construction exactly as v2
(additive core term-pairs, fresh coefficients {-2,-1,1,2} with the
same rejection rules, fresh constant [-5,5], no linear terms —
disclosed depth-5 sufficiency by construction). 36 training
examples in [-6,6]^2; held-out 40 = 24 extrapolation + 16 unseen
interpolation, disjoint from training. Held-out data is never used
in search, selection, abstention, or fallback triggering.
Certification: every composition truth certified not in supplied
grammar G0 (45,969 programs) by the v2 independent certifier,
witness grid [-15,15]^2, pass iff 0 matches. A failed certificate
is a generator defect: kept, gate failure, seed never re-drawn.
"Exact solve" = status exact, held-out 40/40, grid agreement
961/961. Structural recovery reported separately, never conflated.

## Arms (identical examples per seed; equal caps)

1. from_scratch: full 429-term library.
2. reuse_canonical: retained canonical library (fresh-process
   reloaded).
3. reuse_render: retained v2 29-render library from results.json
   (canonicalisation ablation; cardinality differs, disclosed, not
   part of the equal-cardinality invariant).
4. hybrid_canonical: reuse_canonical first; iff it abstains,
   full-library discovery on the same examples, shared cap;
   identical output to reuse_canonical when it accepts (invariant).
5. wrong_library: recorded v2 wrongRaw renders (60, from shuffled
   acquisition; construction cost carried separately, not learner
   cost) adjusted deterministically to exactly the canonical
   cardinality by the v2 adjustCardinality rule (seeded subsample
   if larger, seeded padding excluding canonical terms if smaller).
6. random_library: seeded uniform sample from the 429 terms,
   cardinality exactly canonical, forced x, z, 1.
7. supplied_family: exhaustive G0 induction (v2 arm).
8. retrieval_only: exact (x,z) key lookup; predict 0 on miss.
9. memorization_nn: nearest training example, Manhattan,
   lexicographic tie-break; never abstains.
10. shuffled: canonical library, training y permuted (seeded);
    scored against true held-out.
11. empty: canonical library, zero examples, predict 0.
12. llm_assisted: NOT RUN — no-spending boundary; never simulated.
    External-model contribution to every arm: none. Experiment code
    is external scaffolding by Pax/Muse; only induced programs and
    extracted/canonicalised terms are native output.

Learner mechanism unchanged from v2: term invention library 429,
sparse beam width 64, <= 5 terms, coefficients {-2,-1,1,2},
constant coefficient [-5,5] excluding 0 by omission, each term at
most once, accept only exact fit with all beam-found exact fits
agreeing on probe grid [-15,15]^2 step 3, else abstain
(no_exact_fit / ambiguous_exact_fits / no_examples). Implementation
copies the v2 learner/generator with only: new seed domain string,
canonicaliser module, render parser, and node resolution from the
supplied library objects instead of the 429-render map (required so
canonical atoms outside the 429 set, if any, are usable; behaviour
on 429 renders unchanged, test-asserted on synthetic cases).

## Hypotheses and falsifiable predictions (rates no looser than v2)

Sub-claims labelled separately; no sub-claim borrows another's
evidence. Gate failure => overall NOT VERIFIED as scoped regardless
of K/R/H/C. Any clause failing falsifies that sub-claim as scoped;
negatives preserved, no post-hoc bound changes, no seed exclusion,
no re-draws.

- K (functional coverage): canonical library contains all 8 core
  renders (evaluator-side: (sq(x)*z), (sq(z)*x), (abs(x)*z),
  (abs(z)*x), sq(max(x,z)), sq(min(x,z)), sq((x*z)), (x*z)) — in
  particular (x*z), missing under render extraction. Falsified if
  any core render is absent. Exact re-expression 11/11 programs
  961/961 is a gate invariant, not part of K's label beyond that.
- S (storage/retrieval, infrastructure): serialized canonical
  library reloads in a fresh process with 100% signature match,
  tamper copy rejected, and exact-render retrieval over all 429
  v2 library renders returns hit iff the render is in the canonical
  library (429/429 agreement, hits = canonical renders that are in
  the 429 set).
  Labelled separately as infrastructure, never as learning.
- R (retention reuse): reuse_canonical exact-solves >= 36/48
  (75%, v2 rate) and >= 6/8 within every pair (v2 per-pair rate);
  reuse_canonical minus from_scratch >= 18/48 (37.5 points, v2
  rate); reuse_canonical minus reuse_render >= 4/48 (material
  canonicalisation ablation gain, fixed here); wrong_library
  <= 12/48 and random_library <= 12/48 (25%, v2 rate) and
  <= 2/8 per pair; supplied/retrieval/memorization mean held-out
  accuracy <= 0.25 aggregate and per pair (v2 rate);
  reuse_canonical false acceptance 0/48.
- H (hybrid, secondary): hybrid_canonical exact-solves >= 40/48
  (v2 20/24 rate) and >= reuse_canonical count; hybrid minus
  from_scratch >= 18/48; hybrid false acceptance 0/48. Fallback
  exercised count reported; if fallback triggers < 2, the fallback
  mechanism is unexercised in this run and H is NOT VERIFIED as
  scoped even if counts pass (v2 already scoped-tested fallback at
  6/24; a near-perfect retention reuse would starve the mechanism,
  which is reported, not hidden). H does not gate the overall
  retention label, for that stated reason.
- C (cost): amortised hybrid_canonical cost per task below
  from_scratch per task in both evaluations and end-to-end wall,
  under conservative accounting: fixed cost = carried v2
  acquisition (166,359,198 evaluations / 70,466 ms, from
  results.json, not re-spent but counted) + canonicalisation +
  storage + maintenance (extraction/dedupe examinations), divided
  by the 48 retention tasks alone, plus marginal hybrid cost.
  Cumulative accounting over 24 v2 + 48 retention = 72 tasks also
  reported. Break-even N* reported for both measures. Peak memory
  reported per arm; no memory claim from evaluation counts.

Overall PARTIALLY VERIFIED scoped only if gate + K + R + C all pass
(S and H labelled separately). General compositional learning,
general discovery, general native learning, and general retention
remain NOT VERIFIED regardless of outcome. Storage, retrieval,
acquisition, and native learning are distinct capabilities:
acquisition is carried from v2 (D NOT VERIFIED there, unchanged);
S is infrastructure; R/H are the native reuse/composition evidence
scoped to these families, primitives, canonicaliser scaffolding,
and caps.

## Seeds: hashed derivation, audit, no outcome selection

New domain string. seed(kind,id,i) =
uint32BE(SHA256("wora-extraction-retention-v1:<kind>:<id>:<i>")),
fed to mulberry32 exactly as v2; parameter draws then input draws
in v2 generator order. Kinds: comp (id="<famA>+<famB>" in pair order
cubic<abs<maxmin<quartic, i=0..7), shuffle-comp (id=all, i=0..47 in
pair-major order), random-library (id=all, i=0), wrong-adjust
(id=all, i=0). Composition index order pair-major over the 6 pairs
(cubic,abs), (cubic,maxmin), (cubic,quartic), (abs,maxmin),
(abs,quartic), (maxmin,quartic), 8 seeds each.

Seed audit performed before freezing, generator parameters only, no
learner run, no composition outcome seen, seeds frozen as derived
regardless of audit values (no selection): 98 derived seeds, 98
distinct. Composition first-coefficient values per pair (i=0..7):
cubic+abs [1,-1,-2,2,2,2,-2,-2] (4 distinct),
cubic+maxmin [-1,2,1,-2,-2,-1,-2,2] (4),
cubic+quartic [-1,2,1,1,1,2,-1,-2] (4),
abs+maxmin [-2,-2,2,2,-2,-1,-1,1] (4),
abs+quartic [-1,1,1,1,2,-2,2,-2] (4),
maxmin+quartic [-1,1,2,1,1,2,1,2] (3);
coefficient+constant tuples 8/8 distinct within every pair. No pair
block has a constant first parameter.

## Exercised-mechanism counts, priced in advance

- Canonicalisation: exercised on all 11 exact programs / 41 recorded
  program terms. From recorded v2 renders alone (published evidence,
  no new data): ((1+x)*z) appears in 3 exact quartic programs,
  ((x+x)*z) in 1, ((x*z)-x) in 1 — each expands to include (x*z) by
  the rules above, so K's quartic clause is genuinely exercised, not
  vacuous; sq((abs(x)+z)) and sq((abs(z)-x)) in the first exact abs
  program expand to include (abs(x)*z) / (abs(z)*x) respectively.
- Representability contrast: under the render rule the retained
  library represents exactly the 24/48 seeds whose pair excludes
  quartic (quartic pairs 24/48 unrepresentable, as priced in v2);
  under canonical extraction, if K passes, representable = 48/48 by
  construction (4 core terms + constant, coefficients in range).
  The ablation contrast is therefore exercised on 24 seeds.
- Retention reuse solve prior: v2 representable reuse solved 12/12;
  if that rate held, reuse_canonical would solve near 48/48 and
  fallback would trigger near 0 — hence H's exercised rule above.
  R's bounds are set at v2 rates, not at the prior, so R remains
  falsifiable by beam search misses (depth exactly 5: 4 cores +
  constant), ambiguity abstentions, or canonical atoms interfering
  with beam pruning.
- From-scratch prior: 12/24 in v2; margin clause 18/48 requires
  reuse_canonical to beat a from-scratch count near 24/48 by 18,
  i.e. reuse near 42/48 if the prior holds — genuinely falsifiable,
  not priced to pass.
- Storage/tamper/retrieval: exercised once each by construction
  (reload, tamper copy, probe set); counts reported exactly.

## Budgets and complete cost accounting

Equal caps, actuals reported, unused budget never padded: every
composition arm-seed capped at 20,000,000 candidate-example
evaluations (one evaluation = scoring one candidate/term/atom
against one example, probe, or signature point; library
construction, screening, ordering, canonicalisation signature
matching, extraction, storage verification all counted where they
occur) and 120 s wall. Hybrid stages share one cap. No arm receives
more examples, evaluations, or wall than another on the same seed.
Canonicalisation and storage are fixed costs counted once in C and
also reported standalone; they are not charged per arm-seed (the
library is retained, which is the point), and per-arm library-build
setup evaluations are counted in every native arm-seed child as in
v2. Wrong-library carried construction cost (225,188,028
evaluations / 105,015 ms from v2 results) reported separately as
control construction, never learner cost. Diagnostic width-256 is
not run in this cycle (no new acquisition failures to diagnose).

Measurement: each arm-seed runs in a fresh child process; wall is
child end-to-end (startup, library build/parse, search,
serialization) and peak memory is child peak RSS
(resourceUsage maxRSS). Environment (node version, OS, CPU count)
recorded. Evaluation counts descriptive alongside wall; no
efficiency claim from counts alone.

## Gate (evaluated and printed before any arm accuracy)

Gate-first: gate figures print before arm results; on gate failure
the run still completes and reports all numbers, label NOT VERIFIED
as scoped, exit status reflects gate failure. Gate clauses:
- Certificates pass on 48/48 composition truths (0/45,969 each).
- Training/held-out overlap 0 and exact-key held-out hits 0, every
  seed.
- supplied_family abstains 48/48.
- Empty degenerate gate as a rate bound accounting truth mass at 0,
  same frozen bounds as v2: empty pooled held-out accuracy
  <= 0.025 over 1920 points; per-pair <= 0.0625. (v2 design-input
  simulation: mean mass at 0 per pair 0.0041-0.0124; bounds unchanged
  at the larger sample, hence no looser in rate.)
- Shuffled excess-over-mode gate, same bounds as v2: pooled mean
  excess <= 0.025, per-pair mean excess <= 0.05, shuffled abstains
  >= 42/48 (87.5%, v2 rate), shuffled mean accuracy <= 0.25.
- Invariants: exact re-expression 11/11 programs 961/961;
  storage reload signature match 100% and tamper rejected;
  hybrid output identical to reuse_canonical on every seed where
  reuse accepts, fallback iff reuse abstains; wrong/random/canonical
  cardinalities exactly equal; no cap exceeded; seed derivation
  re-verified in-runner; serialized programs re-scored in a fresh
  process (verify) with 0 mismatches; parser round-trip 429/429
  (test assertion, reported).

## Metrics, labels, failure classification

Per arm/seed: status and abstention reason, exact solve, held-out
correct/40 split extrapolation/interpolation, grid agreement 961
for exact programs, structural recovery, false acceptance (exact
status, held-out < 40/40), false abstention (abstain where exact fit
exists by construction — from_scratch/hybrid always; reuse_canonical
when representable under K; reuse_render when render-representable),
evaluations, wall ms, peak RSS, program terms, library size,
fallback triggered/rescued (hybrid), representable flags
(render-rule and canonical-rule, evaluator-side). Rates aggregate
and per pair with Wilson intervals; an aggregate at its bound
hiding one pair carrying all failures is reported as such.
Canonical library composition (atoms, size, added/removed vs
render library, per-program expansion) reported in full.

Labels: K/R/H/C each PARTIALLY VERIFIED scoped (to these four
families, designer-supplied primitives and canonicaliser algebra,
additive core-pair compositions, stated caps), NOT VERIFIED, or
FAILED per clause, exactly as the numbers fall; S labelled
PARTIALLY VERIFIED scoped as infrastructure or NOT VERIFIED.
Failure classification for every failed clause: learner (beam miss,
false abstention/acceptance, fallback failure), generator
(certificate failure, degenerate parameters, zero-mass gate
exceedance), protocol (exercised minimum unmet, cap binding, gate
statistic misspecified), implementation (invariant violation,
verify mismatch, crash, seed mismatch, expansion mismatch).
Classification reported with numbers; it changes no label.

## Limitations declared in advance

Designer-supplied primitives, family set, and canonicaliser algebra;
compositions are additive core-pairs plus constant with no linear
terms; acquisition is carried from v2 (its D failure and coverage
scaffolding are inherited, not repaired retroactively — K tests
extraction of what was acquired, not acquisition itself); reuse
library restriction is both mechanism and search-space reduction,
hence equal-cardinality wrong/random controls; ambiguity check
covers beam-found exact fits only; signature identity is grid-scoped
([-12,12]^2 for atoms, [-15,15]^2 for programs) unless structural
recovery holds; retention is file-based cross-process reuse, no
forgetting/interference test in this cycle; 48 seeds is a moderate
sample (Wilson intervals reported).

## Reproducibility and provenance (implementation must satisfy)

Standalone .mjs, no dependencies. node test.mjs (assertions incl.
seed formula + audit values, library size 429, parser round-trip
429/429, expansion examples fixed above, certificate controls,
hybrid invariant and custom-atom library on synthetic cases,
cardinality adjustment), node run.mjs regenerates results.json
gate-first (loading ../coverage-hybrid-reuse/results.json as the
retained artifact, hash recorded), node verify.mjs re-scores
serialized programs fresh-process and re-checks canonical library
signatures. Results artifact records inside itself: this
preregistration's sha256 and commit, base commit, implementation
commit, retained-artifact sha256, run id, environment, seeds,
timestamps, per-arm actual costs, carried v2 costs with source.
Instinct independently reviews evidence (next item); no Instinct
verdict is claimed here. Integration decision path: CONSOLIDATE as
evidence on an isolated branch, draft PR as verification vehicle
only, not a merge candidate; any mainline component (canonical
extraction, hybrid fallback) only after Instinct review and a
separate integration decision; single mainline continuation, no
competing continuation created.
