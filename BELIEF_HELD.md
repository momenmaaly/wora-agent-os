# The belief loop is held, uncommitted

Read this before merging anything from `loop-hoist`.

## What is on the branch and what is not

Committed and pushed at `030c4ef`: the hoist only. `modelProblem` now runs at the drain before the route is
chosen, the mission id is minted there and passed through, and `createMission` uses the model it is given
instead of building a second one. Neutrality is measured in the commit message and locked by
`api-server/src/os/hoist-neutrality.test.ts`.

Committed after it, inert: `belief.ts`, `belief-write.ts` and `belief-read.test.ts`. Nothing imports either
module in this tree, so they change no behaviour. They are here so the reader and the writer are reviewable
while the decision below is open.

NOT committed, sitting in the working tree of the machine that built it: migration 34 (the two tables), the
drain's belief read and route choice, the finalisation write, and the `PlanProvenance` fields. Those are the
loop. They are held because the loop has no counterfactual in the data it would see: it only ever observes items
under the track the existing heuristic chose, so it would reproduce the heuristic and change no decision.

## If this tree were committed and deployed by accident

It would change production behaviour within one mission, in both directions.

Migration 34 creates two empty tables and is harmless on its own. Finalisation then writes a belief row for every
drain-created mission. The drain reads those rows on the next item and the belief acts immediately, because the
Laplace rule starts at exactly 0.5 only while the row is empty:

- after one support the row is 2/3, so every legal item of that signature is routed to the deterministic track.
  For a repair item that means a deterministic plan, which the repair guard refuses as "nothing in this plan can
  change source", so the item is blocked and an attempt is consumed;
- after one refute the row is 1/3, so every legal item of that signature takes the model route, spending model
  calls on items the deterministic builder plans correctly.

Both are regressions, and both are reachable one mission after a deploy. Neither is reachable today only because
the tables do not exist.

## The decisions this tree encodes, so a later reader does not have to re-derive them

Outcome rule: the belief is updated from the world, not from the verdict. Support means every task row
completed and `outcome_status` not `failed`. A task that finalisation itself marked `blocked` is a task whose
work did not happen, so it fails that test, which is the true statement about the world rather than an artefact.
Do not add an exclusion for blocked tasks.

Rule-fired missions are skipped and counted, not counted as refutation. A model-required item planned
deterministically gets `status = 'failed'`, `outcome_status = 'degraded'` from the rule at the finalisation site,
so its terminal status is the rule's opinion rather than the outcome. Note what that costs: under the world rule
those missions would count as *support*, because `degraded` is not `failed` and their tasks did complete. The
skip is a deliberate choice, and the reason to keep it is narrower than "the rule said so": for a change
objective, task completion is not evidence that the change happened, because a deterministic plan for a repair
can be two summarisation tasks that complete and write nothing. For other objectives that same completion does
mean the work happened, and the skip throws a real observation away.

The measured table is keyed `(workspace_id, signature)`, not `signature` alone. A single-column key would let one
workspace's outcomes move another workspace's decisions, and no other table in this store does that.

`readMeasuredBelief` absorbs exactly one failure: the table not existing yet, because it runs inside the drain on
every mission. Every other error propagates, because a reader that swallows a real query error returns the
default and looks exactly like a belief nobody has taught.

## A finding from the shadow validation, recorded and not acted on

The deterministic planner emits the same two-task summarisation plan for almost every non-repair objective.
"Create a file named artifact-one.txt containing the exact text artifact-one-ok" plans `text.extract_summary`, not a
write. Ten objectives phrased as file writes all produced the identical two-task plan, and so did objectives about
statistics, forecasts, routes and verification. Only an objective that reads as a web application produced a plan
that writes: `text.extract_summary`, `scaffold.webapp`, `security.scan`, `host.exec`.

The consequence for this work: exploratory items are cheap because they are all the same two-task plan, and a
shadow validation on them validates the cheapest case there is. The consequence beyond it: the deterministic track
ignores the objective whenever the item is non-repair, which is a statement about the planner and not about the
belief. It is recorded here because it will otherwise be quoted later as though the planner were reading the
objective.

## The signature, and why it now carries the objective type

The first version keyed the belief on `<item_kind>|<evidence_class>`. The chain demonstration showed why that is
wrong in a way no test caught: a summarisation item completing once wrote `engineering|hit`, and that row then
routed a REPAIR item off the model track, on one observation, to a plan the finalisation rule refuses. A success on
one kind of work decided the route for a different kind of work.

The key is now `<objective_type>|<item_kind>|<evidence_class>`, where objective type is `change` for work whose
success condition is that source changed (a repair objective, or a recovery item) and `produce` for work whose
success condition is that something was produced and recorded. The evidence class stays, because it measures
something real and it is the dimension the hoist exists to make readable. What was missing was not a better
discriminator than the evidence class; it was the axis that separates the two kinds of work.

Cost of the split: rows are rarer. Every distinct (objective type, item kind, evidence class) is its own row, so a
belief now needs observations of its own kind before it can speak at all, and in this environment change objectives
never reach finalisation at all (a repair without a provider is refused at planning), so `change|*` rows cannot be
written here yet.

## The open policy question, with its number

One support row is 2/3 against a 0.5 threshold, so a single completed mission is enough to move a decision. That is
the mechanism working and it is not a policy. The question for the designer, not to be settled by tuning:
how many observations before a row is allowed to act, and is acting on one ever acceptable? The two candidate
answers are a minimum support count (act only when n_support + n_refute >= k) and a confidence interval that must
exclude 0.5, which for one observation never does. Both are one line; neither is in the code, deliberately.

## What this environment cannot show

After the split, the demonstration's run 2 is correctly a non-decision: the repair item looks for
`change|engineering|hit`, finds nothing, and takes the rule's route. And a produce item does find its row
(`produce|engineering|hit`, 0.667) but the row agrees with the default, so nothing changes. With no planner
provider configured, every produce mission completes and every change mission is refused at planning, so there is
no case here where the loop can change a decision and be right. That is a fact about this environment, not about
the loop, and it is the reason the chain cannot be demonstrated acting correctly until either a provider exists or
a produce mission can genuinely fail.

## What has to happen before any of this lands

The exploration decision is a product decision: sending real work down a track chosen to learn rather than to
succeed. Until it is made and answered, this loop has no comparator and links 1 and 2 are the whole claim.

Then: tests P1 (inferred isolation), P2 (single writer, checked by import graph), P3 (outcome source) and F1
(follow-up isolation), each proved failing by breaking what it covers; `CRITERION.json` for the loop written
before any test window exists; and the excluded counts reported beside every arm.
