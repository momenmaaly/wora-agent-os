# PREREG-V2 — discovery-search redesign (gate correction, fresh seeds)

Registered 2026-12-24 (Africa/Cairo), before any v2 implementation
change or v2 data. This is a new pre-registration for a redesigned
rerun, as PREREG.md §5 requires; PREREG.md itself is unchanged
(sha256 `bc811b0afffb154f10b64fbb4812043cc0e847628e95247ffccbe31db853e0e6`,
23,143 B). Branch `research/discovery-search-redesign` stacked on
`research/acceptance-discovery-repair` `8f31b7f` (PR #83), draft PR
base `research/acceptance-discovery-repair`, verification vehicle
only. No merge/activation/deployment/production/spending/publication/
secret/irrecoverable deletion. Planner Shadow dormant, cognitive loop
default-off, sequence integrity untouched, `llm_assisted` NOT RUN.
Instinct item32. Gate figures print before arm accuracy; labels
VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED scoped, no
retroactive upgrade, negatives preserved.

## V1 outcome preserved (hard-gate failure, no claim scores)

V1 (seed domain `wora-discovery-search-redesign-v1`, 196 tasks) ran
gate phase only and stopped: G1 PASS (certificates 132/132 OOG +
64/64 G0), G2 PASS (overlap/probe/constant/shuffle failures 0, 392
derived seeds), G3 FAIL solely because `supplied` accepted 1/48
pipeline `step_select` tasks (`pipe-step_select-28`, truth params
[3,2,-1,-3]; supplied gated program [3,2,-1,-3] exact on all 36
training examples, held-out 35/40, certificate 0/45,969 G0 matches on
the witness grid, min max diff 13) against the v1 gate "supplied
abstains on every discovery/pipeline-step task". Shuffled gate arms
solved 0 / FA 0 every family; empty excess discovery -0.055655,
pipeline -0.048661. Claim arms were not run and no claim-arm scores
exist for v1; the discovery claim is NOT VERIFIED as scoped under v1
(gate failure, unexercised), classified protocol/generator incidence:
a G0 program can coincide with a step_select truth on a 36-example
training sample while differing on the witness grid, so supplied
abstention is not implied by the OOG certificate. V1 artifacts
preserved byte-identical: `results-v1-gate-failure.json` sha256
`99de3c1eab26bcd325c017865f31b32cbabc471029f26203f7e2935c9b6c44b5`
(519,913 B), `run-v1-gate-failure.log` sha256
`aaed22d51937925f65ec9407e5667f6a9c70127b92297dd80c108be6281d9ef0`.
No v1 claim outcome was seen or used in designing v2; the only v1
numbers used are the gate/control numbers above.

## The only changes in v2

1. Fresh seed domain `wora-discovery-search-redesign-v2`
   (`seed(kind,i) = uint32BE(SHA256("wora-discovery-search-redesign-v2:" + kind + ":" + i))`),
   same kinds/counts (196 tasks: discovery 84, pipeline 112), same
   generators, truths, held-out, arms, mechanism (residual-signature-
   diverse beam retention, octant signature, cap 8, exact-fit
   exemption, second-pass fill, signature evaluations counted
   36/scanned candidate), same caps/envelope, same G1/G2/G4/G5 gates,
   same §5 success criteria and denominators (maxmin >=12/24, guards
   >=6/12, pooled >=38/60 corrected, FA bounds, step guard, strict
   improvement over old beam; pipeline attribution bounds unchanged,
   clean-data only, no noisy tasks, no new ECC label).
2. G3 supplied control corrected to an incidence-priced bound:
   `supplied` solved 0 on every OOG family (discovery target/guard/
   step-guard and pipeline step; certificate-backed, since grid
   equivalence would contradict G1), `supplied` accepted <=1 per
   discovery family (including step guard, n=24) and <=2/48 pipeline
   step_select, and `supplied` solves >=14/16 per clean G0 family as
   before. Supplied false acceptances are reported per family; the
   supplied arm remains external/designer contribution, never blended
   into native scores. All other G3 terms unchanged (shuffled solved
   0 and FA 0 per family; empty excess <=0.025 pooled, <=0.05/family).

Design-input pricing for the corrected bound, before this
registration, separate domain `wora-discovery-search-design-v1`,
script `hidden_files/discovery-search-redesign-design/design-supplied.mjs`
(sha256 `7dbc4e91284e3f3e64e92c3566fe93ec7dbafc066f67e54ddef6327a5a80dbf5`),
supplied control only: accepted 0/96 pipeline step_select, 0/24
maxmin, 0/12 each guard family, 0/24 discovery step guard, exact fits
0 everywhere. Combined with v1 gate incidence 1/48, the registered
bounds (<=2/48, <=1/family) price the coincidence incidence without
loosening any claim floor or bound; exceeding them is again a hard
gate failure with no claim scores.

## Landing / provenance

Frozen order: PREREG.md + PREREG-V2.md alone, then code/evidence
(including v1 gate-failure artifacts), then v2 raw results
(`results.json`, `run.log`). Disclosure: v1 prereg push attempts
were service-restart interrupted with branch head re-verified
unchanged at `8f31b7f` after each attempt, so implementation and the
v1/v2 runs proceed locally before landing confirms; commit ordering
alone therefore does not prove prereg-before-data, and provenance
rests on the frozen prereg hashes recorded in results provenance.
CI latest-per-name on exact landed head + typecheck via CI,
gate-first PR comment, Instinct item32 package. Integration decision
unchanged: CONSOLIDATE evidence branch-local stacked, no merge
candidate until Instinct item32 + separate integration decision
behind a default-off flag.
