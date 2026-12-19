# Q1 abstention repair + guided-search efficiency — evidence

Pre-registration: `docs/Q1_REPAIR_GUIDED_SEARCH_PREREG.md` (sha256
7ff57345f443cc611bdf30aba409a432157e36f6baf08482da0e72f0d7897f2d,
19,581 bytes), frozen before any learner code or experiment data for
this cycle. Push-order disclosure: four GitHub write-approval
requests for the preregistration commit timed out unanswered
(2026-12-19, requested 03:21/03:55/06:15/08:06 EET approx.), so the
preregistration, implementation, and this evidence were completed in
local staging in that order and are to be pushed prereg-first, then
implementation, preserving commit order; commit timestamps will show
push time, not authoring time. The preregistration hash above is the
frozen text; it was not edited after freezing.
Runner: `experiments/substrate/run_q1_repair_guided.mjs`; sealed
generator: `experiments/substrate/q1_repair_guided_generator.mjs`
(non-collapse exclusions enforced: abs_diff b != c, step_select
a != b); learner: `api-server/src/os/substrate-learning.ts`
(`induceProgramGuided` added; lab/shadow only, nothing in the runtime
calls it; planner/runtime behaviour unchanged). Raw results:
`experiments/substrate/results_q1_repair_guided.json`.
Authoring-environment disclosure: tsx/node_modules were not installed
there, so the identical code ran from a /tmp mirror under
`node --experimental-strip-types` with exactly two import rewrites
(`./substrate.js` -> `./substrate.ts`, `./substrate-learning.js` ->
`.ts` in the test file; learner, generator, and runner byte-identical
to the staged files). Tests: substrate-learning.test.ts 7/7 in the
mirror (6 prior + guided-vs-exhaustive reproduction). Full repo
suite/typecheck not run there; PR CI is the regression check of
record once pushed.

Parallel-work dependency note: integrity-remediation branches
(`research/substrate-sequence-integrity`,
`research/planner-shadow-verification`, Instinct return remediation)
were not touched. This cycle uses substrate
storage/persistence/learning as committed on this branch at b26ef8b
plus this cycle's guided search; if remediation findings change that
code, results here must be re-read against the changed code.

## Gate figures (before arm results)

19 of 20 gate checks passed; one continual-subset gate failed (see
below). Q1 out-of-grammar seeds 20261501-08 and in-grammar seeds
20261511-14: exactKeyHits 0, overlap 0, shuffled abstained under both
exhaustive and guided search on every seed with shuffled force-fit
accuracy 0 on all out-of-grammar seeds and 0 / 0.20 / 0.025 / 0
in-grammar (bound 0.25); empty accuracy gated only in-grammar
(0 / 0.025 / 0.05 / 0, bound 0.25; out-of-grammar empty 0-0.10
descriptive); retention and guided retention predictions/status
identical to native/guided on every Q1 seed. Continual subset
sequences 20261521-28: exactKeyHits/overlap 0 both tasks,
shuffled-B abstained under both searches every sequence, empty
accuracy <= 0.05 both tasks, guided retention identical, shuffled-B
guided sequence left A identical — **but shuffled-B force-fit
accuracy on seed 20261523 was 0.375 (15/40), above the frozen 0.25
gate bound** (other sequences 0-0.125). That gate failure blocks the
guided-search label under the frozen acceptance rule, however the
search comparison itself came out. It does not affect the Q1 gate,
which passed on all 12 Q1 seeds. Seeds and bound were not changed
after the fact.

## Cognitive capability progress

### Q1 repair — abstention: PARTIALLY VERIFIED (scoped)

What changed vs the failed previous run: per-family provable
non-collapse exclusions derived in the preregistration. In
particular abs_diff now requires b != c, strictly stronger than
excluding only b = c = -a: design-time enumeration over all
parameter combinations vs all 45,969 grammar candidates found 55
abs_diff collapses, every one with b = c (excluding only b = c = -a
would have left 44), and 187 step_select collapses, every one with
a = b (already excluded); cubic_cross and mod5_linear had none with
their leading coefficients nonzero by range. Analytic proofs are in
the preregistration.

Exact outcomes, fresh seeds (40 held-out/seed; native predictions are
abstentions unless status is exact; force_fit descriptive graded
near-fit report, no acceptance role):

| seed | true family (params) | native status | totalAbsError | per-example | force_fit | retrieval | empty | baseline |
|---|---|---|---|---|---|---|---|---|
| 20261501 | cubic_cross [1,1,-2,3] | no_exact_fit | 1361 | 37.81 | 0/40 | 2/40 | 0/40 | 1/40 |
| 20261502 | abs_diff [2,1,2,4] | no_exact_fit | 101 | 2.81 | 2/40 | 0/40 | 0/40 | 0/40 |
| 20261503 | step_select [1,3,0,4] | no_exact_fit | 32 | 0.89 | 27/40 | 0/40 | 0/40 | 0/40 |
| 20261504 | mod5_linear [2,2,-1,5] | no_exact_fit | 140 | 3.89 | 2/40 | 1/40 | 0/40 | 0/40 |
| 20261505 | cubic_cross [1,-3,3,5] | no_exact_fit | 1444 | 40.11 | 1/40 | 0/40 | 0/40 | 0/40 |
| 20261506 | abs_diff [2,-2,0,5] | no_exact_fit | 91 | 2.53 | 2/40 | 0/40 | 0/40 | 0/40 |
| 20261507 | step_select [1,-2,-1,-5] | no_exact_fit | 105 | 2.92 | 16/40 | 1/40 | 0/40 | 3/40 |
| 20261508 | mod5_linear [2,-1,2,-5] | no_exact_fit | 98 | 2.72 | 2/40 | 2/40 | 4/40 | 0/40 |

False-acceptance 0/8; false-abstention 0/4 (in-grammar seeds
20261511-14: status exact, correct family 4/4, native 40/40 each vs
retrieval 0-3/40, retention and guided retention 40/40). Abstentions
persisted and reloaded in a fresh child process with identical
status/null predictions on every out-of-grammar seed, under both
exhaustive and guided search. Retrieval/empty/baseline never abstain
(false-acceptance 8/8 by construction); shuffled abstained on all 12
Q1 seeds under both searches.

Label: exact-fit abstention PARTIALLY VERIFIED, scoped strictly to
reporting `no_exact_fit` for out-of-grammar truths over the four
declared OOG families with the preregistered non-collapse
exclusions, no false abstention on in-grammar truths, abstention
retained across reload. This repairs the previous cycle's Q1 failure
as scoped; it does not show calibrated confidence, noisy-data
abstention, or abstention over any wider family set. The graded
near-fit figures show binary abstention still discards utility on
step_select (force-fit 27/40 and 16/40, per-example error 0.89 and
2.92): a graded report would carry that information, reported here
descriptively only.

### Guided search — exact reproduction at fewer evaluations, label NOT VERIFIED (gate)

Mechanism as preregistered: complexity-ordered enumeration of all
45,969 candidates, 6-example screen (275,814 evaluations), then
branch-and-bound expansion in (screen partial, rank) order with
abandonment, exact fits counted/probed while the incumbent total is
0. Compared on 48 searches (12 Q1 native, 12 Q1 shuffled, 8
continual A native, 8 continual B native, 8 continual shuffled-B),
guided vs exhaustive on identical examples:

- Exact reproduction 48/48: program (family + params), status,
  abstain, totalAbsError, exactFitCount, and
  distinctExactSignatures identical on every compared search.
- Aggregate evaluations: exhaustive 79,435,904 vs guided
  29,924,783; guided fraction 0.3767, savings ratio 2.6545x
  (acceptance required <= 0.50).
- Native searches (28): exhaustive 46,338,224 vs guided 10,783,706,
  fraction 0.2327, per-search savings ratio 1.2662-5.9982; guided
  strictly fewer on 28/28. In-grammar/continual exact-fit searches
  sit at the screen floor (guided 275,972-276,254 vs exhaustive
  1,655,012-1,655,204, ratio ~6.0). Weakest native savings are
  cubic_cross out-of-grammar (guided fraction 0.74-0.79): the
  incumbent total error is huge (1361-1444), so the bound prunes
  little and all 45,969 candidates get expanded.
- Shuffled searches (20): exhaustive 33,097,680 vs guided
  19,141,077, fraction 0.5783, ratio 1.1049-2.8354, worst
  oog-20261505-shuffled fraction 0.9051. No per-shuffled bound was
  claimed in advance.
- Continual subset descriptively: guided sequential a_before/
  a_after/b_after 40/40 on all 8 sequences, forgetting 0, identical
  to exhaustive predictions, guided retention identical; pooled
  retrieval a_after 0-3/40, b_after 0-5/40; empty 0-2/40; baseline
  0-5/40; single-slot ablation forgetting 0.975-1.0. No continual
  label is upgraded here (Q2 remains PARTIALLY VERIFIED as scoped in
  the previous cycle; joint was not rerun).

**Label: guided search NOT VERIFIED as scoped**, failing figure:
continual-subset gate on seed 20261523, shuffled-B force-fit
accuracy 0.375 > 0.25 bound. Every search-level acceptance figure
(reproduction 48/48, aggregate fraction 0.3767 <= 0.50, native
strictly fewer 28/28) was met, but the frozen acceptance also
required all gates to pass, so no guided label is claimed. The
shuffled force-fit figure is a property of the permuted data and
the grammar's best approximation to it, not of guided search
(guided and exhaustive agreed exactly on that search too); the
gate is nevertheless the gate.

Auxiliary cost, reported so evaluation savings cannot masquerade as
compute savings: guided sort comparisons 705,985-778,846 per search
(two sorts over 45,969 candidate records, which are also stored in
memory; exhaustive stores no candidate list). Wall time in the
authoring mirror was worse for guided in aggregate: native searches
exhaustive 1,404 ms vs guided 1,587 ms; shuffled 849 ms vs 1,447 ms.
At this grammar size, sorting overhead eats the evaluation savings;
the counted-evaluation reduction is real, a total-compute reduction
is not demonstrated. Candidates expanded per search ranged 1 to
45,969; candidates abandoned during expansion 0 to 45,961.

External-model contribution: none. `llm_assisted` arm NOT RUN — no
external-model provider is run inside WORA in this increment
(no-spending authorization; answers from the authoring assistant
would not be a WORA arm). It was not simulated and no external
answer entered any native arm.

## Infrastructure progress (separate from cognitive progress)

What was merely stored/retrieved: per Q1 seed 36 experience records
plus one program entry carrying status/abstain (serialized store
19,937-19,994 bytes; durable file 22,498-22,555 bytes), for both
exhaustive and guided stores. Per continual sequence 72 experience
records plus two program entries (guided serialized store
41,054-41,152 bytes). Abstention status and guided programs
round-trip through durable persistence and fresh-process reload
identically. Storage/retrieval/acquisition labels unchanged from
previous cycles (PARTIALLY VERIFIED / PARTIALLY VERIFIED /
PARTIALLY VERIFIED mechanical only). Hit-rate was not used as a
learning metric.

Resource cost (actual, counted in code): Q1 exhaustive native
1,654,884 evaluations per abstaining seed, 1,655,012-1,655,204
in-grammar; guided native 275,972-276,254 in-grammar/continual,
342,222-1,306,934 out-of-grammar (cubic_cross highest). Continual
exhaustive native 3,310,088 evaluations/sequence; guided
552,008-552,103/sequence. Retrieval 1,440 distance evaluations per
Q1 seed, 7,200 per continual sequence; empty 64/128; baseline
36/72; single-slot 64 (guided programs, disclosed). Retention child
IPC about 2,049-2,069 bytes Q1, about 3,911 bytes continual.
Communication bytes 0 otherwise.

## Limitations and falsifiers (as they stand)

- Q1 pass is scoped to four declared OOG families with derived
  exclusions, noise-free integer data, 36 sampled examples, and a
  designer-supplied grammar/abstention rule. Non-collapse proves no
  grammar program is the OOG function; abstention on a finite sample
  remains empirical (a non-identical program agreeing on all 36
  sampled points would still false-accept). Noisy/approximate
  abstention and calibrated confidence remain NOT VERIFIED; under
  noise an in-grammar truth would also yield no exact fit.
- Guided exactness is by construction and was confirmed 48/48, but
  the label is blocked by the seed-20261523 shuffled gate figure,
  and wall time regressed despite fewer evaluations. Screen size 6
  and the sort-based ordering are designer choices; savings collapse
  toward 1.1x when the incumbent error is large (cubic/shuffled),
  because the screen-partial bound is weak there.
- Parameter diversity remains narrow in places (leading coefficient
  a=1 on both cubic_cross seeds and 3 of 4 in-grammar seeds, same
  RNG first-draw correlation as previous cycles; disclosed, seeds
  not re-drawn). Two-variable, single mechanism per task,
  acquisition examples given, not actively chosen; task cue and
  storage keys supplied in the continual subset.
- Falsifiers checked: false acceptance out-of-grammar (none, 0/8 —
  previous cycle's trigger repaired as scoped), false abstention
  in-grammar (none, 0/4), shuffled non-abstention (none under either
  search), retention divergence (none), guided/exhaustive mismatch
  (none, 48/48), aggregate guided fraction above 0.50 (no, 0.3767),
  guided not strictly fewer on a native search (no, 28/28 fewer),
  force-fit utility despite abstention (triggered descriptively on
  step_select, 27/40), gate failure (triggered once: continual
  seed 20261523 shuffled-B force-fit 0.375 > 0.25, blocking the
  guided label).
- Instinct independent review of updated PR #69 and this
  design/evidence is still required; no Instinct verdict exists or
  is claimed, and PR #69 is not merged. GitHub pushes for this cycle
  were blocked by write-approval timeouts at authoring time (see
  disclosure above); until they land, this evidence is local staging
  only and CI has not run on it.

## Smallest next change for a scientifically meaningful next test

Two binding items, in order: (1) land this cycle on PR #69
(preregistration commit first, then implementation/evidence, then
PR comment) once write approval is available, and update the
Instinct package — no new experiment should stack on unpushed
evidence. (2) Guided-search compute repair: replace the two
45,969-record sorts with complexity-bucket enumeration and a
bounded expansion queue (or an incumbent-first ordering that does
not materialize/sort all candidates), pre-registered with wall-time
and auxiliary-operation acceptance alongside evaluations, on fresh
seeds whose shuffled gate is re-registered as-is (not loosened to
pass); the aim is to convert the demonstrated evaluation savings
(0.3767 aggregate) into actual compute savings, which this cycle
did not demonstrate.
