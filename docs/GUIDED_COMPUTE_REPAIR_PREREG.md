# Guided-search compute repair — pre-registration

Frozen before any bucketed-search code or experiment data for this
cycle. The previous cycle's implementation and results
(`docs/Q1_REPAIR_GUIDED_SEARCH_PREREG.md` sha256
7ff57345f443cc611bdf30aba409a432157e36f6baf08482da0e72f0d7897f2d,
evidence `docs/Q1_REPAIR_GUIDED_SEARCH_EVIDENCE.md`) already exist in
local staging and are the object of repair; no bucketed code, no
fresh-seed data, and no timing measurement for this cycle exist at
freezing. Landing order on PR #69 branch
`research/sealed-substrate-kernel`, when GitHub write approval is
available: (1) previous cycle preregistration alone, (2) previous
cycle implementation/results/evidence, (3) this preregistration
alone, (4) this cycle's implementation/results/evidence, then PR
comments with gate-first numbers. If a write times out, one attempt
per push, the blocker is recorded, work proceeds locally in the same
order, and landing remains the first step of the next continuation.
Commit timestamps will show push time, not authoring time; hashes
recorded in evidence are the frozen texts.

Governing boundaries unchanged: storage, retrieval, acquisition, and
native learning are four distinct capabilities evaluated separately;
infrastructure and cognitive progress reported separately; native
learning distinguished from memorization/retrieval/external-model
inference; shadow/lab only, nothing in the runtime calls the new
search; no merge of PR #69, no production/config change, no
spending, no external publication. Integrity-remediation branches
are untouched; dependencies noted only.

## Why this cycle

Previous guided search reproduced exhaustive induction exactly
(48/48) at aggregate counted evaluations 29,924,783 vs 79,435,904
(fraction 0.3767), native strictly fewer 28/28 — but wall time
regressed in aggregate (native exhaustive 1,404 ms vs guided
1,587 ms; shuffled 849 ms vs 1,447 ms, single-run authoring-mirror
timings) because it materialized 45,969 candidate records and ran
two sorts over them (705,985–778,846 sort comparisons per search).
Its label was NOT VERIFIED as scoped, blocked by a continual-subset
gate failure (seed 20261523 shuffled-B force-fit 0.375 > 0.25).
Counted-evaluation savings that do not survive as compute savings
are not an efficiency result. This cycle tests whether the same
search, with sorts replaced by bucket enumeration, converts the
evaluation savings into wall-time and auxiliary-operation savings,
on fresh seeds with the shuffled gate re-registered as-is (bound
0.25, not loosened).

## Hypothesis and mechanism (fixed in advance)

`induceProgramGuidedBucketed(examples)` in
`api-server/src/os/substrate-learning.ts`, alongside the unchanged
exhaustive `induceProgram` and previous `induceProgramGuided`
(kept byte-identical for comparison; this cycle only appends).
The search logic is identical to previous guided: complexity rank
order (complexity, family order bilinear < modular < gated <
quadratic, lexicographic params), 6-example screen over all 45,969
candidates, expansion in (screenPartial, rank) order with the same
prune/skip/abandon rules, exact fits counted and probed (64 probe
evaluations each) while the incumbent total is 0, same selection
and abstention status. Only the ordering machinery changes:

1. Candidates are enumerated once in family/lexicographic order into
   flat typed arrays (family code, 5 int8 params per candidate; no
   per-candidate objects). Complexity is computed during enumeration
   and each candidate index is inserted into a complexity bucket
   (complexity range 40–66 for this grammar). Flattening buckets in
   ascending complexity yields rank order, because within a bucket
   insertion order is already (family, lexicographic). No sort.
2. Screen partials are stored in an Int32Array indexed by rank
   position. Expansion order is a counting bucket by screenPartial:
   histogram over rank positions, prefix scan over
   0..maxScreenPartial, stable fill iterating rank ascending, so
   within equal partials rank ascends — exactly the previous
   (screenPartial, rank) order. No sort. If maxScreenPartial were
   above 1,000,000 the implementation must still be exact; the
   counting array is sized maxScreenPartial+1 and its bytes are
   reported (experiment partials are expected far below this; the
   figure is reported per search either way).
3. Screen and expansion evaluate candidates from the flat arrays
   with the same arithmetic as `predictProgram`. Each
   candidate–example pair is evaluated at most once, exactly as
   previous guided.

By construction the bucketed search must therefore return the
identical program, status, abstain, totalAbsError, exactFitCount,
distinctExactSignatures, and identical counted evaluations
(screen/expansion/probe split included) as previous guided on every
search, and hence reproduce exhaustive exactly wherever previous
guided did. Any mismatch is an implementation defect and fails
acceptance; it is not to be explained away.

Auxiliary-operation accounting (counted in code, reported per
search): `sortComparisons` (must be 0), `bucketOperations` =
complexity-bucket insertions (45,969) + bucket flatten writes
(45,969) + histogram increments (45,969) + prefix-scan steps
(maxScreenPartial+1) + expansion-order fills (45,969), i.e.
4*45,969 + maxScreenPartial + 1; `candidateRecordsMaterialized`
(45,969 flat records; previous guided materialized 45,969 objects
plus a second sorted array of references); `auxiliaryBytes` = sum
of typed-array byte lengths allocated per search (family, params,
rank order, screen partials, expansion order, histogram, bucket
index arrays), reported exactly. Exhaustive search materializes no
candidate list and performs no auxiliary ordering operations; that
asymmetry is reported, not hidden.

## Data, seeds, arms (fresh seeds, generator unchanged)

Generator: `experiments/substrate/q1_repair_guided_generator.mjs`
unchanged (sha256
bcd0bda49d1c7e45afd8be8dcbb7feba50ed104379ffd93736ffbb3ea346c0d7),
including non-collapse exclusions (abs_diff b != c, step_select
a != b). Fresh seeds, none used in any previous cycle:
out-of-grammar 20261601–20261608, in-grammar 20261611–20261614,
continual sequences 20261621–20261628. Same task shapes: 36
acquisition examples, 40 held-out (16 extrapolation + 12
composition + 12 aggregation). The learner receives examples only;
truths exist only in the generator and runner scoring.

Compared searches (frozen subset, 48): 12 Q1 native (8 OOG + 4
in-grammar), 12 Q1 shuffled, 8 continual A native, 8 continual B
native, 8 continual shuffled-B. Each compared search runs all three
methods — exhaustive, previous guided, bucketed — on identical
examples.

Six controls, as before, on Q1 and continual subsets: native
(bucketed is the native arm of record; exhaustive/previous-guided
are search comparisons), retrieval-only (nearest neighbour, never
abstains), shuffled evidence (permuted y, same search), empty
substrate (fixed prior program), `llm_assisted` NOT RUN (no
external-model provider is run inside WORA in this increment:
no-spending authorization; answers from the authoring assistant
would not be a WORA arm; never simulated), matched non-learning
baseline (rounded mean). Continual subset additionally: pooled
retrieval, single-slot ablation (descriptive). Retention: bucketed
programs/status stored in the substrate, durable save, fresh child
process reload, predictions/status compared identical. Force-fit
scoring of abstained programs is descriptive only.

## Gate (reported before arm results; bound unchanged)

Per Q1 seed: exactKeyHits 0 and overlap 0; shuffled abstains under
exhaustive, previous guided, and bucketed; shuffled force-fit
accuracy <= 0.25; empty accuracy <= 0.25 gated in-grammar only
(descriptive out-of-grammar); bucketed retention predictions/status
identical to bucketed native. Per continual sequence: exactKeyHits/
overlap 0 both tasks; shuffled-B abstains under all three searches;
shuffled-B force-fit accuracy <= 0.25; empty accuracy <= 0.25 both
tasks; bucketed retention identical; shuffled-B bucketed sequence
leaves A identical. Any gate failure blocks the compute-repair label
under the acceptance rule below, however the timing comes out, and
is reported as the failing figure. Seeds and bounds are not changed
after the fact.

## Wall-time protocol (fixed in advance)

Authoring-environment timing only; CI wall time is not an
acceptance input. Warmup: 3 searches per method on a fixed
deterministic non-experiment example set (36 examples, x,z in
-6..6 grid subset, y = x + z), results discarded, disclosed.
Then, per compared search, 5 timed repetitions per method with
`performance.now()`, method order rotated by repetition index
(exhaustive/guided/bucketed, guided/bucketed/exhaustive,
bucketed/exhaustive/guided, repeating), so no method systematically
runs first or last. Every repetition's program/status/evaluations
must equal the first repetition's for that method, else the search
is recorded as a timing-protocol failure. Per-search wall figure =
median of 5. Aggregate wall = sum of per-search medians, reported
overall and split native (28) vs shuffled (20). Raw repetition
times are preserved in the results JSON. Machine/load noise is a
known limitation: medians and rotation mitigate, they do not
eliminate; a near-threshold result is reported with its exact
ratios, not rounded into a pass.

## Acceptance (all required for the scoped label)

1. All gates pass (20/20: 12 Q1 + 8 continual).
2. Exact reproduction: bucketed == exhaustive and bucketed ==
   previous guided on program, status, abstain, totalAbsError,
   exactFitCount, distinctExactSignatures on 48/48 compared
   searches (in-grammar, out-of-grammar, continual, shuffled
   subsets all included).
3. Counted evaluations: bucketed == previous guided per search
   48/48 (screen/expansion/probe split included); aggregate
   bucketed <= 0.50 * aggregate exhaustive; bucketed strictly fewer
   than exhaustive on native searches 28/28.
4. Auxiliary operations: sortComparisons 0 on 48/48;
   bucketOperations < previous-guided sortComparisons on every
   compared search; auxiliaryBytes reported per search and
   <= 900,000 bytes on every compared search.
5. Wall time: aggregate bucketed <= 0.85 * aggregate exhaustive
   AND aggregate bucketed <= 0.80 * aggregate previous guided;
   native-subset aggregate bucketed < native exhaustive and <
   native previous guided. Shuffled-subset wall reported with
   exact ratios (no separate threshold).
6. Cognitive figures reported, no label upgrade: false-acceptance
   (OOG native not abstaining) and false-abstention (in-grammar
   native abstaining) counts, held-out accuracies vs controls,
   continual forgetting, retention identity. Q1 abstention and
   continual labels remain exactly as previously scoped; this cycle
   can at most add a scoped compute label, it cannot upgrade any
   native-learning claim. General native learning remains
   NOT VERIFIED regardless of outcome.

If all pass: label PARTIALLY VERIFIED, scoped strictly to
bucket-enumeration guided search reproducing exhaustive
union-grammar induction exactly on 48 compared searches at fewer
counted evaluations, zero sort comparisons, and lower measured
wall time than both exhaustive and sort-based guided search in the
authoring environment at this grammar size (45,969 candidates,
36 examples). If any item fails: NOT VERIFIED as scoped, failing
figures named, negative preserved.

## Limitations and falsifiers (declared in advance)

- Wall time is environment- and load-dependent and measured in the
  authoring mirror (import rewrites disclosed in evidence; learner
  code byte-identical). A wall pass does not transfer automatically
  to other hardware, runtimes, grammar sizes, or example counts;
  at larger grammars the O(N) bucket arrays and screen floor
  dominate differently.
- The screen floor (275,814 evaluations) is unchanged: evaluation
  savings still collapse toward ~1.1x when incumbent error is large
  (cubic/shuffled), and bucketed search still materializes O(N)
  flat records where exhaustive materializes none. This cycle
  repairs ordering overhead, not the screen bound.
- Grammar, families, screen size 6, complexity definition, and
  abstention rule remain designer-supplied; noise-free integer
  data; acquisition examples given, not actively chosen; task cue
  and storage keys supplied in the continual subset.
- Falsifiers: any exact-reproduction mismatch; bucketed evaluations
  differing from previous guided on any search; aggregate fraction
  above 0.50; native not strictly fewer; sortComparisons nonzero;
  bucketOperations >= previous sortComparisons anywhere; wall
  ratios above thresholds; gate failure (in particular shuffled
  force-fit > 0.25, the previous cycle's blocker, re-registered
  unchanged); retention divergence; false acceptance/abstention
  nonzero (reported; blocks any cognitive reading, and gate rules
  above still govern the compute label).

## Files

Implementation appends to `api-server/src/os/substrate-learning.ts`
(previous functions byte-identical) and
`api-server/src/os/substrate-learning.test.ts` (bucketed ==
exhaustive == previous guided on fixed examples including an
abstention case; sortComparisons 0). Runner
`experiments/substrate/run_guided_compute_repair.mjs`; raw results
`experiments/substrate/results_guided_compute_repair.json`;
evidence `docs/GUIDED_COMPUTE_REPAIR_EVIDENCE.md`. Instinct package
updated with this cycle as a new item; independent review still
required, no verdict claimed. Next step chosen after results, from
the evidence, under the continuous-cycle protocol.

## Amendment 2026-12-19 (appended before any bucketed code or data)

Implementation-form clarification, no acceptance change: complexity
buckets are realized as a counting pass over the enumeration
(histogram), a prefix scan over the complexity range (40–66, 27
steps), then a second enumeration pass writing each candidate's flat
record directly at its rank position, so candidate storage is
rank-ordered and no separate rank-order array exists. Enumeration
therefore runs twice; both passes are inside the timed wall and
`candidateRecordsMaterialized` remains 45,969.
`bucketOperations` counts actual operations: complexity histogram
increments (45,969) + complexity prefix steps (27) + rank-position
fill writes (45,969) + screen histogram increments (45,969) +
screen prefix steps (maxScreenPartial+1) + expansion-order fills
(45,969) = 4*45,969 + maxScreenPartial + 28. `auxiliaryBytes` is
the sum of byte lengths of all typed arrays allocated per search
(family, params, complexity histogram, screen partials, expansion
order, screen histogram). Acceptance thresholds unchanged.
