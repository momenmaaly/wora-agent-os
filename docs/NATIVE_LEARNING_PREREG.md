# Native-learning transfer test — pre-registration

Date: 2026-12-19. Branch: `research/sealed-substrate-kernel` (PR #69,
head 0963ab7 at writing). This file is committed BEFORE any learner
code is written and before any acquisition/held-out data for this
experiment is generated. Amendments, if any, are appended dated notes;
the text below is not rewritten.

Governing requirement (momen, 2026-12-19 01:43 and 02:41 EET):
storage, retrieval, acquisition, and native learning are four distinct
capabilities, evaluated separately. Infrastructure progress and
cognitive capability progress are reported separately. Hit-rate
measures retrieval, not learning. Genuine native concept/relationship
acquisition must be distinguished from memorization, storage,
retrieval, and external-model inference. No merge, no production or
planner/runtime default behaviour change (shadow/lab only).

## Question and hypothesis

Can WORA acquire a previously unavailable relationship from experience
alone, form a reusable internal representation of it, apply it to
genuinely unfamiliar held-out problems that exact/tag retrieval cannot
answer, beat retrieval-only and other controls measurably, and retain
and reuse it after persistence/reload in a fresh process with no
external model providing answers?

Hypothesis: a native induction operator over experience records,
searching a declared hypothesis class, will recover the hidden
relationship exactly and transfer to out-of-range and composed
held-out cases, while retrieval-only, shuffled-evidence, empty-
substrate, and matched non-learning controls will not.

## Mechanism under test (declared, closed-world disclosure)

- Hidden relationship family (generator-side): `y = a*x*z + b*x + c*z + d`
  with integer coefficients chosen per seed by the sealed generator:
  `a` in {-2,-1,1,2} (interaction term always present, so no purely
  additive/linear rule can fit), `b,c` in {-3..3}, `d` in {-5..5}.
  The specific coefficients are unavailable to the learner before
  experience; they appear in no learner/solver code.
- Learner (native arm): exhaustive search over the declared class
  `a,b,c in -3..3`, `d in -5..5` (7*7*7*11 = 3,773 candidate schemas),
  scoring each candidate on ALL acquisition examples (every candidate
  evaluation counted). Selection rule, frozen: minimum total absolute
  error; ties broken by smallest |a|+|b|+|c|+|d|, then lexicographic
  (a,b,c,d). The induced schema (coefficients + fit statistics +
  provenance) is stored as a substrate `schema` entry. Prediction
  applies the stored schema; composition applies it twice.
- Disclosure: the hypothesis CLASS and search bounds are supplied by
  the designer. A pass therefore shows relationship acquisition within
  a supplied class, not open-ended concept invention. This caps the
  label at PARTIALLY VERIFIED (scoped) regardless of score.

## Data separation (sealed)

- Generator: `experiments/substrate/native_learning_generator.mjs`,
  separate from learner/solver code, imported only by the runner.
  Learner code contains no seeds, coefficients, or expected answers.
- Seeds (fresh, frozen here): 20261221, 20261222, 20261223.
- Per seed: 24 acquisition examples, x,z integers in [-5,5], distinct
  (x,z) pairs, with outcomes y. No held-out input, answer, or
  coefficient is present in acquisition data.
- Per seed held-out: 40 cases the acquisition surface never shows:
  (i) 24 extrapolation cases with x,z in [-20,-6] U [6,20] (both
  coordinates outside the acquisition range), distinct pairs, none in
  acquisition; (ii) 16 composition cases `f(f(x,z),w)` with x,z,w in
  [-8,8], a surface form (nested application) absent from acquisition.
  Exact-key retrieval over acquisition pairs therefore cannot answer
  any held-out case (verified as a gate figure: exactKeyHits = 0).

## Arms and controls (all on identical held-out cases)

1. `native` — induction above from true acquisition experience.
2. `retrieval_only` — strongest retrieval baseline over the same stored
   acquisition records: exact-key lookup, else 1-nearest-neighbour
   (Euclidean on (x,z), ties by acquisition order) stored answer.
   For composition cases it retrieves on the outer pair only.
   No induction, no schema.
3. `shuffled` — identical learner, identical search budget, but
   acquisition outcomes permuted by the generator's seeded shuffle
   (same inputs, same outcome multiset, relationship destroyed).
   No fallback to unshuffled data anywhere.
4. `empty` — no experience, no substrate entries; predicts with the
   frozen prior schema a=0,b=1,c=1,d=0 (additive identity guess).
5. `non_learning_baseline` — matched non-learning baseline: predicts
   the rounded mean of acquisition outcomes for every case.
6. `llm_assisted` — NOT RUN unless an external model can be run inside
   WORA under the no-spending authorization with separate attribution.
   If not run, the exact reason is recorded; it is never simulated,
   and no external answer enters any native arm.
7. `retention` — native schema persisted via substrate durable
   persistence, reloaded in a FRESH child process that receives only
   the substrate file and held-out inputs (no acquisition data, no
   generator, no external model), retested on the same held-out cases.

## Metrics and resource accounting

Per arm per seed: exact-match accuracy on held-out (overall, and split
extrapolation/composition), mean absolute error, candidate evaluations
(actual, counted in code: candidates x acquisition examples scored,
plus prediction applications), bytes stored (serialized substrate /
records), bytes scanned at prediction, wall time (ms). Communication
bytes: 0 (single process; retention child IPC bytes counted and
reported). Equal-budget note: native and shuffled run the identical
search; retrieval/empty/baseline spend less by construction and their
actual spend is reported, not padded.

## Gate (printed before arm results; failure blocks any claim)

Per seed, all must hold: exactKeyHits = 0; acquisition/held-out pair
overlap = 0; shuffled exact accuracy <= 0.10; empty exact accuracy
<= 0.10; retention predictions identical to native predictions.
Gate figures print before arm accuracies. On gate failure the raw
results are still preserved and reported descriptively, with no
learning claim (PR #68 precedent).

## Acceptance criteria (frozen)

Native learning is labelled PARTIALLY VERIFIED (scoped to: induction
of an integer bilinear relationship within a designer-supplied class,
from 24 examples, transferring to out-of-range and composed cases)
only if, on EVERY seed: gate passes; native exact accuracy >= 0.95;
native beats retrieval_only by >= 0.50 exact accuracy; retention exact
accuracy equals native exact accuracy. Anything less: native learning
stays NOT VERIFIED, with the failing figure named. VERIFIED (unscoped)
is not available from this experiment by design.

## Falsifiers / retrieval-or-memorization in disguise

- Shuffled or empty accuracy above gate bound => the task is solvable
  without the relationship; no claim.
- Retrieval-only within 0.50 of native => behaviour change is
  explained by retrieval/memorization; no learning claim.
- Native exact on extrapolation but failing composition (or vice
  versa) => representation is not reusable as claimed; report split.
- Retention differing from native => the representation was not
  durably stored/reused; storage claim fails separately.
- Multiple distinct schemas fitting acquisition exactly with different
  held-out predictions => identifiability failure; count of exact-fit
  schemas is reported per seed and any such seed cannot support the
  label even if the tie-broken pick happens to score well.
- Success only because the class/bounds were supplied => scoped label
  and limitations must say so; general native learning, concept
  formation in open domains, and cross-domain transfer remain
  NOT VERIFIED.

## Preservation

Raw results for every run, including failures and the NOT RUN arm with
its reason, are committed as
`experiments/substrate/results_native_learning.json`. Evidence doc
`docs/NATIVE_LEARNING_EVIDENCE.md` reports infrastructure and
cognitive sections separately, gate figures first, exact numbers per
arm, resource cost, limitations, and labels
VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED. Instinct
independently reviews updated PR #69 and this design/evidence; its
verdict is not fabricated and merge stays blocked pending it.
