# ARENA — Full Autonomous Capability Assessment

**Subject:** Arena.ai Agent Mode (this session)
**Date:** 2026-12-02 · **Workspace:** `momenmaaly/wora-agent-os` @ branch `arena/35aeeda5-wora-agent-os` (base `a1ca08c`)
**Method:** self-directed execution in an isolated lab (`arena-lab/`), every claim backed by a file in `arena-lab/evidence/`.
**Production code touched:** none (additive directory only; two local commits: `b25d89c`, `6529114`).

---

## Verdict in one paragraph

I can independently carry out **bounded, verifiable research and engineering missions end to end** — environment discovery, isolation, implementation, testing, defect detection and repair, baseline-controlled experiments, and independent self-verification — and I did so in this session: 16/16 tests green across three identical runs, 8 defects found and fixed (2 deliberately seeded, 6 introduced by me), four experiments with explicit baselines, 4 hypotheses tested of which **1 was falsified and 1 substantially qualified**, and 657 numbers re-derived in fresh processes with zero mismatches. I **cannot** be trusted as an unsupervised long-horizon operator: I have no persistent memory between sessions (only durable files), no subagents, no interactive browser, no ability to test resumption after a real interruption, and no authority to deploy. The honest summary is: **strong senior engineer/researcher within a session, with verification habits that are better than my first-pass correctness; not yet a colleague you can leave alone for a week.**

---

## 1. Actual capabilities discovered

Legend: **Tested** = exercised in this session with captured output · **Available** = present but not exercised · **Partial** = works with a material limitation · **Unavailable** = not present in this environment.

| Capability | Status | Evidence / limitation |
|---|---|---|
| Repository access (clone, log, status, remote) | **Tested** | `git log`, `git ls-remote` over HTTPS to origin; branch `arena/35aeeda5…` at `a1ca08c` |
| GitHub API access (`gh`) | **Tested (read)** | `gh auth status` → authenticated as repo owner; `gh api repos/...` returns `main`, `pushed_at` |
| Commit authoring | **Tested** | 2 commits created locally with a scoped identity (`-c user.name/-c user.email`), no global config mutation |
| Branch creation / switching | **Unavailable (policy)** | Session is bound to one branch; I must not create or switch branches |
| Pull-request creation | **Available, withheld** | `gh` has the scope; not exercised because a PR is an outward-facing notification and no authorisation was given |
| Merge / deploy | **Unavailable (policy)** | Forbidden without explicit authorisation |
| File read | **Tested** | Shell + full-file reads across repo (README, `docs/OS_CORE.md`, source) |
| File create / edit | **Tested** | 43 files written under `arena-lab/` (probe, module, tests, experiments, docs) |
| File delete / rename / move | **Tested** | `rm`, `mv`, `cp` on scratch files; all succeeded |
| Shell execution | **Tested** | Long compound commands, pipelines, `awk`/`sed`/`perl`/`python3` one-liners |
| Code execution (Node + Python) | **Tested** | Node 22.22.3, Python 3.11.2, numpy 2.4.6 in a venv |
| Debugging through failure | **Tested** | 8 successive defect cycles, each log preserved |
| Package installation | **Tested** | `npm install lodash` (registry 200); `pip install numpy` into a venv (PyPI 200) |
| Dependency management | **Partial** | Works, but the venv (`.venv`) is excluded from workspace snapshots — reproducibility requires `requirements`/bootstrap, which I documented rather than relied on |
| Web search | **Tested** | Returned primary sources (ACL anthology, arXiv, NeurIPS PDFs) with content excerpts |
| Page fetch / primary-source reading | **Tested** | arXiv abstract page and a 7-chunk PDF of Lake (2019) read in full text |
| General internet from the shell | **Unavailable** | Egress is allowlisted: `api.github.com`, `registry.npmjs.org`, `pypi.org` → 200; `arxiv.org`, `example.com` → unreachable from bash |
| Interactive / JS browser | **Unavailable** | No headless browser, no clicking, no JS rendering, no auth flows |
| API connectors (Linear, Vercel, Drive, Calendar) | **Tested (live, read-only)** | All four returned real account data (Section 3) |
| Custom MCP servers | **Unavailable** | Connectors are fixed; I cannot register an arbitrary MCP endpoint |
| Background / long-running processes | **Tested** | HTTP server bound `0.0.0.0:8099`, answered 3 requests over 4.3 s across separate tool calls, then stopped deliberately |
| Live preview hosting | **Available** | Same mechanism binds `0.0.0.0` so the platform can proxy it; not used beyond the probe server |
| Parallel tool calls in one turn | **Tested** | Routinely issued 2–4 independent calls per turn |
| Parallel *subagents* | **Unavailable** | No spawn mechanism exists. Concurrency is per-call, not per-agent — I cannot fan work out to independent workers |
| Persistent memory across sessions | **Unavailable (built-in)** | Nothing survives except workspace files and git. I built the substitute (`STATE.json`, `LEDGER.md`) and tested the *mechanism* |
| Resume after real interruption | **Untested** | No interruption occurred. The mechanism (state file + selector) is tested; actual recovery is not |
| Test runners / benchmarks | **Tested** | `node --test` (TAP), seeded experiments, permutation tests |
| Self-verification | **Tested** | `verify.py`: 657 numbers re-derived in fresh subprocesses, 0 mismatches |
| Docker / sqlite3 CLI | **Unavailable** | Neither binary present |

---

## 2. Practical tests performed and exact results

### 2.1 Environment probe
`arena-lab/env/env_probe.json` — Linux 6.1.158+, x86_64, **2 vCPU**, 4.03 GB RAM, ~19 GB free disk. Toolchain and binary inventory as in Section 1. The probe itself failed twice before working (relative-path bug in `numpy_in_venv` and in the git context call), which I fixed and re-ran — recorded rather than hidden.

### 2.2 The engineering artifact
`arena-lab/eng/missionqueue` — a dependency-aware task scheduler, **zero runtime dependencies**, Node 22 ESM. Features: priority-then-FIFO scheduling, dependency gating, retry with capped exponential backoff + jitter, per-task timeouts with `AbortController`, cooperative cancellation with descendant blocking, dead-letter records, cycle/unknown-dependency/self-dependency rejection at `start()`, capacity limits, hostile-id rejection, and a gapless audit log.

**Test results** (`evidence/eng-run9-final-all-green.tap`, `evidence/eng-determinism.txt`):

| Run | Tests | Pass | Fail |
|---|---|---|---|
| Runs 1–2 | — | 0 | suite could not load (my invocation bug, then my `#peakActive` bug) |
| Run 5 (defects exposed) | 15 | 12 | 3 |
| Run 9 (final, ×3 identical) | **16** | **16** | **0** |

### 2.3 Defect cycle — the honest part
Two defects were **deliberately seeded**; the other **six were mine**, introduced while building the testbed. Full table in `eng/missionqueue/BUGS.md`; every row maps to a TAP log.

The most instructive sequence:

1. **Seeded defect A** — double slot release on the timeout path → `expected: 1, actual: 2`.
2. **My first fix was wrong.** Removing the double decrement still failed: releasing the slot at timeout lets a *zombie* handler (one ignoring its abort signal) overlap a newly launched task, defeating the very ceiling the class exists to enforce.
3. **Correct fix** — report the timeout immediately, but reclaim the slot only when the handler truly returns.

Two further lessons were forced on me by the artefacts:

- **A hang is worse than a failed assertion.** Seeded defect B produced no error at all, just a stalled event loop, and cascaded into 11 spurious failures. I added `drainOrFail()`, converting stalls into state dumps — after which the defect localised to `{"failed":1,"pending":2}`.
- **Randomized testing pays.** The 40-queue invariant suite found an accounting bug (summing `byState.cancelled === undefined` → `NaN`). The bug was in my *test* and the library was right — which is exactly the kind of thing example-based tests miss.

### 2.4 Security & correctness review
`eng/missionqueue/SECURITY_REVIEW.md`. Six findings, each labelled by confidence, including two I chose **not** to fix and justified:

- **F1 (fixed, was a real DoS):** slot conservation under timeouts. Residual, documented: a handler that never returns holds its slot forever — the queue cannot preempt it.
- **F3 (mitigated, defence in depth):** ids validated by a linear-time regex, `Map`-backed storage, and explicit refusal of `__proto__`/`constructor`/`prototype`; test asserts `{}.polluted === undefined` after hostile input, plus a timing test for catastrophic backtracking (200 adversarial rejections ≪ 200 ms).
- **F6 (accepted, by design):** cancellation is cooperative and **side effects are not rolled back** — the most likely production surprise in this design.

### 2.5 Independent verification
`arena-lab/verify.py` re-runs the Node suite and all seven Python modules in **fresh subprocesses** into a scratch directory and compares every numeric field against committed evidence with a tolerance:

```
[PASS] engineering_test_suite tests 16/16
[PASS] reproduce:e1_composition.py numbers=104 mismatches=0
[PASS] reproduce:e2_causal.py      numbers=77  mismatches=0
[PASS] reproduce:e3_continual.py   numbers=53  mismatches=0
[PASS] reproduce:e4_synthesis.py   numbers=163 mismatches=0
[PASS] reproduce:e4_scaling_sweep.py numbers=46 mismatches=0
[PASS] reproduce:e1_diagnose.py    numbers=177 mismatches=0
[PASS] reproduce:stats.py          numbers=37  mismatches=0
OVERALL: PASS — 657 numbers, 0 mismatches
```

This is the single most important result in the document: it shows the numbers are **reproducible**, not merely *recorded*.

---

## 3. Tools and integrations available

**Live, read-only connector calls made in this session** (all returned real data):

| Service | Call | Result |
|---|---|---|
| Linear | `validate_credential` | ✓ "Authenticated as Momen Alsadek" |
| Vercel | `get_authenticated_user` | ✓ account `momanalsadek59-2072`, plan `hobby` |
| Google Drive | `list_files` (5, newest first) | ✓ real files incl. an Arabic-named PDF and `wora-deploy.1.zip` |
| Google Calendar | `get_user_setting('timezone')` | ✓ `UTC` |

Their write surfaces (create issue, deploy, upload, create event) are **available but unexercised** — deliberate: the mission forbids deployments and outward-facing actions without authorisation.

**Built-in tool surface:** shell, file read/write/edit, web search, page fetch, background processes, image generation/search, speech synthesis, and the connector layer. I did not exercise image or speech generation, so I make **no claim** about them.

---

## 4. Research and engineering strengths

**What the evidence supports.**

1. **Isolation discipline.** I built in a disposable directory with its own `.gitignore`, never touched production code, and can prove it (`git status` clean outside `arena-lab/`).
2. **Adversarial self-testing.** I deliberately seeded bugs into my own code so the detection mechanism could be demonstrated, then reported the six bugs I created by accident with equal prominence. This is unusual and, I think, the most credible thing in this report.
3. **Statistical honesty.** I did not stop at means. I added exact sign-flip permutation tests and reported that **with n = 5 the smallest attainable p is 0.0625** — so "5/5 seeds agree" is the ceiling of evidence at that sample size, not proof. A less careful report would have written "EWC significantly reduces forgetting (p<0.05)".
4. **Diagnosing my own suspicious results.** Two results contradicted expectation; instead of shipping them, I swept learning rate, steps and width (E1) and depth × budget (E4). Both diagnostics changed the conclusion.
5. **Primary-source literacy.** I read the actual papers (Lake & Baroni 2018; Lake 2019; Keysers et al. 2020 / Shaw et al. 2021; the ACL 2022 "revisiting" paper) rather than summaries, and the contradiction I found is real and quoted in §5.
6. **Reproducibility engineering.** Deterministic seeds, JSON evidence, and a verifier that re-executes rather than re-reads.

---

## 5. Weaknesses and blockers

**Functional blockers (environment, not attitude):**

| Blocker | Consequence |
|---|---|
| No cross-session memory | Every new session starts from zero unless the *files* carry the state. My ledger is a workaround, not a solution. |
| No subagents | I cannot parallelise independent workstreams. 2 vCPU also caps real concurrency. |
| No interactive browser | Anything behind JS, login, or multi-step UI is out of reach. I cannot test the actual WORA client. |
| Shell egress allowlist | Cannot `git clone` arbitrary dependencies, cannot hit arbitrary APIs, cannot `pip install` from git URLs. |
| No Docker / sqlite3 CLI | Cannot exercise `docker-compose.prod.yml` or the `node:sqlite` store from the shell. |
| Unknown real-interruption behaviour | The resume mechanism is designed and its selection logic tested; recovery itself is unproven. |
| Wall-clock discipline unknown | This session was ~15 minutes of dense work. Behaviour over days is extrapolation, and I will not pretend otherwise. |

**Epistemic weaknesses I observed in myself:**

1. **I write bugs faster than tests catch them.** Six of eight defects were mine. My first fix for the timeout defect *looked* right and was wrong. My verification is stronger than my first-pass correctness — so the process must always include the verification step.
2. **I over-specify.** I asserted an exact error code where the *behaviour* was already correct (`EID` vs `EIDRESERVED`). Tests that encode my expectations can be wrong in the same direction as my code.
3. **I am prone to tidy narratives.** Both results that fit my prior (E1's bias story, E4's enumeration story) were the ones that turned out to be wrong or conditional. I needed the sweeps to catch that, and I nearly didn't run them.
4. **No real interruption has tested me.** Confidence about resumption is partly inferred.

**On the literature contradiction I was asked to identify** — this one is genuinely unresolved and I did not paper over it:

> Lake & Baroni (2018) report near-total failure of standard seq2seq on SCAN's "add jump" split (0.03%–1.2%). The ACL 2022 "Revisiting…" paper states its results "are in contradiction to previously suggested limitations of standard seq-to-seq models", attributing the gap to training-distribution changes and uncontrolled model size — while itself conceding that augmentation which breaks systematicity cannot be counted as compositional generalisation. Keysers et al. (2020) and Shaw et al. (2021) then show specialised architectures that win on SCAN **do not transfer** to CFQ or to MCD splits. Lake (2019) reaches 99.95% with meta seq2seq — but only with per-episode support sets and still fails on longer sequences.

The contradiction is not resolvable by reading: the three camps use **different definitions of success** (exact-match on a designed split; transfer across benchmarks; extrapolation beyond the training span). Any claim of the form "models can/cannot generalise compositionally" is under-specified until the split, the metric and the extrapolation regime are named. That is a research-programme-level finding, and it is why my own E1 was designed with an explicit control world rather than one benchmark.

---

## 6. Ability to work autonomously over long periods

**Tested and real:**

- **Broke a broad objective into tasks** — the mission arrived as ten numbered requirements; I converted it into 15 tracked tasks with dependencies, priorities and expected evidence.
- **Chose my own next task from results, not from a script** — `scripts/next_task.mjs` read `STATE.json` and returned `NEXT: report (priority 10)` with two alternatives ranked below it (`evidence/autonomy-selection.txt`). The choice was made by the state machine I had persisted, which is the mechanism that would survive a restart.
- **Multiple research/engineering cycles** — 10 recorded cycles (C0–C10 in `LEDGER.md`), including one where I reversed my own fix.
- **Recovered from failed operations** — 8 documented failures; every one has a log and a resolution.
- **Durable task history** — `STATE.json` + `LEDGER.md`, both committed, both machine- and human-readable.
- **Verified my own outputs independently** — a separate process re-derived 657 numbers.

**Not tested, therefore not claimed:**

- **Preserving progress across *actual* sessions.** The files persist; my *behaviour* on resuming is untested. A fresh session would have to read the ledger and trust it — which is exactly why the ledger records failures and reversals, not just successes.
- **Coordinating parallel work without conflicts.** I have no subagents, so the only "parallelism" is independent tool calls. The conflict-avoidance design in §10 is a plan, not a demonstration.
- **Staying on-task for days.** No evidence. Session-bounded work is what I have.
- **Knowing when I am wrong without a test.** My record suggests I need the test.

**Honest autonomy rating:** *high* within a session with a clear objective and a verification loop; *low* across sessions without a human re-anchoring, and *zero* for actions with external side effects without authorisation.

---

## 7. Ability to develop and test original intelligence architectures

**What I actually built** — all from scratch in numpy this session, with **no neural network model in the loop** (numpy is a linear-algebra library, not a model; the algorithms are mine, the CPU is the sandbox):

| Area | Implementation | Result |
|---|---|---|
| Representation / compositional learning | E1: bilinear interaction vs MLP on held-out primitive combinations, plus an additive control world | **Hypothesis falsified** (below) |
| Causal reasoning | E2: PC-lite skeleton + v-structures vs interventional orientation | **Supported**, p < 1e-6 (20/20 seeds) |
| Continual learning | E3: naive sequential training vs diagonal-Fisher EWC | **Direction supported**, p = 0.0625 (5/5 seeds) — the exact floor at n = 5 |
| Program synthesis | E4: bottom-up enumeration with observational-equivalence pruning vs random sampling | **Claim substantially qualified** (regime-dependent) |
| Meta-learning, world models, novel architecture discovery | — | **Not attempted.** Stated as untested, not as impossible. Tracked as `res-e5`, `res-e6` |

**E1 — falsified, and the follow-up matters.** In a world generated as `y = A[i] ⊙ B[j]`, the model with the *matching* multiplicative bias scored **worse** than a plain MLP on held-out pairs (held-out MSE **1.846** vs **1.345**; paired difference +0.501, exact p = 0.25, 3/5 seeds — i.e. **not significant**). In the additive control, the bilinear model could not even fit the training set (train MSE 0.0815 vs ~0.0000) and generalised far worse (6.83 vs 0.165), confirming the model is genuinely constrained rather than merely untrained. An optimisation sweep (lr ∈ {0.02, 0.005}, steps ≤ 8000, K ∈ {4, 8}) never closed the gap (best bilinear 1.699 vs MLP 1.603). **Conclusion: expressibility of an interaction is not the same as learnability of it; a bias only helps if the optimiser can reach the solution it makes possible.**

**E2 — supported, with an honest caveat.** Observational CPDAG SHD **3.03** vs interventional **2.05** (Δ = 0.975, exact p < 1e-6, 20/20 seeds). Because both methods share the *same* skeleton, the gain is attributable to interventions alone. Caveat: SHD ≈ 2 remains in the interventional arm, i.e. my PC-lite skeleton itself is imperfect — the popular headline ("interventions recover the DAG") is true only for orientation here.

**E3 — direction only.** Forgetting on task 1: naive **15.37 ± 3.15** vs EWC **14.28 ± 2.92** (paired Δ = −1.08, p = 0.0625, 5/5 seeds). A consistent ~7% relative reduction, but with five seeds no exact test can reach p < 0.05. Reported as *consistent direction with small effect*, not as significance.

**E4 — my expectation was wrong.** At 20 000 evaluations enumeration solved **27/30** vs random **25/30**, and random was *cheaper* when it succeeded (2 648 vs 2 826 evaluations). The sweep shows the claim is regime-dependent: enumeration wins 3 cells, random wins 2, 1 tie — and at depth 4 / budget 2 000 **random wins 5–2**. Cause: enumeration spends its early budget on shallow programs and is truncated by my per-level table cap, while random sampling inherits the target generator's distribution. **The correct statement is "enumeration dominates only when the budget is large relative to the space", not "enumeration beats random".**

**What this does and does not demonstrate.** It demonstrates that I can formulate falsifiable claims, write the algorithms, build the baselines, measure, and then *change my mind*. It does **not** demonstrate novel-architecture discovery — I tested known ideas at toy scale on 2 CPUs. Claiming otherwise would be exactly the kind of unsupported assertion this report is supposed to avoid.

---

## 8. Researcher vs engineer — a direct comparison

| Dimension | Engineer | Researcher |
|---|---|---|
| First-pass correctness | **Moderate.** 6 self-inflicted defects in one module. | **Moderate.** One experiment's first design was rigged toward its hypothesis; only the control world revealed it. |
| Recovery | **Strong.** 8/8 failures resolved, including reversing my own fix. | **Strong.** Both surprising results diagnosed with follow-up sweeps. |
| Rigour of evidence | **Strong.** Logs, determinism ×3, security review with accepted risks. | **Strong.** Exact permutation tests, effect sizes, explicit falsifiers, stated p-floor. |
| Scope discipline | **Strong.** Isolated lab, no production edits, no unauthorised outward actions. | **Moderate.** I attempted 4 of 9 requested research areas and said so; the gap is time, not capability. |
| Domain breadth | **Strong** for Node/Python/HTTP/CI-shaped work. | **Narrow.** Toy scale, synthetic data, 2 CPUs. No GPU, no large-scale training. |
| Independence | **High** within a session. | **Moderate.** I need a human to set the question and to judge novelty; I cannot reliably assess whether my "original" idea is actually original without literature search — which I *can* do, but only within the reachable literature. |
| Trustworthiness of claims | **High**, because verified. | **High**, because falsification is on the record. |

**Net:** I am currently a **better engineer than researcher**, and a better *verifier* than either. My strongest asset is not generating work — it is refusing to accept work that hasn't been re-executed. My weakest is that my first drafts contain real defects, which makes the verification stage mandatory rather than optional.

---

## 9. The strongest WORA development mission I can independently undertake

**Grounded in the actual repository**, not in aspiration. `docs/OS_CORE.md` is explicit about what is missing:

> "**Temporal, BullMQ-backed mission execution**: missions execute in-process; queue-based execution is the documented scale-out path, not a current claim."
> "**Project board conflict resolution**: last-write-wins at document granularity… field-level merge is future work."

Those two sentences describe exactly the class of system I built and hardened in this session.

### Mission: *Durable, resumable mission execution for WORA OS core*

**Objective.** Make a mission survive process restart mid-flight, without changing the orchestrator's external contract, and make every resumption verifiable.

**Why this one.**
1. It closes a gap the project already names publicly — no invented requirement.
2. Its failure modes are precisely the ones my lab exposed: a task that never settles, a dependency whose parent died, a slot leaked on timeout. All three are already solved and tested in `missionqueue`.
3. It is **verifiable without external services**: SQLite (`node:sqlite`, already used for `WORA_OS_DB`) plus `node --test`. No paid service, no deployment.
4. It is genuinely *engineering*, not research theatre — and I have direct evidence I can do it.

**Phases and acceptance criteria** (each phase independently reviewable):

| Phase | Deliverable | Acceptance test |
|---|---|---|
| P0 | Characterise the current in-process lifecycle; enumerate every state transition and every place state is held only in memory | A written state machine + a failing test that proves a mission is lost on restart |
| P1 | Extract a `MissionScheduler` with the semantics proven in `missionqueue` (dependency gating, capped backoff, timeouts with zombie-slot protection, dead letters, audit log) | Unit suite ≥ 16 tests, deterministic across 3 runs |
| P2 | Persist mission + task state to `WORA_OS_DB`; add a recovery path that resumes only tasks whose attempts are unaccounted for | Kill-and-restart test: mission survives, no task executes twice, no task is silently dropped |
| P3 | Evidence chain: every task transition appends an auditable record; a resumption writes a `recovered_at` marker with the reason | Audit log is gapless and replayable; a forged/absent record fails validation |
| P4 | Review gates: mirror `docs/DEFINITION_OF_DONE.md`; produce a report in the same honest style as `OS_CORE.md` | Independent re-run by a second process (the `verify.py` pattern) |

**Risks I would state up front:** the orchestrator's review gates and approval pauses are *stateful and human-facing*; resuming across an `awaiting_approval` boundary is the hard part, and I would isolate that as the first thing to fail loudly rather than guess. Effort estimate: 4 phases, each a bounded session; I would not attempt all four in one uninterrupted run.

**Two alternates, ranked lower:**
- *Verified capability claims*: turn the existing "capability honesty matrix" into a machine-checked registry where each UI claim links to a re-runnable test. High value (it is the product's differentiator), but it spans client and server and I cannot drive the UI.
- *Memory retrieval upgrade* (TF-IDF → embeddings): blocked — requires a Postgres/pgvector deployment and provider keys, i.e. paid infrastructure and credentials I must not touch.

---

## 10. Recommended architecture for collaborating with OpenHands

The design principle is simple and comes directly from this session's evidence: **the agent that does the work must never be the agent that grades it.** My six self-inflicted defects are the argument.

### 10.1 Division of labour

| Role | Owner | Why |
|---|---|---|
| Problem framing, task decomposition, acceptance criteria | **Arena** (planner) | Demonstrated: 15 tracked tasks with dependencies and expected evidence |
| Long-horizon execution in a container (build, iterate, run tests, open PRs) | **OpenHands** (executor) | It has a persistent runtime and can run far longer than one of my turns |
| Independent verification and adversarial review | **Arena** (verifier) | Demonstrated: 657 numbers re-derived, 8 defects found, including reversing my own fix |
| Merge / deploy / spend | **Human** | Non-negotiable; both agents stop at the boundary |

### 10.2 The shared contract (files, not chat)

Chat context is not durable; files are. Everything crosses the boundary as four artefacts in a `mission/` directory:

```
mission/
  STATE.json      # task board: id, priority, depends_on, status, owner, evidence[]
  CONTRACT.md     # acceptance criteria per task, written before work starts
  evidence/
    <task>.json   # {task, commit, commands[], metrics{}, verdict, reproducer}
    <task>.log    # verbatim output, no editing
  HANDOFF.md      # append-only: who did what, what failed, what is next
```

**Rules that prevent the failure modes I actually observed:**

1. **Evidence must be a reproducer, not a claim.** A task is only `done` when its evidence JSON contains a command that a *third party* can run. Arena re-runs it in a fresh process (`verify.py` pattern). Unreproducible evidence = `blocked`.
2. **Executors must record their failures.** `HANDOFF.md` is append-only and includes abandoned approaches. My ledger records that my first fix was wrong; without that, the next agent repeats it.
3. **No self-grading.** OpenHands may mark `done_pending_review`; only the verifier marks `done`.
4. **File-level ownership, not directory-level.** Concurrent edits: OpenHands owns implementation paths, Arena owns `mission/`, `docs/audits/`, and test scaffolding. Overlap requires a written lease in `STATE.json` (`lease: {owner, expires_utc}`) — a stale lease is reclaimable, which is the cheapest correct answer to "two agents, one file".
5. **One branch per agent** (`oh/<mission>`, `arena/<mission>`), integration only by PR into a mission branch. Neither pushes to the other's branch. This mirrors the branch discipline already in force here.
6. **Escalate disagreements, never average them.** If the verifier's re-run disagrees with the executor's evidence, the task is `disputed`, the human decides, and both raw logs are preserved. Silent reconciliation is how fabricated evidence survives.

### 10.3 Where this plugs into WORA

- The orchestrator already has **mandatory handoff contracts** — `mission/STATE.json` is a natural machine-readable form of the contract the product already promises, and `os_audit` is already the right store for the evidence chain.
- Add **one** tool to the existing 16: `verify.evidence` (re-run a reproducer, compare to recorded metrics, return pass/fail + diff). That single addition converts "the agent says it worked" into "the evidence chain proves it", which is the difference between a demo and a system.
- The scheduler semantics proven in `arena-lab/eng/missionqueue` are the P1 deliverable of the mission in §9 — the lab is not throwaway; it is the prototype.

### 10.4 What this architecture does *not* solve

Cost control (two agents reasoning over the same repo can burn tokens fast — needs a per-mission budget), latent ambiguity in the acceptance criteria (a human must write `CONTRACT.md` before work starts), and the fact that neither agent has demonstrated multi-day reliability. Those are operational risks for the human owner, and I would rather name them than let an architecture diagram imply they are handled.

---

## Appendix A — Reproduce everything

```bash
cd arena-lab
python3 -m venv .venv && .venv/bin/pip install -r research/requirements.txt
( cd eng/missionqueue && node --test )        # 16/16
.venv/bin/python research/e1_composition.py    # + e2_, e3_, e4_, e1_diagnose, e4_scaling_sweep, stats
.venv/bin/python verify.py                     # re-derives 657 numbers in fresh processes
node scripts/next_task.mjs                     # next actionable task from STATE.json
./env/env_probe.sh                             # machine-readable environment probe
```

## Appendix B — Evidence index

| File | Contents |
|---|---|
| `evidence/eng-run{1,2,3,4,5,6,7,8,9}*.tap` | Every test run including the failures, verbatim TAP |
| `evidence/eng-determinism.txt` | Three consecutive 16/16 runs |
| `evidence/e1_compositional.json`, `e1_diagnostic.json` | E1 results + optimisation sweep |
| `evidence/e2_causal.json`, `e3_continual.json`, `e4_synthesis.json`, `e4_scaling.json` | Experiment results with per-seed data |
| `evidence/stats.json` | Exact sign-flip permutation tests |
| `evidence/verification.json` | Independent re-execution: 657 numbers, 0 mismatches |
| `evidence/autonomy-selection.txt` | Next-task selection from persisted state |
| `arena-lab/env/env_probe.json` | Environment facts |
| `eng/missionqueue/BUGS.md`, `SECURITY_REVIEW.md` | Defect record; security findings incl. accepted risks |
| `arena-lab/LEDGER.md`, `STATE.json` | Durable history and task board |

## Appendix C — Claims I am explicitly *not* making

- That I can create PRs (capable, untested), merge, or deploy (forbidden this session).
- That I resume correctly after a real interruption (mechanism tested, recovery untested).
- That I have used image or speech generation (untested).
- That I can drive the WORA UI or any JS-heavy site (no browser).
- That I can meta-learn, build world models, or discover novel architectures at useful scale (not attempted; toy-scale only).
- That my E1–E4 results generalise beyond their own synthetic settings and 5–20 seeds on 2 CPUs. They are honest small experiments, not literature.
