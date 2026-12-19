# Q1 abstention repair + guided-search efficiency — pre-registration

Date: 2026-12-19. Branch: `research/sealed-substrate-kernel` (PR #69,
head b26ef8b at writing). This file is committed BEFORE any learner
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

Previous cycle: grammar misspecification + continual interference
(prereg c19ba76, impl b26ef8b, PR #69 comment 7858118716, gate 20/20
passed). Q1 abstention NOT VERIFIED as scoped: false-acceptance 1/8
(seed 20261406, abs_diff `2|x-z|-2x-2z-2` functionally identical to
in-grammar gated `max(-x,-z)-3min(x,z)-2`; generator design defect),
false-abstention 0/4, abstained `no_exact_fit` 7/8 out-of-grammar.
Q2 continual PARTIALLY VERIFIED scoped to cued two-program retention
(8/8 sequences a_before/a_after/b_after 40/40, forgetting 0,
sequential = joint, retention identical, single-slot forgetting
0.925-1.0, native 3,310,088-3,310,152 evaluations/sequence). This
cycle, in order: (1) corrected Q1 rerun with provable non-collapse
exclusions and fresh seeds; (2) guided-search efficiency reproducing
exhaustive search exactly at fewer counted evaluations. It does not
widen the grammar, does not retest Q2's label, and does not upgrade
any label beyond the evidence below.

Parallel-work dependency note: integrity-remediation branches
(`research/substrate-sequence-integrity`,
`research/planner-shadow-verification`, Instinct return remediation)
are untouched by this cycle; dependencies only are noted. This cycle
uses substrate storage/persistence/learning as committed on this
branch at b26ef8b plus this cycle's guided search; if remediation
findings change that code, results here must be re-read against the
changed code. No remediation fix is duplicated.

## Part 1 — Q1 corrected rerun

### Non-collapse exclusions (derived before data)

Grammar (unchanged): bilinear `a*x*z+b*x+c*z+d` (a,b,c in -3..3,
d in -5..5); modular `posmod(a*x+b*z+c,m)+d` (a,b in -4..4, c in
-5..5, m in {7,9,11,13}, d in -3..3); gated
`max(a*x,b*z)+c*min(x,z)+d` (a,b,c in -3..3, d in -5..5); quadratic
`a*x*x+b*z*z+c*x+d*z+e` (a,b in -2..2, c,d in -3..3, e in -5..5).
45,969 candidates. Out-of-grammar (OOG) families and frozen ranges as
in the previous cycle, with the exclusions below now enforced in the
generator. For each family the exclusion is proved to make functional
identity with every grammar program impossible (identity on all
integer inputs), not merely unlikely on a sample:

- `cubic_cross`: y = a*x*x*z + b*x + c*z + d, a in {-1,1},
  b,c in -3..3, d in -5..5. Exclusion: a != 0 (by range). Proof:
  along x = z = t the truth is a*t^3 + (b+c)*t + d, cubic growth;
  bilinear/quadratic are degree <= 2 polynomials, gated is O(t)
  along any ray, modular is bounded. No identity.
- `abs_diff`: y = a*|x-z| + b*x + c*z + d, a in {-3,-2,2,3},
  b,c in -2..2, d in -5..5. **Exclusion: b != c** (generator redraws
  c while c == b). This is strictly stronger than excluding only
  b = c = -a: whenever b = c = s, the truth is
  (a+s)*max(x,z) + (s-a)*min(x,z) + d, which is a gated program
  whenever a+s > 0 with a+s <= 3 and s-a in -3..3 (e.g. a=3, b=c=0
  gives gated max(3x,3z)-3min(x,z)), and also when a+s = 0 via
  max(t*x,t*z) = t*min(x,z) for t < 0 (the previous cycle's failing
  case a=2, b=c=-2). Proof that b != c suffices: the truth is
  piecewise linear with a kink exactly on x = z (coefficient jump
  (2a,-2a) != 0 across it; region x>=z coefficients (a+b, c-a),
  region x<z coefficients (b-a, a+c)). A gated program's kink locus
  is a*x = b*z; identity forces that locus to equal x = z, so its
  a = b = t. For t > 0 its region coefficients are (t, c_g) and
  (c_g, t), forcing a+b = a+c, i.e. b = c — excluded. For t <= 0 it
  reduces to (t+c_g)*min(x,z)+d, whose region coefficients
  (0, t+c_g) and (t+c_g, 0) force a+b = 0 and b-a = c-a, i.e.
  b = c — excluded. Bilinear/quadratic are polynomials: identity on
  the open region x>z forces the polynomial to equal that region's
  linear form everywhere, contradicting the different linear form on
  x<z (a != 0). Modular is bounded; the truth is unbounded along at
  least one of the rays (t,0), (-t,0) because a != 0. No identity.
- `step_select`: y = (x>=z ? a*x : b*z) + c*min(x,z) + d,
  a,b in {-3,-2,-1,1,2,3} with **a != b** (already enforced;
  generator redraws b while b == a), c in -2..2, d in -5..5. Proof:
  region coefficients are (a,c) for x>z and (c,b) for x<z, kink on
  x = z unless a = c = b, which a != b excludes. Gated identity
  forces kink locus x = z, so gated a = b = t; t > 0 forces
  (t, c_g) = (a,c) and (c_g, t) = (c,b), i.e. a = b — excluded;
  t <= 0 forces region coefficients (0, t+c_g), i.e. a = 0 —
  excluded by range. Polynomial identity on x>z forces one linear
  form everywhere, contradicting (c,b) != (a,c) when a != b.
  Modular is bounded; along (t,0), t>0, the truth is a*t+d with
  a != 0, unbounded. No identity.
- `mod5_linear`: y = a*posmod(x+2*z,5) + b*x + c*z + d,
  a in {-3,-2,2,3}, b in {-2,-1,1,2}, c in -2..2, d in -5..5.
  Exclusion: a != 0 (by range; b != 0 also by range). Proof: the
  x-difference f(x+1,z)-f(x,z) takes both values b+a (when
  posmod(x+2*z,5) < 4) and b-4a (when it equals 4), for arbitrarily
  large x, since a != 0. Bilinear x-difference is constant in x;
  quadratic x-difference is affine in x (constant only if its x*x
  coefficient is 0, then constant) — neither oscillates forever.
  Gated, for fixed z and x -> +infinity, is eventually
  max(a_g*x, const) + const, so its x-difference is eventually
  constant. Modular is bounded; the truth is unbounded along
  (t,0) because b != 0. No identity.

Corroboration (design-time enumeration, before any seed is drawn):
all parameter combinations in the ranges above (cubic_cross 1,078;
abs_diff 1,100; step_select 1,980 including a = b; mod5_linear 880)
were checked for exact agreement with all 45,969 grammar candidates
on the grid [-12,12]^2 plus far ray points. Collapses found:
cubic_cross 0, mod5_linear 0, abs_diff 55 (every one with b = c;
excluding only b = c = -a would leave 44 collapses), step_select
187 (every one with a = b). With the exclusions above, zero
collapses remain. The analytic proofs above are the guarantee; the
enumeration only corroborates that no other degeneracy was missed.

Finite-sample disclosure: non-collapse proves no grammar program is
the OOG function; it does not logically guarantee abstention on 36
sampled examples, since a non-identical program could in principle
agree on the sampled points. Abstention on the sample remains the
measured outcome under the frozen acceptance rule, exactly as in the
previous cycle. Sampling is unchanged for comparability: 36 distinct
acquisition pairs, x,z integers in [-6,6].

### Data, arms, gate, acceptance (same as previous cycle)

- Fresh seeds, frozen: OOG 20261501..20261508, stratified two per
  family in generator order cubic_cross, abs_diff, step_select,
  mod5_linear, repeated. In-grammar positive controls
  20261511..20261514, one per grammar family in order bilinear,
  modular, gated, quadratic, previous cycle's non-degenerate ranges.
- Held-out per task: 40 cases (16 extrapolation, both coordinates in
  [-20,-7] U [7,20]; 12 composition f(f(x,z),w); 12 aggregation
  f(x,z)+f(z,w); x,z,w in [-8,8] for the latter two). No held-out
  input/answer/family/parameter in acquisition.
- Generator `experiments/substrate/q1_repair_guided_generator.mjs`,
  separate from learner code, imported only by the runner. Learner
  code contains no seeds, families-per-seed, parameters, or answers.
- Abstention rule unchanged: `exact` (abstain=false) iff
  totalAbsError = 0 and distinctExactSignatures = 1;
  `no_exact_fit` (abstain=true) iff totalAbsError > 0;
  `ambiguous_exact_fits` (abstain=true) iff totalAbsError = 0 and
  distinctExactSignatures > 1. Status/abstain stored with the
  program entry and reloadable. Exact-fit refusal in a noise-free
  setting, not calibrated confidence.
- Six controls, identical held-out cases within each task:
  `native` (exhaustive induction + abstention; force-fit scored
  descriptively), `retrieval_only` (exact-key else 1-nearest-
  neighbour, never abstains), `shuffled` (identical exhaustive
  learner/budget on permuted outcomes, no fallback), `empty` (frozen
  prior bilinear a=0,b=1,c=1,d=0), `non_learning_baseline` (rounded
  mean), `llm_assisted` (NOT RUN unless an external model can be run
  inside WORA under the no-spending authorization with separate
  attribution; if not run, exact reason recorded, never simulated),
  plus `retention` (native store persisted, reloaded in a fresh
  child process given only the substrate file, program key, and
  held-out inputs).
- Graded near-fit report, descriptive only, no acceptance role:
  totalAbsError per acquisition example (totalAbsError/36) and
  force-fit held-out accuracy/MAE alongside binary abstention.
- Gate (printed before arm results; failure blocks any claim), per
  seed: exactKeyHits = 0; acquisition/extrapolation overlap = 0;
  shuffled abstains and shuffled force-fit exact accuracy <= 0.25;
  empty exact accuracy <= 0.25 on in-grammar seeds (descriptive on
  OOG seeds); retention predictions/status identical to native.
  Native abstaining or not on OOG seeds is the outcome under test,
  not a gate figure.
- Acceptance (frozen, identical to previous cycle): Q1 label
  PARTIALLY VERIFIED (scoped: exact-fit abstention/reporting of no
  exact fit for out-of-grammar truths over the four declared OOG
  families with the non-collapse exclusions above, no false
  abstention on in-grammar truths, abstention retained across
  reload) only if gate passes on every Q1 seed, native abstains
  with `no_exact_fit` on all 8 OOG seeds (false-acceptance 0/8),
  native does not abstain on any of the 4 in-grammar seeds
  (false-abstention 0/4) and scores >= 0.95 exact accuracy with
  correct family on each, and retention status/predictions are
  identical on every Q1 seed. Anything less: Q1 NOT VERIFIED,
  failing figure named. VERIFIED (unscoped) is not available.

## Part 2 — Guided-search efficiency

### Mechanism (frozen before code)

`induceProgramGuided(examples)` in
`api-server/src/os/substrate-learning.ts` (lab/shadow only; nothing
in the runtime calls it). It must return the same program, status,
abstain, totalAbsError, exactFitCount, and distinctExactSignatures
as exhaustive `induceProgram` on the same examples, by construction:

1. Enumerate all 45,969 candidates in tie-break rank order:
   complexity (10*parameter count + sum |coefficients|, modulus
   magnitude excluded) ascending, then family order bilinear <
   modular < gated < quadratic, then lexicographic ascending
   parameters. Rank is the candidate's index in this order.
2. Screen: evaluate every candidate on the first 6 acquisition
   examples in given order (screenEvaluations = 45,969 * 6 =
   275,814 when examples >= 6; if fewer than 6 examples, screen on
   all of them). Screen partial error is a lower bound on total
   absolute error (absolute errors are non-negative).
3. Order candidates for expansion by (screen partial error
   ascending, rank ascending). Maintain an incumbent (best total
   error found, its rank). Expand a candidate by scoring the
   remaining examples in given order, accumulating error, with
   abandonment: stop scoring it as soon as cumulative error exceeds
   the incumbent total, or equals a positive incumbent total while
   its rank is worse than the incumbent's rank (it can then neither
   beat nor tie-win). The first expanded candidate is scored in
   full (incumbent infinite). Update the incumbent when a fully
   scored candidate has total error below the incumbent, or equal
   with better rank.
4. Stopping/skipping: in expansion order, once a candidate's screen
   partial exceeds the incumbent total, stop — every later
   candidate's partial, hence total, is at least as large. Skip
   (without stopping) a candidate whose screen partial equals a
   positive incumbent total with worse rank than the incumbent.
   Exact-fit counting special case: while the incumbent total is
   0, every candidate with screen partial 0 is expanded in full
   (abandoning only when cumulative error exceeds 0) so all exact
   fits are counted and probed for signatures (64 probe evaluations
   each, same frozen probe grid as exhaustive); the first candidate
   with screen partial > 0 ends the search, since no later
   candidate can be exact or beat total 0.
5. Status/abstain from the same rule as exhaustive, applied to the
   guided totalAbsError and distinctExactSignatures.

Exactness argument: a candidate that is pruned, skipped, or never
reached has total error >= its screen partial > incumbent total, or
total >= incumbent total with worse tie-break rank, so it cannot be
the exhaustive argmin; a candidate abandoned mid-expansion has
cumulative error already above the incumbent, or equal-positive
with worse rank, same conclusion; every exact fit has screen
partial 0 and is therefore expanded and counted whenever the
incumbent reaches 0, and if no candidate is exact the incumbent
total is positive and exactFitCount = 0. Each candidate-example
pair is evaluated at most once (screen and expansion partition the
examples), so guided candidate-example evaluations never exceed
exhaustive ones; probe evaluations are identical when exact fits
exist. Auxiliary computation is not hidden: candidate enumeration,
the two sorts (comparison counts recorded in code), and storing
45,969 candidate/partial records are reported separately from
evaluations, with wall time for both searches. Evaluation savings
are therefore not automatically total-compute or memory savings;
both are reported.

### Comparison subset, controls, acceptance (frozen)

- Compared searches (guided vs exhaustive on identical examples):
  all 12 Q1 tasks native acquisition and all 12 Q1 shuffled
  acquisitions; plus a continual subset with fresh seeds
  20261521..20261528, family pairs (bilinear,modular),
  (gated,quadratic), (modular,gated), (quadratic,bilinear) repeated,
  previous ranges: per sequence, task A native, task B native, and
  shuffled-B acquisitions (24 searches). Total 48 compared searches.
  Continual subset arms: exhaustive sequential A-then-B in one store
  (cued keys, a_before/a_after/b_after), guided sequential A-then-B
  in one store, guided-store retention (fresh child process),
  shuffled-B (both searches), pooled retrieval_only, empty,
  non_learning_baseline, single_slot descriptive ablation (guided
  programs), llm_assisted NOT RUN with reason. Joint training is not
  rerun: sequential = joint was established in the previous cycle
  and this subset tests guided equivalence and retention only; no
  continual label is upgraded here.
- Gate for the continual subset, per sequence: exactKeyHits/overlap
  0 both tasks; shuffled-B abstains under both searches with
  force-fit accuracy <= 0.25; empty accuracy <= 0.25 both tasks;
  guided retention identical to guided native; shuffled-B guided
  sequence leaves A predictions identical to guided a_before.
  Q1 gate as in Part 1. Gate figures print before arm results.
- Acceptance (frozen): guided search PARTIALLY VERIFIED (scoped:
  exact reproduction of exhaustive union-grammar induction —
  program, status/abstention, totalAbsError, exact-fit count and
  distinct signatures — on the 48 compared searches above, at fewer
  counted evaluations) only if: every compared search reproduces
  exhaustive exactly on all six fields; aggregate guided evaluations
  (screen + expansion + probes) across the 48 searches are
  <= 50% of aggregate exhaustive evaluations; guided evaluations are
  strictly fewer than exhaustive on every native (non-shuffled)
  compared search; Q1 and continual-subset gates pass; guided
  retention identical wherever retention is run. Anything less:
  guided search NOT VERIFIED, failing figure named, raw numbers
  preserved. Shuffled-search savings are reported per search and in
  the aggregate; no per-shuffled-search bound is claimed in advance.
- Metrics per compared search: exhaustive and guided evaluations
  (guided split screen/expansion/probe), savings ratio
  (exhaustive/guided), candidates screened/expanded/pruned,
  candidates abandoned during expansion, sort comparisons, wall ms
  for both, program/status/abstain/totalAbsError/exactFitCount/
  distinctExactSignatures for both, exact-reproduction boolean.
  Communication bytes 0. Bytes stored/scanned and retention IPC as
  in previous cycles.

## Falsifiers / memorization-or-retrieval in disguise

- Native non-abstention on any OOG seed (false acceptance), or
  abstention on any in-grammar seed (false abstention) => Q1 claim
  fails as scoped, even with exclusions; the failing seed's truth
  and force-fit are reported, seeds not re-drawn.
- Force-fit held-out accuracy high despite abstention => binary
  abstention over-conservative for that family; graded near-fit
  figures must be reckoned with in any utility claim.
- Shuffled non-abstention or accuracy above gate, empty above gate,
  or retention divergence => no claim for the affected part.
- Any guided/exhaustive mismatch on program, status, abstain,
  totalAbsError, exactFitCount, or distinctExactSignatures =>
  guided claim fails; the mismatch is reported exactly, not patched
  by re-running with different parameters (screen size 6 is frozen).
- Aggregate guided evaluations > 50% of exhaustive, or guided not
  strictly fewer on a native search => efficiency claim fails as
  scoped even if reproduction is exact; auxiliary sort/memory cost
  and wall time are reported either way so evaluation savings cannot
  masquerade as total-compute savings.
- Success only because grammar, exclusions, abstention rule, cue,
  keys, or screen size were designer-supplied => scoped labels and
  limitations must say so. General native learning, open-domain
  concept formation, cross-domain transfer, uncued/noisy continual
  learning, calibrated abstention, and Native AGI remain
  NOT VERIFIED whatever the outcome.

## Preservation

Raw results for every run, including failures and the NOT RUN arm
with its reason, are committed as
`experiments/substrate/results_q1_repair_guided.json`. Evidence doc
`docs/Q1_REPAIR_GUIDED_SEARCH_EVIDENCE.md` reports infrastructure
and cognitive sections separately, gate figures first, exact numbers
per arm/search, what was learned vs merely stored/retrieved,
external-model contribution, false-acceptance/abstention, evaluation
savings ratio, resource cost including auxiliary guided cost,
limitations/falsifiers, and labels with no upgrade beyond evidence.
The Instinct review package is updated with this cycle; its verdict
is not fabricated and merge stays blocked pending it. If a
capability is not demonstrated, the evidence doc names the smallest
meaningful next change.
