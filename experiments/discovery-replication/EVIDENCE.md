# EVIDENCE — discovery replication (bounded-scan diverse beam, fresh seeds)

Repo `momenmaaly/wora-agent-os`, planned branch
`research/discovery-replication` stacked on the landed head of
`research/discovery-search-redesign` (at `8f31b7f` before its payloads
land; PR #83). Preregistration: `PREREG.md` sha256
`962fbcb47b96c69bda7d2dcb942ce7f4767222ed62574eb8959350b93cec1452`
(17,704 B), frozen 2026-12-24 before replication code/data;
design-input pricing on separate domain
`wora-discovery-replication-design-v1` disclosed in PREREG §1
(abs_bilinear truth coefficients in learner range only 52/96 design
draws, lowest guard incidence; prior v2 shuffled scanned up to
125,075/task, budget_exhausted 4/84; scan bound S=2048/depth =
32x beamWidth caps signature evaluations at 368,640/task; no learner
arm run in design pricing). One mechanism change vs prior cycle:
bounded signature scan (fill from already-scanned skipped candidates,
no second signature charge); abs guard strengthened 12 -> 24 tasks,
floor 12/24 same rate; discovery-only scope (pipeline ECC attribution
not re-run, prior label unchanged, noisy excluded). Verification
vehicle only. No merge to main, no activation/deployment/production/
spending/publication/secret/irrecoverable deletion. Planner Shadow
dormant, cognitive loop default-off, sequence integrity untouched,
llm NOT RUN (never simulated). Instinct item33.

Landing note: discovery payloads land first, then this replication
stacked on the landed discovery head, frozen order prereg alone,
code/evidence, raw results (prepared manifests in hidden_files/).
Prior-cycle prereg pushes were service-restart interrupted and runs
proceeded locally before landing confirmed, so commit ordering alone
does not prove prereg-before-data for either cycle; provenance rests
on the frozen prereg hashes recorded in results.json provenance, and
the label ceiling reflects that. CI on the exact landed head is
reported in the PR comment / Instinct item33 package once landed;
until then CI for this branch is NOT VERIFIED.

## Gate-first exact numbers (before arm accuracy)

- G1 PASS: OOG certificates 96/96 (0/45,969 G0 matches each).
- G2 PASS: overlap 0, exact-key 0, probe violations 0 (also after
  claim phase), constant training 0, shuffle permutation failures 0,
  seed audit 192 derived seeds recomputed/distinct per kind.
  Distinct params: cubic 12/12, abs 24/24, maxmin 24/24, quartic
  12/12, step guard 23/24; excluded degenerate draws 0 everywhere.
- G3 PASS: shuffled_diverse solved 0 and false acceptance 0 in every
  family; empty mean excess-over-mode pooled -0.050781 (bound
  <=0.025), per-family max -0.039583 (bound <=0.05); supplied solved
  0 and accepted 0 in every family (bound <=1/family).
- G4 PASS: max discovery evaluations 16,437,150/20,000,000; max
  discovery wall 9,399.4/120,000 ms; oracle queries 0 everywhere
  (cap 0); total counted evaluations 6,311,962,337/7,000,000,000
  envelope (certificates 512,928,857, wrong-library construction
  16,084,242 included); wall 2,913,738.2 ms; peak RSS 614,903,808 B.
  Scan bound: shuffled budget_exhausted 0/96 (prior v2 4/84),
  shuffled scan truncations 80 across 28/96 tasks, max scanned/depth
  2,048 = bound (bound binds on gate arm, labelled tested); claim
  diverse_bounded truncations 0 tasks, max scanned/depth 1,808
  (bound does not bind on claim tasks on this seed set). Evaluation/
  wall caps do not bind for any arm.
- G5 PASS (exercised): maxmin diverse beam diverged from old 24/24
  (min 8), cap-skip tasks 24/24 (min 8; cap skips maxmin 9,584,
  signature evaluations 577,728), old-beam abstentions 11/24 (min 4),
  old-ranking replica matched frozen `nativeDiscovery` 24/24
  (status, program, evaluations).

## Discovery sub-test (96 tasks, fresh domain wora-discovery-replication-v1)

Per family solved (accepted = solved, false acceptance 0 everywhere):
- maxmin_square (24): diverse_bounded 17/24 (Wilson95 [0.508,0.851]),
  old_beam 13/24 ([0.351,0.721]), diverse_uncapped 17/24 descriptive,
  reuse_canonical 12/24 descriptive (structural 12/24),
  wrong/random/shuffled/supplied/empty/retrieval 0. Structural
  recovery diverse 0/24, old 0/24 (grid success is not structural).
- cubic_mixed (12): bounded 12/12, old 12/12, uncapped 12/12,
  reuse 6/12.
- abs_bilinear (24, strengthened): bounded 13/24 ([0.351,0.721]),
  old 13/24, uncapped 13/24, reuse 15/24 descriptive (structural
  15/24, above diverse — reuse attribution, not discovery).
- quartic_interaction (12): bounded 11/12, old 10/12, uncapped
  11/12, reuse 4/12.
- Pooled target+guard (72): bounded 53/72, old 48/72, uncapped
  53/72, FA 0/72 both claim/comparator.
- step_select guard (24): bounded 0 accepted, success (correct
  abstention) 24/24, FA 0; old also 0 accepted. Wrong/random/
  shuffled 0 accepted.
- Bounded vs uncapped: identical solved/program/evaluations on all
  72 target+guard tasks (0 differing); the scan bound changed no
  claim outcome on this seed set — its measured effect is on the
  shuffled gate arm (truncations 80, budget_exhausted 0/96 vs prior
  4/84), i.e. a cost control, not a capability change here.
- Evaluations pooled (96 unless noted): diverse_bounded
  1,311,583,965 (signature evaluations 3,074,544 included, scanned
  85,404, cap skips 58,524), old_beam 1,328,103,176,
  diverse_uncapped 925,289,637 (72 tasks), shuffled_diverse
  1,555,508,736 (signature 11,543,976; scanned 320,666; truncations
  80), wrong_lib_diverse 60,228,288, random_lib_diverse 60,846,156,
  reuse_canonical 51,442,872 (+45,020,896 carried acquisition fixed
  cost, not re-spent), supplied 158,868,864. Oracle queries 0 every
  arm. Wall pooled: bounded 677,304.8 ms, old 685,915.6 ms (no
  efficiency claim registered or made).

Criteria: floors PASS (maxmin 17>=12/24, cubic 12>=6/12, abs
13>=12/24, quartic 11>=6/12, pooled 53>=45/72, FA 0<= bounds, step
guard success 24>=20/24), improvement PASS (17 > old 13, exercised
24/24 divergence). **Discovery replication claim PARTIALLY VERIFIED
scoped (bounded-scan residual-signature-diverse beam retention,
designer discovery families, clean examples, fresh-seed
replication).** Notes, not upgrades: old_beam already met the maxmin
floor (13/24) and pooled floor (48/72) on this seed set, as in v2;
the advantage rests on strict maxmin improvement 17 vs 13 and pooled
53 vs 48 under equal caps with signature computation counted. Abs
guard met its strengthened floor (13/24) but with no diverse
advantage over old (13/24) and below descriptive reuse (15/24); the
abs weakness is replicated as a floor-level guard, not repaired.
Prior labels are not retroactively upgraded; this is the same scoped
ceiling as the prior cycle, now on a second fresh seed set.

## Labels and capability separation

- Discovery retention replication: PARTIALLY VERIFIED scoped as
  above. Pipeline ECC veto: not re-run; prior PARTIALLY VERIFIED
  scoped criterion-consistent label unchanged, clean-only, noisy
  excluded.
- Storage: NOT SCORED here (no store written). Retrieval: control
  only (0 solved everywhere), infrastructure. Acquisition: NOT
  SCORED here (oracle queries 0); autonomous acquisition NOT
  VERIFIED. Native learning: scoped discovery label above only;
  general native learning NOT VERIFIED; general autonomous research
  NOT VERIFIED. Infrastructure vs cognitive and native vs external
  separated: Pax signature-rule/scan-bound design, supplied
  grammar/library, canonical reuse (37/96 pooled descriptive) are
  scaffolding/external, never blended into native scores. Nothing
  here is evidence of Native AGI, runtime integration, or activation
  authorisation.

## Reproduction

`node test.mjs` (ALL TESTS PASS, smoke domain only),
`node run.mjs` (writes results.json, gate-first log run.log, ~49 min),
`node verify.mjs` (21/21 checks, ALL CHECKS PASS). results.json
sha256 `ec1fe4214e827e55e7381e16cc949611014fb5221fec1887ea38292e81cd204b`,
875,890 B; run.log sha256
`18afc3bfc1b202c1bcbdd4bcb885a36a8aac976abfe410d13e17a192f6a36665`,
31,575 B. Code sha256: lib.mjs `c41d1a68...` (byte-identical prior
staging lib), generator.mjs `17ef25ae...`, diverse.mjs `52599174...`,
run.mjs `79dbb834...`, test.mjs `2c359829...`, verify.mjs
`c1cb626a...`. Smoke artifacts results-smoke.json/run-smoke.log are
never evidence. Run provenance in results.json: started
2026-12-24T16:30:10.641Z, finished 2026-12-24T17:04:06.431Z, node
v24.22.1, 4 cpus, seed domain `wora-discovery-replication-v1`.
