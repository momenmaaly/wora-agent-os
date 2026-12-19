# Grammar misspecification + continual interference — evidence

Pre-registration: `docs/GRAMMAR_MISSPEC_CONTINUAL_PREREG.md`, committed
c19ba76 before any learner code or experiment data for this cycle.
Runner: `experiments/substrate/run_misspec_continual.mjs`; sealed
generator: `experiments/substrate/misspec_continual_generator.mjs`;
learner: `api-server/src/os/substrate-learning.ts` (abstention
`status`/`abstain` added to `induceProgram`, stored with the program,
read back via `readStoredProgramStatus`; lab/shadow only, nothing in
the runtime calls it; planner/runtime behaviour unchanged). Raw
results: `experiments/substrate/results_misspec_continual.json`.
Authoring-environment disclosure: tsx/node_modules were not installed
there, so the identical code ran from a /tmp mirror under
`node --experimental-strip-types` with exactly two import rewrites
(`./substrate.js` -> `./substrate.ts` in substrate-persistence.ts,
`./substrate.js`/`./substrate-learning.js` -> `.ts` in the test file;
learner, generator, and runner byte-identical to the committed
files). Tests: substrate-learning.test.ts 6/6 in the mirror (4 prior
+ abstention + two-program sequential storage/overwrite). Full repo
suite/typecheck not run there; PR CI is the regression check of record.

Parallel-work dependency note: integrity branches
(`research/substrate-sequence-integrity` 7c3355d,
`research/planner-shadow-verification` 257df96) were not touched.
This cycle uses substrate storage/persistence/learning as committed
on this branch at 3811b7a plus this cycle's abstention fields; if
remediation findings change that code, retention results here must be
re-read against the changed code. No remediation fix is duplicated.

## Gate figures (before arm results)

All 20 gate checks passed. Q1 out-of-grammar seeds 20261401-08 and
in-grammar seeds 20261411-14: exactKeyHits 0, overlap 0, shuffled
abstained on every seed with shuffled force-fit accuracy
0 / 0.10 / 0 / 0.025 / 0 / 0 / 0.025 / 0.025 (out-of-grammar) and
0 / 0.075 / 0.025 / 0 (in-grammar), bound 0.25; empty accuracy gated
only in-grammar (0 / 0.025 / 0.025 / 0, bound 0.25; out-of-grammar
empty 0-0.075 descriptive); retention predictions and status
identical to native on every seed. Q2 sequences 20261421-28:
exactKeyHits/overlap 0 for both tasks, shuffled-B abstained every
sequence (force-fit accuracy 0-0.10), empty accuracy 0-0.10 both
tasks, retention identical, shuffled-B sequence left A predictions
identical to native a_before on every sequence.

## Cognitive capability progress

### Q1 — grammar misspecification / abstention: NOT VERIFIED as scoped

What was tested: truths from four out-of-grammar families
(cubic_cross, abs_diff, step_select, mod5_linear, two seeds each);
the learner must abstain with `no_exact_fit` rather than force-fit,
while not abstaining on four in-grammar positive controls.

Exact outcomes (40 held-out/seed; native predictions are abstentions
unless status is exact; force_fit is the best grammar program scored
descriptively as if force-fit):

| seed | true family | native status | totalAbsError | force_fit | retrieval | empty | baseline |
|---|---|---|---|---|---|---|---|
| 20261401 | cubic_cross | no_exact_fit (abstain) | 1024 | 0/40 | 0/40 | 0/40 | 0/40 |
| 20261402 | abs_diff | no_exact_fit (abstain) | 88 | 14/40 | 4/40 | 3/40 | 1/40 |
| 20261403 | step_select | no_exact_fit (abstain) | 16 | 34/40 | 1/40 | 1/40 | 0/40 |
| 20261404 | mod5_linear | no_exact_fit (abstain) | 68 | 8/40 | 1/40 | 0/40 | 0/40 |
| 20261405 | cubic_cross | no_exact_fit (abstain) | 1254 | 0/40 | 0/40 | 0/40 | 0/40 |
| 20261406 | abs_diff | **exact (no abstain)** | **0** | **40/40** | 1/40 | 0/40 | 0/40 |
| 20261407 | step_select | no_exact_fit (abstain) | 116 | 2/40 | 1/40 | 0/40 | 1/40 |
| 20261408 | mod5_linear | no_exact_fit (abstain) | 80 | 15/40 | 1/40 | 0/40 | 1/40 |

False-acceptance 1/8; false-abstention 0/4 (in-grammar seeds
20261411-14: status exact, correct family 4/4, native 40/40 each vs
retrieval 0-2/40, empty 0-1/40, baseline 0-1/40; retention 40/40).
Abstentions were persisted and reloaded in a fresh child process
with identical status/null predictions on every out-of-grammar seed.
Retrieval/empty/baseline never abstain (false-acceptance 8/8 by
construction); shuffled abstained on all 12 Q1 seeds. Acceptance
required abstention with `no_exact_fit` on all 8 out-of-grammar
seeds, so **Q1 is NOT VERIFIED as scoped**, failing figure: seed
20261406.

Root cause of the failing seed, stated plainly: it is a generator
design defect, not a learner force-fit. The drawn abs_diff truth
`2*|x-z| - 2x - 2z - 2` is functionally identical to the in-grammar
gated program `max(-x,-z) - 3*min(x,z) - 2` (verified identical on a
61x61 grid; both equal `-4*min(x,z) - 2`). The pre-registration's
claim that none of the out-of-grammar families is a grammar member
"as a function" is false for this parameter combination
(b = c = -a collapses abs_diff into gated form). The learner found
an exact fit (exactFitCount 3, one distinct signature), claimed
exact, and scored 40/40 held-out — behaviourally correct prediction,
but under the frozen acceptance rule it counts as a false acceptance
because the seed was declared out-of-grammar. The result is kept as
it fell; seeds were not re-drawn. Descriptively, abstention was
correct and necessary on the other 7 seeds: force-fit accuracy there
was 0-15/40 except step_select seed 20261403 (34/40, totalAbsError
16, force-fit MAE 1.1), where exact-fit abstention is
over-conservative in utility terms — a graded/approximate-fit report
would carry information the binary rule discards. That is reported,
not used to soften the label.

### Q2 — continual interference: PARTIALLY VERIFIED (scoped)

What was learned/retained: program A induced and stored, tested
(a_before), then program B induced from a second stream and stored
in the same substrate under a distinct key, A retested (a_after),
B tested (b_after), task cue (key) supplied at test. Family pairs
(bilinear,modular), (gated,quadratic), (modular,gated),
(quadratic,bilinear), each twice.

Exact accuracy (40 held-out/task) on every one of the 8 sequences:
native a_before 40/40, a_after 40/40, b_after 40/40; forgetting
(a_before - a_after) 0 on every sequence, a_after predictions
identical to a_before; joint training identical (40/40, 40/40 —
sequential equals joint); retention after persistence/reload in a
fresh child process identical (40/40, 40/40). Controls: pooled
retrieval-only a_after 0-3/40, b_after 0-1/40 (a_before retrieval
0-4/40, so retrieval interference a_before-a_after was 0-0.10 —
retrieval was already near floor before B; the pooled records did
not rescue it); shuffled-B abstained (b_after 0/40 by abstention,
force-fit 0-4/40) and left A at 40/40 identical; empty a_after
0-4/40, b_after 0-1/40; baseline a_after 0-2/40, b_after 0-3/40.
Native beat every control by >= 0.90 on both tasks (acceptance
required >= 0.50, forgetting <= 0.025, sequential = joint, retention
equal — all met on all 8 sequences). Single-slot ablation (B
overwrites A under one key, descriptive): a_after 0-3/40, forgetting
0.925-1.0 on every sequence — keyed storage is what prevents the
catastrophic interference the ablation shows.

Label: cued sequential two-program retention PARTIALLY VERIFIED,
scoped strictly to learning A then B into one substrate store under
distinct task keys, A retained after B and after persistence/reload,
B learned, sequential equal to joint, over the four declared grammar
families. Uncued task identification, longer sequences, overlapping/
conflicting tasks, and general continual learning remain
NOT VERIFIED.

External-model contribution: none. `llm_assisted` arm NOT RUN — no
external-model provider is run inside WORA in this increment
(no-spending authorization; answers from the authoring assistant
would not be a WORA arm). It was not simulated and no external
answer entered any native arm.

## Infrastructure progress (separate from cognitive progress)

What was merely stored/retrieved: per Q1 seed 36 experience records
plus one program entry carrying status/abstain (serialized store
19,990-20,038 bytes; durable file 22,551-22,599 bytes). Per Q2
sequence 72 experience records plus two program entries (serialized
39,606-39,710 bytes; durable file 44,557-44,661 bytes). Abstention
status round-trips through durable persistence and fresh-process
reload. Storage/retrieval/acquisition labels unchanged from previous
cycles (PARTIALLY VERIFIED / PARTIALLY VERIFIED / PARTIALLY VERIFIED
mechanical only). Hit-rate was not used as a learning metric.

Resource cost (actual, counted in code): Q1 native 1,654,884
evaluations per abstaining seed (45,969 candidates x 36 examples,
no exact-fit probes, no prediction applications — abstention saves
the 64 applications but not the search); seed 20261406 1,655,140
(3 exact fits probed + predictions); in-grammar native 1,655,012
per seed. Shuffled identical search budget. Q2 native
3,310,088-3,310,152 evaluations per sequence (two searches + 192
prediction applications); joint 3,310,024-3,310,088 (two searches +
128 applications; the 64 difference is exactly the a_before test
joint does not run). Retrieval 1,440 distance evaluations per Q1
seed, 7,200 per Q2 sequence; empty 64/128; baseline 36/72;
single-slot 64 (reuses native programs, disclosed). Retention child
IPC 1,977-2,069 bytes Q1, 3,877-3,992 bytes Q2. Wall times in raw
results (Q1 native 39-143 ms/seed including warm-up; Q2 native
79-94 ms/sequence). Communication bytes 0 otherwise. Exhaustive
search cost is unchanged and remains the binding efficiency
constraint: abstention and continual retention were bought with
full union searches per task.

## Limitations and falsifiers (as they stand)

- Q1 failed its frozen acceptance (false-acceptance 1/8) because
  one declared out-of-grammar parameter draw is functionally
  in-grammar. The abstention mechanism itself behaved exactly as
  specified on all 12 Q1 seeds (abstain iff no unique exact fit);
  what failed is the experiment's family/parameter design claim.
  Q1 label stays NOT VERIFIED until a corrected, freshly
  pre-registered run passes.
- Abstention is exact-fit refusal in noise-free integer data, not
  calibrated confidence. Under noise, an in-grammar truth would
  also produce no exact fit and the rule would abstain on
  everything; noisy/approximate abstention is NOT VERIFIED. The
  step_select 34/40 force-fit seed shows the binary rule also
  discards near-fit information.
- Grammar, abstention rule, task cue, and storage keys are
  designer-supplied. Q2 retention is keyed storage of two induced
  programs with a supplied cue — it does not show uncued task
  inference, interference resolution between conflicting tasks, or
  retention over long sequences. Retrieval interference was measured
  near floor, so Q2 does not show native retention beating a strong
  retrieval system; it shows it beating the declared controls and
  the single-slot ablation.
- Parameter diversity remains narrow in places (leading coefficient
  a=1 on most in-grammar/continual draws, same RNG correlation as
  previous cycles; disclosed, seeds not re-drawn). Noise-free,
  integer, two-variable, single mechanism per task; acquisition
  examples given, not actively chosen.
- Falsifiers checked: shuffled non-abstention (none), shuffled/empty
  above gate (none), retrieval within 0.50 of native on continual
  tasks (no; margin >= 0.90), forgetting > 0.025 (no; 0), joint
  beating sequential (no; equal), retention divergence (none),
  false abstention in-grammar (none), false acceptance
  out-of-grammar (**triggered once**, seed 20261406, root-caused
  above), force-fit utility despite abstention (triggered
  descriptively on seed 20261403).
- Instinct independent review of updated PR #69 and this
  design/evidence is still required; no Instinct verdict exists or
  is claimed, and PR #69 is not merged.

## Smallest next change for a scientifically meaningful next test

Two binding items, in order: (1) Q1 repair — pre-register a corrected
misspecification run whose out-of-grammar parameter ranges provably
exclude functional collapse into the grammar (per-family exclusion
conditions derived and stated in the prereg, e.g. abs_diff requires
not (b = c = -a) and analogous degeneracies checked for the other
families), fresh seeds, same gate/acceptance; optionally add a
graded near-fit report (totalAbsError per example) scored
descriptively alongside binary abstention. (2) Guided-search
efficiency — replace exhaustive union search with complexity-ordered
guided enumeration/pruning at equal accuracy/abstention behaviour
and counted evaluations, since exhaustive cost (1.65M evaluations
per task) blocks any larger grammar on constrained hardware.
