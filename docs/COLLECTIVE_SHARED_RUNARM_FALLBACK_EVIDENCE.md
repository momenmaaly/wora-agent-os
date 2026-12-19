# Shared run_arm fallback defect — evidence note

Gate figures first. Corrected shared helper, fresh seeds
51019/52019/53019 (pre-registered before the rerun): shuffled solved
**0/8, 0/8, 0/8**; defective helper on the same sets: **4/8, 6/8, 5/8**.
Raw rerun JSON sha256
`e4c789c628b5826de09f74520d02504a62ca283da0b054330072e9fad39e5e01`.
GATE PASS.

## Defect

`experiments/collective/system2.py:108` (blob
`c0c9c51046454844154a9f2a09dac4a96f98096b`, identical on PR #64-#68
branches) answered `pick(fitsB, *weights)` when the A/B exact-fit
intersection was empty. For the shuffled control the intersection is
empty by construction (24/24 families on PR #64 sets), so the helper
silently discarded shuffled block-A evidence and answered from merged
unshuffled block-B fits: shuffled solved 5/8, 5/8, 4/8 on PR #64's
heldout/transfer/seed404 sets, row-identical to single/communicating.

PR #64's published result is not produced by this helper:
`run_nofallback.py` defines its own `run()` with
`pick(inter) if inter else (lambda x: 0)` (line 35) and reproduces
`results_nofallback.json` byte-identically (sha256 `97c20b29...`,
shuffled 0/8 x3). Original-script reproducibility does not validate
the shared helper; this branch corrects the helper only.

## Fix (this branch, based on PR #64 head 3e261ef7...)

One line, system2.py:108:
`fn = pick(inter, *weights) if inter else (lambda x: 0)`
matching run_nofallback.py:35 no-fallback semantics. Plus
`experiments/collective/test_system2_run_arm_nofallback.py`, a minimal
regression test asserting shuffled = 0/8 through the shared helper.
PR #64 branch and its evidence are unchanged; nothing is merged.

## Helper-usage sweep (2026-12-19, live branch listings #64-#69)

No experiment script on any #64-#69 branch calls `system2.run_arm` or
`system2.main()`. #64/#65 import only primitives and define their own
no-fallback arms; #66 imports primitives only; #67
`run_hardening.py` (sha256 `2b16bed4...`) and #68
`run_communication_cost.py` are self-contained with local `run_arm`;
#69 sealed eval (`run_sealed_eval.mjs`, sha256 `313cef2b...` at
a31f7d60, `46de45ad...` at branch tip 0963ab7e) has no
system2/run_arm/fallback reference. Causal/e8/e9/e10/e11 scripts do
not import system2. The defective helper's only callers are inside
system2.py itself (`discover_weights`, `main`), so no #64-#69 result
is produced by the defective path; any future or pre-#64 use of
`system2.run_arm`/`main()` communicating/adaptive/shuffled/
fixed_evidence arms would be suspect.

Labels: defect, correction and gate VERIFIED by reproduction;
per-PR non-use VERIFIED by live code inspection (hashes in the
investigation package); #69 substrate kernel internals NOT VERIFIED
(out of scope, untouched). No collective-advantage claim is made.
