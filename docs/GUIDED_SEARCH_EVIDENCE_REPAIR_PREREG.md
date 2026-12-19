# Guided-search evidence repair — pre-registration

Frozen: 2026-12-19T11:33:13Z (13:33:13 Africa/Cairo), before any
implementation code for this cycle and before any data generation
with the seeds below. This file is committed ALONE first on an
isolated branch. If push approval blocks, it is frozen locally with
sha256 + timestamp logged in the cycle report and is NOT claimed
independently verifiable on GitHub until the push lands.
`experiments/substrate/provenance.mjs` is not present on the pinned
base (verified by directory listing at head), so no provenance
envelope is used; hash + commit order are the provenance.

## Pinned base and preserved failure

- Repository: momenmaaly/wora-agent-os. Pinned base:
  research/sealed-substrate-kernel head
  1371561801c3694da11af4fcd11653763ab8668d at preregistration time.
  This cycle branches from that head and does not modify the PR #69
  branch (a landing job is running there).
- dc9a1e6f45d2 (Q1 repair + guided search) is NOT accepted as
  successful: its gate failed, continual seed 20261523 shuffled-B
  force-fit 0.375 > 0.25 bound. That result, its evidence doc and
  raw JSON are preserved byte-identical; nothing in this cycle
  edits, re-labels or re-runs them. The later local bucketed repair
  (gate 20/20, evaluation fraction 0.3811, authoring-mirror wall
  fraction 0.5216, landed 1371561) is likewise preserved as-is;
  this cycle re-tests the guided claim under stricter end-to-end
  resource accounting on fresh seeds, it does not upgrade it.

## Missing runner dependency (identified from source, pre-prereg)

At dc9a1e6, `experiments/substrate/run_q1_repair_guided.mjs:15`
imports `../../api-server/src/os/substrate-persistence.ts`, whose
line 20 imports `./substrate.js`. No `substrate.js` exists in the
tree (only `substrate.ts`); the `.js` specifier is the NodeNext
TypeScript convention and resolves only under tsx/tsc, which are
not declared for `experiments/` and were not installed in the
authoring environment. Reproduced in a clean copy of the staged
tree: `node --experimental-strip-types
experiments/substrate/run_q1_repair_guided.mjs` dies at import with
ERR_MODULE_NOT_FOUND for `api-server/src/os/substrate.js` imported
from `substrate-persistence.ts`, before any experiment code runs.
The published runner therefore cannot be executed from a clean
checkout with the documented runtime; prior runs used a /tmp
mirror with import rewrites (disclosed in the evidence docs).

Fix in this cycle, without touching api-server sources (parallel
typecheck work owns them; changing `.js` to `.ts` there would break
NodeNext typechecking): a new self-contained runner
`experiments/substrate/run_guided_search_evidence_repair.mjs` that
imports only `substrate-learning.ts` (whose sole substrate import
is type-only and erased under strip-types) and the existing sealed
generator `q1_repair_guided_generator.mjs`. It needs no store or
persistence: this cycle's question is search correctness and
end-to-end resource cost, not retention. Documented invocation:
`node --experimental-strip-types
experiments/substrate/run_guided_search_evidence_repair.mjs`
(Node >= 22.6; authoring Node v24.22.1). No new dependencies.

## Question

Does bucketed guided search (`induceProgramGuidedBucketed`)
reproduce exhaustive search (`induceProgram`) exactly — program,
status, abstention, totalAbsError, exactFitCount,
distinctExactSignatures — on fresh seeds, under the unchanged
shuffled gate, at lower END-TO-END wall time and with peak memory
measured, where end-to-end includes data generation/setup,
screening, ordering (bucket enumeration), search, and verification
scoring of all 40 held-out items? Evaluation counts alone support
no savings claim.

## Design (frozen)

- Generator: existing `q1_repair_guided_generator.mjs`, unchanged
  (non-collapse exclusions included). 36 acquisition examples,
  40 held-out (16 extrapolation + 12 composition + 12 aggregation)
  per task, as before.
- Fresh seeds, never used in prior cycles: out-of-grammar
  20261801-20261808 (indices 0-7), in-grammar 20261811-20261814
  (indices 0-3), continual 20261821-20261828 (indices 0-7).
- Searches (48): OOG native 8, OOG shuffled 8, in-grammar native
  4, in-grammar shuffled 4, continual A 8, continual B 8,
  continual shuffled-B 8. Shuffled = generator's
  shuffledAcquisition (outcomes permuted, coordinates fixed).
- Arms: exhaustive `induceProgram`; guided
  `induceProgramGuidedBucketed`. Same examples per search.
- Force-fit score: fraction of 40 held-out predicted correctly by
  the returned program even when the arm abstains.

## Gate (reported first, exact numbers, threshold unchanged)

All must hold, per arm where applicable:
1. exactKeyHits = 0 (no held-out extrapolation key in acquisition).
2. Every shuffled search (OOG, in-grammar, shuffled-B): abstain
   true AND force-fit <= 0.25. The 0.25 bound is unchanged from
   dc9a1e6; a single exceedance fails the gate and is preserved.
3. Exact reproduction: guided == exhaustive on program (family +
   params), status, abstain, totalAbsError, exactFitCount,
   distinctExactSignatures on 48/48 searches.
If any gate item fails, the guided label for this cycle is
NOT VERIFIED as scoped, regardless of resource numbers.

## Resource measurement (frozen protocol)

- One child process per (search, arm, repetition); 5 repetitions;
  arm order rotated per repetition (rep r starts with arm r mod 2)
  and search order rotated by rep, to spread load/order effects.
- Child internal wall: performance.now() from before data
  generation/setup through search to after verification scoring
  (all 40 held-out predictions + force-fit). This includes
  screening and bucket ordering inside the guided call.
- Parent wall per child (spawn to exit) also recorded; it includes
  Node startup + module loading equally for both arms and is
  reported separately, not used for the acceptance ratio.
- Peak memory: child `process.resourceUsage().maxrss` (KiB on
  Linux) at exit, i.e. whole-process peak including runtime,
  setup, screening/ordering structures and verification.
- Report per-search medians over 5 reps, aggregate = sum of
  per-search medians, guided/exhaustive ratios for internal wall,
  parent wall, peak RSS, and counted evaluations. Per-search
  ratios where guided is slower/heavier are disclosed, not hidden
  by the aggregate.

## Acceptance (frozen)

Scoped PARTIALLY VERIFIED only if: gate passes AND aggregate
internal-wall ratio <= 0.85 AND aggregate peak-RSS ratio <= 1.10.
Otherwise the resource claim is NOT VERIFIED as scoped and the
numbers stand as measured, negatives preserved. No claim from
evaluation counts alone; no generalisation beyond this grammar
(45,969 candidates), 36 examples, this machine/Node version.
False-acceptance (OOG native exact), false-abstention (in-grammar
native abstain) and continual A/B scores are reported
descriptively; they do not upgrade any cognitive label. Storage,
retrieval, acquisition and native learning are not tested here.

## Outputs

Raw `experiments/substrate/results_guided_search_evidence_repair.json`
(gate first in the runner's stdout), evidence doc
`docs/GUIDED_SEARCH_EVIDENCE_REPAIR_EVIDENCE.md`, runner as above.
No merge, deploy, production or planner-shadow change.
