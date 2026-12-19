# Guided-search compute repair (bucket enumeration) — evidence

Pre-registration: `docs/GUIDED_COMPUTE_REPAIR_PREREG.md` (sha256
9b527947e404fa03446921e28a89b62d22241053b44f9bcd2eb6f9bfe623696e,
14,796 bytes, including one amendment appended before any bucketed
code or data clarifying the counting-pass realization and the exact
bucketOperations formula), frozen before bucketed code or fresh-seed
data. Landing disclosure: this cycle first attempted to land the
previous Q1/guided cycle on PR #69 (branch
`research/sealed-substrate-kernel`, head verified b26ef8b); one
push attempt of the previous preregistration alone
(`docs/Q1_REPAIR_GUIDED_SEARCH_PREREG.md`) did not complete and the
branch head was re-verified unchanged at b26ef8b afterwards, so
nothing from either cycle is pushed yet. Per the preregistered
rule, work proceeded locally in order; landing order remains:
previous preregistration alone, previous implementation/results/
evidence, this preregistration alone, this implementation/results/
evidence, then PR #69 comments. Commit timestamps will show push
time, not authoring time.

Runner: `experiments/substrate/run_guided_compute_repair.mjs`;
generator unchanged `experiments/substrate/q1_repair_guided_generator.mjs`
(sha256 bcd0bda49d1c7e45afd8be8dcbb7feba50ed104379ffd93736ffbb3ea346c0d7);
learner: `induceProgramGuidedBucketed` appended to
`api-server/src/os/substrate-learning.ts` (exhaustive and previous
sort-based guided functions unchanged; lab/shadow only, nothing in
the runtime calls any of them; planner/runtime behaviour unchanged).
Raw results including all timing repetitions:
`experiments/substrate/results_guided_compute_repair.json`.
Authoring-environment disclosure: identical code ran from a /tmp
mirror under `node --experimental-strip-types` (node v24.22.1)
with import rewrites only (`./substrate.js` -> `./substrate.ts` in
the persistence module and test file, `./substrate-learning.js` ->
`.ts` in the test file; learner, generator, and runner
byte-identical to the staged files). Tests:
substrate-learning.test.ts 8/8 in the mirror (7 prior + bucketed
exact-reproduction). Full repo suite/typecheck not run there; PR CI
is the regression check of record once pushed.

Parallel-work dependency note: integrity-remediation branches
(`research/substrate-sequence-integrity`,
`research/planner-shadow-verification`, Instinct return remediation)
were not touched. This cycle uses substrate
storage/persistence/learning as staged at b26ef8b plus the previous
guided search and this bucketed variant; if remediation findings
change that code, results here must be re-read against the changed
code.

## Gate figures (before arm results)

20 of 20 gate checks passed on fresh seeds (out-of-grammar
20261601–08, in-grammar 20261611–14, continual 20261621–28):
exactKeyHits 0 and overlap 0 everywhere; shuffled abstained under
exhaustive, previous guided, and bucketed on every Q1 seed and
every continual shuffled-B; shuffled force-fit accuracy 0–0.15 on
Q1 seeds and 0–0.125 on continual shuffled-B (bound 0.25,
re-registered as-is, not loosened after the previous cycle's
0.375 failure on seed 20261523); empty accuracy 0–0.05 where gated
(bound 0.25); bucketed retention predictions/status identical to
bucketed native on every seed/sequence; shuffled-B bucketed
sequence left A identical on all 8 sequences. Timing protocol held
on 48/48 compared searches (every repetition's
program/status/evaluations equal to the first).

## Compute result — PARTIALLY VERIFIED (scoped)

Mechanism as preregistered: identical search to previous guided
(complexity rank order, 6-example screen over all 45,969
candidates, expansion in (screenPartial, rank) order, same
prune/skip/abandon, exact fits counted/probed while incumbent total
is 0), with both sorts replaced by counting buckets — complexity
histogram pass, second enumeration pass writing flat typed-array
records directly at rank positions, counting bucket by
screenPartial (maxScreenPartial 210–802 across searches) for
expansion order. No sort is performed.

Exact numbers on the frozen 48 compared searches (12 Q1 native,
12 Q1 shuffled, 8 continual A, 8 continual B, 8 continual
shuffled-B), each run under all three methods:

- Exact reproduction 48/48 bucketed vs exhaustive and 48/48
  bucketed vs previous guided: program (family + params), status,
  abstain, totalAbsError, exactFitCount, distinctExactSignatures
  identical on every compared search, in-grammar, out-of-grammar,
  continual, and shuffled subsets included.
- Counted evaluations: bucketed == previous guided on 48/48,
  screen/expansion/probe split and expanded/abandoned counts
  included. Aggregate bucketed 30,276,375 vs exhaustive
  79,435,968, fraction 0.3811, savings ratio 2.6237x (acceptance
  <= 0.50). Native searches (28): 10,671,646 vs 46,338,288,
  fraction 0.2303, strictly fewer 28/28, per-search fraction
  0.1667–0.8258 (weakest cubic_cross out-of-grammar, as before:
  large incumbent error, bound prunes little, up to all 45,969
  candidates expanded). Shuffled (20): 19,604,729 vs 33,097,680,
  fraction 0.5923, per-search 0.3359–0.8421.
- Auxiliary operations: sortComparisons 0 on 48/48 (previous guided
  719,457–777,646 per search). bucketOperations 184,114–184,706
  per search (4*45,969 + maxScreenPartial + 28), below previous
  guided sort comparisons on every search by ~3.9x.
  candidateRecordsMaterialized 45,969 flat records (previous guided
  45,969 objects plus a second sorted reference array; exhaustive
  materializes no candidate list — that asymmetry stands).
  auxiliaryBytes 645,470–650,206 per search (acceptance <= 900,000).
- Wall time (preregistered protocol: 3 warmup searches/method on
  fixed non-experiment examples, 5 repetitions per method per
  search, method order rotated, per-search median, aggregate =
  sum of medians; authoring mirror only): aggregate bucketed
  954.313 ms vs exhaustive 1,829.592 ms (ratio 0.5216, acceptance
  <= 0.85) and vs previous guided 2,564.357 ms (ratio 0.3721,
  acceptance <= 0.80). Native subset: bucketed 345.200 ms vs
  exhaustive 1,071.538 ms (0.3222) and vs guided 1,215.481 ms
  (0.2840). Shuffled subset: bucketed 609.113 ms vs exhaustive
  758.054 ms (0.8035) and vs guided 1,348.876 ms (0.4516).
  Per-search bucketed medians 8.704–59.579 ms. Honest exception:
  on one shuffled search (oog-20261602-shuffled) the bucketed
  median exceeded exhaustive (wall ratio 1.5616; worst vs guided
  0.6360 on the same search) — per-search wall superiority over
  exhaustive is not claimed, only the preregistered aggregates.

All 13 preregistered acceptance checks passed. Label:
**PARTIALLY VERIFIED, scoped strictly to bucket-enumeration guided
search reproducing exhaustive union-grammar induction exactly on 48
compared searches at fewer counted evaluations, zero sort
comparisons, and lower measured wall time than both exhaustive and
sort-based guided search in the authoring environment at this
grammar size (45,969 candidates, 36 examples).** The previous
cycle's guided label remains NOT VERIFIED as scoped for its own
seeds/gate; this cycle does not retroactively change it.

## Cognitive figures (reported, no label upgrade)

False-acceptance 0/8 (out-of-grammar native abstained
`no_exact_fit` on all 8 fresh seeds, both searches identical);
false-abstention 0/4 (in-grammar exact, correct family 4/4, native
40/40 held-out each vs retrieval 0–1/40, empty 0–2/40, baseline
0–4/40; retention 40/40). Out-of-grammar force-fit descriptive:
0–35/40 (step_select seed 20261603 force-fit 35/40 — binary
abstention still discards near-fit utility, as previously noted);
retrieval 0–3/40, empty 0–1/40, baseline 0–2/40. Continual: 8/8
sequences a_before/a_after/b_after 40/40, forgetting 0, a_after
identical, identical to exhaustive predictions, retention
identical; pooled retrieval a_after 0–6/40; shuffled-B abstained,
A 40/40; empty/baseline near zero (raw JSON); single-slot ablation
forgetting 0.95–1.0. Q1 abstention and continual-retention labels
remain exactly as previously scoped (PARTIALLY VERIFIED each);
general native learning remains NOT VERIFIED. What was learned vs
stored: the induced program/status is the learned artifact; the 36
experience records per task and the program entry are what is
stored/retrieved (below). Hit-rate was not used as a learning
metric.

External-model contribution: none. `llm_assisted` arm NOT RUN — no
external-model provider is run inside WORA in this increment
(no-spending authorization; answers from the authoring assistant
would not be a WORA arm). It was not simulated and no external
answer entered any native arm.

## Infrastructure progress (separate from cognitive progress)

Per Q1 seed 36 experience records plus one program entry carrying
status/abstain (serialized store 20,781–20,832 bytes); per
continual sequence 72 experience records plus two program entries
(41,864–41,944 bytes). Bucketed programs/abstentions round-trip
through durable persistence and fresh-process reload identically
(retention IPC ~1,938–2,060 bytes Q1, ~3,852–4,002 bytes
continual). Storage/retrieval/acquisition labels unchanged from
previous cycles (PARTIALLY VERIFIED / PARTIALLY VERIFIED /
PARTIALLY VERIFIED mechanical only). Communication bytes 0
otherwise.

## Limitations and falsifiers (as they stand)

- Wall time is authoring-environment only (mirror, node v24.22.1,
  this machine/load); medians and order rotation mitigate noise,
  they do not eliminate it, and one shuffled search's bucketed
  median exceeded exhaustive (ratio 1.5616). The aggregate margins
  (0.5216 vs exhaustive, 0.3721 vs guided against thresholds 0.85
  and 0.80) are wide, but transfer to other hardware, runtimes,
  grammar sizes, or example counts is NOT VERIFIED. CI wall time
  was not an acceptance input and has not run: pushes for the
  previous and this cycle are still blocked (see disclosure).
- The 6-example screen floor (275,814 evaluations) is unchanged;
  evaluation savings still collapse toward ~0.83 fraction when
  incumbent error is large (cubic/shuffled), and bucketed search
  still materializes 45,969 flat records / ~0.65 MB auxiliary
  arrays where exhaustive materializes none. This cycle repaired
  ordering overhead (sorts), not the screen bound or the O(N)
  materialization. Enumeration runs twice (histogram + fill),
  counted in wall.
- Grammar, families, screen size, complexity definition, and
  abstention rule remain designer-supplied; noise-free integer
  data; acquisition examples given, not actively chosen; task cue
  and storage keys supplied in the continual subset. Parameter
  diversity: leading coefficient a=1 on both cubic_cross seeds
  again (same RNG first-draw correlation, disclosed, seeds not
  re-drawn).
- Falsifiers checked: exact-reproduction mismatch (none, 48/48
  both comparisons), bucketed evaluations differing from previous
  guided (none, 48/48), aggregate fraction above 0.50 (no,
  0.3811), native not strictly fewer (no, 28/28), sortComparisons
  nonzero (no, 0), bucketOperations >= previous sortComparisons
  (no, ~184k vs 719k–778k), auxiliaryBytes above 900,000 (no,
  <= 650,206), wall ratios above thresholds (no, aggregates
  0.5216/0.3721; one per-search exception disclosed above), gate
  failure (none, 20/20; shuffled force-fit max 0.15 vs 0.25 bound
  re-registered unchanged), retention divergence (none),
  false acceptance/abstention (0/8, 0/4).
- Instinct independent review of updated PR #69 and this
  design/evidence is still required; no Instinct verdict exists or
  is claimed, and PR #69 is not merged.

## Smallest next change for a scientifically meaningful next test

(1) Land the previous cycle and this cycle on PR #69 in the frozen
order once write approval is available, add gate-first PR comments,
check CI, update the Instinct package — two cycles of evidence are
now stacked unpushed, and no further experiment should stack on
them until they land or the blocker is escalated. (2) Scientifically,
the binding unknowns are no longer search ordering: candidates are
(a) graded/near-fit reporting under misspecification (force-fit
35/40 on step_select seed 20261603 shows binary abstention discards
real utility; pre-register a calibrated graded report with
false-acceptance control), and (b) noisy-data abstention (exact-fit
rule collapses under any noise; pre-register tolerance with
in-grammar false-abstention control). Either must keep the six
controls, fresh seeds, and the shuffled gate as-is.
