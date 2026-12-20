# Square-pool discrimination repair v3 — evidence

Pre-registration: `docs/SQUARE_POOL_REPAIR_V3_PREREG.md`,
sha256 1875fe0229070a788113ffd0134b3c6f81d387f00aec0efd83f1606e7158d64e,
17,295 bytes, landed alone as 34380f3 on PR #69 before any
v3 mechanism code or data. Heads verified first: PR #69
2d323ad (13/14 latest checks success, api (24) in progress,
0 failures at verification; prereg head 34380f3 later 14/14
success), PR #74 108abd4 (14/14 success). No merge,
activation, deployment, or production/config change; planner
shadow dormant; integrity branches untouched.

## Gate (before arm results)

Gate 80/80 passed. Statistic as registered (carried
unchanged from v2): per-unit mean shuffled force-fit accuracy
over K = 4 permutations <= 0.25, pooled mean 0.02453125
<= 0.25, per-unit mean exceedances 0, all 4 permutations
exact-rule abstain 80/80, extra-permutation identity 80/80.
Primary single-draw figures descriptive only (they do not
gate, by the pre-registration): exceedance 0/80, max 0.125,
mean 0.02; max over all 320 draws 0.45. Gate evaluations
408,546,635 counted separately, never folded into arm
evaluations. Invariants 176/176 (S3 and all variants).

## Result: S3 NOT VERIFIED as scoped

Failing checks, named exactly:
`item3_inGrammarFinalAcceptance8of8` (actual 6/8) and
`item3_inGrammarExactFalseAbstention0of8` (actual 2/8).
Every other acceptance item passed. Negative preserved; v2
S, N, item13, and all prior labels unchanged; general native
learning NOT VERIFIED.

The failure is at frozen stage 1, identical for every
variant, before any probing: clean seeds 20262552 (modular
[-4,-4,3,11,1]) and 20262556 (modular [-4,-2,0,13,-2]) are
`ambiguous_exact_fits` — exactFitCount 2,
distinctExactSignatures 2, signatureMargin 0, train
meanAbsError 0 — so stage 1 abstains and no variant spends a
probe. S3, S_old, and R clean final acceptance are all 6/8;
N is 5/8 (one additional noisy-oracle veto, seed 20262555,
probeMeanAbsError 0.625).

## Arm figures (fresh seeds, paired)

- OOG: stage-1 false acceptance 0/40 (step_select 0/16,
  other families 0/8 each), so S3 final false acceptance
  0/40, Wilson95 [0, 0.0876], step_select Wilson95
  [0, 0.1936]; S_old, N, R also 0/40. No OOG search spent
  probes under any variant: this seed set produced no
  stage-1 false accept for S3 probing to discriminate, and
  the follow-up never triggered on OOG. The 0/40 is a
  stage-1 figure on these seeds, not evidence that
  octant-adaptive probing vetoes false accepts.
- Shuffled: stage-1 acceptance 0/80, S3 final acceptance
  0/80.
- Clean in-grammar: S3 final 6/8 (bound 8/8, failed as
  above); exact-rule false-abstention 2/8.
- Noisy in-grammar: S3 final 15/16 (>= 14/16), stage-1
  15/16, program-margin 14/16, exact-rule 0/16, follow-up
  trigger count 0; final-accepted held-out MAE 0 vs
  retrieval-only 1918.345, empty 1946.9783, baseline
  1931.525. S_old, N, R also 15/16.
- Continual (16 sequences): S3 stage-1 A/B 16/16+16/16,
  final A/B 16/16+16/16, program-margin 14/16+14/16,
  forgetting 0 on all 16, A-after identical 16/16, retention
  identical 16/16. S_old and R identical figures; N final
  15/16+15/16 (noisy-oracle vetoes). Follow-up triggered
  0 times in every subset and variant: every spending S3
  search had exact round-1 probes, so S3 spent exactly 8
  queries per spending search, same as S_old.
- Cost: S3 total oracle queries 424 (clean 48, noisy 120,
  continual 128+128, OOG 0, shuffled 0), mean/max per
  spending search 8/8, follow-up queries 0. S_old, N, R also
  424 each. Accounting identity held per search per variant
  (invariants 176/176).
- Controls mean held-out accuracy: OOG retrieval-only
  0.0088, empty 0.0075, baseline 0.0131; in-grammar
  0.0188/0.0031/0.025; noisy 0.0359/0.0156/0.0266.
  `llm_assisted` NOT RUN (no-spending authorization; never
  simulated, reason in raw JSON).

## Reading

Two binding facts, neither hidden by the label: (1) the
registered clean bound prices stage-1 ambiguity, and
modular truths with two distinct-signature exact fits break
it at rate 2/8 on these seeds regardless of probing — an
acceptance-rule limitation, not a probing failure; (2) with
0/40 stage-1 OOG false accepts, this replication did not
exercise S3 discrimination at all, so the design-pool
question (does octant + same-octant follow-up veto the
step_select wedge false accepts inside the square?) remains
untested on fresh data. The next step must both address
exact-fit ambiguity and use counts that actually produce
stage-1 false accepts to discriminate; re-drawing seeds
until stage 1 cooperates would invalidate the design.

## Capabilities (separate; no label change claimed)

- Persistent storage: durable save + fresh child-process
  reload of all four variant final reports, fields and
  predictions identical (single-task 64/64 per variant,
  continual 16/16 per variant). Infrastructure only.
- Retrieval: retrieval-only control figures above; no
  retrieval claim change.
- Acquisition: oracle queries counted as acquisition cost
  (424 per variant), gate-permutation evaluations counted
  separately (408,546,635); never held-out, never folded
  into evaluations.
- Native learning: S3 NOT VERIFIED as scoped above; general
  native learning NOT VERIFIED. Infrastructure progress and
  cognitive progress reported separately; no cognitive
  progress claimed from this cycle.

## Files and verification

Mechanism: `probeSelection: 'octant-adaptive'` option in
`api-server/src/os/substrate-learning.ts` (default 'summed'
unchanged, test-proven equivalent), tests in
`api-server/src/os/substrate-learning.test.ts` (13/13 in the
authoring mirror: node type-stripping with .js->.ts import
rewrite in a copy; no local tsc, CI on exact heads is the
typecheck record). Runner
`experiments/substrate/run_square_pool_repair_v3.mjs`
(adapted from the v2 runner), raw
`experiments/substrate/results_square_pool_repair_v3.json`
(compact JSON formatting only; pretty original sha256
7c109ba0 preserved in the goal workspace, compact sha256
17105f07, parsed identical). Runner executed in the same
authoring mirror (import rewrite only; mechanism, generator,
and runner logic byte-identical to the landed files).
Instinct package item16; independent review required, no
verdict claimed.
