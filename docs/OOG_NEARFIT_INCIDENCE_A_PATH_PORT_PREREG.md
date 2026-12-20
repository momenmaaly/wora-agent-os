# OOG near-fit incidence + variant A path port — pre-registration

Frozen before any A-path port code in this cycle. No merge to
main, no activation, no production/config change, no spending,
planner shadow dormant, cognitive loop default-off, integrity
branches untouched, no external publication. Measured runtime
use remains gated on Instinct items 11-21 and momen's merge
decision. PR #74 is high-risk: no merge on Pax authority.

Verified first, 2026-12-20 EET: PR #69
`research/sealed-substrate-kernel` head
4256aaa448b1024f90a996f1e759a0b3b5d2f40a, check runs total 27,
latest-per-name 14/14 success. PR #74
`integration/cognitive-loop-v1` head
26ff08b25be7b27b51dcacffd49abc99f6d6b7cb, check runs total 27,
latest-per-name 14/14 success. This reconciles the handoff
note that CI on 4256aaa/26ff08b was still in progress: final
state is green on both exact heads, no in-branch fix needed.

Prior state (item20/item21): variant B PARTIALLY VERIFIED
scoped as registered (gate 448/448 excess-over-mode,
invariants 912/912, OOG stage-1 false acceptance 4/80, clean
exact ambiguity 1/224 resolved truth 40/40, noisy near-fit
4/128 resolved 4/4, OOG B final false acceptance 1/80 Wilson
[0.0022, 0.0675] idx69 S3 path A identical, OOG near-fit
0/80 unexercised, clean 224/224, noisy B 128/128 vs A
124/128, continual 16/16+16/16, queries B 3136 vs A 3104).
PR #74 26ff08b consolidated only the near-fit trigger into
`evaluateProgramAcceptance` behind default-off
`WORA_COGNITIVE_LOOP`; variant A exact-ambiguity and
octant-adaptive S3 paths were not ported, so the integrated
entry is not B as a whole. General native learning NOT
VERIFIED; storage, retrieval, acquisition, and native
learning remain four distinct capabilities, infrastructure
and cognitive progress reported separately. This cycle
tests an acceptance mechanism (acquisition of probe
evidence), not storage, retrieval, or native learning.

## Design input: OOG near-fit incidence (disjoint domain)

Disclosed design input only, run before this registration
was frozen and before any port code. Hashed seeds
seed(family, i) = uint32BE(first 4 bytes of
SHA-256("wora-oog-nearfit-incidence-v1:" + family + ":" + i)),
disjoint from the prior incidence domain
`wora-acceptance-incidence-v1` and from every experiment
domain. Stage-1 status and truth parameters only: no
held-out outcome, no probe, no final acceptance, no seed or
count selected based on any outcome. Sample: 4096 tasks per
OOG family, 16384 stage-1 searches total (design-input
cost, not folded into any arm evaluations). Near-fit
trigger as registered for B: signatureMargin = 0 AND
meanAbsError in (0, 0.5] AND at least 2 distinct signatures
among candidates tied at the best totalAbsError AND not
signatureGradedAccept. Note meanAbsError <= 0.5 over 36
examples is totalAbsError <= 18.

- Overall: near-fit trigger 0/16384, Wilson95
  [0, 0.000234]. Stage-1 acceptance 579/16384 (all
  step_select). Margin-0 cases 2558/16384, and every one
  has totalAbsError >= 37 (minimum 37, p10 92, median
  228): margin-0 with totalAbsError <= 18 is 0/16384,
  19-27 is 0/16384, 28-36 is 0/16384. MeanAbsError <= 0.5
  with margin 0 is 0/16384; all 579 mean<=0.5 cases have
  signatureMargin >= 1.
- cubic_cross 0/4096 (Wilson95 upper 0.000937), stage-1
  accept 0/4096, margin-0 1186/4096, margin-0
  totalAbsError min 639, min totalAbsError 546.
- abs_diff 0/4096 (upper 0.000937), stage-1 accept
  0/4096, margin-0 538/4096, margin-0 totalAbsError min
  37, min totalAbsError 22.
- step_select 0/4096 (upper 0.000937), stage-1 accept
  579/4096, margin-0 384/4096, margin-0 totalAbsError
  min 47, min totalAbsError 0.
- mod5_linear 0/4096 (upper 0.000937), stage-1 accept
  0/4096, margin-0 450/4096, margin-0 totalAbsError min
  69, min totalAbsError 60.

Combined with the prior disjoint incidence sample (OOG
near-fit 0/320, margin-0 mean>0.5 38/320) and the B
experiment itself (OOG near-fit 0/80), the trigger has
never fired on an OOG truth in 16784 stage-1 searches.

Decision, priced before data: this is not claimed as a
structural-zero proof — abs_diff reaches totalAbsError 22,
so a rarer configuration is not excluded. It is too low
to exercise. At the Wilson95 upper rate 0.000234 overall,
expecting even 3 triggers (the exercised minimum style of
item20) needs about 12,800 OOG tasks; per family at the
0.000937 upper bound it needs about 3,200 tasks of one
family. At the point estimate the expected count is 0 at
any feasible count, and gate units, shuffled controls, and
compared searches scale with tasks. A fresh-seed B-vs-A
OOG near-fit falsifier at any count comparable to prior
cycles (OOG 80) would be unexercised with probability
indistinguishable from 1 and would spend the cycle
re-measuring stage-1 acceptance. The registered branch
therefore applies: report the incidence evidence and
pre-register the A-path port into PR #74 instead. The
OOG near-fit path stays labelled unexercised (0/80 in B,
0/16384 incidence); no label upgrade is possible from
this cycle.

## Registered port: integrated entry becomes B as a whole

One append-only unit in
`api-server/src/os/substrate-learning.ts` plus the
`evaluateProgramAcceptance` entry in
`api-server/src/os/cognitive-loop.ts`, behind the existing
default-off `WORA_COGNITIVE_LOOP` only. Existing exported
functions (`induceProgramActiveDiscrimination`,
`induceProgramNearFitAmbiguity`, stage-1 and earlier
entries) are not modified; the new entry is additive and
rollback is reverting the port commit (flag-off behaviour
identical either way).

New entry `induceProgramAcceptanceB(examples, oracle,
excludedInputs)` implements variant B exactly as registered
in docs/ACCEPTANCE_FALSIFIER_PREREG.md (PR #69 prereg
6eb5136), with frozen stage 1
(`induceProgramSignatureGraded`, meanAbsError <= 0.5 AND
signatureMargin >= 1):

- Stage-1 acceptance: S3 octant-adaptive probing, clean
  oracle, pool [-6,6]^2 minus acquisition and
  caller-excluded inputs, up to 4 signature-distinct rivals
  ordered by totalAbsError, complexity, enumeration index
  (first candidate per distinct probe-grid signature,
  accepted signature excluded), summed rival disagreement
  scoring, round 1 one probe per octant
  (x>=0, z>=0, x>=z) in score order with fill accounting,
  same-octant follow-up up to 8 more iff any round-1 probe
  error > 0 (fill from remaining pool if the error octants
  hold fewer than 8), max 16 counted queries, finalAccept
  iff probes in {8, 16} AND probeMeanAbsError <= 0.5.
  This replaces, inside `evaluateProgramAcceptance` only,
  the previous summed [-10,10]^2 stage-1 probing; the
  legacy active entry itself is unchanged and remains
  available. The `options.poolBound` parameter of
  `evaluateProgramAcceptance` no longer reaches the
  mechanism (B's pool is fixed at [-6,6]^2 as registered);
  it is retained in the signature for call compatibility
  and ignored, and a test pins that.
- Exact-ambiguity trigger (variant A, unchanged): status
  ambiguous_exact_fits AND meanAbsError = 0 AND
  signatureMargin = 0 AND distinctExactSignatures >= 2 AND
  not signatureGradedAccept. Representatives:
  lowest complexity, then enumeration index, per distinct
  exact-fit signature, ordered by complexity then index.
  Exactly 8 counted clean-oracle pair-separating probes in
  [-6,6]^2 minus acquisition/excluded inputs, greedy
  maximum newly-separated pairs, then maximum spread,
  then lexicographic input, selected before any oracle
  answer. FinalAccept iff probes = 8 AND exactly one
  representative exactly consistent with all probe
  answers; accepted program is that survivor.
- Near-fit trigger (variant B, unchanged from 26ff08b):
  signatureMargin = 0 AND meanAbsError in (0, 0.5] AND at
  least 2 distinct tied-best signatures AND not
  signatureGradedAccept; same representatives, probe
  selection, and unique-exact-survivor rule as the
  exact-ambiguity path.
- Any other abstention spends zero probes, finalAccept
  false.

Result type extends the near-fit result with path
'stage1_octant' | 'exact_ambiguity' | 'near_fit' |
'abstain', ambiguity trigger/representatives/survivors/
reason/pairs/accounting fields, and probe round/follow-up/
fill accounting. Counters in cognitive-loop.ts gain
acceptanceAmbiguityTriggers, acceptanceAmbiguityAccepts,
and acceptanceOctantFollowups, incremented flag-on only.

Accounting disclosures, fixed before code: rival/ambiguity/
near-fit search re-scores the full grammar and is counted;
signature evaluations count every candidate actually signed
in this implementation (the lab runner counted
representatives only from precomputed signatures, as
already disclosed for the near-fit port); probe selection
evaluations count pool points times (1 + rivals) on the
octant path and pool points times representatives on the
pair-separating paths; oracle queries are acquisition
cost, never held-out. Outcomes and probe selection must
mirror the registered runner exactly on recorded cases
(below); evaluation counts may differ only by the
signature-counting disclosure.

## Acceptance (engineering consolidation; no research label change)

1. Mirror recorded B cases exactly (examples regenerated
   from the registered seed domain, outcomes compared to
   the landed raw results, sha256 5cc0c311):
   - Clean idx60 exact ambiguity: path exact_ambiguity,
     representatives modular [3,2,0,13,0] and
     [3,2,-1,13,1], 8 probes exactly as recorded
     (-6,-4), (-5,1), (-4,6), (-3,-2), (-2,3), (-1,-5),
     (0,0), (1,5), unique survivor [3,2,-1,13,1],
     finalAccept true, accepted program changed.
   - OOG idx69 stage-1 acceptance: path stage1_octant,
     program gated [2,1,2,0], follow-up triggered, 16
     probes exactly as recorded, probeMeanAbsError
     0.4375, finalAccept true. This reproduces the one B
     final false acceptance on OOG; it is pinned in a test
     as a known false acceptance, not hidden.
   - Noisy idx22 near-fit case already pinned at 26ff08b
     still resolves identically through the new entry.
2. Flag-off equivalence: `evaluateProgramAcceptance`
   returns null, oracle uncalled, counters and store
   unchanged, on stage-1-accept, exact-ambiguity, and
   near-fit examples. Flag-on shadow counted only; nothing
   stored as learned; planner shadow dormant.
3. Zero-spend abstention: an abstention outside every
   registered trigger spends 0 oracle queries,
   finalAccept false.
4. Mirror tests for substrate-learning and cognitive-loop
   pass locally; typecheck strict +
   noUncheckedIndexedAccess clean locally; CI read on the
   exact final PR #74 head before reporting, labelled not
   verified if unreadable. A red check is fixed only
   in-branch.
5. No label change: B stays PARTIALLY VERIFIED scoped as
   registered on PR #69, OOG near-fit unexercised,
   general native learning NOT VERIFIED. The port makes
   the integrated mechanism identical to B as a whole
   (modulo the accounting disclosure); it is not a
   re-verification and not activation. Measured use stays
   gated on Instinct items 11-21 and momen's merge
   decision.

Falsifiers: any recorded-case probe/outcome mismatch;
flag-off counter/oracle/store movement; probes outside
[-6,6]^2 or on an unregistered path; follow-up without a
round-1 error or missing after one; acceptance with
survivor count other than 1 on ambiguity/near-fit paths;
queries > 16; typecheck or CI red on the exact head left
unfixed in-branch.

## Files and landing order

This preregistration alone first on PR #74 branch. Then
the port: `api-server/src/os/substrate-learning.ts`,
`api-server/src/os/cognitive-loop.ts`, tests
`api-server/src/os/substrate-learning.test.ts` and
`api-server/src/os/cognitive-loop.test.ts`, evidence
`docs/OOG_NEARFIT_INCIDENCE_A_PATH_PORT_EVIDENCE.md`;
PR #74 comment gate-first with exact incidence numbers,
mirror results, and labels unchanged. Instinct package
item22; independent review required, no verdict claimed.
