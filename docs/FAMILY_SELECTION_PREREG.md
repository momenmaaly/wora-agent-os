# Family-selection / program-grammar induction — pre-registration

Date: 2026-12-19. Branch: `research/sealed-substrate-kernel` (PR #69,
head 0562f69 at writing). This file is committed BEFORE any learner
code for this experiment is written and before any acquisition/held-out
data for this experiment is generated. Amendments, if any, are appended
dated notes; the text below is not rewritten.

Governing requirement (momen, 2026-12-19 01:43, 02:33, 02:41 EET):
storage, retrieval, acquisition, and native learning are four distinct
capabilities, evaluated separately. Infrastructure progress and
cognitive capability progress are reported separately. Hit-rate
measures retrieval, not learning. Genuine native concept/relationship
acquisition must be distinguished from memorization, storage,
retrieval, and external-model inference. No merge of PR #69, no
production/config/spending change, no planner/runtime default
behaviour change (shadow/lab only).

Previous cycle: native bilinear induction within a designer-supplied
class (prereg 6b84ca7, impl 0562f69, gate passed seeds 20261221-23,
native 40/40 held-out/seed, PARTIALLY VERIFIED scoped to that class,
all seeds drew a=1 disclosed). Its binding limitation was that the
form was supplied. This cycle removes the supplied form per seed: the
true relationship family varies per seed and is not given to the
learner, which must select/induce the form itself from experience.

Note on parallel work: an integrity-remediation effort is running on
an isolated branch (sequence integrity, planner shadow, evidence
location). This cycle does not touch its branch or files. If its
findings affect substrate code used here, the dependency is noted in
the evidence doc; the fix is not duplicated here.

## Question and hypothesis

Can WORA, given only experience examples from an unknown relationship
whose FORM (family) is not supplied and varies per seed, select the
correct form and parameters from a declared program grammar, store the
induced program as a reusable substrate representation, apply it to
genuinely unfamiliar held-out cases (range extrapolation, nested
composition, and pairwise aggregation — surface forms absent from
acquisition, with no hand-built adapter), beat retrieval-only,
shuffled, empty, and matched non-learning controls measurably, and
retain/reuse it after persistence/reload in a fresh process with no
external model providing answers?

Hypothesis: exhaustive induction over the union grammar below,
selecting by minimum total absolute error then minimum complexity,
will recover a program prediction-equivalent to the hidden truth on
every seed, while the controls will not.

## Mechanism under test (declared, closed-world disclosure)

- Program grammar (learner-side, the union the learner searches; the
  learner is NOT told which family generated a seed, and receives no
  seed, family label, or parameters — only examples):
  1. `bilinear`: y = a*x*z + b*x + c*z + d,
     a,b,c in -3..3, d in -5..5 (3,773 candidates).
  2. `modular`: y = posmod(a*x + b*z + c, m) + d, posmod returning
     0..m-1, a,b in -4..4, c in -5..5, m in {7,9,11,13}, d in -3..3
     (24,948 candidates).
  3. `gated`: y = max(a*x, b*z) + c*min(x,z) + d,
     a,b,c in -3..3, d in -5..5 (3,773 candidates).
  4. `quadratic`: y = a*x*x + b*z*z + c*x + d*z + e,
     a,b in -2..2, c,d in -3..3, e in -5..5 (13,475 candidates).
  Total 45,969 candidate programs. Every candidate is scored on every
  acquisition example and every such evaluation is counted; there is
  no early exit and no fallback to any other data source.
- Selection rule, frozen: minimum total absolute error; ties by
  minimum complexity, where complexity = 10*(number of parameters)
  + sum of |coefficients| (the modulus m counts as one parameter,
  its magnitude excluded); then family order bilinear < modular <
  gated < quadratic; then lexicographic parameter order as enumerated
  ascending. The induced program (family + parameters + fit
  statistics + provenance) is stored as a substrate `schema` entry.
- Identifiability: the learner also counts exact fits (total absolute
  error 0) and the number of DISTINCT prediction signatures among
  exact fits on a frozen probe grid (x,z each in
  {-20,-13,-7,-1,0,3,9,20}, 64 pairs; probe evaluations counted).
  Parameter-equivalent exact fits (e.g. modular coefficients differing
  by a multiple of m) share a signature and do not count against
  identifiability; distinct signatures do.
- Disclosure: the grammar (four families and bounds) is still
  designer-supplied. What is removed relative to the previous cycle
  is the per-seed form: the learner must select among forms that
  differ qualitatively (interaction, wraparound, gating, curvature).
  A pass therefore shows form selection + parameter induction within
  a supplied grammar, not open-ended concept invention. This caps
  the label at PARTIALLY VERIFIED (scoped) regardless of score.

## Data separation (sealed)

- Generator: `experiments/substrate/family_selection_generator.mjs`,
  separate from learner/solver code, imported only by the runner.
  Learner code contains no seeds, families-per-seed, parameters, or
  expected answers.
- Seeds (fresh, frozen here): 20261301..20261308 (8 seeds). The true
  family is stratified by seed index in the generator
  (bilinear, modular, gated, quadratic, then repeated) so that form
  selection is actually exercised twice per family; the learner
  receives neither seed nor index nor family. Parameters are drawn
  per seed by the generator's seeded RNG from non-degenerate ranges:
  bilinear a in {-2,-1,1,2}, b,c in -3..3, d in -5..5;
  modular a,b in {-4,-3,-2,2,3,4} (wraparound exercised),
  c in -5..5, m in {7,9,11,13}, d in -3..3;
  gated a,b in {-3,-2,-1,1,2,3}, c in -3..3, d in -5..5;
  quadratic a,b in {-2,-1,1,2} (both curvatures present),
  c,d in -3..3, e in -5..5.
- Per seed: 36 acquisition examples, x,z integers in [-6,6], distinct
  (x,z) pairs, with outcomes y. No held-out input, answer, family, or
  parameter is present in acquisition data.
- Per seed held-out: 40 genuinely unfamiliar cases:
  (i) 16 extrapolation cases with x,z in [-20,-7] U [7,20] (both
  coordinates outside the acquisition range), distinct pairs, none in
  acquisition;
  (ii) 12 composition cases f(f(x,z),w), x,z,w in [-8,8] — a nested
  surface form absent from acquisition;
  (iii) 12 aggregation cases f(x,z) + f(z,w), x,z,w in [-8,8] — a
  pairwise-combination surface form absent from acquisition, applied
  by reusing the induced program directly, no hand-built adapter.
  Exact-key retrieval over acquisition pairs cannot answer the
  extrapolation cases (verified as a gate figure: exactKeyHits = 0)
  and has no stored answer for the composed/aggregated surfaces.

## Arms and controls (all on identical held-out cases)

1. `native` — grammar induction above from true acquisition
   experience; predictions from the stored induced program.
2. `retrieval_only` — strongest retrieval baseline over the same
   stored acquisition records: exact-key lookup, else
   1-nearest-neighbour (Euclidean on (x,z), ties by acquisition
   order) stored answer. For composition/aggregation it retrieves on
   the outer pair (x,z) only. No induction, no program.
3. `shuffled` — identical learner, identical search budget, but
   acquisition outcomes permuted by the generator's seeded shuffle
   (same inputs, same outcome multiset, relationship destroyed).
   No fallback to unshuffled data anywhere.
4. `empty` — no experience, no substrate entries; predicts with the
   frozen prior program bilinear a=0,b=1,c=1,d=0.
5. `non_learning_baseline` — matched non-learning baseline: predicts
   the rounded mean of acquisition outcomes for every case.
6. `llm_assisted` — NOT RUN unless an external model can be run inside
   WORA under the no-spending authorization with separate attribution.
   If not run, the exact reason is recorded; it is never simulated,
   and no external answer enters any native arm.
7. `retention` — native program persisted via substrate durable
   persistence, reloaded in a FRESH child process that receives only
   the substrate file and held-out inputs (no acquisition data, no
   generator, no external model), retested on the same held-out
   cases.

## Metrics and resource accounting

Per arm per seed: exact-match accuracy on held-out (overall, and split
extrapolation/composition/aggregation), mean absolute error, candidate
evaluations (actual, counted in code: candidates x acquisition
examples scored, plus exact-fit probe evaluations, plus prediction
applications), bytes stored (serialized substrate / records), bytes
scanned at prediction, wall time (ms). Communication bytes: 0 (single
process; retention child IPC bytes counted and reported). Equal-budget
note: native and shuffled run the identical search; retrieval/empty/
baseline spend less by construction and their actual spend is
reported, not padded. Selected family vs true family is reported per
seed (scoring-side only; the learner never sees the truth).

## Gate (printed before arm results; failure blocks any claim)

Per seed, all must hold: exactKeyHits = 0; acquisition/extrapolation
pair overlap = 0; shuffled exact accuracy <= 0.25; empty exact
accuracy <= 0.25; retention predictions identical to native
predictions. The 0.25 control bound (vs 0.10 in the previous cycle)
is set here, before data, because the grammar now contains a
bounded-output family (modular, smallest modulus 7) whose chance
exact-match level is about 1/7 = 0.143 for range-respecting guesses;
0.25 sits above that chance level and far below the acceptance
margins. Gate figures print before arm accuracies. On gate failure
the raw results are still preserved and reported descriptively, with
no learning claim (PR #68 precedent).

## Acceptance criteria (frozen)

Family-selection induction is labelled PARTIALLY VERIFIED (scoped to:
selecting the correct form among the four declared grammar families
and inducing its parameters from 36 examples, transferring to
extrapolation, composition, and aggregation cases, retained across
persistence/reload) only if, on EVERY seed: gate passes; native exact
accuracy >= 0.95; native beats retrieval_only by >= 0.50 exact
accuracy; native beats shuffled and empty and non_learning_baseline
each by >= 0.50; retention exact accuracy equals native exact
accuracy; distinct exact-fit prediction signatures = 1; and the
selected family equals the true family. Anything less: this
capability stays NOT VERIFIED, with the failing figure named.
VERIFIED (unscoped) is not available from this experiment by design.
General native learning, open-domain concept formation, cross-domain
transfer, continual learning under interference, and Native AGI
remain NOT VERIFIED whatever the outcome.

## Falsifiers / retrieval-or-memorization in disguise

- Shuffled or empty accuracy above the gate bound => the task is
  solvable without the relationship; no claim.
- Retrieval-only within 0.50 of native => behaviour change is
  explained by retrieval/memorization; no learning claim.
- Selected family wrong on any seed, even with high accuracy =>
  form selection not demonstrated on that seed; no scoped label.
- Native exact on extrapolation but failing composition/aggregation
  (or vice versa) => representation is not reusable as claimed;
  report the split.
- Retention differing from native => the representation was not
  durably stored/reused; storage claim fails separately.
- Multiple distinct exact-fit prediction signatures => the experience
  does not identify a unique program; any such seed cannot support
  the label even if the tie-broken pick happens to score well.
- Success only because the grammar/bounds were supplied => scoped
  label and limitations must say so.

## Preservation

Raw results for every run, including failures and the NOT RUN arm with
its reason, are committed as
`experiments/substrate/results_family_selection.json`. Evidence doc
`docs/FAMILY_SELECTION_EVIDENCE.md` reports infrastructure and
cognitive sections separately, gate figures first, exact numbers per
arm, what was learned vs merely stored/retrieved, external-model
contribution, resource cost, limitations/falsifiers, and labels
VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED. The Instinct
review package is updated with this cycle; its verdict is not
fabricated and merge stays blocked pending it. If the capability is
not demonstrated, the evidence doc names the smallest meaningful next
change.
