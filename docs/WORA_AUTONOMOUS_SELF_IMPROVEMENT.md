# WORA Personal — Autonomous Self-Improvement Queue

Status: implemented and measured (proof run 2026-12-01)
Evidence: `docs/evidence/self-improvement-proof-2026-12-01.json`
Code: `api-server/src/os/self-improvement.ts`, `api-server/src/scripts/self-improvement-proof.ts`

## 1. What this adds

WORA can now persist a queue of improvement candidates, let the durable worker claim the next one without a new owner prompt, evaluate it against live public evidence, verify the result independently, and record the outcome.

This is not a claim of unlimited model usage or AGI. It is a bounded, inspectable loop:

1. A candidate states a question, hypothesis, evaluator and research sources.
2. The candidate is stored as an `os_artifacts` row.
3. The worker claims one pending candidate transactionally.
4. The evaluator collects live evidence through safe public providers and `web.fetch_read`.
5. A separate recomputation checks the reported metrics.
6. The worker records accepted/rejected, a cycle artifact, knowledge and an audit event.
7. The next pending candidate is selected from the persisted queue.

## 2. Why artifacts instead of a new table

The existing `os_artifacts` table already provides workspace scoping, durable JSON, stable ids and server-generated timestamps. The queue uses:

- kind `self-improvement-candidate` for the queue;
- kind `self-improvement-cycle` for immutable cycle evidence.

This avoids a parallel persistence system. Claims use `BEGIN IMMEDIATE`; stale `running` claims older than 30 minutes return to `pending`.

## 3. Evaluators

| Evaluator | Candidate change | Independent check |
|---|---|---|
| `query-expansion` | Present-term keyphrase query composition (`refineQueriesV2`) | Recomputes relevance, coverage and provider/host diversity from raw selected sources. Two paired repetitions per objective alternate order. |
| `claim-selection` | Claim cue/number scoring instead of the first sentence | Recomputes informative/boilerplate counts from raw selected sentences. |
| `fetch-cache` | Five-minute, 100-entry in-process TTL cache for public readable pages | Recomputes timings, cache hits and content identity from raw samples. |

The query candidate is integrated only after acceptance. The fetch cache applies only after the URL has passed the existing safe-fetch policy. Public page text is cached; no credentials or private responses are cached.

## 4. Measured proof

The proof starts a real worker child process against a file-backed SQLite database, registers three candidates, stops the worker after the first cycle, restarts it, and verifies the persisted queue.

| Candidate | Result | Measured effect |
|---|---|---|
| `query-expansion.v1` | accepted | relevance `9.146` → `10.146`; selected `18` → `18`; providers `3` → `2` (one-provider variance allowed) |
| `claim-selection.v1` | accepted | informative claims `0` → `1`; boilerplate `0` → `0`; pages `2` |
| `fetch-cache.v1` | accepted | second fetch `98 ms` → `0 ms`; total `208 ms` → `99 ms`; identical content `2/2` |

All 13 proof assertions passed, including three cycles after restart, no duplicate cycles, independent verification for every accepted candidate, native architecture evaluation, database integrity and no credential signatures in the evidence.

## 5. Security

- Candidate sources must use HTTPS.
- Evaluators fetch only through `safeFetch`/`web.fetch_read`, which block private hosts, unsafe ports, downgrade redirects and oversized responses.
- API registration is owner/admin only; reads are workspace-scoped.
- Persisted content passes through `redactSecrets`.
- The worker never auto-approves a candidate; acceptance requires every check to pass.
- Rejected candidates stay rejected; they do not change production behavior.
- The cache is bounded and only stores public readable text after the safe-fetch boundary.

## 6. Run it

```bash
cd api-server
npm run proof:self-improvement
```

The script writes `docs/evidence/self-improvement-proof-2026-12-01.json` and exits non-zero if any assertion fails. It uses no paid provider, deployment or production database.

## 7. Honest limitations

- Three cycles prove the queue and live-evaluation chain, not long-duration autonomy.
- Public search ranking and page content vary between runs; these are not controlled benchmarks.
- The claim-selection sample was two pages. It shows the metric separates first-sentence boilerplate from a claim-like sentence on that sample only.
- Provider diversity may fall when keyphrase queries are more specific; the evaluator allows a one-provider variance and records the tradeoff.
- The queue evaluates only changes with a defined evaluator. It does not invent arbitrary patches or install untrusted code.

## 8. Open-ended architecture evaluator

`open-ended-architecture` is now a self-improvement evaluator. It runs the native open-ended lab against development tasks only, scores hidden holdouts independently, records failed tasks and replays reported programs.

Measured combined cycle:

- fixed primitives: 9/11 development, 4/6 hidden holdout;
- discovered macro + learned affine: 11/11 development, 6/6 hidden holdout;
- retention 11/11, correct abstention 1/1, false confident 0;
- 60,739 candidate programs, about 325 ms, no external model.

The cycle is accepted only when every check and the independent verification pass. It links a completed master-mission milestone and records an `architecture.evaluated` event. A follow-up candidate is persisted with `availableAt` one hour in the future; the worker skips it until the cooldown expires, so the queue continues without a tight loop. The restart proof also registers a second immediately available `macro-transfer` mission after the restart; the restarted worker runs and accepts it.

See `docs/WORA_OPEN_ENDED_ARCHITECTURE.md`.

## 9. Procedural generalization evaluator

`generalization-architecture` is now a self-improvement evaluator. It generates development and holdout tasks from five independent seeds across list, math, logic, state and relational domains. Candidate construction sees development examples only. A schema-library learner discovers parameterized fragments, validates them on held-out development examples, and reuses them across domains.

Measured over 65 procedural holdouts:

- schema library 40/65 versus fixed search 35/65;
- deep composition 11/30 versus 8/30;
- 16 correct cross-domain reuses from 17 uses;
- 10/10 correct abstentions, 0 false confident answers;
- retention drop 0;
- one measured negative transfer, reported rather than hidden.

The worker seeds the first candidate from the active master objective. `selfImprovementTick` accepts an injectable `now`, and the worker reads `WORA_SELF_IMPROVEMENT_NOW_MS`. The proof kept the master mission active, verified the cooldown with a normal-clock restart, then ran the follow-up automatically with a future clock. See `docs/WORA_GENERALIZATION_AND_SELF_DISCOVERED_INTELLIGENCE.md`.

## 10. Continual adaptation evaluator

`continual-architecture` is now a self-improvement evaluator. Existing `generalization-architecture` candidates with focus `continual-adaptation` also route to the continual lab.

It evaluates five seeds across stable, sudden, gradual, reversal and unseen-family stages. The guarded hybrid solved 92/150 shifted holdouts versus 85/150 for the strongest global schema baseline and 63/150 for fixed search, with retention drop 2, negative transfer 2, false confident 0 and correct abstention 10/10. It produced 345 revision records and 154 superseded versions.

The worker seeds `generalization.continual-adaptation` from the active master objective. The proof verifies cooldown isolation with a normal-clock restart and automatic continuation with `WORA_SELF_IMPROVEMENT_NOW_MS` two hours ahead. See `docs/WORA_CONTINUAL_ADAPTATION_AND_KNOWLEDGE_REVISION.md`.

## 11. Cross-domain structural evaluator

`cross-domain-architecture` is now a self-improvement evaluator. It uses graph, sequence, grid, logic, planning and mathematics domains with genuinely different payloads.

The candidate shared relational-transfer architecture solved 124/150 unseen tasks zero-shot and 140/150 adapted. Episodic retrieval solved 123/150 and 128/150. Retention drop was -1, negative transfer 1, adaptation gain +16. Predicate ablations show `bounded`, `ordered`, `reachable` and `invertible` contribute most.

Context and hybrid additions did not improve the candidate, so they are reported as ablations. False confidence remains 60/60 on ambiguous novel tasks. The next objective is `generalization.zero-shot-structural-transfer` with a one-hour cooldown. See `docs/WORA_CROSS_DOMAIN_STRUCTURAL_REPRESENTATIONS.md`.
