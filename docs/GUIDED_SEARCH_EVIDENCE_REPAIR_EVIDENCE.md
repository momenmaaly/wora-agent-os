# Guided-search evidence repair — evidence

Branch `research/guided-search-evidence-repair`, pinned base
1371561801c3694da11af4fcd11653763ab8668d (PR #69 head at branch
creation; PR #69 branch untouched). Pre-registration
`docs/GUIDED_SEARCH_EVIDENCE_REPAIR_PREREG.md` (sha256
932c0a58c388462a7bc7645ab20cae02e9a026706ef8bf68e09b0013c9205320,
7,276 B) committed ALONE first as afee39fb0d866ef0e3aff763488679db6c24a9c9
(2026-12-19T11:35:27Z) before implementation code and before data;
independently verifiable on GitHub from that commit.
`experiments/substrate/provenance.mjs` is absent on the pinned base
(directory listing verified), so no provenance envelope was used.

## Preserved failure (unchanged)

dc9a1e6 remains NOT accepted: gate failed, continual seed 20261523
shuffled-B force-fit 0.375 > 0.25. Originals byte-identical
(sha256, re-verified this cycle): Q1_REPAIR_GUIDED_SEARCH_EVIDENCE.md
ea6d6500…, results_q1_repair_guided.json dc45c770…,
GUIDED_COMPUTE_REPAIR_EVIDENCE.md 9f571888…,
results_guided_compute_repair.json 0bb5e24e…. This cycle does not
re-label either prior cycle.

## Missing runner dependency — root cause and fix

At dc9a1e6, `run_q1_repair_guided.mjs:15` imports
`api-server/src/os/substrate-persistence.ts`, whose line 20 imports
`./substrate.js`. That file does not exist (only `substrate.ts`);
the specifier resolves only under tsx/tsc, not declared for
`experiments/`. Reproduced in a clean copy of the base tree:
`node --experimental-strip-types
experiments/substrate/run_q1_repair_guided.mjs` →
ERR_MODULE_NOT_FOUND `api-server/src/os/substrate.js` imported from
`substrate-persistence.ts`, before any experiment code runs. Prior
runs used a /tmp mirror with import rewrites (disclosed then).

Fix: new self-contained
`experiments/substrate/run_guided_search_evidence_repair.mjs`
imports only `substrate-learning.ts` (type-only substrate import,
erased under strip-types) and `q1_repair_guided_generator.mjs`;
no store/persistence, no installed dependencies. Invocation:
`node --experimental-strip-types
experiments/substrate/run_guided_search_evidence_repair.mjs`
(Node >= 22.6; run on v24.22.1). api-server sources untouched
(parallel typecheck work; `.js`→`.ts` there would break NodeNext).
Execution mirror disclosure: the runner ran in a local tree whose
`substrate-learning.ts` (git blob 29656b1d…) and generator (blob
aa897872…) are byte-identical to the pinned base blobs.

## Gate first (fresh seeds, threshold unchanged)

Seeds OOG 20261801-08, in-grammar 20261811-14, continual
20261821-28; 48 searches (OOG native/shuffled 8+8, in-grammar
4+4, continual A/B/shuffled-B 8+8+8), 5 rotated reps, child
process per (search, arm, rep).

- exactKeyHits total: 0.
- Shuffled searches 20/20 abstained in both arms; shuffled
  force-fit max 0.125 vs unchanged bound 0.25; exceedances: none.
- Exact reproduction guided vs exhaustive (program, status,
  abstain, totalAbsError, exactFitCount, distinctExactSignatures):
  48/48. Deterministic across reps: yes.
- GATE PASSED.

## End-to-end resources (medians of 5, aggregate = sum of medians)

Internal wall includes generation/setup, screening, bucket
ordering, search, and verification scoring of all 40 held-out.
Peak memory is whole-child `process.resourceUsage().maxRSS`.

- Internal wall: guided 5,078.611 ms vs exhaustive 7,091.028 ms,
  fraction 0.7162 (bound <= 0.85). Parent wall (incl. Node
  startup/module load, both arms): 15,312.906 vs 17,378.389 ms,
  fraction 0.8811 — reported, not the acceptance ratio.
- Peak RSS aggregate of medians: guided 4,669,560 KiB vs
  exhaustive 4,673,716 KiB, fraction 0.9991 (bound <= 1.10).
  Per-search median peak ~97 MB in both arms: dominated by the
  Node runtime, so this measurement cannot resolve the guided
  arm's ~645 KB auxiliary structures; it shows no material peak
  increase at process granularity, not equal allocation.
- Counted evaluations: guided 30,315,550 vs exhaustive
  79,435,776, fraction 0.3816. Descriptive only; no savings claim
  rests on it.
- Disclosed negatives: guided median internal wall was SLOWER on
  6/48 searches, all shuffled (ratios 1.0195-1.4138; worst
  ing-shuffled seed 20261814, 1.4138). Guided median peak RSS was
  higher on 16/48 searches by at most 0.37%.

## Descriptive (no cognitive label change)

False-acceptance OOG native 0/8 (all abstained; force-fit exact
0-18/40), false-abstention in-grammar 0/4 (40/40, correct family
4/4), continual A and B 40/40 correct family 16/16. Storage,
retrieval, acquisition, native learning not tested here.

## Run history disclosure

First full run: gate passed, internal-wall fraction 0.6939, but
peak RSS recorded null — runner read `resourceUsage().maxrss`;
the Node property is `maxRSS`. That run (results sha256
7513c55d…) was discarded for acceptance, the one-word fix made,
and the full protocol re-run; figures above are the re-run
(results_guided_search_evidence_repair.json sha256 bb1e2ee2…,
146,948 B). Wall fractions differ between runs (0.6939 vs 0.7162)
under machine load; both are reported, acceptance uses the
complete re-run only. Seeds/protocol unchanged between runs.

## Label

PARTIALLY VERIFIED, scoped exactly: bucketed guided search
reproduces exhaustive search exactly on 48 fresh-seed searches
under the unchanged 0.25 shuffled gate, at lower end-to-end
internal wall (setup/screening/ordering/search/verification
included) and no material peak-RSS increase at process
granularity, for this grammar (45,969 candidates), 36 examples,
this machine and Node v24.22.1. Not a general compute-savings
claim; shuffled searches can be slower guided; dc9a1e6's failed
gate stands.

Tests: substrate-learning.test.ts 8/8 in mirror (import rewrites
only, disclosed). Full repo suite/typecheck not run in this
environment; branch CI, if triggered, is the regression check of
record. No merge/deploy/production/planner-shadow change.
