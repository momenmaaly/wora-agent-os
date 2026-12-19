# Native-learning transfer test — evidence

Pre-registration: `docs/NATIVE_LEARNING_PREREG.md`, committed 6b84ca7
before any learner code or experiment data. Runner:
`experiments/substrate/run_native_learning.mjs`; sealed generator:
`experiments/substrate/native_learning_generator.mjs`; learner:
`api-server/src/os/substrate-learning.ts` (lab/shadow only, nothing in
the runtime calls it; planner/runtime behaviour unchanged). Raw
results: `experiments/substrate/results_native_learning.json`.
Authoring-environment disclosure: tsx/node_modules were not installed
there, so the identical code ran from a /tmp mirror under
`node --experimental-strip-types` with exactly three import rewrites
(`./substrate.js` -> `./substrate.ts` in substrate-persistence.ts and
the new test, `./substrate-learning.js` -> `./substrate-learning.ts`
in the new test; diff-verified, all other files byte-identical).
Tests: substrate-learning.test.ts 2/2 in the mirror. Full repo
suite/typecheck not run there; PR CI is the regression check of record.

## Gate figures (before arm results)

All three seeds (20261221, 20261222, 20261223): exactKeyHits 0,
acquisition/held-out overlap 0, shuffled accuracy 0, empty accuracy
0 / 0 / 0.025, retention predictions identical to native. Gate passed
on every seed.

## Cognitive capability progress

What was learned: on each seed the native arm recovered the exact
hidden relationship from 24 acquisition examples (exactFitCount 1 —
uniquely identifiable; recovered schema equals generator truth) and
applied the stored schema to 40 held-out cases exact/tag retrieval
cannot answer: 24 extrapolation cases (both coordinates outside the
acquisition range) and 16 composition cases `f(f(x,z),w)`, a surface
form absent from acquisition.

Exact accuracy per arm (40 held-out/seed; extrapolation/composition):

| seed | native | retrieval_only | shuffled | empty | non_learning | retention |
|---|---|---|---|---|---|---|
| 20261221 | 40/40 (24/24, 16/16) | 0/40 | 0/40 | 0/40 | 1/40 | 40/40 |
| 20261222 | 40/40 (24/24, 16/16) | 0/40 | 0/40 | 0/40 | 0/40 | 40/40 |
| 20261223 | 40/40 (24/24, 16/16) | 1/40 | 0/40 | 1/40 | 1/40 | 40/40 |

Mean absolute error: native/retention 0 on all seeds; retrieval_only
113.75 / 130.75 / 111.425; shuffled 128.7 / 141.975 / 119.55.
Transfer occurred within this design: native beats retrieval-only by
1.0 / 1.0 / 0.975 exact accuracy (acceptance required >= 0.50 and
native >= 0.95 on every seed). Retention: schema persisted via
substrate durable persistence and reloaded in a fresh child process
receiving only the substrate file and held-out inputs (no acquisition
data, no generator, no external model); predictions identical,
40/40 on every seed.

External-model contribution: none. `llm_assisted` arm NOT RUN — no
external-model provider is run inside WORA in this increment
(no-spending authorization; answers from the authoring assistant would
not be a WORA arm). It was not simulated and no external answer
entered any native arm.

Label: native learning PARTIALLY VERIFIED, scoped strictly to
induction of an integer bilinear relationship within a
designer-supplied hypothesis class and bounds, from 24 examples,
transferring to out-of-range and composed cases, retained across
persistence/reload. General native learning, open-domain concept
formation, cross-domain transfer, and Native AGI remain NOT VERIFIED.

## Infrastructure progress (separate from cognitive progress)

What was merely stored/retrieved: 24 experience records per seed via
mechanical acquisition plus one induced schema entry (serialized
store 13,215 / 13,210 / 13,196 bytes; durable file 14,950 / 14,945 /
14,931 bytes). Storage/retrieval/acquisition labels are unchanged
from the previous cycle (PARTIALLY VERIFIED / PARTIALLY VERIFIED /
PARTIALLY VERIFIED mechanical only). Hit-rate was not used as a
learning metric anywhere in this experiment.

Resource cost (actual, counted in code): native and shuffled each
90,608 evaluations/seed (3,773 candidates x 24 examples + 56
prediction applications) — identical search budget; retrieval_only
960 distance evaluations, bytes scanned 20,360 / 20,160 / 19,680;
empty 56 evaluations; non-learning baseline 24. Native bytes scanned
at prediction 26,120 / 26,120 / 26,040 (schema entry per case).
Communication bytes 0 (single process; retention child IPC counted in
raw results). Wall times in raw results (native 62/5/1 ms; retention
208/175/171 ms including child-process start).

## Limitations and falsifiers (as they stand)

- The hypothesis class `y = a*x*z + b*x + c*z + d` and coefficient
  bounds were supplied by the designer; the learner searched a known
  class, it did not invent the form. This is the binding limitation
  and caps the label at scoped PARTIALLY VERIFIED.
- All three frozen seeds happened to draw interaction coefficient
  a=1 (truths: (1,-1,0,-1), (1,-1,-3,0), (1,0,2,0)); coefficient
  diversity actually exercised is narrower than the class allows.
  Seeds were not re-drawn after seeing this.
- Noise-free, integer, two-variable, single mechanism; no surface/
  domain shift beyond range extrapolation and composition; no
  interference/continual-learning test; acquisition examples were
  given, not actively chosen by WORA.
- Retrieval-only baseline is exact + 1-nearest-neighbour; a stronger
  interpolating baseline was not run (it would itself be a learner).
- Falsifiers checked and not triggered: shuffled/empty above 0.10,
  retrieval within 0.50 of native, retention divergence,
  non-identifiability (exactFitCount was 1 on every seed).
- Instinct independent review of updated PR #69 and this
  design/evidence is still required; no Instinct verdict exists or is
  claimed, and PR #69 is not merged.

## Smallest next change for a scientifically meaningful next test

Remove the supplied form: pre-register a test where the learner must
select among multiple relationship families (e.g. bilinear, modular,
max/min-gated, piecewise) — or induce over a small program grammar —
from experience, with the true family varying per seed and held-out
surface/domain shift without a hand-built adapter. That is the step
that would test concept/relationship formation rather than parameter
recovery inside a known class.
