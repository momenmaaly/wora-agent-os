# Pre-registration — remove/restore schema ablation + run provenance

Written and committed alone before any ablation code or data, as
Instinct RETURN TO PAX remediation Item 1 (momen, 2026-12-19).
Base lineage: PR #69 branch `research/sealed-substrate-kernel` at
recorded head `3811b7ad3366e59cf5291a07a824c36afc286cf5`, which
contains the pinned native-learning preregistration `6b84ca7` and
implementation `0562f69`. The original experiment, its results file,
and its evidence are not modified by this remediation; their hashes
are recorded in the remediation report and must be byte-identical
before and after.

Original status is unchanged by this work: native learning
PARTIALLY VERIFIED, scoped to integer bilinear relationship
induction within a designer-supplied class. Nothing here supports
any broader description, and no such description may be drawn from
the ablation.

## Question

Is the learned schema entry itself causally necessary for the
held-out performance of this system, in this configuration? That is:
with everything else held identical, does removing only the learned
schema entry collapse performance, and does restoring the exact
schema entry restore it?

## Frozen design

- Fresh seeds, unused by the original experiment (20261221-23) and
  by family selection (20261301-08): **20261401, 20261402, 20261403**.
- Data generation reuses the original sealed generator
  (`experiments/substrate/native_learning_generator.mjs`, unmodified):
  24 acquisition examples, 40 held-out cases per seed
  (24 extrapolation + 16 composition), hidden bilinear relationship
  `y = a*x*z + b*x + c*z + d` within the original designer-supplied
  bounds. Acquisition examples are used only by the parent process to
  induce the schema; they are never written into the ablation store
  and never given to any prediction arm.
- Per seed, the parent induces the schema with the original learner
  (`induceBilinearSchema`, unmodified) and builds one substrate store
  containing exactly: three fixed distractor entries
  (`distractor:0..2`, unrelated concept payloads, no acquisition
  data, no answers), then the learned schema entry last
  (`schema:native-learning-bilinear`, via `storeInducedSchema`).
- Three arms, each a fresh child process
  (`experiments/substrate/ablation_predict_child.mjs`) given only a
  store file and held-out inputs with no answers (`y` absent):
  1. **present** — the store file as built.
  2. **removed** — the identical store file with only the schema
     entry removed: remaining entries byte-identical objects, head
     hash set to the last remaining entry's hash, same envelope
     timestamp, checksum recomputed. No other change.
  3. **restored** — a byte-identical copy of the present store file
     (SHA-256 equality asserted).
- The child process structurally cannot regenerate the schema or
  access answers: it imports only the substrate store module and
  Node builtins — not the learner module, not the generator — and
  receives no acquisition data and no answers. If the schema entry
  is absent it must use the frozen fallback prior
  `{a:0, b:1, c:1, d:0}` (the original experiment's empty-arm prior)
  and report `schemaPresent: false`. Source inspection assertions
  (no learner/generator/acquisition reference in child source) and
  store-content assertions (schema key absent, remaining entries
  identical, no acquisition payload present) run in the runner and
  are recorded in the artifact.
- Scoring is done by the parent after child predictions return,
  against held-out answers the child never sees. Exact-match counts
  per arm per seed (total, extrapolation, composition), mean absolute
  error, evaluations, stored bytes, and wall time are reported raw.

## Gate (checked and reported before arm interpretation)

Per seed: induced `exactFitCount` recorded; present and restored
store files SHA-256 identical; removed store entries deep-equal to
present entries minus the schema entry; removed child reports
`schemaPresent: false` with only distractor keys; inputs contain no
answer field; child source passes the inspection assertions;
restored predictions identical to present predictions. Any gate
failure is reported as-is; no seed, threshold, or design change
after seeing data.

## Provenance mechanism (future runs)

Every future experiment artifact produced by a runner using
`experiments/substrate/provenance.mjs` is an envelope
`{provenance, payload}` recording: preregistration path and its
SHA-256 (computed from the file at run time), implementation commit
(supplied explicitly by the operator and validated as a full commit
SHA; the runner refuses to run without it), run ID (UUID), seeds,
execution start/finish timestamps (ISO 8601 UTC), environment
(Node version, platform, architecture), command line, and SHA-256 of
each implementation file the run depends on. Linkage: the envelope
carries `payloadSha256` (SHA-256 of the canonical payload) and
`envelopeSha256` (SHA-256 of the canonical provenance record
including `payloadSha256`), so any later edit to payload or
provenance is detectable by the included verifier. The artifact
file's own SHA-256 is recorded in the accompanying evidence document
(it cannot be inside the file it hashes). This ablation run is the
demonstration: its implementation is committed before the run, the
run names that commit, and the results artifact is committed after.

## Interpretation bound, frozen in advance

Whatever the numbers, the strongest permitted statement is scoped
causal necessity: within this designer-supplied bilinear class, these
seeds, this store content, this fallback, and this prediction path,
the learned schema entry is (or is not) necessary for the observed
held-out performance, and restoring the exact entry does (or does
not) restore it. The original PARTIALLY VERIFIED label is unchanged
either way; Instinct re-review remains open and no verdict is
claimed here.
