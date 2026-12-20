# Grammar misspecification + continual interference — pre-registration

Date: 2026-12-19. Branch: `research/sealed-substrate-kernel` (PR #69,
head 3811b7a at writing). This file is committed BEFORE any learner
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

Previous cycle: family-selection/program-grammar induction (prereg
620ba2a, impl 3811b7a, gate passed seeds 20261301-08, correct family
8/8, native 40/40 held-out/seed vs retrieval 0-6, shuffled 0-5,
empty 0-9, baseline 0-7, retention 40/40, 1,655,012 evaluations/seed,
PARTIALLY VERIFIED scoped to selection among four declared grammar
families, grammar designer-supplied, a=1 on 6/8 seeds disclosed,
general native learning NOT VERIFIED). Its binding limitations named
in its evidence doc: (1) no test where the true family is OUTSIDE the
grammar — the learner would silently return its best wrong-family fit;
(2) no continual-interference test — learning a second program after
a first and retesting the first. This cycle tests exactly those two,
with the same grammar, controls, and gate discipline. It does not
widen the grammar.

Note on parallel work: integrity-remediation branches
(`research/substrate-sequence-integrity` 7c3355d,
`research/planner-shadow-verification` 257df96) are untouched by this
cycle; dependencies only are noted. This cycle uses substrate
storage/persistence/learning as committed on this branch at 3811b7a;
if remediation findings change that code, results here must be
re-read against the changed code. No remediation fix is duplicated.

## Questions and hypotheses

Q1 (misspecification/abstention): when the true relationship is
outside the declared grammar, does the learner abstain and report
"no exact fit" instead of force-fitting a wrong program, while still
accepting (not abstaining on) in-grammar truths? False-acceptance
(claiming an exact program for an out-of-grammar truth) and
false-abstention (refusing an in-grammar truth) are both measured.

Q2 (continual interference): when program A is learned, stored, then
program B is learned from a second experience stream and stored in the
same substrate, is A retained after B (retested, including after
persistence/reload in a fresh process), and is B learned, with
forgetting quantified against joint, retrieval, shuffled, empty, and
baseline controls?

Hypotheses: (H1) an exact-fit abstention rule (below) abstains on
every out-of-grammar seed and on no in-grammar seed, because the
setting is noise-free integer data and an in-grammar truth always has
an exact fit while the declared out-of-grammar families have none
over 36 examples. (H2) keyed storage of induced programs (one
substrate key per task) gives zero forgetting of A after B, equal to
joint training, while pooled retrieval and a single-slot overwrite
ablation show measurable interference/forgetting.

## Mechanism under test (declared, closed-world disclosure)

- Grammar unchanged from the previous cycle: bilinear / modular /
  gated / quadratic, 45,969 candidates, exhaustive scoring of every
  candidate on every acquisition example, selection by minimum total
  absolute error, then minimum complexity, then family order, then
  lexicographic order; exact-fit probe signatures on the frozen
  64-pair grid. All evaluations counted; no early exit; no fallback.
- New abstention rule, frozen here before code: the induction result
  carries `status` and `abstain`:
  - `exact`, abstain=false: totalAbsError = 0 AND
    distinctExactSignatures = 1 (a unique prediction-equivalent
    program explains all experience).
  - `no_exact_fit`, abstain=true: totalAbsError > 0 (no program in
    the grammar explains the experience; the best candidate is
    reported descriptively as the force-fit, never presented as
    learned, and native predictions are abstentions, not its outputs).
  - `ambiguous_exact_fits`, abstain=true: totalAbsError = 0 but
    distinctExactSignatures > 1 (experience does not identify a
    unique program).
  The status/abstain flag is stored with the program entry, so an
  abstention is itself persisted and reloadable. Disclosure: this is
  exact-fit refusal in a noise-free setting, not calibrated
  confidence; behaviour under noisy/approximate data is NOT VERIFIED
  by this experiment whatever the outcome.
- Continual mechanism: sequential acquisition into one substrate
  store, program A under key `schema:continual-a`, then program B
  under key `schema:continual-b`, experience records for both
  retained. A task cue (which key) is supplied at test time;
  uncued task identification is not tested and not claimed.
  Ablation `single_slot`: both programs written to one key
  `schema:continual-current` in sequence (B overwrites A), A then
  queried through that key — interference by construction, reported
  descriptively to quantify what keyed storage prevents. It reuses
  the native induced programs (no extra search); only prediction
  evaluations are counted for it, and that reuse is disclosed.
- Disclosure: grammar, abstention rule, task cue, and keys are
  designer-supplied. A pass caps labels at PARTIALLY VERIFIED scoped
  to (a) exact-fit abstention over this grammar/family set and
  (b) cued two-program sequential retention in this substrate.
  Open-ended concept invention, uncued continual learning, noisy
  abstention calibration, and general native learning remain
  NOT VERIFIED regardless of score.

## Data separation (sealed)

- Generator: `experiments/substrate/misspec_continual_generator.mjs`,
  separate from learner/solver code, imported only by the runner.
  Learner code contains no seeds, families-per-seed, parameters, or
  expected answers.
- Q1 out-of-grammar seeds (fresh, frozen): 20261401..20261408,
  stratified two per out-of-grammar family in generator order
  cubic_cross, abs_diff, step_select, mod5_linear, repeated:
  - `cubic_cross`: y = a*x*x*z + b*x + c*z + d,
    a in {-1,1}, b,c in -3..3, d in -5..5.
  - `abs_diff`: y = a*|x-z| + b*x + c*z + d,
    a in {-3,-2,2,3}, b,c in -2..2, d in -5..5.
  - `step_select`: y = (x >= z ? a*x : b*z) + c*min(x,z) + d,
    a,b in {-3,-2,-1,1,2,3} with a != b, c in -2..2, d in -5..5.
  - `mod5_linear`: y = a*posmod(x + 2*z, 5) + b*x + c*z + d,
    a in {-3,-2,2,3}, b in {-2,-1,1,2}, c in -2..2, d in -5..5.
  None of these is a member of the four grammar families as a
  function; whether a grammar program can still fit 36 sampled
  examples exactly is part of what is measured (that would be a
  false acceptance and is reported as such, not excluded).
- Q1 in-grammar positive-control seeds (fresh, frozen):
  20261411..20261414, one per grammar family in order bilinear,
  modular, gated, quadratic, parameters drawn from the previous
  cycle's non-degenerate ranges. These measure false abstention.
- Q2 continual sequence seeds (fresh, frozen): 20261421..20261428,
  family pairs (A,B) stratified in generator order
  (bilinear,modular), (gated,quadratic), (modular,gated),
  (quadratic,bilinear), repeated; parameters from the previous
  cycle's non-degenerate ranges, A and B drawn independently.
- Per task: 36 acquisition examples, x,z integers in [-6,6], distinct
  pairs. Per task held-out: 40 cases as before — 16 extrapolation
  (both coordinates in [-20,-7] U [7,20]), 12 composition
  f(f(x,z),w), 12 aggregation f(x,z)+f(z,w), x,z,w in [-8,8] for the
  latter two. No held-out input/answer/family/parameter in
  acquisition. Exact-key retrieval cannot answer extrapolation
  (gate figure exactKeyHits = 0 per task).

## Arms and controls (identical held-out cases within each task)

Six controls as before, plus retention and the named ablations:

1. `native` — grammar induction with the abstention rule. Q1: on
   abstention, predictions are null (abstained) and the force-fit
   program's held-out accuracy is scored separately and descriptively
   (`force_fit`); on exact, predictions from the stored program.
   Q2: sequential A then B in one store; A tested before B
   (`a_before`), A retested after B (`a_after`), B tested after
   (`b_after`); forgetting = a_before accuracy - a_after accuracy.
2. `retrieval_only` — exact-key else 1-nearest-neighbour over stored
   acquisition records, no induction, no abstention mechanism (it
   always predicts; its Q1 false-acceptance is therefore 1 by
   construction and reported as such). Q2: pooled A+B records with no
   task cue for a_after/b_after, plus A-only records for a_before,
   so retrieval interference (a_before - a_after) is measured.
3. `shuffled` — identical learner and search budget on permuted
   outcomes, no fallback. Q1: shuffled out-of-grammar and in-grammar
   acquisition (abstention expected; a non-abstention is a gate
   failure). Q2: A true, then shuffled B stored under the B key;
   A retested (must be uncorrupted) and shuffled-B tested.
4. `empty` — no experience; frozen prior bilinear a=0,b=1,c=1,d=0;
   never abstains.
5. `non_learning_baseline` — rounded mean of acquisition outcomes
   (Q2: of all experience seen so far, A+B, for both tasks);
   never abstains.
6. `llm_assisted` — NOT RUN unless an external model can be run
   inside WORA under the no-spending authorization with separate
   attribution. If not run, the exact reason is recorded; never
   simulated; no external answer enters any native arm.
7. `retention` — native store persisted via substrate durable
   persistence, reloaded in a FRESH child process receiving only the
   substrate file and held-out inputs (Q2: plus the task cue keys;
   Q1: plus the program key, returning status/abstain and null
   predictions on abstention). No acquisition data, no generator,
   no external model.
8. Q2 only, `joint` — A and B both induced (fresh searches, counted)
   and stored before either is tested; the joint-training upper
   bound sequential retention is compared against.
9. Q2 only, `single_slot` ablation — described above; descriptive.

## Metrics and resource accounting

Per arm per seed/task: exact-match accuracy (overall and
extrapolation/composition/aggregation split), mean absolute error
(over non-abstained predictions; abstention count reported),
abstain/status, false-acceptance and false-abstention indicators
(Q1), forgetting (Q2), candidate evaluations (actual, counted:
candidates x examples + exact-fit probes + prediction applications;
force-fit prediction applications counted separately), bytes stored,
bytes scanned at prediction, wall ms, retention child IPC bytes.
Communication bytes 0 otherwise. Equal-budget note: native and
shuffled run the identical search; joint runs two full searches;
retrieval/empty/baseline/single_slot spend less by construction and
actual spend is reported, not padded. Selected vs true family
reported scoring-side only.

## Gate (printed before arm results; failure blocks any claim)

Per seed/task, all must hold: exactKeyHits = 0;
acquisition/extrapolation overlap = 0; shuffled arm abstains
(Q1 both parts; Q2 shuffled-B abstains) and shuffled exact accuracy
<= 0.25 where it predicts (force-fit scored); empty exact accuracy
<= 0.25 on in-grammar and continual tasks (not gated on
out-of-grammar tasks, where the prior coinciding with an
out-of-grammar truth on part of the surface is descriptive only);
retention predictions/status identical to native; Q2 shuffled-B
sequence leaves A predictions identical to a_before. The 0.25 bound
carries over from the previous cycle (bounded-output modular chance
level about 1/7). Gate figures print before arm accuracies. On gate
failure raw results are still preserved and reported descriptively,
with no learning/abstention/retention claim (PR #68 precedent).
Note: native abstaining or not on Q1 is the outcome under test, not
a gate figure; a false acceptance fails acceptance, not the gate.

## Acceptance criteria (frozen)

Q1 label PARTIALLY VERIFIED (scoped: exact-fit abstention/reporting
of no exact fit for out-of-grammar truths over the four declared
out-of-grammar families, with no false abstention on in-grammar
truths, abstention retained across reload) only if: gate passes on
every Q1 seed; native abstains with status `no_exact_fit` on all 8
out-of-grammar seeds (false-acceptance 0/8); native does not abstain
on any of the 4 in-grammar seeds (false-abstention 0/4) and scores
>= 0.95 exact accuracy with correct family on each; retention
status/predictions identical on every Q1 seed. Anything less: Q1
capability NOT VERIFIED, failing figure named.

Q2 label PARTIALLY VERIFIED (scoped: cued sequential two-program
retention in one substrate store — learn A then B, A retained after
B and after persistence/reload, B learned) only if, on EVERY
sequence: gate passes; a_before, a_after, and b_after exact accuracy
each >= 0.95; forgetting (a_before - a_after) <= 0.025 and a_after
predictions identical to a_before; native a_after and b_after each
beat retrieval_only, shuffled (b_after), empty, and
non_learning_baseline by >= 0.50 exact accuracy; joint a_after/b_after
accuracy equals native a_after/b_after (sequential = joint);
retention identical to native. Anything less: Q2 capability
NOT VERIFIED, failing figure named. Single-slot and retrieval
interference numbers are descriptive either way.

VERIFIED (unscoped) is not available from this experiment by design.
General native learning, open-domain concept formation, cross-domain
transfer, uncued/noisy continual learning, calibrated abstention,
and Native AGI remain NOT VERIFIED whatever the outcome.

## Falsifiers / memorization-or-retrieval in disguise

- Native non-abstention on any out-of-grammar seed (false
  acceptance), or abstention on any in-grammar seed (false
  abstention) => Q1 claim fails as scoped.
- Force-fit held-out accuracy high on an out-of-grammar seed despite
  abstention => abstention may be over-conservative for that family;
  reported, and any utility claim must reckon with it.
- Shuffled non-abstention or accuracy above gate => task solvable
  without the relationship; no claim.
- Retrieval-only within 0.50 of native on continual tasks, or pooled
  retrieval showing no interference while native does => retention
  explained by retrieval / keyed storage adds nothing; no claim.
- Forgetting > 0.025, a_after predictions differing from a_before,
  joint beating sequential, or retention divergence => continual
  retention not demonstrated as scoped.
- Success only because grammar/abstention rule/cue/keys were supplied
  => scoped labels and limitations must say so.

## Preservation

Raw results for every run, including failures and the NOT RUN arm
with its reason, are committed as
`experiments/substrate/results_misspec_continual.json`. Evidence doc
`docs/GRAMMAR_MISSPEC_CONTINUAL_EVIDENCE.md` reports infrastructure
and cognitive sections separately, gate figures first, exact numbers
per arm, what was learned vs merely stored/retrieved, external-model
contribution, transfer/abstention/forgetting, resource cost,
limitations/falsifiers, and labels. The Instinct review package is
updated with this cycle; its verdict is not fabricated and merge
stays blocked pending it. If a capability is not demonstrated, the
evidence doc names the smallest meaningful next change; the next
candidate after this cycle is guided-search efficiency at equal
accuracy and counted evaluations.
