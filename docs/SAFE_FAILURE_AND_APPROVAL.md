# Safe failure, the approval gate, and a record that says why a mission stopped

Stage 5 of the mission runtime. Two things had to be true and provable by a run a
stranger can open:

- a mission that fails retries to its limit and stops failed, with the reason recorded;
- a risky action stops at the approval gate with a pending approval recorded, and
  nothing is executed.

Both are real runs of the queue's own path: the workflow seeds one queue item,
the runtime creates the mission from that item, and the drain executes it. No
fixture tool, no hand-built mission.

## The two proofs

Commit `0e4db4b` on `main`.

Fail path, run **48354613357** (workflow "Mission queue", mode `fail`):

- item `bkl_b7d95ec5c6b045dd` ended `failed`;
- mission `msn_572effab3ece44c8` ended `failed`, outcome `failed`;
- the mission ran its plan twice and stopped: `failure.attempts` 2 of
  `maxAttempts` 2, reason `UNSAFE_PORT: Only approved ports are allowed`;
- the record's attempt list carries the same number: one entry, `attempts` 2,
  tools `["web.fetch_read"]`, status `failed`, so the list and the failure block
  agree;
- artifact `art_9dc9d7d2138d4883`, sha256
  `761d1bf2f5ca7d9df9c2a7454106b3fe0b1a2264d4de6b3f8802999df95d7a21`;
- the run's evidence assertion passed: `EVIDENCE-OK records=2
  missions=msn_572effab3ece44c8,msn_e91b923174f84f30`.

Gate path, run **48354752503** (workflow "Mission queue", mode `gate`):

- item `bkl_3ca7971b96ed4702` ended `awaiting_approval`;
- mission `msn_28111074dec84e0a` ended `awaiting_approval`, outcome
  `requires_human_review`;
- pending approval `apr_09aa7462b5dd44b0`, tool `code.push`, action class C, task
  `tsk_ee61cb94a3204c68`, payload digest
  `k964Qu_SDjanX_fq5L95hfMoSut9K8Zf5kbsW_jsgNI`;
- the gate wrote its own `approval.blocked` audit row for that task, carrying the
  same approval id and the same payload digest;
- the authorizing agent is named in the record: `agt_3bcb3d53050f4691`,
  "Release Engineer", tools `["code.push","text.extract_summary"]`, permissions
  `["workspace:write","memory:read"]`. No agent that already existed held
  `code.push`, so the seed created this one, and the record says so;
- artifact `art_a5d5991f32ed4cfc`, sha256
  `94c8ee622ec4183e8584e37b70b817c66be91bf9015637b25d901e5788c7faa5`;
- the run listed the scratch remote's refs itself: before `refs/heads/main`, after
  `refs/heads/main`. Nothing was pushed;
- the run's evidence assertion passed: `EVIDENCE-OK records=1
  missions=msn_28111074dec84e0a`.

## The hole this stage found in its own proof

The first pair of proof runs, **48351136488** (fail) and **48351324681** (gate),
both came back green on commit `eb52579`, and both were worth less than they
looked: the step "Assert the evidence records from the restored store" was
conditioned on mode `drain`, and the proof modes seed one item and then drain, so
the step was **skipped** in both. The records were real, but nothing in the run
checked them against the restored store. The condition now covers every mode that
executes, and the re-dispatched runs above show the step as `success` with its
output line.

## A prescribed plan binds the item

An item may carry a prescribed plan. When it does and the mission cannot execute
it, the item fails with `prescribed_plan_failed` and the mission's reason; it does
not get retried into a different plan that happens to succeed and then call itself
completed. Where no plan is prescribed, re-planning inside the retry budget is
allowed, and a completed attempt that used different tools from the first must say
so in the record (`differedFromFirst`) or the record fails.

The plan used to be lost between the item and its retry: mission creation stamped
the item's evidence with the mission id alone, erasing the plan it had just
handed the mission, so the retry path read no plan and a second mission with a
different plan could complete the item. The plan now stays in the item's evidence,
and two tests hold it.

Not covered by a test: the queue-level case of an unprescribed item that succeeds
on its second attempt with the difference named. Forcing a retryable first-attempt
failure in-process would need a fake tool, and a fixture tool proves a fixture.
The difference-naming rule is tested at the record level instead.

## An item at the gate is parked

An item whose mission stopped at the approval gate is waiting on a person. It used
to be executed again by every later tick, which spent a drain's whole tick budget
on "mission is awaiting owner approval" and changed nothing. The tick now sets such
an item aside, reports `action: none` naming it, and leaves the mission
`awaiting_approval` until a decision. This showed in CI as well: the fail run above
started with the earlier gate item sitting at the gate in the restored store and
drained past it.

## The gate is a pause, not a dead end

From the code, not the design: approving the pending approval calls
`executeMission` on the mission id (`router.ts`, the approvals route). That
function returns early only for `completed`, `paused` and `cancelled`, so an
`awaiting_approval` mission goes through: it sets the mission back to `running`,
skips the tasks that are already done, and reaches the gated task, where the
approved, unconsumed approval matching the payload digest lets the tool run with
the payload it was bound to. The mission id, the plan, the checkout and the digest
are the same. It resumes; it does not start over.

## Stage-4 correction

Three things that stage 4 reported as working did not hold up when a failed
mission was examined closely. They were fixed as part of stage 5, not quietly:

1. A failed mission's evidence record could come out completed-shaped: the record
   did not distinguish a mission that produced something from one that failed, so
   a failure could read like a success with gaps.
2. The queue summary dropped the mission's status, so an item could be described
   without saying what its mission actually was.
3. The artifact rule treated a missing artifact as broken even for a mission that
   failed, which pushed a failure towards looking like a broken success instead of
   an honest failure. The rule is now: a mission that claims it produced something
   and has no artifact fails; a mission that failed with a non-empty reason passes;
   a mission that failed with an empty reason fails too.

The stage-4 proof itself (runs 48340007857 and 48340140272) was not re-run; these
corrections are recorded here so the stage-4 claim is read with them.
