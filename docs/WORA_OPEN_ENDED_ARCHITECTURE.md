# WORA Personal — Open-Ended Architecture Research (Phase 1)

Status: first research increment implemented, tested and proven (2026-12-01)
Evidence: `docs/evidence/open-ended-architecture-proof-2026-12-01.json`
Code: `api-server/src/os/open-ended-lab.ts`, `api-server/src/scripts/open-ended-proof.ts`

## 1. Audit and preservation

The work started from branch `wora/issue-32-autonomous-rnd-readiness` at remote commit `bcd7678`, the head of PR #33. The working tree was clean before changes.

Reused, not duplicated:

- `os_artifacts` for durable candidates, cycles and evaluations.
- The durable self-improvement queue and worker.
- The master-mission objective/milestone/event tables.
- The existing owner/admin RBAC and workspace scoping.
- The existing knowledge ledger, audit log and secret redaction.
- The existing native architecture lab and research/evaluation evidence.

No second database, scheduler, mission queue or runtime was introduced. The master mission is paused during the proof so unrelated model work cannot contaminate the measurement.

## 2. Representation beyond the fixed list

The lab keeps a small supplied base vocabulary and adds two discovery mechanisms:

1. **Discovered parameterized macro.** Successful development programs `drop(2) > sortAsc` and `drop(3) > sortAsc` are anti-unified into `drop(k) > sortAsc`. This macro is not in the supplied vocabulary. It is discovered from solved programs, stored with its source programs and reused on unseen `k` values.
2. **Learned affine operation.** At every synthesis prefix the lab fits `y = a*x + b` from demonstrations and accepts only an exact fit. The resulting operations `3x+2` and `4x-1` are discovered coefficients, not supplied primitives.

Honest distinction:

- The **macro** is a genuinely new reusable abstraction derived by anti-unification.
- The **affine hypothesis class** is supplied by the developer. Its coefficients and concrete operation instances are discovered. It is not a self-invented neural architecture.
- The base operations remain supplied. Phase 1 removes the claim that all useful operations must be in a fixed primitive list; it does not claim a fully self-invented representation.

The synthesis preference is minimal description: a candidate may use a discovered abstraction only when it is shorter than the fixed-primitive solution. This prevents a spurious macro from winning on a training coincidence.

## 3. Experiments and hidden evaluation

Development tasks: 11, visible to candidate construction.
Hidden holdout A: 6 tasks, never visible to candidate construction.
Hidden holdout B: 4 deeper-composition tasks used by the generated follow-up objective.

Holdout A covers:

- unseen macro parameter (`drop(1)`, `take(1)`);
- unseen affine coefficients (`5x-3`, `-2x+1`);
- an unseen composition;
- an unsupported task where the correct behavior is abstention.

The scorer and replay verifier are independent of synthesis. A failure is stored with the expected value, prediction and program. Acceptance was not relaxed to make the candidate pass.

## 4. Measured results

| Metric | Fixed-primitive baseline | Candidate |
|---|---|---|
| Development solved | 9/11 | 11/11 |
| Hidden holdout A solved | 4/6 | 6/6 |
| Structurally novel solved | 3 | 5 |
| Retention after holdout | n/a | 11/11 |
| False confident answers | 0 | 0 |
| Correct abstention | 1/1 | 1/1 |
| Candidate programs searched | 43,689 | 60,739 |
| Wall time | n/a | ~325 ms |
| External model | none | none |

The candidate outperformed the baseline on unseen tasks, so the self-improvement cycle accepted it. The proof also records the macro derivation and affine coefficients.

### Failure analysis from the first attempt

- The first candidate solved 10/11 development tasks because a two-step `reverse > macro` program fit one training set and failed the test. The fix was a minimal-description preference, not a lower acceptance threshold.
- The first hidden transfer suite was discarded as ill-posed: one task's training examples were fit by a simpler program that failed the test, so it measured task design rather than transfer. The corrected suite requires the intended composition. The initial failure is recorded here; the acceptance criteria were unchanged.

## 5. Learning, transfer and retention

- Learning efficiency: each affine operation is fit from two demonstrations.
- Transfer: holdout A uses coefficients and parameters not present in development.
- Composition: the macro-transfer focus solves `drop(k) > sortAsc > affine(3x+2)` with `k=1` on an unseen task.
- Retention: the development score is re-evaluated after the holdout and stays 11/11.
- Abstention: the unsupported append task returns no program instead of a confident wrong answer.
- Reproducibility: a second run produced identical predictions and programs.

## 6. Research loop integration

The open-ended lab is an evaluator in the existing self-improvement queue:

1. A persisted candidate names a falsifiable hypothesis and the `open-ended-architecture` evaluator.
2. The durable worker claims it transactionally.
3. The lab builds the candidate from development tasks only.
4. The hidden holdout is scored independently.
5. The cycle is accepted/rejected with checks, metrics, failed tasks and verification.
6. The master mission receives an objective, a completed milestone with evidence and an `architecture.evaluated` event.
7. A follow-up research candidate is persisted with a one-hour cooldown.

The generated follow-up from this cycle is `open-ended.macro-transfer`: “Do learned macros and affine schemas transfer to deeper unseen compositions?” It stays pending until its one-hour cooldown. The proof also registered a second, immediately available mission with the same focus after the restart; the restarted worker ran it and accepted it. The `macro-transfer` focus solved 4/4 unseen deeper tasks versus 2/4 for fixed primitives.

## 7. APIs

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/os/open-ended-lab` | Workspace read |
| POST | `/api/os/open-ended-lab/run` | Owner/admin |
| GET | `/api/os/self-improvement` | Workspace read |
| POST | `/api/os/self-improvement/candidates` | Owner/admin, now accepts `focus` and `availableAt` |
| POST | `/api/os/self-improvement/tick` | Owner/admin |

## 8. Security and cost

- No external model, paid provider, network call or pretraining.
- No automatic install scripts or untrusted code execution.
- Candidate sources must use HTTPS; the existing self-improvement validation still applies.
- All reads are workspace-scoped; all mutations require owner/admin.
- Artifacts and proof evidence pass through `redactSecrets`.
- The proof checks for credential signatures.
- The master mission is paused during measurement; no merge or deployment was performed.
- Computational cost is bounded: about 60k candidate programs and 325 ms for the combined evaluation.

## 9. Restart and durability

The proof started the real durable worker over a file-backed SQLite database, waited for one accepted cycle, stopped the worker, started a new worker with a new PID, waited four seconds to prove the cooled-down follow-up did not run early, then registered a second immediately available mission and waited for the restarted worker to finish it. Results:

- one accepted cycle survived the restart;
- the cooled-down follow-up was not run early;
- a second immediately available research mission was registered after the restart and the restarted worker ran and accepted it;
- no duplicate cycle;
- the follow-up stayed pending and unavailable before its cooldown;
- the master milestone and evidence survived;
- SQLite `PRAGMA integrity_check` returned `ok`.

## 10. Remaining limitations

- Small, hand-authored task suites; not AGI evidence.
- The affine hypothesis class is supplied; only coefficients are discovered.
- Base operations remain supplied.
- No neural/differentiable, retrieval-based or meta-learning candidate is implemented yet.
- The macro is a parameterized composition of supplied operations, not a new primitive semantics.
- Two worker cycles are not sustained autonomy.
- Holdout generation is independent in use but not yet procedurally generated.
- The follow-up cooldown is one hour; long-duration behavior is untested.

## 11. Next research mission

The most important remaining limitation is that the discovered abstraction is a parameterized composition of supplied list operations, not a new representation learned from raw structure. The next mission is already queued:

- **Key:** `open-ended.macro-transfer`
- **Question:** Do learned macros and affine schemas transfer to deeper unseen compositions?
- **Hypothesis:** A discovered macro plus a fitted affine map solves structurally deeper holdout tasks better than fixed primitives.
- **Focus:** `macro-transfer`
- **Cooldown:** one hour
- **Evidence on completion:** hidden 4/4 versus baseline 2/4, macro reuse, independent replay.

After that, the loop generates a generalization-gap mission from its findings. Future work should add procedurally generated holdouts, counterexample-guided macro preference, and a non-list representation to test whether the lab can discover structure rather than parameterize a supplied family.

## 12. Phase 2 continuation

The next research mission moved beyond hand-authored list tasks. `generalization-lab.ts` generates development and holdout tasks from five independent seeds across list, math, logic, state and relational domains. It learns parameterized fragments from development programs, validates them on held-out development examples, and reuses them across domains.

Measured over 65 procedural holdout tasks:

- schema library 40/65 versus fixed search 35/65;
- deep composition 11/30 versus 8/30;
- 16 correct cross-domain reuses from 17 uses;
- 10/10 correct abstentions, 0 false confident answers;
- retention drop 0;
- one measured negative transfer, reported rather than hidden.

The worker now seeds the first candidate from the active master objective, runs it, persists a one-hour follow-up, and runs that follow-up automatically after a worker restart with an injected future clock. The proof did not register the follow-up by hand.

See `docs/WORA_GENERALIZATION_AND_SELF_DISCOVERED_INTELLIGENCE.md` and `docs/evidence/generalization-phase2-proof-2026-12-01.json`.
