# Wora architecture

This document is the target, in the words it was given in. It is not a status
report and it is not a roadmap with dates. Code either serves one of these
layers or it does not, and every block report says which.

## Three layers

### WORA Execution OS

Task execution and management. Running specialised agents. A cloud computer and
browser environment. Persistent memory and outputs. Review, testing and
permissions. Recovery from task failure.

This is the only layer with working code today: the mission runtime, the repair
loop, the block runner with checkpoints, the attempt ledger, the protected-write
gate, the candidate runner.

### WORA Research Engine

Discovering new representations. Generalization. Continual learning. Discovering
mechanisms and transferring them. Reviewing knowledge and learning from
mistakes. Architecture research that does not necessarily depend on LLMs.

Nothing here runs yet. The attempt ledger is its first substrate: reviewing
knowledge and learning from mistakes needs a memory of mistakes that outlives a
single run, and that is what the ledger is.

### WORA Intelligence

General intelligence that handles unfamiliar domains. Discovers its own ways of
representing problems. Creates hypotheses and tests them. Learns from varied
experience and transfers its knowledge. Discovers the limits of its knowledge
and knows when to abstain from answering.

Nothing here runs yet, and it cannot be built before the Research Engine has a
substrate. The two things it needs that do not exist: a supply of problems from
different domains (today every mission is Wora's own repository, and a mind that
only sees its own code cannot learn to transfer), and a way to measure whether a
capability is new.

## Five R&D tracks

1. **Native Intelligence.** Finding new ways to represent knowledge and problems
   instead of relying on ready-made representations.
2. **Causal Intelligence.** Understanding causal relations and discovering
   mechanisms instead of storing correlations.
3. **Continual Intelligence.** Continual learning and reviewing knowledge
   without losing prior capabilities.
4. **Scientific Discovery.** Creating hypotheses and new experiments, and
   choosing the most informative experiment.
5. **Recursive Self-Improvement.** Improving the architecture, the algorithms
   and the learning methods themselves, with independent evaluation that
   prevents illusory improvement.

## The acceptance rule

This governs all five tracks and it is the most important line in this
document:

> A track is not successful merely because its test passed; it must be shown to
> add a new capability on data and problems that were not used in development.

Everything else in this file is subordinate to that sentence. A passing test on a
fixture that was written while building the feature proves the feature does what
its author intended. It does not prove a new capability.

## The acceptance table

The acceptance rule is measured through seven capabilities, each with its own
test, plus a meta-test. This table governs the rule; it does not replace it.

| Capability | Test | What counts |
| --- | --- | --- |
| Generalization | Solves problems from families never used in development | Solved count on held-back families, against the frozen baseline |
| Transfer | Moves knowledge between different domains | Gain on a second domain after developing only on the first, with no domain-specific code change |
| Discovery | Finds new representations or rules | Passes the five representation criteria fixed in advance, verified independently |
| Causal reasoning | Predicts the outcome of interventions | Prediction recorded before the intervention, scored on deterministic environments |
| Continual learning | Learns without losing prior knowledge | Retention on previously solved families after learning new ones |
| Self-improvement | Improves measurably against a fixed version | Delta against the frozen baseline on held-back problems |
| Scientific reasoning | Produces new results that reproduce | Reproduction in an independent rerun, not the first run's own verdict |
| Meta-test | Detects that its method for a problem is unsuitable and invents another | Detection from the shape of the failure, then a switch that scores better |

Three constraints on how this table may be used:

1. The held-back set is organised by family and by domain, not by count. Four of
   the seven capabilities become measurable only when held-back problems from
   different families and at least two domains exist, and a frozen baseline
   version of Wora exists to compare against. Both are built before any
   capability is claimed.
2. The meta-test counts only if nothing tells the system its approach is wrong.
   The trigger has to come from the shape of the failure: the same kind of error
   repeating across different inputs, or a fix that verifies and then breaks
   something else. It never counts when it comes from a message saying so, and
   never from a counter of failed attempts.
3. The seven names are not a checklist. A capability counts only when the number
   moves against the frozen baseline on problems development never saw.

## The two mechanisms this document requires

### 1. Every block report states which track it served

Every block summary names the track or tracks its work served, or states that it
served none. There are no exceptions and no rounding up: work on the repair loop
serves none of the five tracks, and it says none. The field is `tracks` in the
block summary and in the `BLOCK_RESULT` line, with a plain sentence beside it.
An unrecognised track name fails the block visibly instead of being dropped.

### 2. Held-back problems before any track is claimed to progress

No track may be reported as progressing until there are problems held back from
development, used to judge it. There are none today. Building that reserved set
is the next piece of work after the current defect measurement, and it has to
draw from different kinds of problem rather than more of the same repository,
otherwise it measures the same fixture twice.

## What this document is for

It is the thing that decides what work is worth doing. A change that serves no
layer and no track is still allowed, because the Execution OS needs plumbing, but
it must say so. The point of the line in every block report is that the
architecture cannot quietly drift into "whatever was easy this week" without it
being visible in the record.
