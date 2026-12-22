# Sprint Day 5 — Generalization / transfer T0–T3 (preregistration v2, redesigned rerun)

Repo `momenmaaly/wora-agent-os`. Frozen before v2 implementation
changes or v2 data. This is a redesigned rerun after v1 hard-gate
failure, preserved as recorded: v1 preregistration sha256
fb7d818be0971013af312cdf770f354d68243e0d9d5714fa86e364d797ba8f4e,
256 tasks, wall 550.6 s, exit 1. G1 PASS (certificates 96/96,
representability 32/32), G2 PASS (overlap/exact-key/probe
violations 0, seeds 256/256), G5 claim gates all met (T1
representable 32, differing 32; T2 stage-1 false accepts 6; T3a
surface changed 32/32; T0 extrapolation 16/family), but G3 FAILED:
shuffled solved T0 1 vs bound 0. Cause, deterministic forensics:
task t0-35 gated params [-1,-1,1,5] is functionally constant
(f(x,z)=5 on Z^2), all training outputs 5, shuffling is identity,
acceptance B correctly accepted the constant program 40/40.
Degenerate constant truth, not a mechanism defect and not a
shuffled-evidence leak. No v1 arm scores were emitted or extracted;
all v1 tier claims NOT VERIFIED. V1 artifacts land before this
file in frozen order and are never reinterpreted.

Registered changes from v1, and only these:
1. Fresh seed domain `wora-sprint-day5-transfer-v2` (below).
   No v1 seed, task, or outcome is reused.
2. Degenerate-truth exclusion, priced before data: a drawn truth
   that is constant on witness grid [-15,15]^2 is excluded and
   params redrawn within the same task stream (next draws, no
   outcome selection; learner outputs never consulted). Excluded
   draw count per family reported in the design-input table.
   Applies every tier/family, including T1 compositions and T3
   presented surfaces. This is the non-collapse exclusion pattern
   of the Q1 repair applied to constant collapse; the G3 shuffled
   bound itself is unchanged (0 solved every tier).
3. Counted-evaluation envelope raised to 6,000,000,000: v1
   counted 4,871,428,941 (acceptance B exhaustive rescore
   ~1.65M/task-stage across arms by construction; 454 discovery
   stages budget-exhausted at the 4M cap, cap binds). Binding cap
   remains wall <= 4 hours; per-task-stage caps unchanged.
Everything else below is v1 verbatim with the seed domain updated.

---

Repo `momenmaaly/wora-agent-os`. Frozen before implementation or data
for this experiment. Design source: `sprint-day1/EF-transfer-
autoresearch-design.md` §1 (Day-1 design, 2026-12-20) and
`sprint-day1/A-validity-consolidation.md` §2 (generator/protocol
spec). This file is append-only after freezing; changes are dated
amendments. If a design decision arises that this preregistration
does not anticipate, stop and ask — do not choose first and disclose
afterwards. Gate figures print before arm accuracy. Numbers only in
results; labels assigned against the frozen gates below; research
claim goes to Instinct (next unclaimed item, 28 at freezing) for
independent review of exact commits.

Branch: `research/transfer-day5`, stacked on
`integration/runtime-learning-day4` (Day-4 prereg `f6152c8` on PR #74
head `9f75261`; Day-4 implementation landing is the first step of
this cycle, merge order PR #74 first after Instinct + momen, then
Day-4, never leapfrog). This experiment is a verification vehicle,
not a merge candidate. Integration decision recorded in advance:
CONSOLIDATE evidence; no merge to main, no activation, deployment,
production config, spending, publication, secret exposure, or
irrecoverable deletion. Planner Shadow dormant; sequence integrity
untouched; cognitive loop default-off. `llm_assisted` NOT RUN
(no-spending authorisation; never simulated).

## 0. Claim ladder and non-claims

- T0 same-family new instances: passing shows instance
  generalization inside a supplied family only.
- T1 unseen compositions of acquired primitives: passing shows
  compositional reuse of acquired mechanisms only.
- T2 unfamiliar structures outside the supplied grammar G0:
  passing shows mechanism discovery beyond supplied forms and/or
  honest abstention, per family, with mechanism attribution
  (reuse / discovery / acceptance) reported separately.
- T3 changed surface/domain: passing shows transfer across that
  surface change only. One domain pair is one data point.
- T0/T1 success is not general intelligence and will not be
  reported as such. General native learning remains NOT VERIFIED
  unless T2 and T3 both pass on two independent fresh seed sets;
  this run is one seed set, so the ceiling for every tier here is
  PARTIALLY VERIFIED scoped. Structural recovery reported
  separately from grid-equivalence. Storage, retrieval,
  acquisition, and native learning are four distinct capabilities,
  evaluated separately; infrastructure vs cognitive and native vs
  external contribution reported separately. Labels only
  VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED, no upgrade
  beyond evidence, negatives preserved.

## 1. Mechanisms under test (exact, named before data)

Full pipeline, in this order, per task, examples only plus counted
oracle probes where stated:

1. Acceptance B: `induceProgramAcceptanceB` from
   `api-server/src/os/substrate-learning.ts` at the branch base
   (variant B as a whole: stage-1 signature-graded rule, octant
   active probes pool [-6,6]^2 budget 8, exact-ambiguity and
   near-fit triggers; oracle = clean truth, probe inputs disjoint
   from acquisition and held-out, oracle queries counted as
   acquisition). Final-accept ends the pipeline.
2. Library reuse: beam search over the canonical 11-term library
   acquired in functional-coverage (PR #79, head `b8a8670`):
   `(abs(x)*z) (abs(z)*x) (sq(x)*z) (sq(z)*x) (x*z) 1 sq((x*z))
   sq(max(x,z)) sq(min(x,z)) x z`. Acquisition cost carried in the
   ledger (45,020,896 evaluations fixed cost from PR #79, counted
   in full, not re-spent). Search: beam width 64, max depth 7
   terms (registered extension from depth 5, required for depth-3
   compositions of 6 core terms + constant; depth-5 ablation
   reported descriptively on T1), coefficients [-2,-1,1,2],
   constant [-5..5] excluding 0, exact fit with unique probe-grid
   signature required to accept, else abstain.
3. Discovery fallback: beam search over the full 429-term invented
   library (expressions size <=5 over {x,z,1}, unary {abs,sq},
   binary {+,-,*,max,min}, signature-deduped), beam width 32,
   max depth 5, same coefficient sets and exact-unique-signature
   acceptance. Only on abstention above.

Discovery/reuse code copied from functional-coverage
`experiments/functional-coverage/lib.mjs` (base `b8a8670`) into
`experiments/transfer-day5/lib.mjs` with only these disclosed
changes: `maxDepth` and `beamWidth` options on `nativeDiscovery`
(defaults unchanged 5/64), seed-domain strings, and T3/noise
helpers. Generator code copied likewise; G0/OOG truth definitions
copied from `q1_repair_guided_generator.mjs` (non-collapse
exclusions abs_diff b!=c, step_select a!=b, leading coefficients
nonzero by range). Learner code receives examples only; truths,
seeds, and held-out answers exist only in generator/scoring code.
Runner imports acceptance B from the actual runtime module path
(`../../api-server/src/os/substrate-learning.ts`, node type
stripping), not a copy.

Per-task budget caps, identical for every arm that runs a stage:
discovery-stage evaluations <= 4,000,000, wall <= 120,000 ms per
task-stage; oracle probes <= 8 (acceptance B) plus ambiguity
probes as implemented, all counted. Equal caps, actual consumption
counted and reported per arm (candidate/term/probe/signature/
selection evaluations, oracle queries, wall, peak RSS, storage
bytes). Counted-evaluation envelope for the run: <= 6,000,000,000
(raised from the Day-1 design's 600M because acceptance B's
exhaustive rescore counts ~1.65M evaluations per task-stage by
construction; the binding cap is wall <= 4 hours execution).
Hitting a cap mid-tier = tier incomplete, NOT VERIFIED, not
extrapolated.

## 2. Tasks, counts, seeds

Hashed per-task seeds only:
`seed(kind,i) = uint32BE(SHA256("wora-sprint-day5-transfer-v2:" +
kind + ":" + i))`. Consecutive-seed blocks banned. Auxiliary
streams (shuffle, noise, wrong/random library) derive by domain
separation (`kind` strings `shuffle-*`, `noise-*`, `wrong-lib`,
`random-lib`), never seed+constant. Design-input table computed
from truths only before outcomes: per family parameter
distributions, distinct-function counts, degenerate/collapse
fraction, mode-accuracy mass. No seed selection on outcomes.
Seed-formula re-verification and distinctness asserted per row.

Training: 36 examples, inputs uniform distinct in [-6,6]^2 unless
stated. Held-out: 40 per task. T0/T2/T3a held-out kinds as in the
misspecification generator: 16 extrapolation (both coordinates
|.| in [7,20]), 12 composition `f(f(x,z),w)`, 12 aggregation
`f(x,z)+f(z,w)`, inputs in [-8,8]. T1/T3b held-out: 24
extrapolation (max|.| in [7,12]) + 16 interpolation disjoint from
training. Overlap acquisition/held-out inputs 0 and exact-key
hits 0 asserted (composition/aggregation held-out are functions of
inputs, scored through the arm's own predict composed with
itself; retrieval/empty arms predict their constant/lookup value
under the same composition rule).

- T0: 64 tasks, 16/family x G0 families bilinear / modular /
  gated / quadratic, parameter ranges as in
  `q1_repair_guided_generator.mjs` drawTruth. Exercised: >=8
  tasks/family with extrapolation held-out (by construction
  16/40, verified in gate output).
- T1: 32 composition tasks from discovery families
  cubic_mixed / abs_bilinear / maxmin_square /
  quartic_interaction core term pairs (generator CORES as in
  functional-coverage): depth-2 (two families, 4 core terms +
  constant) 20 tasks cycling the 6 pairs; depth-3 (three
  families, 6 core terms + constant) 12 tasks cycling the 4
  triples. Coefficients [-2,-1,1,2] with family exclusions as in
  `generateComposition`, constant [-5,5]. Representability
  certified before outcomes: every core term render in the
  canonical library, term count <=7, coefficients in range.
  Unrepresentable tasks counted/reported separately, never
  dropped. Exercised minima: representable >=20 and >=8 tasks
  where reuse-only and from-scratch predictions differ.
- T2: 96 tasks, 24/family x OOG families cubic_cross / abs_diff /
  step_select / mod5_linear, ranges/exclusions as above.
  Certificate per truth: exhaustive enumeration of all 45,969 G0
  programs, 0 matching truth on witness grid [-15,15]^2 (scope:
  no G0 program equivalent on Z^2). Library representability
  certified separately by exact subset check (all subsets of the
  11 canonical terms of size <=7, rational solve on witness
  points, integer coefficients in range): representable-by-library
  tasks attributed to reuse, not discovery, in reporting.
  Degenerate draws disclosed and scored under the frozen rule,
  never dropped or re-drawn. Exercised minimum for the veto
  sub-claim: >=3 stage-1 false accepts (acceptance B stage-1
  signature-graded accept on a T2 task) reaching stage 2; below
  that the veto sub-claim is unexercised/NOT VERIFIED while
  discovery/abstention claims are still scored.
- T3a: 32 tasks, 8/family x G0 families, surface change:
  presented inputs (u,v) = (z,x) (variable permutation) and
  presented output y' = y + 1, with source constant restricted so
  the shifted constant stays in grammar bounds (bilinear/gated
  d in [-5,4], modular d in [-3,2], quadratic e in [-5,4];
  disclosed restriction). No adapter: learner receives presented
  examples only. Surface-changed gate: presented task not
  parameter-identical to source (verified per task; tasks where
  permutation+shift coincidentally reproduces identical presented
  truth function are counted and disclosed, still scored).
- T3b: 32 tasks, 8/family x G0 families, domain shift: training
  inputs in [-9,9]^2, training outputs noisy with delta in
  {-1,0,+1} probabilities {0.15,0.70,0.15} per example (hashed
  noise stream), held-out clean 24 extrapolation max|.| in
  [10,15] + 16 interpolation in [-9,9] disjoint from training.
  Solved for T3b = final accept and held-out accuracy >=38/40.
- T3c: NOT RUN. No no-adapter different-surface presentation
  (sequence/state-transition or causal-graph) exists in the
  system; building one for the test would be an external adapter.
  Labelled adapter-assisted/deferred, excluded from the native
  claim, NOT VERIFIED. The +16 tasks are not run.

Total primary tasks 64+32+96+32+32 = 256. If compute forces a
cut, cut T0 first by dated amendment before data; never cut
T2/T3 below exercised minima.

## 3. Arms (every tier unless stated; equal caps, actuals counted)

1. full: acceptance B -> library reuse -> discovery fallback.
2. from-scratch: acceptance B -> discovery fallback (no library;
   isolates reuse). T1/T2 primary; reported all tiers.
3. reuse-only: library reuse only (isolates discovery/grammar).
   T1/T2 primary; reported all tiers.
4. retrieval-only: exact-key lookup, else abstain/0.
5. shuffled: full pipeline on label-shuffled training examples
   (same inputs, permuted outputs, hashed shuffle stream; oracle
   probes still clean truth, counted). Gate arm: must not solve.
6. empty: constant mode predictor of training outputs.
7. supplied: supplied-grammar exhaustive G0 exact search
   (abstains on no/ambiguous exact fit) — external/designer
   contribution, never blended into native score. On T1 also
   supplied-oracle library reuse (truth core terms + x,z,1) as
   upper bound.
8. memorization: nearest-neighbour lookup (Manhattan, tie by
   sorted order). Reported all tiers.
9. wrong-library / random-library reuse-only: T1 only, 11 terms
   each, constructed as in functional-coverage (wrong = adjusted
   renders from a disjoint acquisition, random = seeded sample),
   hashed streams.
10. Ablations descriptive: no-active-probe (acceptance B stage-1
    decision only, from recorded stage-1 fields, T2), force-fit
    (best G0 program by training error, no abstention, T2),
    depth-5 reuse (T1), library-removed = from-scratch arm and
    library-restored = full arm on T1 (causal-necessity pair),
    serialized-library fresh-process reload + tamper rejection
    (storage, infrastructure only).
11. llm_assisted: NOT RUN, reason no-spending, never simulated.

Solved definitions: accepted (pipeline final accept / arm exact
unique fit) and held-out 40/40, except T3b >=38/40 above, and
T2 success per task = discovery/reuse/acceptance grid-equivalent
solved (40/40) OR correct abstention (final abstain); final
false acceptance = accepted and held-out <40/40 (T3b <38/40).
False abstention = abstain on T0/T1/T3 in-grammar/representable
task. Per-family rates with Wilson95 alongside aggregates; an
aggregate at its bound hiding one family carrying failures is a
failed gate for that family, concentration named.

## 4. Gates (printed before arm accuracy)

Hard gates — failure stops the run, nonzero exit, no arm scores
emitted:
- G1 certificates: T2 G0 non-equivalence 96/96 (0/45,969 matches
  each); T1 representability certification computed for 32/32.
- G2 leakage: acquisition/held-out overlap 0, exact-key hits 0,
  probe inputs disjoint from acquisition and held-out direct
  inputs, seed formula re-verified all rows, derived seeds
  distinct, library reload identical, tamper rejected.
- G3 degenerate rate gates, per tier: empty and shuffled mean
  excess-over-mode held-out accuracy <=0.025 pooled and <=0.05
  per family, where excess = arm accuracy minus mode share of
  held-out truths for that task; shuffled solved 0 every tier;
  shuffled final false acceptance 0 on T2. Old count statistics
  reported descriptively only.
- G4 binding constraints: maximum observed use vs every cap
  reported (probes, evaluations, library size, wall); a limit
  that never binds labelled untested, not survived.

Claim gates — failure labels that sub-claim NOT VERIFIED as
scoped, run continues, negative preserved (mechanism unexercised
is not invalid data; this is the registered reading of the
Day-1 design's exercised gates):
- G5 exercised minima: T1 representable >=20 and
  differing-prediction >=8; T2 stage-1 false accepts >=3 for
  the veto sub-claim; T3a surface actually changed on >=24/32
  tasks; T0 extrapolation exercised >=8/family.

## 5. Success criteria (per tier/family, frozen)

- T0: full solved >=14/16 per family and >=60/64 pooled; false
  abstention <=1/16 per family. Ceiling PARTIALLY VERIFIED
  scoped in-grammar generalization.
- T1: on certified-representable tasks, full >= reuse-only,
  full >= from-scratch + 4 tasks, full solved >=16/20 of the
  first 20 representable in task order and >=80% of all
  representable; unrepresentable tasks full final false
  acceptance 0. Acquisition cost amortized over tasks served,
  break-even reported. Ceiling PARTIALLY VERIFIED scoped
  compositional reuse.
- T2: full success (solved or correct abstention) >=20/24 per
  family; final false acceptance <=1/24 per family and <=2/96
  pooled; structural recovery reported, not gated; veto
  sub-claim additionally requires G5 exercised minimum and
  final false acceptance strictly below stage-1 false
  acceptance count. Ceiling PARTIALLY VERIFIED scoped
  discovery/abstention per family as attributed.
- T3a/T3b each: transfer delta = full solved minus
  max(retrieval-only, shuffled, empty) solved >=4 tasks;
  per-family delta >=0 every family; full solved rate within
  0.15 of T0 full solved rate. Ceiling PARTIALLY VERIFIED
  scoped surface/domain transfer for that sub-tier.
- Any tier failing: NOT VERIFIED as scoped for that tier,
  failure classified learner / generator / protocol /
  implementation. No threshold weakening after results; a
  redesigned rerun needs a new preregistration before data.

## 6. Costs and provenance

Counted actual every arm: evaluations by stage, oracle queries,
wall end-to-end including setup/screening/verification, peak
RSS, library storage bytes, carried acquisition fixed cost
45,020,896 evaluations with amortized per-task figures and
break-even vs from-scratch. Evaluation counts descriptive; a
wall regression voids any efficiency claim. Results artifact
carries provenance inside itself: this preregistration sha256 +
commit, implementation commit, seed formula, run id, environment
(node/platform/cpus), timestamps, branch base. Raw results,
runner, evidence land in frozen order after this preregistration
lands alone. Gate-first comment with exact numbers on the draft
PR; CI latest-per-name on exact head + typecheck where
applicable; Instinct package item28 with exact commits and
reproduction commands. Daily sprint 9-point report at cycle
close; next step Day 6 autoresearch F1-F6 + OOG discovery
reproduction per EF design §2-3, single mainline continuation.
