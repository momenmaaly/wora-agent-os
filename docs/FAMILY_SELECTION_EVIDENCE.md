# Family-selection / program-grammar induction — evidence

Pre-registration: `docs/FAMILY_SELECTION_PREREG.md`, committed 620ba2a
before any learner code or experiment data for this cycle. Runner:
`experiments/substrate/run_family_selection.mjs`; sealed generator:
`experiments/substrate/family_selection_generator.mjs`; learner:
`api-server/src/os/substrate-learning.ts` (`induceProgram`, lab/shadow
only, nothing in the runtime calls it; planner/runtime behaviour
unchanged). Raw results:
`experiments/substrate/results_family_selection.json`.
Authoring-environment disclosure: tsx/node_modules were not installed
there, so the identical code ran from a /tmp mirror under
`node --experimental-strip-types` with exactly two import rewrites
(`./substrate.js` -> `./substrate.ts` in substrate-persistence.ts,
`./substrate.js`/`./substrate-learning.js` -> `.ts` in the test file;
learner, generator, and runner byte-identical to the committed
files). Tests: substrate-learning.test.ts 4/4 in the mirror (2 prior
bilinear + 2 new grammar). Full repo suite/typecheck not run there;
PR CI is the regression check of record.

Parallel-work dependency note: the integrity-remediation effort on its
isolated branch was not touched. This cycle uses substrate storage/
persistence as committed on this branch at 0562f69; if remediation
findings change that code, the retention result here must be re-read
against the changed code. No remediation fix is duplicated here.

## Gate figures (before arm results)

All eight seeds (20261301-20261308): exactKeyHits 0,
acquisition/extrapolation overlap 0, retention predictions identical
to native. Shuffled accuracy 0 / 0.125 / 0.10 / 0.025 / 0 / 0.075 /
0.025 / 0; empty accuracy 0 / 0.05 / 0.225 / 0 / 0 / 0.025 / 0.05 / 0
(gate bound 0.25, set in the pre-registration above the bounded-output
chance level). Gate passed on every seed. Closest approach: empty
9/40 on gated seed 20261303, where the frozen prior x+z coincides
with the gated truth on part of the held-out surface.

## Cognitive capability progress

What was learned: the true form was not supplied and varied per seed
(bilinear, modular, gated, quadratic, each twice; learner received
examples only — no seed, index, or family). On every seed the native
arm selected the correct family and recovered parameters identical to
generator truth from 36 acquisition examples, with a unique exact-fit
prediction signature (distinctExactSignatures 1 on all seeds;
exactFitCount 1 except modular seed 20261302, where 2 exact fits are
parameter-equivalent and share one signature). The stored program
then answered 40 held-out cases exact/tag retrieval cannot answer:
16 extrapolation (both coordinates outside the acquisition range),
12 composition f(f(x,z),w), and 12 aggregation f(x,z)+f(z,w) — the
latter two surface forms absent from acquisition, applied by reusing
the induced program directly with no hand-built adapter.

Exact accuracy per arm (40 held-out/seed; extrapolation/composition/
aggregation for native is 16/16, 12/12, 12/12 on every seed):

| seed | true family | native | retrieval_only | shuffled | empty | non_learning | retention |
|---|---|---|---|---|---|---|---|
| 20261301 | bilinear | 40/40 | 0/40 | 0/40 | 0/40 | 1/40 | 40/40 |
| 20261302 | modular | 40/40 | 4/40 | 5/40 | 2/40 | 7/40 | 40/40 |
| 20261303 | gated | 40/40 | 1/40 | 4/40 | 9/40 | 2/40 | 40/40 |
| 20261304 | quadratic | 40/40 | 0/40 | 1/40 | 0/40 | 0/40 | 40/40 |
| 20261305 | bilinear | 40/40 | 0/40 | 0/40 | 0/40 | 0/40 | 40/40 |
| 20261306 | modular | 40/40 | 1/40 | 3/40 | 1/40 | 2/40 | 40/40 |
| 20261307 | gated | 40/40 | 6/40 | 1/40 | 2/40 | 0/40 | 40/40 |
| 20261308 | quadratic | 40/40 | 0/40 | 0/40 | 0/40 | 0/40 | 40/40 |

Mean absolute error: native/retention 0 on all seeds; retrieval_only
98.075 / 3.125 / 10.425 / 2501.55 / 114.45 / 4.475 / 15.875 / 855.425;
shuffled 113.875 / 3.1 / 16.45 / 389.85 / 136.35 / 3.85 / 20.025 /
862.225. Native beats retrieval-only by 0.85-1.0 exact accuracy and
every other control by >= 0.775 on every seed (acceptance required
>= 0.50 against each, native >= 0.95, correct family, unique
signature, gate pass, retention equal — all met on all 8 seeds).
Selected family matched true family 8/8. Retention: program persisted
via substrate durable persistence and reloaded in a fresh child
process receiving only the substrate file and held-out inputs (no
acquisition data, no generator, no external model); predictions
identical, 40/40 on every seed.

External-model contribution: none. `llm_assisted` arm NOT RUN — no
external-model provider is run inside WORA in this increment
(no-spending authorization; answers from the authoring assistant would
not be a WORA arm). It was not simulated and no external answer
entered any native arm.

Label: family-selection/program-grammar induction PARTIALLY VERIFIED,
scoped strictly to selecting the correct form among the four declared
grammar families (bilinear/modular/gated/quadratic) and inducing its
parameters from 36 examples, transferring to extrapolation,
composition, and aggregation cases, retained across persistence/
reload. This extends the previous cycle's scoped label (parameter
recovery inside one supplied class) by removing the per-seed supplied
form. General native learning, open-domain concept formation,
cross-domain transfer, continual learning, and Native AGI remain
NOT VERIFIED.

## Infrastructure progress (separate from cognitive progress)

What was merely stored/retrieved: 36 experience records per seed via
mechanical acquisition plus one induced program entry (serialized
store 19,509-19,570 bytes/seed; durable file 21,992-22,053 bytes).
Storage/retrieval/acquisition labels are unchanged from previous
cycles (PARTIALLY VERIFIED / PARTIALLY VERIFIED / PARTIALLY VERIFIED
mechanical only). Hit-rate was not used as a learning metric anywhere
in this experiment.

Resource cost (actual, counted in code): native 1,655,012 evaluations
per seed (45,969 candidates x 36 examples + 64 exact-fit probe
evaluations + 64 prediction applications; modular seed 20261302:
1,655,076, two exact fits probed). Shuffled 1,654,948 per seed —
identical candidate-example search budget; the difference is exactly
the exact-fit probe evaluations the shuffled arm never triggers (it
found no exact fit on any seed). Retrieval_only 1,440 distance
evaluations, bytes scanned 28,520-30,720; empty 64 evaluations;
non-learning baseline 36. Native bytes scanned at prediction
29,000-29,480 (program entry per case). Communication bytes 0 (single
process; retention child IPC 1,802-1,896 bytes/seed in raw results).
Wall times in raw results (native 39-153 ms/seed including first-seed
warm-up; retention 161-250 ms including child-process start). The
exhaustive union search costs ~18x the previous single-class search
(90,608 evaluations/seed); that scaling, not accuracy, is now the
binding efficiency constraint.

## Limitations and falsifiers (as they stand)

- The grammar — four families and their bounds — was still supplied
  by the designer. The learner selected among known forms; it did
  not invent a form outside the grammar, compose new operators, or
  learn a representation. This caps the label at scoped PARTIALLY
  VERIFIED.
- Parameter diversity actually exercised is narrower than the grammar
  allows: the leading coefficient a was 1 on both bilinear, both
  gated, and both quadratic seeds (modular a was 2 on both seeds) —
  the generator RNG's first draw is correlated across these seeds.
  Seeds were not re-drawn after seeing this. Family coverage (the
  variable under test) was stratified and complete; coefficient
  coverage was not.
- Noise-free, integer, two-variable, single mechanism per seed; no
  interference/continual-learning test (learning a second program
  after a first, retention of the first); acquisition examples were
  given, not actively chosen by WORA; no test where the true family
  is OUTSIDE the grammar (the learner would then return its best
  wrong-family fit — behaviour under grammar misspecification is
  NOT VERIFIED).
- Bounded-output (modular) seeds raise control exact-match levels by
  construction (baseline 7/40, shuffled 5/40 on seed 20261302), as
  anticipated in the pre-registration gate bound; margins remained
  >= 0.775 against every control.
- Retrieval-only baseline is exact + 1-nearest-neighbour; a stronger
  interpolating baseline was not run (it would itself be a learner).
- Falsifiers checked and not triggered: shuffled/empty above 0.25,
  retrieval or any control within 0.50 of native, wrong selected
  family, extrapolation/composition/aggregation split failure,
  retention divergence, non-identifiability (distinct signatures
  was 1 on every seed).
- Instinct independent review of updated PR #69 and this
  design/evidence is still required; no Instinct verdict exists or
  is claimed, and PR #69 is not merged.

## Smallest next change for a scientifically meaningful next test

Two binding unknowns, in order: (1) grammar misspecification +
continual interference — pre-register seeds whose true family is
outside the grammar (learner must report low confidence / no exact
fit rather than silently returning a wrong program) and a two-program
sequence where the second acquisition must not destroy retention of
the first; (2) search efficiency — replace exhaustive union search
with a guided/inductive search (e.g. operator-composition grammar
with complexity-ordered enumeration and pruning) at equal accuracy
and counted evaluations, since exhaustive cost grows multiplicatively
with grammar size and blocks any larger form space on constrained
hardware.
