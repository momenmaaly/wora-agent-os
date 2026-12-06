# The eval harness - design

Status: design for review. No code written yet.
Purpose: turn conditions 1 to 4 of the gate from claims into measurements.

Three things this is not. It is not a benchmark of the language model. It is not a
judge of novelty. It is not a scoreboard the system writes about itself. It is a
runner that executes a fixed set of tasks against the system, records every raw
result, and computes a verdict by rules fixed before the run.

---

## 1. What has to be measured

Four of the five gate conditions need the same machinery:

| Condition | What the harness must answer |
| --- | --- |
| 1. Invented algorithm beats a public baseline | Did the produced method beat the published number on a public benchmark, on a held-out split, reproducibly? |
| 2. Language solves what existing ones could not | Do the same problems run in the old languages and the new one, and does the comparison hold up? |
| 3. Research with no human in the loop | Is the experiment record complete, did it reproduce, and did any human steer it? |
| 4. Self-modification improved the system | Is the candidate better than the baseline on a set it could not see, by more than noise, without regressions? |

Two of these (1 and 2) need a public benchmark. All four need a frozen set and a
runner that nobody inside the system can edit.

---

## 2. Two suites, not one

**Capability suite (public).** Proves conditions 1 and 2. Must be public so the
baseline number has a citable source, and must run CPU-only, in minutes, with
deterministic scoring, on the machine the system actually runs on.

Chosen: tabular classification on a fixed subset of OpenML CC18.
Why this one:
- Published baselines exist and are widely reported, so "beat the baseline" has a
  number to beat that we did not compute ourselves.
- Scoring is deterministic and cheap: fixed train/test split per dataset, a metric
  computed from predictions. No GPU, no network at run time once the data is frozen.
- It is a real research claim. A new algorithm that beats tuned gradient boosting on
  tabular data is the kind of result that gets published (TabPFN is the precedent),
  so a win here is not a toy win.
- Small enough to run twice for variance in one sitting.

Second suite for condition 1, added only if a claim needs it: a combinatorial
optimization set (fixed instance list from TSPLIB or MIPLIB) where the objective is
one number and best-known values are published. This is the shape closest to
algorithm invention - a new heuristic against a known bound - and scoring is a
comparison, not a model judgment.

Deliberately not used:
- SWE-bench or any agent benchmark that needs Docker-in-Docker, network access and
  hours per run. It cannot be the thing that gates a daily claim, and on this host
  it would measure the host.
- AIME, GPQA, MMLU. Small, high variance, and they measure the model, not the
  system. A score there says nothing about whether the system invented anything.

**Self-improvement suite (private, frozen).** Proves condition 4, and carries the
reproducibility half of condition 3. Not a famous benchmark: a fixed set of tasks
the system can run end to end in its own sandbox, each with a programmatic check.
Forty to sixty items, drawn from the mission types the system actually runs, each
one scored pass or fail with no judgment call.

This suite is the important one. It is the only thing that can tell an improvement
from noise, and it only works if the system never sees it.

---

## 3. Frozen set storage

Location on the host, outside every path the system can write:

```
/srv/wora-eval/
  suites/
    tabular-cc18-v1/
      manifest.json          # per-file sha256, per-item id, the metric, the split
      data/...               # the dataset files, exactly as downloaded
      baseline.json          # published number, source URL, date read
    selfimprove-v1/
      manifest.json
      items/<id>/            # task prompt + input files
      checks/<id>/           # the check program for that item
  runs/
    <run_id>/                # raw outputs, logs, per-item results
  FREEZE                     # sha256 of each suite tree, one per line
```

Rules, each with the thing that enforces it:

1. **The mission sandbox never sees this tree.** `runtime/providers.ts` already
   mounts exactly one directory into a container (`-v dir:/workspace:rw`) and
   `--read-only` otherwise. The harness is a separate process on the host with its
   own path. Enforcement is the existing mount list, not a new rule.
2. **A suite is immutable once frozen.** `FREEZE` holds the tree hash. The runner
   recomputes it before scoring and refuses to run on a mismatch. Changing an item
   means creating `tabular-cc18-v2`, not editing v1.
3. **The version string is the hash, not a name.** `os_benchmark_runs.suite_version`
   already exists; it gets `tabular-cc18-v1@<tree-sha256-16>`. Two runs are
   comparable only if that string matches.
4. **The item list is written down before the first run**, including the items that
   are expected to be hard, so nobody can pick the subset afterwards.

Datasets are downloaded once, at freeze time, with the source URL and the date
recorded in `baseline.json`. Runs never fetch anything.

---

## 4. Recording a run

`os_benchmark_runs` exists and is close: `suite_version`, `results`, `summary`,
`created_at`. What it cannot answer today is which code produced the number. Add
these columns (SQLite `ALTER TABLE ADD COLUMN`, no rewrite):

| Column | Why |
| --- | --- |
| `commit_sha` | the build that was scored, so a score belongs to a version |
| `harness_version` | the runner can change too, and a changed runner invalidates comparisons |
| `model` | provider and model id used for the run |
| `seeds` | JSON array; every repeat is stored, not just the best |
| `started_at`, `finished_at` | wall clock, and cost is derived from it |
| `kind` | `capability` or `selfimprove` or `regression` |
| `verdict` | `pass`, `fail`, `inconclusive` - written by the harness, never by the agent |

`results` holds every item, including failures, with the raw output path:

```json
[{"item":"cc18-<id>","score":0.812,"metric":"auc","status":"scored",
  "repeat":1,"seconds":41,"output":"runs/<run_id>/<item>/out.json"},
 {"item":"si-017","score":0,"metric":"pass","status":"failed",
  "reason":"check exit 1","output":"runs/<run_id>/si-017/"}]
```

`summary` holds the aggregate and the comparison, computed from `results` by the
harness: mean, standard deviation across repeats, per-item deltas against the
baseline, and the verdict with the rule that produced it.

Every run also gets a directory under `runs/<run_id>/` with stdout, stderr, the
diff of the workspace if any, and the exact command line. A number without its raw
output is not a result.

---

## 5. The scorecard

One page, generated from the run row, no hand editing. It contains:

- suite name, version hash, harness version, commit sha, model, seeds, dates
- the baseline: published number, source URL, date read, and whether it was
  recomputed locally (it should not be)
- per-item table: item, score, pass/fail, seconds, repeat
- aggregate with mean and spread, and the delta against baseline with the noise
  band beside it
- regression section: the repo test suite result, and every other suite's score
  against its previous run
- cost: wall clock, model tokens, dollars
- verdict per gate condition, in the harness's words, with the rule quoted
- the unproven list: items that errored, timed out, or could not be scored

The scorecard is an artifact (`os_artifacts` row, `kind=scorecard`) so it shows up
in the mission evidence trail like everything else.

---

## 6. Measuring self-modification

This is the procedure, and it is deliberately boring:

1. Freeze the set. Record the tree hash.
2. Score the **unchanged** baseline twice, in two separate runs. The spread between
   them is the noise band. If the two baseline runs differ by more than the harness
   tolerates, the suite is too noisy and gets fixed before anything is scored.
3. The system proposes a change. It is recorded as an `os_improvement_cycles` row
   with the hypothesis and the expected size of the improvement, before the change.
4. Score the candidate twice on the same frozen set, same harness version, same
   seeds, same host.
5. Run the regression sweep: `npm test` on the whole repo, plus every other suite
   against its last score.
6. Verdict: the candidate passes only if its worst run beats the baseline's best
   run by more than the noise band, **and** nothing regressed. Anything else is
   `inconclusive`, not a win.
7. Record the commit sha. If the change is kept, the baseline for the next cycle is
   the new commit's score, measured on the same suite.

Two properties matter more than the threshold:

- **The harness is outside the loop it measures.** The changing agent has no write
  path to `/srv/wora-eval`, no ability to edit the runner, and no ability to see the
  items. If it could, condition 4 would be measuring nothing.
- **Two runs, not one.** A single run on a stochastic system produces a number, not
  a result. The second baseline run is what makes the first candidate run mean
  anything.

---

## 7. Failure modes, and the rule against each

These are the ways the harness could lie. Each one has a specific defense.

1. **The system sees the eval set.** Frozen tree never mounted into a mission
   sandbox; items and checks live on the host. This is the single most important
   property.
2. **The system edits the harness or the checks.** Runner runs from the host, under
   a different user, from a read-only checkout. `harness_version` is recorded, and a
   changed runner invalidates comparisons.
3. **The frozen set is edited between runs.** Tree hash check refuses to score.
4. **Cherry-picking.** All per-item results stored, including failures and errors.
   The aggregate is computed by the harness from the raw rows, never reported by the
   agent.
5. **Best-of-N.** Seeds and repeat count fixed in the manifest. Every repeat stored.
   Running until lucky is a failed run, not a high score.
6. **Self-grading.** Checks are programs. Where a model judge is unavoidable (a
   write-up, a comparison), the judge is a different model, its rubric is stored
   with the score, and a human reads a sample.
7. **Benchmark contamination.** A public benchmark may already be in the model's
   training data. This is a real limit on condition 1 and it should be stated on
   every scorecard rather than hidden: prefer items published after the model's
   cutoff, and always report the contamination caveat next to the win.
8. **Compute laundering.** "Improvement" bought with more tokens or more time is not
   an improvement. Cost is recorded per run and the scorecard shows it next to the
   score; a win that costs ten times as much is labeled as such.
9. **Regression hidden by the headline.** The regression sweep is a hard gate, not a
   note. A candidate that improves the target and breaks three tests fails.
10. **The clock started on the wrong build.** Condition 5's 30 days must run on a
    commit that passed conditions 1 to 4. The scorecard's commit sha is what ties the
    two together.

---

## 8. Build order

**v0 - the self-improvement suite.** The smallest thing that measures something
real: the frozen task set with programmatic checks, the runner, the two baseline
runs, the scorecard, the `os_benchmark_runs` columns. After v0, condition 4 is
measured instead of asserted, and condition 3's reproduction check has somewhere to
run. This is the piece worth building first because it needs no public benchmark,
no dataset licensing, and no network at run time.

**v1 - the capability suite.** Freeze the tabular set, record the published
baseline with its URL and read date, wire the runner to score a produced method
against it. After v1, condition 1 is measurable for any claim that comes with code.

**v2 - the differential runner.** For condition 2: the same problem written in two
existing languages and the new one, executed by the harness, compared on a measure
fixed in the manifest. This is the most bespoke piece and the easiest to argue
about, which is why it comes last.

Each stage is a patch against the repo, in the same shape as the others: small,
self-contained, with the git commands. Nothing here changes how missions run. The
harness sits beside the system, not inside it.

---

## 9. What the harness cannot do

It cannot decide whether a result is novel, interesting, or professor-level. Those
are human judgments and no runner makes them. What it can do is remove the excuses:
it can show that a claim was measured on a set the system could not see, that the
number is bigger than the noise, that it reproduced, and that nothing else broke. A
person still has to read the result and decide it matters.

That is the right division. The harness answers "is this true and is it bigger than
noise". The owner answers "is this worth anything".

---

## 10. Open questions before v0

1. **Where does the runner live?** My recommendation: the same VPS, separate Unix
   user, root-owned read-only suite tree, started by systemd on a timer and never by
   the agent. A second machine is stronger isolation and more moving parts. This is
   the one decision that changes the design, so it is worth settling first.
2. **Is the tabular benchmark the right public one?** If he has a benchmark from his
   own field that he would actually respect, that beats my pick. The requirement is
   published baselines, deterministic scoring, CPU-only, minutes not hours.
3. **Contamination.** A public benchmark may already be in the model's training data.
   I would rather state that on every scorecard than chase benchmarks published after
   the cutoff. If he wants the harder version, it changes which benchmark is chosen.
4. **Cost cap.** Harness runs spend model tokens. A per-day cap, and what happens
   when it is hit (queue the run, do not degrade the suite).

Nothing in this document is built yet. Once the approach is agreed, v0 goes out as a
patch like the rest.
