# EVIDENCE — discovery-search redesign (residual-signature-diverse beam)

Repo `momenmaaly/wora-agent-os`, branch
`research/discovery-search-redesign` stacked on
`research/acceptance-discovery-repair` `8f31b7f` (PR #83).
Preregistrations: `PREREG.md` sha256
`bc811b0afffb154f10b64fbb4812043cc0e847628e95247ffccbe31db853e0e6`
(23,143 B) and `PREREG-V2.md` sha256
`650211f794d0cd3c298f80511304867795f369d540d17c0462e25074f01d7301`
(5,335 B), frozen before v1/v2 data respectively; design-input
pricing on separate domain `wora-discovery-search-design-v1`
disclosed in PREREG §1 (old maxmin exact-in-beam 12/24, pooled 41/60,
octant cap-8 binds 14–24 tasks per layer, truth-partial median rank
depth2 71 / depth3 800, algebraic subsets size5 118,289,506,335 vs
20M cap; candidate mechanism not run in design pricing).
Verification vehicle only. No merge to main, no
activation/deployment/production/spending/publication/secret/
irrecoverable deletion. Planner Shadow dormant, cognitive loop
default-off, sequence integrity untouched, llm NOT RUN (never
simulated). Instinct item32.

Landing note: branch created at `8f31b7f`; prereg push attempts
(v1 payload, then v1+v2 payload) were repeatedly service-restart
interrupted with head re-verified unchanged at `8f31b7f` after each
attempt, so implementation and runs proceeded locally before landing
confirmed. Landing order (preregs alone, then code/evidence, then raw
results) is preserved in the prepared payloads, but commit ordering
alone does not prove prereg-before-data; provenance rests on the
frozen prereg hashes recorded in results.json provenance, and the
label ceiling already reflects that. CI on the exact landed head is
reported in the PR comment / Instinct item32 package once landed;
until then CI for this branch is NOT VERIFIED (PR #83 head `8f31b7f`
CI latest-per-name 14/14 success read 2026-12-24, 30 of 40 runs
returned).

## V1 hard-gate failure (preserved, no claim scores)

V1 domain `wora-discovery-search-redesign-v1`: G1 PASS certificates
132/132 OOG + 64/64 G0; G2 PASS overlap/probe/constant/shuffle 0,
392 derived seeds; G3 FAIL solely `supplied` accepted 1/48 pipeline
step_select (`pipe-step_select-28`, gated program exact on 36
training, held-out 35/40, certificate 0/45,969) vs v1 abstention
gate. Shuffled solved/FA 0 every family; empty excess discovery
-0.055655, pipeline -0.048661. Claim arms not run, no claim scores;
v1 discovery claim NOT VERIFIED as scoped (gate failure,
unexercised), protocol/generator incidence. Artifacts:
`results-v1-gate-failure.json` sha256 `99de3c1e...` (519,913 B),
`run-v1-gate-failure.log` sha256 `aaed22d5...`. PREREG-V2 corrected
only the supplied control bound (solved 0 OOG, accepted <=1/discovery
family, <=2/48 pipeline step; design pricing supplied accepted 0/96
step, 0 everywhere else) and used fresh v2 seeds; all claim floors/
bounds unchanged, pooled denominator corrected to 38/60.

## Gate-first exact numbers (v2, before arm accuracy)

- G1 PASS: OOG certificates 132/132 (0/45,969 G0 matches each),
  in-grammar G0 certificates 64/64 (>=1 exact match).
- G2 PASS: overlap 0, exact-key 0, probe violations 0 (also after
  claim phase), constant training 0, shuffle permutation failures 0,
  seed audit 392 derived seeds recomputed/distinct per kind.
- G3 PASS: shuffled_diverse / shuffled_ecc solved 0 and false
  acceptance 0 in every family both sub-tests; empty mean
  excess-over-mode pooled discovery -0.04375, pipeline -0.057813
  (bound <=0.025), per-family max -0.027083 (bound <=0.05); supplied
  solved 0 and accepted 0 on every OOG family, solved 16/16 per
  clean G0 family.
- G4 PASS: max pipeline evaluations 3,362,757/6,000,000; max
  discovery 19,999,998/20,000,000 (shuffled_diverse gate arm,
  budget_exhausted on 4/84 shuffled tasks from signature scanning —
  cap binds there, labelled tested; claim diverse_beam max
  16,189,980, no budget_exhausted); max discovery wall 7,862.4/
  120,000 ms; max oracle queries 16/16 (oracle cap binds, tested;
  evaluation/wall caps do not bind for claim arms); total counted
  evaluations 6,239,739,458/8,000,000,000 envelope; wall
  1,839,634.1 ms; peak RSS 708,411,392 B.
- G5 PASS (exercised): maxmin diverse beam diverged from old 24/24
  (min 8), cap-skip tasks 24/24 (min 8; cap skips total maxmin
  9,502, signature evaluations 581,688), old-beam abstentions 12/24
  (min 4), old-ranking replica matched frozen `nativeDiscovery`
  24/24 (status, program, evaluations); pipeline stage-1 accepts
  6/48 (min 3).

## Discovery sub-test (84 tasks, v2)

Per family solved (accepted = solved, false acceptance 0 everywhere):
- maxmin_square (24): diverse_beam 15/24 (Wilson95 [0.427,0.788]),
  old_beam 12/24 ([0.314,0.686]), reuse_canonical 11/24 descriptive
  (structural 11/24), wrong_lib_diverse 0/24, random_lib_diverse
  0/24, shuffled_diverse 0/24, supplied/empty/retrieval 0.
  Structural recovery diverse 0/24, old 0/24 (grid success is not
  structural). Diverse statuses exact 15, no_exact_fit 9.
- cubic_mixed (12): diverse 12/12, old 12/12, reuse 6/12.
- abs_bilinear (12): diverse 6/12, old 5/12, reuse 3/12.
- quartic_interaction (12): diverse 12/12, old 12/12, reuse 1/12.
- Pooled target+guard (60): diverse 45/60, old 41/60, FA 0/60 both.
- step_select guard (24): diverse 0 accepted, success (correct
  abstention) 24/24, FA 0; old also 0 accepted. Wrong/random/shuffled
  0 accepted.
- Evaluations pooled discovery (84): diverse_beam 1,149,802,874
  (signature evaluations 2,891,340 included, cap skips 56,763),
  old_beam 1,162,594,239, shuffled_diverse 1,396,351,476 (signature
  45,974,196; budget_exhausted 4), wrong_lib_diverse 54,238,104,
  random_lib_diverse 51,801,156, reuse_canonical 45,318,886
  (+45,020,896 carried acquisition fixed cost, not re-spent),
  supplied 139,010,256. Oracle queries 0 every discovery arm.
  Wall pooled: diverse 495,920 ms, old 496,068 ms (no efficiency
  claim registered or made).

Criteria: floors PASS (maxmin 15>=12/24, guards 12,6,12 >=6/12,
pooled 45>=38/60 corrected denominator, FA 0<= bounds, step guard
success 24>=20/24), improvement PASS (15 > old 12, exercised 24/24
divergence). **Discovery claim PARTIALLY VERIFIED scoped
(residual-signature-diverse beam retention, designer discovery
families, clean examples).** Note old_beam already met the maxmin
floor on this seed set (12/24) and pooled floor (41/60); the repair
advantage rests on the strict maxmin improvement 15 vs 12 and pooled
45 vs 41 under equal caps with signature computation counted, not on
old failing here. Abs_bilinear sits exactly at its guard floor 6/12.
Prior Day-6/PR #83 labels are not retroactively upgraded.

## Pipeline attribution (112 tasks, clean only, no new label)

- step_select (48): ecc_b FA 0/48, old_b FA 3/48, stage-1 accepts 6,
  supplied 0 accepted, shuffled_ecc/shuffled_old 0, empty/retrieval 0.
  Oracle queries old/ecc 88 each; evaluations old 91,611,389,
  ecc 91,613,205.
- Clean G0 (16/family): ecc_b solved 16/16 every family, 64/64
  pooled, false abstention 0; old_b identical 64/64. Oracle 128 per
  family each arm.
- Controls pooled pipeline: shuffled_ecc 0/112, empty 0, retrieval 0,
  supplied 64/112 (clean G0 only). Evaluations pooled: old_b
  306,503,480, ecc_b 306,508,112, oracle 600 each.
Attribution consistent with prior clean-data bounds (ecc FA 0<=2/48,
G0 64/64, stage-1 exercised 6>=3); no new label, prior ECC label
unchanged, noisy scope excluded (no noisy tasks run).

## Labels and capability separation

- Discovery retention: PARTIALLY VERIFIED scoped as above (v2);
  v1 NOT VERIFIED as scoped (hard-gate failure, preserved).
- Pipeline ECC veto: attribution only, consistent on this seed set;
  prior PARTIALLY VERIFIED scoped criterion-consistent label
  unchanged, clean-only.
- Storage: NOT SCORED here (no store written). Retrieval: control
  only (0 solved everywhere), infrastructure. Acquisition: counted
  oracle probes only (600 pipeline queries; evaluator-supplied clean
  oracle, rights assumed); autonomous acquisition NOT VERIFIED.
  Native learning: scoped discovery label above only; general native
  learning NOT VERIFIED; general autonomous research NOT VERIFIED.
  Infrastructure vs cognitive and native vs external separated: Pax
  signature-rule design, supplied grammar/library, canonical reuse
  (21/84 pooled descriptive) and oracle probes are
  scaffolding/external, never blended into native scores. Nothing
  here is evidence of Native AGI, runtime integration, or activation
  authorisation.

## Reproduction

`node test.mjs` (ALL TESTS PASS, smoke domain only),
`node run.mjs` (writes results.json, gate-first log run.log, ~31 min),
`node verify.mjs` (22/22 checks, ALL CHECKS PASS). results.json
sha256 `1c76a6f5193b3c91a37d6caa12b733560587748f9dfb6e9e2220741da2d39754`,
1,245,552 B; run.log sha256
`2a5d8cca28331a94dd14a6d09d9a98d10c57338b05ba8906084e84ad13fe2149`.
Code sha256: lib.mjs `c41d1a68...` (byte-identical Day-5/PR#83 lib),
generator.mjs `935640ec...`, diverse.mjs `cd81b56d...`,
run.mjs `a457b67c...`, test.mjs `7f943780...`, verify.mjs
`b68d4ca7...`. Acceptance B from runtime
`api-server/src/os/substrate-learning.ts` at base `8f31b7f`
(staging copy excluded from push manifests).
