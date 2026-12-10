# The block that completed none of two tasks

Block 8 of the repair loop, 2026-12-10. Written the same night from the run's own
log and artifact, because the run's own record says only `degraded`.

## What ran

| Field | Value |
| --- | --- |
| Workflow | `Wora block`, run `48597856704` |
| Block | 8 |
| Commit | `93f4b7f7574b44c7dfdac52f776c0a2181c6e41c` |
| Started | 2026-12-10T16:51:06.700Z |
| Finished | 2026-12-10T16:51:28.224Z |
| Mission | `msn_237384eb6d124da0` |
| Defect | `parse` |
| Planner | `WORA_PLANNER_MODEL=gemini-2.5-flash`, `GEMINI_API_KEY` passed to the step |
| Self test | `false` |

The mission was one of the loop's 24 seeded defects. `parse` was the last one still
open: the state file listed `add, clamp, slug, unique` as already done and `parse` as
`degraded` from an earlier attempt, so block 8 re-ran it.

## What its two tasks were

Not recorded. This is the finding, not a gap in this document.

The plan had two tasks and neither reached `completed`. The only trace of them in
anything readable is the count:

```
"verdict": "degraded",
"reason": "task-completion: 0/2 completed"
```

That string comes from `api-server/src/os/outcome-verification.ts`, which builds it as
`${completed}/${tasks.length} completed`. It is a summary of two rows, not a
description of them.

The rows themselves (`os_tasks`: title, tool, status, tool input, and each run's
output and `issues`) live in the store. The store leaves the runner only sealed
(`wora-os.db.sealed`), and the seal key is the `WORA_SECRET_KEYS` repository secret,
which no agent and no reader of this repository can open. So the two tasks cannot be
named from anything committed, from the log, from the step summary, or from the
artifact.

A record that says `0/2` and cannot say which two makes four different failures look
identical:

- **a bad plan**: the planner chose tasks that cannot be done for this defect, such
  as a proof step this fixture cannot satisfy;
- **a bad tool**: the task named a real tool and the tool failed, leaving its error in
  that task's run row;
- **a bad model**: the planner produced task inputs that do not run, wrong path or
  wrong arguments;
- **a bad test**: the completion check or the defect fixture is wrong, so a correct
  fix cannot register as `completed`.

All four end at the same string. What separates them is per task: the task id, its
title, its tool, its status, and the latest run's output and `issues` for it. None of
that is printed. Printing the plan and each task's outcome before the block exits is
the change that makes the next occurrence answerable; it is not made here.

## The same defect, five hours earlier

| | Block 7 | Block 8 |
| --- | --- | --- |
| Run | `48539303968` | `48597856704` |
| Block started | 2026-12-10T11:49:50Z | 2026-12-10T16:51:06.700Z |
| Commit | `93f4b7f` | `93f4b7f` |
| Mission | `msn_573d80fce8f44a07` | `msn_237384eb6d124da0` |
| Reason | `task-completion: 1/2 completed` | `task-completion: 0/2 completed` |
| Verdict | degraded, no proof | degraded, no proof |

One of the two tasks completed at 11:50Z and neither completed at 16:51Z, on the same
tree, for the same defect, from the same restored checkpoint. So the tree and the
defect do not fix the outcome; something between the plan and the tasks differed
between the two runs. Whether the two plans contained the same two tasks is not
recorded readably either, so this narrows the question without answering it.

`parse` has now been attempted three times in the record and failed three times:
run `48212083374` on 2026-12-09 (`0/2`), block 7 (`1/2`), block 8 (`0/2`). Two of the
three produced no completed task at all.

## What it produced

- `block-summary.json`, 580 bytes, artifact `16429203015`, name
  `wora-block-48597856704-real`: one mission, `passed` 0, `stalled` 0, `degraded` 1,
  19 checkpoints, 0 checkpoint failures, `defectsDone` `add, clamp, slug, unique, parse`.
- Two sealed checkpoint assets in the `wora-state` release:
  `wora-os.db.sealed` (5353508 bytes) and `block-state.json.sealed` (5460 bytes).
- Read-back of the checkpoint: `integrity=ok tables=5`, and the assertion printed
  `CHECKPOINT-OK items=0 missions=0`. Both blocks printed that same pair while each
  had just reported one mission. Whether zero items and zero missions is the expected
  answer for those tables is not established here; it is recorded because it is what
  the run printed.

No patch, no proof, no verification record: `proof` was `false` and the verdict was
`degraded`, which puts `parse` back in the retry set rather than marking it done.

## The line that will mislead the next reader

The step prints, at 16:51:06.033Z:

```
No planner key used: this block proves the mission path with an injected plan.
```

That is an `echo` in the workflow script, not output from the mission. In this block
`selfTest` was `false` and `GEMINI_API_KEY` was passed to the step, so the plan came
from the planner. A reader who trusts that line will conclude the plan was injected
and go looking for a fixture that was never used.

## The first question to ask

Which of the two tasks failed, and why did it fail. Answering it needs the task rows
for `msn_237384eb6d124da0` and `msn_573d80fce8f44a07` from a store that can be
opened, which means either printing them in the run or reading a checkpoint with the
key in hand. Until one of those happens, `0/2` is a count and not a diagnosis.
