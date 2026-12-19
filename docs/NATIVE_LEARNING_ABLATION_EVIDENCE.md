# Evidence — remove/restore schema ablation + run provenance

Instinct RETURN TO PAX remediation Item 1. Pre-registration:
`docs/NATIVE_LEARNING_ABLATION_PREREG.md` (committed alone as
`c00a114` before ablation code/data; SHA-256
`97c84c2f5386fdcd239ac9dffa2f5e251862a43c66db995ef013a0a783778cbe`).
Implementation committed before the run as
`f57f3b6456b3defa4d22b8fb571b4ed9dfb047c5`. Branch
`research/native-learning-ablation-provenance`, pinned base
`3811b7ad3366e59cf5291a07a824c36afc286cf5` (PR #69 head at branch
creation; contains pinned preregistration `6b84ca7` and
implementation `0562f69`). Not merged; no planner/production change.

Original experiment unchanged: preregistration, generator, runner,
results, and evidence of the original native-learning test are
byte-identical to base (hashes in the remediation report). Original
status unchanged: native learning PARTIALLY VERIFIED, scoped to
integer bilinear relationship induction within a designer-supplied
class. Instinct re-review remains open; no verdict is claimed here.

## Artifact and provenance

`experiments/substrate/results_schema_ablation.json`,
SHA-256 `418d7097bfc9906306bf86e0212d6c57260aebf19ec85b3b3a41682473d3acd6`
(recorded here because a file cannot contain its own hash).
Provenance envelope inside the artifact: run ID
`0ea96c57-461d-4452-ac27-61b0c5d0c566`, preregistration SHA-256
above, implementation commit `f57f3b6…`, seeds
20261401/20261402/20261403, executed
2026-12-19T01:08:43.320Z–01:08:44.812Z, Node v24.22.1 linux/x64,
SHA-256 of every implementation file the run depended on,
`payloadSha256 05f49a009d8430c85a2fe36490080ba199bc3ecaf0ac1710878a3aa1fd0a2c87`,
`envelopeSha256 0507b2db20ac1a4a0bc5b055e83257cfe765cf2ec1153f1f45e2adf6f8f58d02`.
`verifyProvenanceArtifact` in `experiments/substrate/provenance.mjs`
recomputes both hashes; tampering with payload or provenance fails
verification (tested). Future runners must wrap results the same
way and refuse to run without an explicit implementation commit.

Disclosure: a first execution attempt was discarded before commit
because its local mirror had picked up a newer learner file from a
concurrently running cycle's staging; the provenance envelope's
implementation-file hash exposed the mismatch against the branch
base. The committed artifact is from a rerun in a mirror fetched
file-by-file from the implementation commit, with every
implementation-file hash matching that commit. Numbers were
identical; the bilinear induction path was unchanged between the two
learner versions. The discarded run is preserved in the remediation
workspace evidence, not in this branch.

## Gate (per seed, all passed)

Induced `exactFitCount` 1 and induced schema equals truth on all
three seeds; present and restored store files SHA-256 identical;
removed store entries deep-equal to present entries minus only the
schema entry; removed store contains no schema entry and no
acquisition payload; removed child reported `schemaPresent: false`,
fallback used, entry keys exactly `distractor:0..2`; removed
predictions exactly equal the frozen fallback prior's predictions;
child inputs contained no answers; restored predictions identical to
present; child source inspection passed (imports only the substrate
store module; no learner, generator, or acquisition reference;
rejects answer-bearing inputs). The child process therefore had no
path to regenerate the schema or access answers: schema absent from
its store, acquisition data never written to the store or given to
the child, answers never in its inputs.

## Results (exact / 40 held-out per seed; fresh seeds)

| Seed | Truth (a,b,c,d) | Present | Removed | Restored |
|---|---|---|---|---|
| 20261401 | (1, 1, 1, -4) | 40 (24 ext + 16 comp), MAE 0 | 0 (0 + 0), MAE 122.375 | 40 (24 + 16), MAE 0 |
| 20261402 | (1, 2, -1, -4) | 40 (24 + 16), MAE 0 | 0 (0 + 0), MAE 146.8 | 40 (24 + 16), MAE 0 |
| 20261403 | (1, 2, -3, -4) | 40 (24 + 16), MAE 0 | 0 (0 + 0), MAE 181.1 | 40 (24 + 16), MAE 0 |

Induction evaluations 90,552 per seed; prediction evaluations 56
per arm; stored bytes present/restored 2,781–2,782, removed 2,052.
All three seeds again drew interaction coefficient a=1, as in the
original experiment; that limitation carries over.

## Scoped interpretation

Within this designer-supplied bilinear class, these seeds, this
store content (three distractors plus the schema entry), this
frozen fallback, and this prediction path, the learned schema entry
is causally necessary for the observed held-out performance:
removing only it collapses exact performance from 40/40 to 0/40 on
every seed, and restoring the exact entry restores 40/40 with
identical predictions. Nothing broader is claimed; the original
PARTIALLY VERIFIED label is unchanged.

## Reproduce

From the repository root at the implementation commit or later on
this branch (Node >= 22.6 for type stripping; run in a checkout,
results file is overwritten):

```
node --test experiments/substrate/provenance.test.mjs
node experiments/substrate/run_schema_ablation.mjs \
  --implementation-commit <full SHA of the committed code being run>
```

A rerun produces a new run ID and timestamps, so its artifact hash
differs; gate figures and arm numbers must match exactly.
