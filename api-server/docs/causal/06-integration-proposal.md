# 6. Integration — causal discovery wired into WORA's decision layer

> **Status update (2026-12-02): applied.** OpenHands is no longer part of the development
> process; Arena owns the full cycle. The integration points below were previously
> *proposed* to avoid touching another agent's files. They are now implemented, tested and
> committed. Sections 6.1–6.3 describe the history and the shared surfaces; 6.4 lists what
> was actually changed. Fully superseded text has been rewritten rather than kept as a
> plan.

## 6.1 What was done to the shared history

| Step | Detail |
|---|---|
| Base | Arena branch `arena/35aeeda5-wora-agent-os`, branched from `main` at `a1ca08c` |
| Reused | `git fetch origin "refs/heads/wora/issue-32-autonomous-rnd-readiness:refs/arena-inspect/issue32"` → `63d7de5`, merged `--no-ff` into the Arena branch (clean, no conflicts) |
| Untouched | OpenHands' branch itself: no commit, no force-push, no rebase, no branch creation on their side |
| Why merge rather than re-implement | The research kernel (`knowledge.ts`, `mission-runtime.ts`, all labs) exists only on their branch. Building against `main` would have forced duplicating the runtime, which the mission forbids |

`main` is still `a1ca08c`. Nothing has been merged to `main`, nothing deployed, no PR opened.

## 6.2 Conflict surface: deliberately zero

Every file this mission adds is new:

```
api-server/src/os/causal-lab.ts
api-server/src/os/causal-lab.test.ts
api-server/src/scripts/causal-proof.ts
api-server/docs/causal/*.md
api-server/docs/causal/causal-proof.json
api-server/package.json        ← one added script line
```

No existing module was edited. In particular `algorithms.ts`, `asi-program.ts`,
`asi-hypotheses.ts`, `research-loop.ts`, `self-improvement.ts` and `cross-domain-lab.ts`
are untouched, so a rebase of OpenHands' branch onto this work has exactly one hunk to
consider (`package.json`). Every other file is additive and will not collide.

The test glob `src/os/*.test.ts` already picks up `causal-lab.test.ts`; no test-runner
change was needed.

## 6.3 What is shared rather than duplicated

| WORA facility | How the lab uses it |
|---|---|
| `db.ts` | `getOsDb`, `newId`, `nowIso`, `audit` — no new table, no migration |
| `knowledge.ts` | one `recordKnowledge` per evaluation, kind `proven_improvement` or `failed_approach`, with the full check list in `evidence` |
| `mission-runtime.ts` | `getActiveMasterMission` + `recordMasterEvent('causal-evaluation', …)` when a mission is active; advisory only |
| `package.json` proof-script convention | `proof:causal`, alongside `proof:research`, `proof:cross-domain`, … |

There is no scheduler, queue, worker, lease, migration or database of its own. The lab is a
library plus a script, which is what the mission's "no duplicate mission runtime, database,
scheduler or worker" constraint requires.

## 6.4 What was actually integrated

The lab was previously invisible to WORA's decision layer: an agent asking for a causal
method still received `unsupported`, so the capability effectively did not exist. Four
surfaces were wired, each conditional on evidence being present.

**1. Capability registry (`algorithms.ts`) — conditional, scoped, and deliberately narrow.**

- `ProblemFeatures` gained `hasInterventionalData?: boolean`, with the same flag in the zod
  schema, because causal identification requires intervention data.
- `causal_analysis` was removed from the blanket `unsupported` list and given its own branch:
  without intervention data the request is still **`unsupported`**, with the reason naming
  the missing evidence; with it, `primaryFor('causal_analysis')` selects the new catalog
  entry. This is the honesty property that matters: the registry never silently answers a
  causal question with an association.
- New catalog entry `causal-interventional-discovery` (toolId `causal.interventional`,
  costClass `low`, deterministic, maturity `tested`) carrying its preconditions,
  failure conditions, verification steps and four limitations — including the fact that
  targeted-vs-random selection is **not** statistically established.

**2. Scientific catalog (`science.ts`).** `causal_analysis` now maps to the
`decision_causal` domain, which gained a method entry `interventional-causal-discovery`
with status **`partial`** (not `implemented`). The old `causal-inference` entry stays
`not_implemented`, because observational identification genuinely has no strategy here —
so an observational-only causal request still reports a declared gap.

**3. Self-improvement loop (`self-improvement.ts`, `worker.ts`, `scheduler-ticks.ts`).**
`causal-architecture` is now a first-class evaluator alongside the four existing lab
evaluators, with `seedCausalResearch()` registering the question and a bounded four-seed
run inside a worker tick (~15 s) so it fits the existing slice. A failing check therefore
enters the same backlog/`failed_approach` machinery as everything else, and the follow-up
scheduler treats it like the other research tracks.

**4. Durable mission linkage (`causal-lab.ts`).** `runCausalEvaluation` now calls
`linkCausalFinding`, which creates or updates the objective
(`Interventional causal discovery`), records a completed milestone with acceptance
criteria, appends to the milestone evidence history, and emits a `causal.evaluated` master
event — the same surfaces `cross-domain-lab.ts` writes. The evaluation payload now reports
`masterLink`.

**Verification of the integration.** `causal-integration.test.ts` (5 tests) asserts, among
other things, that a causal request without intervention data is still unsupported, that a
scientific selection reports the method as `partial` rather than `implemented`, that the
objective and milestone rows exist after an evaluation, and that seeding is idempotent and
the worker tick actually evaluates the candidate. 102 tests across the affected suites
(`causal-lab`, `causal-integration`, `science`, `research`, `phase7`, `phase7_1`,
`self-improvement`, `self-improvement-api`, `worker`, `scheduler-ticks`,
`adaptive-intelligence`, `adaptive-benchmark`, `scientific-e2e`) pass, with `tsc --noEmit`
clean.

## 6.5 How to run, from either side

```bash
cd api-server
npm run proof:causal                 # ~70 s, full table + checks, exit 1 when a check fails
npx tsx --test src/os/causal-lab.test.ts   # ~5.4 s
```

The proof script is the artefact to review; `docs/causal/causal-proof.json` is the machine
readable result of the run reported in `05-evidence.md`.

## 6.6 What a merge to `main` would need to satisfy

`main` (`a1ca08c`) does not contain the research kernel, so a merge is not a small step.
Before this lands anywhere:

1. A second agent or human re-runs `npm run proof:causal` and gets the same table. The run is
   deterministic; a mismatch means a platform or Node-version difference worth understanding.
2. `npx tsc --noEmit` and the full `npm test` suite pass on the merged tree (verified on this
   branch: typecheck clean, `causal-lab.test.ts` 12/12).
3. Someone other than this agent decides whether the failing check should be relaxed to a
   mean-based test or whether the claim should stand as not-accepted. That is a scientific
   judgement, not a coding one, and it should not be made by the author of the benchmark.

## 6.7 Explicit non-actions

No push to `wora/issue-32-autonomous-rnd-readiness`. No PR to `main`. No merge to `main`.
No deployment. No paid service, no GPU, no provider call. The branch holds the work; the
decisions above belong to the owners of the repository.
