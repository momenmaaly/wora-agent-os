# EVIDENCE — step_select/maxmin acceptance-and-discovery repair (ECC)

Repo `momenmaaly/wora-agent-os`, branch
`research/acceptance-discovery-repair` stacked on
`research/autoresearch-day6` `e1a6f5a` (PR #82). Preregistration
`PREREG.md` sha256
`b378aa63e32a85bd95d7e7dd984306ffba72a7f0ac765e1f9baa4df535729edb`,
22,207 B, frozen before implementation/data; design-input pricing on
separate domain `wora-acceptance-discovery-design-v1` disclosed in
prereg §1 (step stage-1 17/96, old final 4/96; maxmin old discovery
10/24). Verification vehicle only. No merge to main, no
activation/deployment/production/spending/publication/secret/
irrecoverable deletion. Planner Shadow dormant, cognitive loop
default-off, sequence integrity untouched, llm NOT RUN (never
simulated). Instinct item31.

Landing note: branch created at `e1a6f5a`; prereg-alone push attempts
were repeatedly service-restart interrupted with head re-verified
unchanged at `e1a6f5a` after each attempt, so implementation and the
run proceeded locally before the prereg push confirmed at `dce0e5b`.
Landing order (prereg alone `dce0e5b`, then code/evidence, then raw
results) is preserved, but commit ordering alone does not prove the
prereg preceded local data generation; provenance rests on the
frozen prereg hash above recorded in results.json provenance, and
the label ceiling already reflects that. CI on the exact landed
head is reported in the PR comment / Instinct item31 package.

## Gate-first exact numbers (before arm accuracy)

- G1 PASS: OOG/T2/discovery certificates 204/204 (0/45,969 G0
  matches each), in-grammar G0 certificates 64/64 (>=1 exact match).
- G2 PASS: overlap 0, exact-key 0, probe violations 0, constant
  training 0, shuffle permutation failures 0, seed audit 632 derived
  seeds recomputed/distinct per kind.
- G3 PASS: shuffled_ecc solved 0 and false acceptance 0 in every
  family both sub-tests; empty mean excess-over-mode pooled
  acceptance -0.052893, discovery -0.048512 (bound <=0.025), per
  family max -0.026562 (bound <=0.05); supplied abstained on every
  T2/discovery task, solved 16/16 per clean G0 family.
- G4 PASS: max acceptance evaluations 3,361,693/6,000,000; max
  discovery 16,092,366/20,000,000; max discovery wall 7,619.7/
  120,000 ms; max oracle queries 16/16 (oracle cap binds, labelled
  tested; evaluation caps do not bind); total counted evaluations
  7,937,637,330/8,000,000,000 envelope; wall 1,741,466.4 ms.
- G5 PASS (both exercised): step_select stage-1 accepts 8/48
  (min 3); maxmin ECC beam diverged from old beam 24/24 (min 8),
  old-beam abstentions 14/24 (min 4); old-ranking replica matched
  frozen `nativeDiscovery` on 24/24 maxmin tasks (status, program,
  evaluations).

Prereg arithmetic discrepancy, disclosed: prereg §5 pooled discovery
floor was written ">=45/72" but target+guard n is 24+36=60, not 72.
The runner applied >=45/60 (rate 0.75, stricter than the intended
0.625 rate, which would be >=38/60). ECC pooled solved 4/60 fails
under either reading; no outcome depends on the discrepancy. The
per-family floors/bounds were applied exactly as registered.

## Acceptance sub-test (216 tasks)

Per family (solved / accepted / false acceptance):
- step_select (48): old_b 0/2/2, ecc_b 0/0/0, stage-1 accepts 8,
  supplied 0/0/0, shuffled_ecc 0/0/0, empty 0, retrieval 0.
  Oracle queries old/ecc 128 each; evaluations old 94,911,469,
  ecc 94,913,325 (extra 1,856 = re-scoring).
- cubic_cross (24): old_b 0/0/0, ecc_b 0/0/0.
- abs_diff (24): old_b 0/0/0, ecc_b 0/0/0.
- mod5_linear (24): old_b 0/0/0, ecc_b 0/0/0.
- Pooled T2 (120): ecc_b false acceptance 0/120, old_b 2/120,
  stage-1 false accepts 8 (step_select; guard families stage-1
  accepts are in results rows).
- Clean G0 (16/family): ecc_b solved 16/16 every family, 64/64
  pooled, false abstention 0; old_b identical 64/64.
- Noisy G0 descriptive (8/family): old_b solved 8/8 every family
  (32/32), ecc_b solved 0/8 every family (0/32), false acceptance 0
  both. The registered clean-only cost is total on this noise level:
  ECC acceptance abstains on every noisy task whose training error
  is nonzero, as constructed.
- Controls pooled acceptance: shuffled_ecc 0/216, shuffled_old
  0/216, empty 0/216, retrieval 0/216, supplied 64/216 (clean G0
  only). Evaluations pooled: old_b 539,735,447, ecc_b 539,744,119,
  oracle 896 each; supplied 357,459,552; shuffled_ecc 367,758,971.

Criteria: bounds PASS (ecc step FA 0<=2/48, guard 0<=1/24, pooled
0<=2/120), veto PASS (0 < stage-1 8, exercised), G0 preservation
PASS. But old_b already met every bound on this seed set (step FA
2/48 = bound, pooled 2/120), so per the frozen narrowing rule:
**acceptance repair PARTIALLY VERIFIED scoped (criterion-consistent;
repair advantage over old B NOT VERIFIED on this seed set)**, scoped
to clean examples. The veto itself is exercised and exact: all 8
stage-1 false accepts and both old final false accepts are rejected,
with zero clean in-grammar loss and total noisy loss.

## Discovery sub-test (84 tasks)

Per family solved (accepted = solved, false acceptance 0 everywhere):
- maxmin_square (24): ecc_beam 1/24, old_beam 10/24,
  reuse_canonical 13/24 (descriptive reuse, structural recovery
  13/24), wrong_lib_ecc 0/24, random_lib_ecc 0/24, shuffled_ecc
  0/24, supplied/empty/retrieval 0. ECC statuses: exact 1,
  no_exact_fit 23; old: exact 10, no_exact_fit 14. Structural
  recovery ecc 0/24, old 0/24 (grid success is not structural).
- cubic_mixed (12): ecc 0/12, old 11/12, reuse 6/12.
- abs_bilinear (12): ecc 0/12, old 4/12, reuse 6/12.
- quartic_interaction (12): ecc 3/12, old 10/12, reuse 6/12.
- Pooled target+guard (60): ecc 4/60, old 35/60 (old pooled here
  includes step guard in the 84-task pool: old 35/84, ecc 4/84).
- step_select guard (24): ecc 0 accepted, success (correct
  abstention) 24/24, FA 0; old_beam also 0 accepted. Wrong/random
  library ECC 0/24 accepted.
- Evaluations pooled discovery: ecc_beam 1,331,267,479, old_beam
  1,186,175,828, shuffled_ecc 1,350,934,200, wrong_lib_ecc
  46,475,424, random_lib_ecc 46,364,400, reuse_canonical 45,043,004
  (+45,020,896 carried acquisition fixed cost, not re-spent),
  supplied 139,010,256. Oracle queries 0 every discovery arm.
  Wall pooled: ecc 470,149 ms, old 503,728.7 ms (no efficiency
  claim registered or made).

Criteria: floors FAIL (maxmin 1<12/24, guard families 0,0,3 <6/12,
pooled 4<45), improvement FAIL (1 < old 10, exercised 24/24
divergence). **Discovery repair NOT VERIFIED as scoped.** The
exact-zero beam ranking is falsified as a retention criterion in
these families: retaining states exact on a subset of examples
crowds out the structurally correct partial states that aggregate-L1
ranking retained. Negative preserved; the Day-6 maxmin floor failure
(3/8) is not repaired by this mechanism, and old-beam performance on
fresh seeds (maxmin 10/24, pooled target+guard 35/60) is reported
descriptively without upgrading the Day-6 label.

## Labels and capability separation

- Acceptance veto (clean): PARTIALLY VERIFIED scoped,
  criterion-consistent narrowing above; repair advantage over old B
  NOT VERIFIED on this seed set; noisy acceptance under ECC FAILED
  as a general acceptance rule (0/32 vs old 32/32, descriptive
  sub-test, scope restriction mandatory).
- Discovery beam retention: NOT VERIFIED as scoped (falsified).
- Storage: NOT SCORED here (no store written). Retrieval: control
  only (0 solved everywhere), infrastructure. Acquisition: counted
  oracle probes only (896 acceptance queries; evaluator-supplied
  clean oracle, rights assumed); autonomous acquisition NOT
  VERIFIED. Native learning: scoped labels above only; general
  native learning NOT VERIFIED; general autonomous research NOT
  VERIFIED. Infrastructure vs cognitive and native vs external
  separated: Pax ECC design, supplied grammar/library, canonical
  reuse (13/24 maxmin) and oracle probes are scaffolding/external,
  never blended into native scores. No label from Day-5/Day-6 is
  retroactively upgraded. Nothing here is evidence of Native AGI,
  runtime integration, or activation authorisation.

## Reproduction

`node test.mjs` (ALL TESTS PASS, smoke domain only),
`node run.mjs` (writes results.json, gate-first log run.log),
`node verify.mjs` (15/15 checks, ALL CHECKS PASS). results.json
sha256 `1640182c7114954b7abe71c4c0e7a8c1816e04d19d60c4bbec7dd82e152558f4`,
1,685,167 B; run.log sha256
`1bc27cfaacc4299bd72f5ce2bd5a644533b0d4f254cf92d5594929527bce610a`.
Code sha256: lib.mjs `c41d1a68...` (byte-identical Day-5 lib),
generator.mjs `4921b27c...`, ecc.mjs `7e59c5ef...`, run.mjs
`2485a753...`, test.mjs `f7196b28...`, verify.mjs `6b587806...`.
Acceptance B from runtime `api-server/src/os/substrate-learning.ts`
at base `e1a6f5a` (staging copy excluded from push manifests).
