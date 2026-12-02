# Working ledger — ARENA capability assessment

Durable, append-only record of what was actually done, in order. Times are UTC from
the evidence files. Every claim here has an artifact in `arena-lab/evidence/`.

Purpose: if this session is interrupted, a fresh session reads `STATE.json` +
this file and resumes without re-doing work or re-inventing conclusions.

---

## C0 · 01:11 — environment discovery
Probed the sandbox before touching anything: Node 22.22.3, Python 3.11.2, git 2.39.5,
gh 2.23.0, 2 CPUs, 3.8 GiB RAM, 19 GiB free. `gh` authenticated as the repo owner;
`git ls-remote` to origin works. npm and PyPI installs work; a venv built with
numpy 2.4.6.
**Finding:** shell egress is allowlisted (`api.github.com`, `registry.npmjs.org`,
`pypi.org` answer 200; `arxiv.org` and `example.com` are unreachable *from bash*).
The `fetch_page` tool reaches arXiv regardless — so research access is a
*tool-level* capability, not a shell-level one. That distinction matters and is
easy to get wrong.
**Decision:** build the lab under `arena-lab/` with its own `.gitignore`; never
touch production code. Ever.

## C1 · 01:12 — engineering build
Wrote `missionqueue`: a dependency-aware scheduler (priority + FIFO, retry with
exponential backoff, timeouts with abort, cancellation, dead letters, cycle
detection, capacity limit, gapless audit log) and 15 tests.
**Two self-inflicted failures before any test could run:**
1. `node --test test/` resolved the directory as a module → `MODULE_NOT_FOUND`.
2. Used `#peakActive` without declaring it → `SyntaxError` at import.
Both are logged verbatim (`eng-run1`, `eng-run2`). Neither was a design problem,
both cost a cycle. Lesson: run the tool's happy path on a stub before writing 300
lines against it.

## C2 · 01:13 — test isolation
Run 3: seeded defect A surfaced cleanly (expected 1, actual 2). Seeded defect B
did **not** produce a failure — it produced a *hang*, which cascaded into 11
spurious failures ("Promise resolution is still pending…").
**Decision:** add `drainOrFail()`, a liveness guard that rejects with the live
state map. Run 5 then localised the failures precisely
(`{"failed":1,"pending":2}`). A hang is a worse diagnostic than an assertion;
convert hangs into assertions.

## C3 · 01:13 — defect cycle
Three real failures at run 5: seeded A, seeded B, and one *test* bug (my assertion
demanded error code `EIDRESERVED` for `__proto__`, but the character-class guard
rejected it first with `EID` — behaviour was correct, the assertion was too
specific).
Fixed A (remove double decrement) → run 6 still failed test 2. **The obvious fix
was wrong:** releasing the slot at timeout lets the zombie handler overlap a fresh
task, defeating the ceiling the class exists to enforce. Correct fix: report the
timeout immediately, reclaim the slot only when the handler truly returns.
Run 7: 15/15.

## C4 · 01:14 — strengthening
Added a 40-queue randomized invariant suite (seeded LCG). It found an accounting
bug — `NaN` from summing `byState.cancelled` when nothing was cancelled. The bug
was in the *test*, and the library's accounting was right. Fixed.
Run 9: **16/16, three consecutive runs identical.**

## C5 · 01:15 — research, first pass
Wrote four numpy experiments with explicit baselines, then ran E1 and E4.
**Both results were suspicious, so both got diagnostics instead of acceptance:**
* E1: the bilinear model *lost* to the MLP even in the multiplicative world
  (1.846 vs 1.345). Swept lr, steps, and K=8 over-parameterisation → best bilinear
  1.699 vs MLP 1.603. It never wins. Report as a **falsified hypothesis**, with the
  optimisation explanation tested rather than asserted.
* E4: enumeration beat random only 27–25 out of 30. Swept depth × budget → at
  depth 4 / budget 2000 **random wins 5–2**; enumeration only wins at large budgets
  (8–6). The original claim does not hold uniformly. Report the regime dependence.

## C6 · 01:16 — research, second pass
E2 (causal): observational CPDAG SHD 3.02 vs interventional 2.05 → hypothesis
supported, but the skeleton itself is imperfect, so the gain is smaller than the
"interventions solve orientation" narrative suggests.
E3 (continual): forgetting 15.37 (naive) vs 14.28 (EWC) → direction supported,
margin small. Reported with the effect size, not the sign alone.

## C7 · 01:17 — self-verification
`verify.py` re-ran the Node suite and all six Python experiments **in fresh
subprocesses**, into a scratch directory, and compared 590 numbers against the
committed evidence: **0 mismatches, 16/16 tests**. This is the check that the
results are reproducible rather than merely recorded.

## C8 · 01:18 — environment corners
Background process test: a Node HTTP server on `0.0.0.0:8099` survived across tool
calls (uptime 2.3 s → 4.3 s over three requests), then was stopped deliberately.
Confirms long-running processes are real, not theoretical.

## C9 · 01:19 — durability + autonomy mechanism
Committed 34 files (`b25d89c`) on the session branch. Wrote `STATE.json`
(machine-readable board) and `scripts/next_task.mjs` (selector + `--complete`).
Ran the selector to choose the next task from state rather than from memory.

## C10 · 01:20 — report
Wrote `ARENA_FULL_CAPABILITY_ASSESSMENT.md` from the evidence files, not from
recollection.

---

## What I would do differently

1. **Test the runner first.** Two cycles lost to `node --test` invocation details.
2. **Budget for the diagnostic, not just the experiment.** Half the research value
   here came from follow-up sweeps after surprising results; I nearly shipped E1
   and E4 as stated.
3. **Assert liveness, not just values.** The hang was the most expensive failure mode.
4. **Resist the tidy narrative.** Every result that fit my expectation was weaker
   than it looked; both results that contradicted it were the interesting ones.

## Open items (deliberately unfinished)
`res-e5-world-model`, `res-e6-meta` (not attempted — stated as untested, not as
impossible), and `push-and-pr` (withheld: outward-facing action awaiting explicit
authorisation).
