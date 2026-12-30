# EVIDENCE — abs retention repair SIGNATURE_CAP 8 -> 2

Preregistration PREREG.md sha256
54827e23d89c53abed2282e5944d707da83dc8dd852b19bcd928c1c2e3105153
(14,019 B), frozen 2026-12-29 before code/data, hash echoed in
staging checklist at freeze. Branch planned
`research/abs-retention-cap2` stacked on
`research/abs-coeff-expansion` head
eb95d1f0d17bb48cb25bfd78b91078f8adff8882 (draft PR #86, CI 14/14,
gate-first comment 8180111927). Branch creation attempt + single
retry were approval-interrupted before the run and the branch was
verified absent after each; landing is owed in frozen order
(branch, prereg alone, code/evidence, raw results, draft PR base
`research/abs-coeff-expansion`, CI exact head, gate-first comment).
Provenance limitation: commit order does not prove
prereg-before-data; the frozen hash carries it. No merge,
activation, deployment, production config, spending, publication,
secret exposure, or irrecoverable deletion. Planner Shadow dormant,
cognitive loop default-off, sequence integrity untouched.
`llm_assisted` NOT RUN (no spending authorisation; never simulated).
Instinct item35.

## Gate figures (printed before arm accuracy)

- G1 PASS: certificates 96/96 tasks 0/45,969 G0 programs matching.
- G2 PASS: overlap 0, exact-key hits 0, constant training 0,
  shuffle permutation failures 0, seed audit OK, 192 derived seeds.
- G3 PASS: shuffled_diverse_cap2 solved 0 / FA 0 in every family;
  empty mean excess-over-mode pooled -0.047656 (abs -0.042188,
  maxmin -0.045833, step -0.060417); supplied solved 0, accepted 0
  in every family.
- G4 PASS: max discovery evaluations 16,429,734 / 20,000,000 cap
  (shuffled arm), max wall 7,889.8 ms / 120,000, oracle queries 0,
  total counted evaluations 5,941,849,593 / 9,000,000,000 envelope,
  elapsed wall 2,295,452.7 ms / 10,800,000. Scan bound binds:
  diverse_cap2 max scanned/depth 2,048 with 1 truncation on 1 task;
  shuffled_diverse_cap2 148 truncations on 51 tasks;
  diverse_cap8 max scanned 857, 0 truncations. Budget-exhausted 0
  everywhere. Untested limits: discovery evaluations, discovery
  wall, oracle, envelope, wall envelope.
- G5 PASS: abs in-range 22/48 (>=16), out-of-range 26/48 (>=16);
  cap2 beam diverged from cap8 on 48/48 abs tasks (>=8); cap2
  cap-skip tasks 48/48 (>=8); old_base replica matches frozen
  nativeDiscovery 24/24 maxmin.

Tests ALL PASS (including cap8 default equivalence exact: status,
program, evaluations, capSkips, beam renders identical to explicit
cap 8). Smoke run exit 0 on disjoint domain, not evidence.
Independent verify.mjs: 40/40 checks pass (one verify-side flag
check initially failed because non-discovery arms carry no
expandedXZ field; check corrected to allow absent field, results
unchanged, disclosed here). results.json sha256
058c723f5bb01f501b7662ef7c1edd366438b07618279f0aa41eb9c5e132a340
(747,918 B); run.log sha256 804e9c73 (31,577 B).

## Arms (FA 0 everywhere)

Abs 48: old_base 23/48, diverse_cap8 23/48, diverse_cap2 26/48,
reuse_canonical 22/48, wrong_lib_diverse_cap2 0/48,
random_lib_diverse_cap2 0/48, shuffled 0/48.
Abs in-range 22: old 14/22, cap8 14/22, cap2 16/22, reuse 22/22.
Abs out-of-range 26: old 9/26, cap8 9/26, cap2 10/26, reuse 0/26.
Maxmin 24: old 10/24, cap8 12/24, cap2 15/24.
Step_select 24: cap2 solved 0/24, success (solved or correct
abstention) 24/24, FA 0.
Evaluations abs: old 666,034,931; cap8 667,052,950; cap2
665,347,793 (identical caps, actuals counted; no efficiency claim).

## Criteria (frozen, PREREG section 5)

- In-range repair FAIL: cap2 16/22 vs cap8 14/22, margin +2 < +4
  required; cap2 in-range rate 0.727 >= 0.70 passes alone.
- Overall abs PASS: 26/48 vs 23/48, margin +3 >= +3.
- Out-of-range guard PASS: 10/26 vs 9/26, delta +1 >= -2.
- False acceptance PASS: FA 0 abs/maxmin/step, step success 24/24.
- Maxmin guard PASS: cap2 15/24 >= 12 and delta +3 vs cap8.
- G5 PASS (above).

Label: NOT VERIFIED as scoped. Failure classification:
learner/mechanism (criteria not met under exercised design).
Negative preserved; no threshold weakening. Descriptive only:
cap2 improved every family/stratum count vs cap8 (abs +3, in-range
+2, out-of-range +1, maxmin +3) and cap2 > old_base in-range
(16 vs 14), but the frozen material-recovery margin (+4 in-range)
was not met, so no retention-repair claim is made and the
diverse-retention advantage on abs remains descriptive within this
design, not a verified claim. Prior labels unchanged: abs
coefficient expansion NOT VERIFIED as scoped, discovery/replication
PARTIALLY VERIFIED scoped as before. General native learning NOT
VERIFIED; general autonomous research NOT VERIFIED.

## Capability separation

Storage NOT SCORED (no store written); retrieval control only;
acquisition NOT SCORED (oracle queries 0), autonomous acquisition
NOT VERIFIED; native learning only as the scoped claim above, which
failed its frozen margin. Infrastructure vs cognitive and native vs
external reported separately: cap tightening design, supplied
grammar/library, and canonical reuse are Pax scaffolding/external,
never blended into native scores. Consolidation behind a
default-off flag only after Instinct item35 review; no activation
authorisation.
