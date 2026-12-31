# OOG near-fit incidence + variant A path port — evidence

Preregistration: docs/OOG_NEARFIT_INCIDENCE_A_PATH_PORT_PREREG.md
(sha256 59b5b64b373193e7ccbacd2a1fbea12399c9f5d4e2a1ef4e09f67569eb16d3d2,
11,927 B), landed alone as 8a43fa8 on PR #74 before port code.
Heads verified first: PR #69 4256aaa and PR #74 26ff08b,
latest-per-name CI 14/14 success each (final state, reconciling
the in-progress handoff note). No merge, activation,
deployment, production/config change, or spending; planner
shadow dormant; cognitive loop default-off.

## Gate first (unchanged, item20)

Gate 448/448 excess-over-mode (excess max 0.20625, pooled
excess -0.0653041295, pooled mean 0.0543945313; old statistic
descriptive 5/448), invariants 912/912. B PARTIALLY VERIFIED
scoped as registered; general native learning NOT VERIFIED;
storage, retrieval, acquisition, and native learning separate.

## OOG near-fit incidence (design input, disjoint domain)

Domain wora-oog-nearfit-incidence-v1, 4096 tasks per OOG
family, 16384 stage-1 searches, stage-1/truth only, no
held-out/probe/final outcome: near-fit trigger 0/16384,
Wilson95 [0, 0.000234]; per family cubic_cross 0/4096,
abs_diff 0/4096, step_select 0/4096, mod5_linear 0/4096
(each Wilson95 upper 0.000937). Stage-1 acceptance 579/16384
(all step_select 579/4096; other families 0/4096). Margin-0
2558/16384, every margin-0 totalAbsError >= 37 (min 37,
p10 92, median 228) against the trigger threshold
totalAbsError <= 18; margin-0 total 19-27: 0, 28-36: 0.
Per-family margin-0 minima: cubic_cross 639, abs_diff 37,
step_select 47, mod5_linear 69. Not a structural-zero proof
(abs_diff min totalAbsError 22); too low to exercise: at the
Wilson upper rate, expecting 3 triggers needs about 12,800
OOG tasks (about 3,200 of one family at its upper bound).
No fresh-seed OOG near-fit falsifier was run; the path stays
unexercised (0/80 in B, 0/16384 incidence, 0/320 prior
incidence). No label upgrade.

## Port (append-only, flag-off)

`induceProgramAcceptanceB` appended to
api-server/src/os/substrate-learning.ts; existing entries
unmodified. `evaluateProgramAcceptance` in
api-server/src/os/cognitive-loop.ts now calls it behind the
existing default-off WORA_COGNITIVE_LOOP only, with new
counters acceptanceAmbiguityTriggers/Accepts and
acceptanceOctantFollowups; options.poolBound retained for
call compatibility and ignored (B pool fixed [-6,6]^2).
Stage-1 acceptance: S3 octant-adaptive (round 1 one probe
per octant, same-octant follow-up up to 8 more iff a
round-1 error > 0, max 16 queries, finalAccept iff probes
in {8,16} and probeMeanAbsError <= 0.5). Exact-ambiguity
and near-fit triggers: exactly 8 pair-separating probes,
unique exact survivor only. Other abstentions: zero probes.
Accounting disclosure as preregistered (signature evaluations
count every candidate actually signed).

Mirror recorded cases exact (held-out inputs excluded from
pools as the registered runner passed them; pool sizes
120/122 as recorded):
- Clean idx60: path exact_ambiguity, representatives modular
  [3,2,0,13,0] / [3,2,-1,13,1], probes (-6,-4), (-5,1),
  (-4,6), (-3,-2), (-2,3), (-1,-5), (0,0), (1,5), unique
  survivor truth, finalAccept true, program changed.
- OOG idx69: path stage1_octant, gated [2,1,2,0], 16 probes
  exactly as recorded, follow-up triggered, fill 2,
  round1 mean 0.375, probeMeanAbsError 0.4375, finalAccept
  true — the one B OOG final false acceptance, pinned.
- Noisy idx22 near-fit case resolves identically through
  the new entry; zero-spend abstention pinned.
- Flag-off equivalence test-proven on stage-1-accept,
  exact-ambiguity, and near-fit examples (null, oracle
  uncalled, counters/store unchanged); flag-on shadow
  counted only, nothing stored as learned.

Mirror tests substrate-learning + cognitive-loop 27/27 pass
locally; tsc strict + noUncheckedIndexedAccess clean locally
(authoring mirror). CI on the exact final head is read before
reporting and stated in the PR comment; if unreadable it is
labelled not verified there.

Labels unchanged: B PARTIALLY VERIFIED scoped as registered
on PR #69, OOG near-fit unexercised, general native learning
NOT VERIFIED. Integrated entry is now B as a whole modulo
the accounting disclosure; not a re-verification, not
activation. Measured use gated on Instinct items 11-21 +
momen merge decision (PR #74 high-risk, no merge on Pax
authority). Rollback: revert the port commit; flag-off
behaviour identical either way. Instinct item23 (the
preregistration said item22; the parallel sprint B/C design
package was filed as item22 first, so this package is item23
to avoid a numbering collision).
