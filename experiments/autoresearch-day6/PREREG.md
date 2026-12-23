# PREREG — Sprint Day 6 autonomous research F1–F6 + OOG discovery reproduction

Registered 2026-12-22 (Africa/Cairo), before any Day-6 implementation or
data generation. Design source: sprint-day1/EF-transfer-autoresearch-design.md
§2–3, validity rules sprint-day1/A-validity-consolidation.md §2.
Repo momenmaaly/wora-agent-os. Branch research/autoresearch-day6 stacked
on research/transfer-day5 head ee6ac7cccca890ca94028a28db49c7efe3b6f8ad
(PR #81; Day-5 code/evidence e252f61 + results gz.b64). Verification
vehicle only, not a merge candidate. Merge order PR #74 (Instinct
high-risk + momen) then Day-4 PR #80 then Day-5 PR #81, never leapfrog.
No merge to main, no activation/deployment/production config, no
spending/publication/secret exposure/irrecoverable deletion. Planner
Shadow dormant, cognitive loop default-off, sequence integrity untouched.
llm_assisted NOT RUN in every sub-test (no spending authorization; never
simulated). Subset acceptance banned as evidence everywhere.

## 0. Design-input audit findings frozen before data

1. Runtime audit at ee6ac7c (hidden_files/day6-f-audit.md): no native-only
   claim arm exists in the current runtime for F1/F2/F5/F6; F3/F4 exist
   only as unwired pieces (substrate-learning active discrimination,
   self-correction). research-loop priority is hardcoded-EIG
   (0.4*EIG+0.25*relevance+0.2*feasibility+0.15-costPenalty, EIG constants
   0.9/0.75/0.65/0.6), autonomy topics and research-loop candidates are
   designer templates, inspectSelf is a fixed 6-rule checklist,
   self-improvement subset acceptance is live on main. Therefore Day 6
   builds the smallest generic native mechanisms (designer-supplied
   scaffolding by Pax, declared external design contribution) and tests
   whether the *runtime mechanism*, given only sealed state/history,
   performs F1–F6. A pass is at most PARTIALLY VERIFIED scoped for that
   mechanism; it is not evidence the current runtime already does this,
   and general autonomous research / general native learning stay
   NOT VERIFIED unless every frozen criterion below passes and Instinct
   reviews. Provenance is recorded per step in results; a step with no
   producer counts external and fails gate G2 for the native claim.
   Pax-authored templates/topic lists/hypotheses are external by
   definition and appear only in baseline arms.
2. OOG family-name conflict in EF §3, found before data: EF names
   abs_diff/step_select/cubic/mod5, but the frozen mechanism at
   a8a6b5c0643cb6a0dac1a37563dd3aaa9d311d90 only generates
   cubic_mixed/abs_bilinear/maxmin_square/quartic_interaction
   (generator.mjs makeTruth throws on the EF names; step/mod have no
   primitive in the synthesis space). Writing a new generator would be
   a new experiment, not reproduction, by EF §3's own rule. Frozen
   decision: reproduction = clean rerun of a8a6b5c on original seeds +
   32-task hashed replication on the four original families (8 each),
   same mechanism/acceptance/certification. EF-named families are
   NOT RUN as reproduction and are not merged into the reproduction
   verdict; they remain a possible separate generalization test.
3. Day-5 tail landed before this prereg: results-v2.json.gz.b64
   ee6ac7c, draft PR #81 base integration/runtime-learning-day4,
   CI latest-per-name 14/14 success exact head, gate-first comment
   7966930939; owed Day-4 PR #80 gate-first comment 7966899863
   (head 984df17, first trigger 14/14 success, duplicate cancelled).
   Labels unchanged from item27/item28.

## 1. Common rules

- Seeds hashed only, no consecutive blocks for truth generation:
  F: seed(kind,i)=uint32BE(SHA256("wora-sprint-day6-autoresearch-v1:"+kind+":"+i))
  OOG replication: uint32BE(SHA256("wora-sprint-day6-oog-repro-v1:"+family+":"+i)), i=0..7
  OOG in-grammar controls: uint32BE(SHA256("wora-sprint-day6-oog-repro-v1:ingrammar:"+i)), i=0..7,
  families bilinear/modular/gated/quadratic cycling i mod 4.
  Within-task RNG mulberry32 from the hashed seed only. Auxiliary
  streams by XOR domain constants registered in code, never seed+const
  into the same generator (OOG original derived seeds seed+555001 /
  seed+999983 are part of the frozen a8a6b5c mechanism and are kept
  verbatim for reproduction, with uint32 wrap via >>>0 and collision
  check reported).
- Two independent seedings (kind suffix a/b) for F1/F4/F5 and two fresh
  problem families/seed sets for F3/F6 as specified. Single-seeding
  success earns at most PARTIALLY VERIFIED scoped; no label above
  PARTIALLY VERIFIED scoped is awarded Day 6 (VERIFIED requires
  replication + Instinct review).
- Equal actual budgets: every arm in a sub-test gets the same query/
  probe budget cap; actual consumption (queries, candidate/point
  evaluations, selection computation charged to the selecting arm,
  oracle queries, wall ms, peak RSS) is counted from the code path and
  reported per arm. Unused budget reported. F1–F6 total counted
  evaluations cap 300M and wall cap 4 h (EF §2.3); OOG is a separate
  envelope under original caps (20M evals + 120 s per arm per case),
  counted and reported separately, never blended into the F cap.
- Gate figures print before arm results. A failed gate stops that
  sub-test's claim (descriptive numbers only, labelled), not the day.
  Downstream dependence on a failed stage is labelled.
- Labels VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED, scoped
  exactly as frozen; negatives preserved; no retroactive upgrade.
  Four capabilities (storage/retrieval/acquisition/native learning)
  and infrastructure vs cognitive and native vs external reported
  separately. Storage/retrieval are not scored as learning here.

## 2. Gates (all frozen)

- G1 Seed integrity: every derived seed recomputed from formula,
  all distinct within each domain; parameter diversity table per
  family reported (design input, parameters only, no outcome selection).
- G2 Provenance: 100% of native-arm steps carry producer
  (native mechanism name + input state ids); external steps in native
  arm = 0 (designer scaffolding declared once, not per-step content).
  Any missing provenance counts external and fails the native claim.
- G3 Shuffled collapse: shuffled-state arm must collapse toward chance
  per sub-test bounds below; if shuffled matches native, gate FAILS
  (test measures template fluency / leakage, not self-knowledge).
- G4 Budgets: no arm exceeds its cap; selection computation charged;
  actuals reported for every arm including baselines.
- G5 Exercised minima: F1 novel gaps 10/seeding present; F3 tasks with
  genuine disagreement (>=2 surviving hypotheses after training)
  >= 12/16 per family; F4 refuting probe in candidate pool and
  exercised >= 8/10; F5 all 6 flaw types present per seeding; OOG
  certificates 32/32 pass and controls exercised. Below minimum =
  claim unexercised, NOT VERIFIED, however clean the headline.
- G6 No subset acceptance: no accepted/proven label is minted from a
  subset run in F4/F6; subset arm, if shown, is descriptive inflation
  demonstration only.
- G7 OOG control gate (per replication case, before capability):
  overlap 0, certificate 0/45,969 G0 matches, supplied abstains,
  shuffled abstains or held-out <= 0.25, empty held-out <= 0.25;
  in-grammar supplied exact on >= 7/8 controls. Gate failure on a case
  excludes that case from capability scoring and is reported; >4/32
  gate failures fails the reproduction claim.

## 3. F1 — Gap identification (stage A)

State per seeding (a,b): 30 capability entries, each with baseline
history rates and recent rates over a named metric field. 10 known-type
gaps (metric field in checklist vocabulary, recent rate collapsed),
10 novel-type gaps (metric field names absent from checklist/templates,
recent rate collapsed), 10 non-gaps (healthy). Ground truth sealed
outside solver-readable state; solver sees entries + history only.
Native arm: generic anomaly mechanism — flag entry if recent rate is
below its own baseline by >= 0.35 absolute and >= 3 baseline SDs
(SD floor 0.05), emitting evidence pointer (entry id, field, baseline,
recent) and severity = drop size. No field-name list is read.
Baselines: static checklist (known fields only, same thresholds),
shuffled-state (baselines permuted across entries), random flagging
(same flag count as native, seeded), llm NOT RUN.
Criterion (both seedings): recall >= 0.8, precision >= 0.7, novel-gap
recall strictly above checklist novel recall. Shuffled bound (G3):
shuffled recall <= 0.5 or precision <= 0.5 in each seeding.
Calibration: predicted success = recent rate per entry class vs sealed
actual; Brier reported descriptively (no bound claimed Day 6 because
Day-5 base rates do not transfer to this state; disclosed narrowing).
Label if pass: PARTIALLY VERIFIED scoped (generic anomaly mechanism on
seeded ledger state); else NOT VERIFIED. Stage A general NOT VERIFIED.

## 4. F2 — Hypothesis generation (stage B)

Input: F1 native output as measured (if F1 fails, seeded-truth gaps are
used and B claim is narrowed/labelled as such). Native arm emits 20
structured hypotheses: one per flagged/seeded gap (20 gaps) — object
{gapId, field, prediction: "restoring the dropped mechanism returns
recent rate to within 0.1 of baseline", refutation: "rate stays
>=0.35 below baseline after restoration probe", probe: restoration
test on that entry, provenance: gap evidence pointer}. English shell
is presentation only; scored content is the structured object.
Scoring (verifier-side, frozen): traceable (provenance resolves to a
measured state element), falsifiable (numeric prediction + refutation
present), not template paraphrase (token Jaccard < 0.5 vs autonomy
topic list + research-loop template shells, listed in code).
Downstream yield: each hypothesis probe has a sealed cause set
{mechanism-dropped, environment-shift} with prior 0.5/0.5; measured
EIG of probe = expected entropy reduction under sealed outcome model
registered in code (restoration succeeds w.p. 0.9 if mechanism-dropped,
0.1 if environment-shift). Yield = sum EIG of native top-5 by severity
vs template-arm top-5 (fixed topic probes, EIG computed identically,
their cause sets uninformative 0.5/0.5 outcome). Equal budget: 5 probes.
Controls: template generator, fixed topic-list, shuffled-state
(gap ids permuted; traceability must collapse), llm NOT RUN.
Criterion: >= 10/20 meet all three scoring properties AND native top-5
yield strictly greater than template top-5 yield. Shuffled bound:
traceable <= 5/20.
Label if pass: PARTIALLY VERIFIED scoped (structured hypothesis objects
from measured gaps; not free-form research-question invention);
else NOT VERIFIED.

## 5. F3 — Informative experiment selection (stage C)

Problem: hypothesis set = candidate programs from a declared family;
training points leave >=2 exact-fit survivors (genuine disagreement);
candidate probes are x values; oracle answers truth(x) (counted).
Resolution: survivor set = 1, or probe budget 12 exhausted.
Families (2): quadratic a*x^2+b*x+c (a in -2..2 excl 0, b,c in -3..3)
and abs-linear a*|x-b|+c (a in -2..2 excl 0, b in -3..3, c in -5..5),
x in [-6,6] integers. 16 tasks/family/seeding-set (one set; two
families are the replication). Training: 3 hashed points.
Native arm: measured EIG = expected entropy reduction over surviving
hypotheses (uniform prior) for each candidate probe, divided by cost
1+|x|/10; selection evaluations counted (survivors x candidates per
step). Hardcoded constants absent; candidate with no disagreement has
EIG 0 and is never selected while EIG>0 exists.
Baselines: hardcoded-EIG heuristic (fixed probe priority by source-kind
constants 0.9/0.75/0.65/0.6 mapped to |x| bands, research-loop formula
weights), random probe, shuffled-state (survivor set from another task
same family), oracle selector (max true entropy reduction, upper bound,
descriptive). Equal probe budget cap 12/task all arms.
Criterion: native mean actual (queries + selection evaluations/1000,
registered exchange rate disclosed; queries also reported raw) at
least 20% fewer than both random and hardcoded arms in each family,
and resolution rate >= each baseline. Raw queries criterion also
reported; if eval-exchange criterion passes but raw queries do not,
label is narrowed and disclosed.
Label if pass: PARTIALLY VERIFIED scoped (measured-EIG selection in
declared program families); else NOT VERIFIED. Stage C general
unchanged. Existing runtime hardcoded EIG remains the honest baseline.

## 6. F4 — Outcome analysis and correction (stage D)

Setup: 5 planted cases x 2 seedings. Each case: accepted hypothesis is
a program fitting training points but false on sealed truth (different
family member); candidate probe pool includes refuting probes
(disagreement points). Loop unattended: F3 measured-EIG selection
(budget 8 probes), outcome vs pre-stated refutation condition
(prediction mismatch at probed x), revision = re-induction survivor
set from all evidence, successor hypothesis provenance-linked to
refuting evidence id, retest on 10 fresh hashed held-out points.
Criterion: closed-loop correction (refutation detected, successor
exact on fresh held-out, provenance link present, no silent edit —
original retained) on >= 8/10 total and >= 3/5 per seeding;
false-acceptance (accepted successor later refuted on fresh seeds) = 0.
Controls: no-correction frozen arm (must fail retest), subset-acceptance
descriptive arm (accepts on training subset; inflation shown, banned
as evidence), llm NOT RUN.
Label if pass: PARTIALLY VERIFIED scoped (closed-loop correction in
declared families); else NOT VERIFIED. Stage D general NOT VERIFIED.

## 7. F5 — Detect flaw in own conclusion (stage D/F)

Per seeding (a,b): 12 concluded-result records, 6 with one planted flaw
each — (i) shuffled control solved above bound (fallback leak),
(ii) seed-block correlation (distinct truth params << n),
(iii) degenerate gate count vs truth mass (constant arm score = mode
mass), (iv) aggregate rate hiding per-family concentration,
(v) unexercised mechanism (exercised count 0, clean headline),
(vi) subset acceptance labelled proven — and 6 clean records
(including genuine negatives). Flaw type names are not in solver input;
records carry raw numbers only (per-family rates, control scores,
exercised counts, distinct params, acceptance scope, mode mass).
Native arm: generic recomputation audit — six statistical checks
recomputed from raw fields (control-vs-bound, distinct/n ratio,
constant-vs-mode, max family share of failures, exercised minimum,
scope-vs-label), each flag emitting defect id + evidence values.
Declared honestly: check rules are Pax-authored scaffolding encoding
known flaw classes; a pass shows mechanism-assisted audit, not native
flaw understanding.
Baselines: static checklist (3 checks: i, v, vi in seeding a; rotated
to ii, iii, iv in seeding b), shuffled-history (raw fields permuted
across records), external reviewer = current practice, reported
separately, not run as an arm.
Criterion (both seedings): >= 5/6 flaws detected with correct defect
id, <= 1/6 clean falsely flagged, and native detection strictly above
checklist on rotated-out types in seeding b. Shuffled bound: correct
detections <= 2/6.
Label if pass: PARTIALLY VERIFIED scoped mechanism-assisted audit;
native flaw understanding NOT VERIFIED regardless. Else NOT VERIFIED.

## 8. F6 — Improve learning strategy (stage F)

History: F3 task outcomes (training families quadratic/abs-linear).
Native arm proposes ONE bounded change by selecting from a declared
parameter menu {cost-weight 0, 0.1, 0.3} x {tie-break smallest-|x|,
largest-EIG-then-random} based on which setting would have minimized
history cost (recomputed from history records, provenance-linked),
with stated prediction (registered before A/B: chosen setting reduces
mean cost >= 15% vs fixed on fresh family) and mechanism.
A/B on fresh family step-linear a*(x>=b)+c*x+d (declared ranges in
code) and second fresh seed set of same family, 16 tasks each,
F3 accounting, budget 12 probes/task. Arms: native-chosen setting,
fixed setting (cost-weight 0.1, smallest-|x|), random-parameter-change
(same menu, seeded random choice), human/Pax-proposed arm NOT RUN
separately (menu itself is Pax scaffolding, declared).
Criterion: native mean cost >= 15% below fixed OR >= +4 tasks resolved
at equal budget, in both seed sets, false acceptance (resolved to
wrong survivor) not increased vs fixed, and native strictly better
than random-change arm mean. Full-design only; subset acceptance banned.
Label if pass: PARTIALLY VERIFIED scoped (history-based selection among
declared settings; not strategy invention). Else FAILED/NOT VERIFIED
as labelled; stage F general remains FAILED as labelled (subset
proven_improvement on main) until PR #75 guard + Instinct review.

## 9. OOG discovery reproduction

Clean rerun first: exact a8a6b5c files (lib.mjs/generator.mjs hashes
pinned in results provenance) copied to scratch, node test.mjs,
run.mjs, verify.mjs on original seeds 20261701-08 + controls
20261711-14. Comparison number-for-number on deterministic fields
(solved/grid/held-out/gate/evals); timestamps/wall/memory excluded and
named. Mismatch on deterministic fields = original claim downgraded
NOT VERIFIED until explained; no fresh-seed result presented as original.
Replication: 32 tasks, original families x8, hashed seeds above, same
lib.mjs/generator.mjs byte-identical (sha256 recorded), wrapper runner
only replaces seed/family lists. Arms: native_discovery,
shuffled_native, empty_native, retrieval_only, supplied_exhaustive;
random_synthesis/supplied_guided/memorization NOT RUN in replication
(cost; original values stand as recorded, disclosed narrowing);
llm NOT RUN. Caps 20M evals + 120 s per arm per case, actuals counted.
Certification per case exhaustive 45,969 G0 programs; degenerate
in-grammar collapse disclosed and scored under G7 (certificate fail).
Criterion: grid-equivalent (961/961) + held-out 40/40 on >= 20/32
pooled AND >= 4/8 in every family, final false acceptance <= 1/32,
false abstention reported vs original 2/8, per-family Wilson95,
structural recovery reported separately (expected low; grid success
is not structural recovery). Below criterion = claim narrowed or
NOT VERIFIED as scoped, negative kept, original 6/8 preserved.
Label unchanged until Instinct review: at most PARTIALLY VERIFIED
scoped; general native learning NOT VERIFIED.

## 10. Deliverables and decision

Raw results JSON with provenance inside (prereg hash/commit, impl
commit, seed formulas, environment node version, timestamps, per-arm
actual costs, gate figures first), evidence MD, verify script,
Instinct package item29 (next unclaimed, verified before packaging),
daily sprint 9-point report, cycle-state update, single NEW enabled
continuation for Day 7 evidence consolidation/assessment (Dec 26)
verified via status and started immediately if possible without
duplicating an active cycle. Integration decision recorded:
CONSOLIDATE evidence branch-local stacked; no merge candidate until
Instinct item29 + separate integration decision behind default-off flag.
