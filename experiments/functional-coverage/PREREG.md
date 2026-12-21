# Preregistration — Functional-coverage acquisition replication

Frozen 2026-12-21 (Africa/Cairo), 7-day sprint Day 3, before
implementation and before any data from this experiment is generated
or observed. Repo momenmaaly/wora-agent-os, new isolated branch
research/functional-coverage off research/extraction-retention head
20dc8c543aa224c6eca9041e85758e604c5c1e51 (draft PR #78 head, verified
live 2026-12-21; PR #78 CI on that exact head latest-per-name 14/14
success; research/functional-coverage and any PR for it confirmed
absent before branching). This file is committed alone before code.
No merge to main, no activation, no deployment, no
production/config change, no spending. Planner Shadow dormant.
PR #74 remains high-risk, Instinct-first, untouched; integrity
branches untouched. Amendments, if any, are appended dated notes
before data; earlier text is never rewritten. A design decision this
preregistration does not anticipate stops the run for a decision; it
is not chosen silently.

## Evidence this design builds on (preserved, not reinterpreted)

Coverage-hybrid reuse v2 (Instinct item24, draft PR #77): gate PASS;
D NOT VERIFIED — cubic/abs/maxmin core-covered under the render
extraction rule in 1/2/3 attempts, quartic 8 attempts, 7 exact
(grid 961/961), never core-covered because the core render (x*z) was
never extracted, although compound terms such as ((1+x)*z),
((x+x)*z), ((x*z)-x) encoded it. R NOT VERIFIED (reuse 18/24,
margin 6 < 9); H PARTIALLY VERIFIED scoped (21/24, fallback 6/24
rescued 3/6); C PARTIALLY VERIFIED scoped; acquisition 14 attempts,
166,359,198 evaluations / 70,466 ms; reuse library 29 renders from
11 exact acquisition programs.

Extraction canonicalisation + retention reuse (Instinct item25,
draft PR #78, head 20dc8c5, comment 7895658308): gate PASS
(certificates 48/48, empty pooled 0.00677, shuffled excess-over-mode
-0.07604 abstain 48/48, exact re-expression 11/11, verify 395/0);
K PARTIALLY VERIFIED scoped (canonical library 13 terms vs 29
renders, all 8 cores incl. (x*z), added (x*z)/sq(x)/sq(z));
S PARTIALLY VERIFIED scoped infrastructure (141 B serialized,
fresh-process reload signature-verified, tamper rejected, retrieval
429/429); R PARTIALLY VERIFIED scoped (reuse_canonical 47/48,
per-pair 8,7,8,8,8,8, margin over from-scratch 28/48 is 19 >= 18,
ablation over reuse_render 35/48 is 12 >= 4, wrong/random 0/48,
false acceptance 0, structural 44/48); H NOT VERIFIED as scoped
(hybrid 47/48, margin 19, but fallback 1/48 < 2 exercised minimum,
rescued 0/1; v2 H scoped label unchanged); C PARTIALLY VERIFIED
scoped (amortised hybrid/48 tasks 4,447,493 evaluations / 1,810 ms
vs from-scratch 15,677,833 / 6,998 ms, carried acquisition
166,359,198 counted, break-even 12 evaluation / 11 wall). Overall
PARTIALLY VERIFIED scoped (gate+K+R+C, S/H separate). General
compositional/native learning and general retention NOT VERIFIED.

Binding gap this cycle attacks: canonical extraction was only ever
applied retrospectively to programs acquired under render-coverage
stopping, which burned 8 quartic attempts (7 exact) chasing a
render that extraction could not produce. Whether acquisition
itself — fresh seeds, canonical extraction after each exact
program, functional (core-atom) coverage stopping — covers every
family within the v2 attempt cap, and whether the library so
acquired in-run (not carried) retains/reuses on fresh unseen
compositions, is untested. This retests v2 D under the repaired
extraction layer. Alternatives weighed: (1) more render-rule
attempts — treats an extraction defect as a search problem; quartic
search already succeeded 7/8 exact. (2) Wider beam — search
optimisation, tests no acquisition/retention. (3) Chosen: this
replication, because it can falsify or support separable claims
D (functional acquisition coverage), K (canonical library cores),
R (retention reuse), C (amortised cost with this run's acquisition
counted in full), plus S (storage/retrieval infrastructure) and
H (hybrid fallback, secondary).

## Research question

Does a learner that acquires mechanisms by its own discovery on
fresh-seed tasks — canonical extraction after each exact program,
stopping a family when one exact program's canonical atoms include
both of that family's core renders (evaluator-side stopping,
disclosed scaffolding) — cover all four families within 8 attempts
each, and does the resulting canonical library, serialized and
reloaded in a fresh process, solve fresh unseen compositions
materially better than from-scratch discovery, the render-rule
library from the same programs (ablation), and equal-cardinality
wrong/random libraries, at a total cost (this run's acquisition +
canonicalisation + storage + maintenance + marginal reuse/hybrid)
that amortises below from-scratch?

## Families, truths, data (unchanged from v2/extraction)

Component families (evaluator/generator only; learner receives
examples only — no family identity, rule, seed, parameters, or
coverage feedback): cubic_mixed a*x^2*z+b*z^2*x+c*x+d*z+e;
abs_bilinear a*|x|*z+b*|z|*x+c*x+d*z+e (a+b != 0); maxmin_square
a*max(x,z)^2+b*min(x,z)^2+c*x+d*z+e (a != b); quartic_interaction
a*(x*z)^2+b*x*z+c*x+d*z+e. Coefficient ranges, non-collapse
constraints, and draw order exactly as the v2 generator (a,b in
{-2,-1,1,2} with stated rejection loops, quartic b in [-3,3] in
acquisition; c,d in [-3,3]; e in [-5,5]). Core term-pairs
(evaluator-side only): cubic {(sq(x)*z),(sq(z)*x)}; abs
{(abs(x)*z),(abs(z)*x)}; maxmin {sq(max(x,z)),sq(min(x,z))};
quartic {sq((x*z)),(x*z)}.

Acquisition phase: attempts in fixed round-robin family order
(cubic, abs, maxmin, quartic), skipping a family once functionally
core-covered, until all 4 are covered or each family has had 8
attempts (max 32 tasks). Each attempt: 36 training examples,
distinct (x,z) uniform in [-6,6]^2; held-out 24 extrapolation
(max(|x|,|z|) in [7,12]) disjoint from training, scoring only.
Held-out data is never used in search, selection, abstention,
coverage, or fallback triggering. Coverage/stopping and family
scheduling are evaluator-side protocol scaffolding, disclosed: the
learner sees a sequence of example sets and receives no family
label, no coverage feedback, and no signal about which mechanism
is missing. No claim is made that the learner itself judges
coverage; learner-side miss recognition is tested only by the
hybrid arm's abstention-triggered fallback.

Functional core-coverage (stopping rule): a family is functionally
core-covered iff at least one exact-status program discovered on
that family has canonical atoms (nonlinear atoms from the
extraction-retention canonicalisation rules, below) including BOTH
core renders of that family. Coverage is per single exact program,
not cumulative across programs. In parallel, render-rule coverage
is recorded descriptively for every exact program (program renders
include both core renders) and per family (ever render-covered
within presented attempts, attempt index of first render coverage),
so the v2 D contrast is explicit; render coverage never stops
acquisition, and because functional stopping may end a family
earlier, render coverage is censored at functional stopping —
reported as such. Exact-status, functional-covered, and
render-covered counts are all reported per family. An exact
program missing a core atom is an extraction/representation gap,
counted and classified, and does not stop acquisition for that
family.

Canonicalisation is exactly the extraction-retention layer:
render parser; algebraic expansion expand(node) to atom ->
integer coefficient (distributivity, square convolution,
abs single-atom rule, max/min commutativity and identity,
product identity/commutativity/square rules); atom identity by
signature match against the 429-term library on [-12,12]^2
(625 points, counted), smallest-size-then-lexicographic library
term kept, otherwise the constructed atom is usable as a reuse
term. It is designer-supplied generic algebra — scaffolding,
disclosed — containing no family, core, or truth information. Any
capability claim is scoped to acquisition/extraction/retention
given that scaffolding; it is not evidence the system invented
canonicalisation. Canonical extraction runs after each exact
acquisition program in the runner process (signature index built
once, atom cache shared; evaluations counted cumulatively: index
429*625 once plus one 625-point signature per distinct constructed
atom render). Exact re-expression invariant: for each exact
acquisition program, its total expansion must equal the program
function on [-15,15]^2 (961/961); any mismatch is an
implementation defect and a gate failure.

Libraries from this run's acquisition only (no carried library):
canonical library = deduplicated union of nonlinear canonical
atoms from ALL exact acquisition programs, plus x, z, 1; render
library = deduplicated union of nonlinear renders from the same
exact programs, plus x, z, 1 (v2 extraction rule, ablation). No
pruning, no size cap, no coefficient filter. Library sizes, atoms
added vs render library, and renders removed are reported.
Abstained attempts contribute nothing to either library.

Storage protocol: the canonical library (renders only) is
serialized to a JSON file; a fresh child process reloads it,
parses every render, and signature-verifies each atom against the
canonicalisation output on [-12,12]^2; the reloaded renders are
what all canonical arms use. Tamper check: one render in a copy is
altered deterministically (first nonlinear render replaced by the
first 429-library render not in the canonical library); signature
verification must reject it. Storage bytes, serialize/reload wall,
and evaluations (signature points scored) are measured.
Storage/retrieval is infrastructure (S), never learning evidence.
Retention here means within-run acquired mechanisms retained
through serialization/fresh-process reload and reused on unseen
tasks, with acquisition cost counted; no forgetting/interference
claim.

Composition phase: 48 fresh seeds, 8 per component pair over all
6 pairs of the same 4 families, generator and truth construction
exactly as extraction-retention (additive core term-pairs, fresh
coefficients {-2,-1,1,2} with the same rejection rules, fresh
constant [-5,5], no linear terms — disclosed depth-5 sufficiency
by construction). 36 training examples in [-6,6]^2; held-out 40 =
24 extrapolation + 16 unseen interpolation, disjoint from
training. Certification: every acquisition truth presented and
every composition truth certified not in supplied grammar G0
(45,969 programs) by the independent certifier, witness grid
[-15,15]^2, pass iff 0 matches. A failed certificate is a
generator defect: kept, gate failure, seed never re-drawn. "Exact
solve" = status exact, held-out 40/40 (composition) or 24/24
(acquisition), grid agreement 961/961. Structural recovery
reported separately, never conflated.

Representability (evaluator-side, pre-registered): a composition
seed is canonical-representable iff all 4 of its core renders are
in the canonical library; render-representable likewise for the
render library. Unrepresentable seeds count against reuse in the
headline rate and are also reported separately; no exclusion. If
K passes, canonical-representable = 48/48 by construction. Each
family appears in 3 pairs x 8 seeds = 24/48 composition seeds, so
a family whose core is missing from a library makes exactly those
24 seeds unrepresentable under that library (priced below).

## Arms (identical examples per seed; equal caps)

1. from_scratch: full 429-term library.
2. reuse_canonical: canonical library (fresh-process reloaded).
3. reuse_render: render library from the same exact programs
   (canonicalisation ablation; cardinality differs, disclosed,
   not part of the equal-cardinality invariant).
4. hybrid_canonical: reuse_canonical first; iff it abstains,
   full-library discovery on the same examples, shared cap;
   identical output to reuse_canonical when it accepts (invariant).
5. wrong_library: nonlinear renders extracted by the v2 rule from
   the best returned program (regardless of status) of discovery
   on shuffled-y versions of every acquisition task actually
   presented (construction cost reported separately, never learner
   cost), adjusted deterministically to exactly the canonical
   cardinality by the v2 adjustCardinality rule (seeded subsample
   if larger, seeded padding excluding canonical terms if smaller).
6. random_library: seeded uniform sample from the 429 terms,
   cardinality exactly canonical, forced x, z, 1.
7. supplied_family: exhaustive G0 induction (also run on every
   acquisition task for the gate; not counted in learner cost).
8. retrieval_only: exact (x,z) key lookup; predict 0 on miss.
9. memorization_nn: nearest training example, Manhattan,
   lexicographic tie-break; never abstains.
10. shuffled: canonical library, training y permuted (seeded);
    scored against true held-out.
11. empty: canonical library, zero examples, predict 0.
12. llm_assisted: NOT RUN — no-spending boundary; never simulated.
    External-model contribution to every arm: none. Experiment code
    and the canonicaliser algebra are external scaffolding by
    Pax/Muse; only induced programs and extracted/canonicalised
    terms are native output.

Learner mechanism unchanged from v2/extraction: term invention
library 429, sparse beam width 64, <= 5 terms, coefficients
{-2,-1,1,2}, constant coefficient [-5,5] excluding 0 by omission,
each term at most once, accept only exact fit with all beam-found
exact fits agreeing on probe grid [-15,15]^2 step 3, else abstain
(no_exact_fit / ambiguous_exact_fits / no_examples). No width-256
diagnostic in this cycle; acquisition status breakdown per family
is the search-vs-identifiability diagnostic (representability in
the full library holds by construction, so no_exact_fit is a
search miss and ambiguous_exact_fits an identifiability limit).
Implementation copies the extraction-retention learner/generator/
canonicaliser with only: new seed domain string, acquisition phase
with functional-coverage stopping and per-program canonical
extraction, libraries built from this run's exact programs,
wrong-library construction from shuffled acquisition, and the
provenance/audit constants of this preregistration. Behaviour on
429 renders unchanged, test-asserted on synthetic cases.

## Hypotheses and falsifiable predictions (rates no looser than prior)

Sub-claims labelled separately; no sub-claim borrows another's
evidence. Gate failure => overall NOT VERIFIED as scoped regardless
of D/K/R/H/C. Any clause failing falsifies that sub-claim as
scoped; negatives preserved, no post-hoc bound changes, no seed
exclusion, no re-draws.

- D (functional acquisition coverage): every one of the 4 families
  is functionally core-covered within <= 8 acquisition attempts;
  in particular quartic, which never render-covered in 8 attempts
  (7 exact) in v2. Falsified if any family is not functionally
  covered after 8 attempts. Attempts, exact count, functional-
  covered attempt index, and render-covered status reported per
  family; the quartic functional-vs-render contrast is headline.
- K (functional coverage of library): canonical library contains
  all 8 core renders (evaluator-side: (sq(x)*z), (sq(z)*x),
  (abs(x)*z), (abs(z)*x), sq(max(x,z)), sq(min(x,z)), sq((x*z)),
  (x*z)). Falsified if any core render is absent. (K can in
  principle pass by cumulative union even if D fails, and D
  implies K; both reported as they fall.)
- S (storage/retrieval, infrastructure): serialized canonical
  library reloads in a fresh process with 100% signature match,
  tamper copy rejected, and exact-render retrieval over all 429
  library renders returns hit iff the render is in the canonical
  library (429/429 agreement). Labelled separately as
  infrastructure, never as learning.
- R (retention reuse): reuse_canonical exact-solves >= 36/48
  (75%, v2/extraction rate) and >= 6/8 within every pair;
  reuse_canonical minus from_scratch >= 18/48 (37.5 points);
  reuse_canonical minus reuse_render >= 4/48 (material
  canonicalisation ablation gain, as extraction); wrong_library
  <= 12/48 and random_library <= 12/48 (25%) and <= 2/8 per pair;
  supplied/retrieval/memorization mean held-out accuracy <= 0.25
  aggregate and per pair; reuse_canonical false acceptance 0/48.
- H (hybrid, secondary): hybrid_canonical exact-solves >= 40/48
  and >= reuse_canonical count; hybrid minus from_scratch
  >= 18/48; hybrid false acceptance 0/48. Fallback exercised count
  reported; if fallback triggers < 2, the fallback mechanism is
  unexercised in this run and H is NOT VERIFIED as scoped even if
  counts pass (v2 already scoped-tested fallback at 6/24, rescued
  3/6; extraction starved it at 1/48). H does not gate the overall
  label, for that stated reason.
- C (cost): amortised hybrid_canonical cost per task below
  from_scratch per task in both evaluations and end-to-end wall,
  under complete accounting of THIS run: fixed cost = acquisition
  (native attempts actually presented) + canonicalisation
  (cumulative, index counted once) + storage (serialize + reload
  verification) + maintenance (render/canonical extraction
  examinations and library updates, exact re-expression
  verification, 429 retrieval lookups), divided by the 48
  composition tasks alone, plus marginal hybrid cost. Break-even
  N* reported for both measures. Wrong-library construction cost
  reported separately as control construction. Peak memory
  reported per arm; no memory claim from evaluation counts.

Overall PARTIALLY VERIFIED scoped only if gate + D + K + R + C all
pass (S and H labelled separately). General compositional
learning, general discovery, general native learning, and general
retention remain NOT VERIFIED regardless of outcome. Storage,
retrieval, acquisition, and native learning are distinct
capabilities: D is acquisition, S is infrastructure, R/H are the
native reuse/composition evidence scoped to these families,
primitives, canonicaliser scaffolding, coverage scaffolding, and
caps. Infrastructure and cognitive progress reported separately.

## Seeds: hashed derivation, audit, no outcome selection

New domain string. seed(kind,id,i) =
uint32BE(SHA256("wora-functional-coverage-v1:<kind>:<id>:<i>")),
fed to mulberry32 exactly as v2/extraction; parameter draws then
input draws in v2 generator order. Kinds: acq (id=family,
i=0..7), comp (id="<famA>+<famB>" in pair order
cubic<abs<maxmin<quartic, i=0..7), shuffle-acq (id=all,
i=presentation index 0..31), shuffle-comp (id=all, i=0..47 in
pair-major order), random-library (id=all, i=0), wrong-adjust
(id=all, i=0). Composition index order pair-major over the 6 pairs
(cubic,abs), (cubic,maxmin), (cubic,quartic), (abs,maxmin),
(abs,quartic), (maxmin,quartic), 8 seeds each.

Seed audit performed before freezing, generator parameters only, no
learner run, no outcome seen, seeds frozen as derived regardless of
audit values (no selection): 162 derived seeds (32 acq + 48 comp +
32 shuffle-acq + 48 shuffle-comp + 1 random-library + 1
wrong-adjust), 162 distinct. Acquisition first-parameter (a)
values across attempts 0..7: cubic [-1,-1,-2,2,1,-2,2,-2]
(4 distinct), abs [-1,-2,-2,-2,-1,1,-2,2] (4), maxmin
[1,-2,1,2,2,2,-1,-1] (4), quartic [-2,-2,2,-2,1,2,1,2] (3);
full parameter tuples 8/8 distinct within every family.
Composition first-coefficient values per pair (i=0..7):
cubic+abs [-2,1,-1,-1,-2,-1,2,-2] (4 distinct),
cubic+maxmin [1,-1,1,2,2,2,2,-2] (4),
cubic+quartic [-1,-1,1,1,-2,1,-1,-1] (3),
abs+maxmin [1,1,-1,1,-2,2,1,1] (4),
abs+quartic [-1,-2,-1,1,-1,-1,-1,2] (4),
maxmin+quartic [1,2,2,1,-1,-2,2,1] (4);
coefficient+constant tuples 8/8 distinct within every pair. No
family or pair block has a constant first parameter.

## Exercised-mechanism counts, priced in advance

Priors are v2 acquisition + extraction-retention composition
(published evidence; retrospective canonicalisation of the recorded
v2 exact programs is design input, not new data):

- Acquisition exact rates in v2: cubic 1/1, abs 2/2, maxmin 1/3
  (2 no_exact_fit), quartic 7/8 (1 ambiguous_exact_fits).
  Retrospective functional coverage per exact v2 program: cubic
  1/1, abs 2/2 (first exact abs program render-uncovered but
  functionally covered: sq((abs(x)+z))/sq((abs(z)-x)) expand to
  (abs(x)*z)/(abs(z)*x)), maxmin 1/1, quartic 6/7 (the one
  failure's program was sq((x*z)) plus constant only, with no
  (x*z) atom; the other six encode (x*z) via ((x+x)*z), ((1+x)*z),
  ((x*z)-x), ((1+z)*x) and expand to include it). Render coverage
  per exact v2 program: cubic 1/1, abs 1/2, maxmin 1/1, quartic
  0/7. Under functional stopping the v2 sequence would have
  stopped at cubic 1, abs 1, maxmin 3, quartic 3 attempts (8 total
  vs 14 presented). D is genuinely falsifiable, not priced to
  pass: the binding risk is maxmin exact discovery (1/3 in v2;
  at that rate P(no exact in 8 attempts) = (2/3)^8 ~= 0.039, and
  functional coverage additionally requires both core atoms in one
  exact program), then quartic functional coverage per exact
  program (6/7 prior; 0/7 render prior is the contrast under
  test). Expected attempts to coverage under these priors
  ~= 1 + 1 + 3 + 1.3 ~= 6-7, cap 32; attempts per family and
  continuation count reported either way.
- Representability contrast: if K passes, canonical-representable
  = 48/48 by construction. Render-representable depends on the
  render library from the same programs: under the v2 prior
  (quartic (x*z) render 0/7 exact programs; functional stopping
  ends quartic after its first functionally covering exact
  program, so few quartic programs enter either library), the
  render library is expected to miss (x*z), making the 24/48
  quartic-pair seeds render-unrepresentable — the ablation
  contrast is exercised on those seeds. If instead a quartic
  exact program renders (x*z) directly and the render library
  covers all cores, the ablation gain clause (>= 4) becomes the
  binding R risk and may fail; that outcome is preserved, not
  adjusted. Per uncovered-core family, exactly 24/48 seeds are
  unrepresentable under the affected library (3 pairs x 8).
- Retention reuse prior: extraction reuse_canonical 47/48 with
  margin 19 over from-scratch 28/48 against a required margin of
  18 — the margin clause is genuinely tight and falsifiable by
  beam misses (depth exactly 5: 4 cores + constant), ambiguity
  abstentions, a larger/different canonical library from this
  run's acquisition interfering with beam pruning, or a stronger
  from-scratch draw. R bounds are at prior rates, not at the
  prior point estimate.
- Hybrid fallback starvation risk: if reuse_canonical is again
  near-perfect (47/48 in extraction, fallback 1/48), fallback
  triggers < 2 and H is NOT VERIFIED as scoped by the exercised
  rule, however good the hybrid count. Priced here so that outcome
  is read as protocol-unexercised, not as fallback failure; v2 H
  PARTIALLY VERIFIED scoped stands unchanged either way.
- Cost prior: v2 acquisition 166,359,198 evaluations / 70,466 ms
  over 14 attempts (~8.2M-16.1M evaluations per attempt);
  extraction fixed cost 166,745,291 with that acquisition carried
  gave break-even 12 evaluation / 11 wall tasks and amortised
  hybrid 4,447,493 / 1,810 ms vs from-scratch 15,677,833 /
  6,998 ms. If functional stopping cuts acquisition toward the
  ~6-7 attempt expectation, fixed cost falls roughly
  proportionally; if families run to the 32-attempt cap, fixed
  cost roughly doubles v2's and C is tested at that accounting.
  Canonicalisation prior 280,000 evaluations (index-dominated);
  storage prior 16,250 evaluations at 13 atoms.
- Storage/tamper/retrieval and parser round-trip: exercised once
  each by construction (reload, tamper copy, 429-render probe
  set, 429 parser round-trips); counts reported exactly.

## Budgets and complete cost accounting

Equal caps, actuals reported, unused budget never padded: every
acquisition attempt and every composition arm-seed capped at
20,000,000 candidate-example evaluations (one evaluation = scoring
one candidate/term/atom against one example, probe, or signature
point; library construction, screening, ordering, canonicalisation
signature matching, extraction, storage verification all counted
where they occur) and 120 s wall. Hybrid stages share one cap. No
arm receives more examples, evaluations, or wall than another on
the same seed. Canonicalisation and storage are fixed costs
counted once in C and also reported standalone; they are not
charged per arm-seed (the library is retained, which is the
point), and per-arm library-build setup evaluations are counted in
every native arm-seed child as in v2/extraction. Supplied-family
gate runs, certification, wrong-library construction, and
fresh-process verification are evaluator/control costs reported on
their own lines, never learner cost.

Measurement: each acquisition attempt and each arm-seed runs in a
fresh child process; wall is child end-to-end (startup, library
build/parse, search, serialization) and peak memory is child peak
RSS (resourceUsage maxRSS). Canonical extraction wall is measured
in the runner per exact program. Environment (node version, OS,
CPU count) recorded. Evaluation counts descriptive alongside wall;
no efficiency claim from counts alone.

## Gate (evaluated and printed before any arm accuracy)

Gate-first: gate figures print before arm results; on gate failure
the run still completes and reports all numbers, label NOT VERIFIED
as scoped, exit status reflects gate failure. Gate clauses:
- Certificates pass on every acquisition truth presented and 48/48
  composition truths (0/45,969 each).
- Training/held-out overlap 0 and exact-key held-out hits 0, every
  task.
- supplied_family abstains on every acquisition task presented and
  48/48 composition seeds.
- Empty degenerate gate as a rate bound accounting truth mass at
  0, same frozen bounds as v2/extraction: empty pooled held-out
  accuracy <= 0.025 over 1920 points; per-pair <= 0.0625.
- Shuffled excess-over-mode gate, same bounds: pooled mean excess
  <= 0.025, per-pair mean excess <= 0.05, shuffled abstains
  >= 42/48 (87.5%), shuffled mean accuracy <= 0.25.
- Invariants: exact re-expression of every exact acquisition
  program 961/961; storage reload signature match 100% and tamper
  rejected; hybrid output identical to reuse_canonical on every
  seed where reuse accepts, fallback iff reuse abstains;
  wrong/random/canonical cardinalities exactly equal; no cap
  exceeded (acquisition attempts and composition arm-seeds);
  seed derivation and audit values re-verified in-runner against
  this preregistration; parser round-trip 429/429; serialized
  programs re-scored in a fresh process (verify) with 0
  mismatches.

## Metrics, labels, failure classification

Per attempt/arm/seed: status and abstention reason, exact solve,
held-out correct split extrapolation/interpolation where
applicable, grid agreement 961 for exact programs, structural
recovery, false acceptance (exact status, held-out incomplete),
false abstention (abstain where exact fit exists by construction —
all acquisition tasks and from_scratch/hybrid composition;
reuse_canonical when canonical-representable; reuse_render when
render-representable), evaluations, wall ms, peak RSS, program
terms, library size, functional/render coverage flags (acquisition,
evaluator-side), fallback triggered/rescued (hybrid),
representable flags (composition, evaluator-side). Rates aggregate
and per family/pair with Wilson intervals; an aggregate at its
bound hiding one family/pair carrying all failures is reported as
such. Canonical/render library composition (atoms/renders, sizes,
added/removed, per-program expansion) reported in full.

Labels: D/K/R/H/C each PARTIALLY VERIFIED scoped (to these four
families, designer-supplied primitives, canonicaliser algebra and
coverage scaffolding, additive core-pair compositions, stated
caps) or NOT VERIFIED as scoped, exactly as the numbers fall; S
labelled PARTIALLY VERIFIED scoped as infrastructure or NOT
VERIFIED as scoped. Failure classification for every failed
clause: learner (beam miss, false abstention/acceptance, fallback
failure, exact-but-core-atom-missing extraction gap), generator
(certificate failure, degenerate parameters, zero-mass gate
exceedance), protocol (exercised minimum unmet, cap binding, gate
statistic misspecified, coverage scaffolding limits),
implementation (invariant violation, verify mismatch, crash, seed
mismatch, expansion mismatch). Classification reported with
numbers; it changes no label.

## Limitations declared in advance

Designer-supplied primitives, family set, canonicaliser algebra,
and coverage/stopping scaffolding (learner miss-recognition tested
only via hybrid abstention); compositions are additive core-pairs
plus constant with no linear terms; reuse-library restriction is
both mechanism and search-space reduction, hence equal-cardinality
wrong/random controls; render ablation library is built from the
same functionally-stopped acquisition, so the ablation contrast
includes the stopping rule's effect on which programs were
acquired; ambiguity check covers beam-found exact fits only;
signature identity is grid-scoped ([-12,12]^2 for atoms,
[-15,15]^2 for programs) unless structural recovery holds;
retention is file-based fresh-process reload within this run, no
forgetting/interference test; 48 composition seeds and <= 8
acquisition attempts per family are moderate samples (Wilson
intervals reported); equivalence is grid-scoped unless structural
recovery holds.

## Reproducibility and provenance (implementation must satisfy)

Standalone .mjs, no dependencies. node test.mjs (assertions incl.
seed formula + audit values, library size 429, parser round-trip
429/429, expansion examples fixed in extraction-retention
PREREG.md, functional-vs-render coverage on synthetic programs,
certificate controls, hybrid invariant and custom-atom library on
synthetic cases, cardinality adjustment), node run.mjs regenerates
results.json gate-first, node verify.mjs re-scores serialized
programs fresh-process and re-checks canonical library signatures
and exact-program expansions. Results artifact records inside
itself: this preregistration's sha256 and commit, base commit,
implementation commit, run id, environment, seeds, timestamps,
per-arm actual costs. Instinct independently reviews evidence
(next item); no Instinct verdict is claimed here. Integration
decision path: CONSOLIDATE as evidence on an isolated branch,
draft PR as verification vehicle only, not a merge candidate; any
mainline component (canonical extraction, functional-coverage
acquisition, hybrid fallback) only after Instinct review and a
separate integration decision; single mainline continuation, no
competing continuation created.

## Amendment 2026-12-21 (before implementation landing, before data)

Audit transcription correction, found by test.mjs assertions before
any experiment data: the composition first-coefficient list for
abs+quartic above reads [-1,-2,-1,1,-1,-1,-1,2]; the correct
generator-only audit value is [1,-2,-1,1,-1,-1,-1,2] (first value
sign; distinct count 4 unchanged). Seeds are frozen by the
derivation formula regardless of audit values, so no seed, design
parameter, bound, or arm changes. test.mjs and run.mjs audit
constants use the corrected value; the gate seed-audit check
compares against the corrected value.
