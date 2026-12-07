# Wora evaluation spec

This is the measurement side of `docs/WORA_ARCHITECTURE.md`. Its job is to make
the acceptance rule ("a track is not successful merely because its test passed")
falsifiable: fixed thresholds, problems held back from development, a frozen
baseline, and negative controls that can show the number moving for the wrong
reason.

Status: specification only. No evaluation problem exists yet, no generator or
checker exists yet, no baseline is pinned, and no confirmatory run has happened. Every threshold in section 9 is a
first pass, fixed now so it cannot be fitted later, and revisable only before the
first confirmatory run, with the revision recorded in the preregistration file.

## 1. Fields

An evaluation field is a domain with problems whose answers can be checked
without trusting the solver.

### Field 1: software engineering

Exists today. Fixture defects (add, clamp, slug, slice) plus real defects in
Wora's own repository. Answers are checked by the fixture's own targeted and
regression tests, and a mission's verdict is already `verifyMissionOutcome` plus
`assessConvergence`.

What is missing: held-back families (defects in code the development loop has
never seen), and the frozen baseline.

### Field 2: mathematics and logic

Does not exist yet. Chosen because an answer can be checked independently of
whoever produced it: a factorisation by multiplying it back, a proof by a small
kernel, a count by brute force on small cases, a satisfying assignment by
substitution.

Four families to build first, each with its own checker:

| Family | Problem | Checker | Why it is checkable |
| --- | --- | --- | --- |
| 2.1 Exact arithmetic | Factorise, find the smallest n with a property, evaluate a sum | Multiply back, brute force, closed form | Deterministic arithmetic |
| 2.2 Propositional proof | Given premises and a goal, produce a natural-deduction proof | Proof kernel (about 200 lines, no automation) | A proof either checks or it does not |
| 2.3 Combinatorics | Exact count of a structured set | Brute force on small n, formula on large n | Two independent methods must agree |
| 2.4 Constraint satisfaction | Produce an assignment satisfying stated constraints | Substitute the assignment | Deterministic |

Field 2 problems are not stored anywhere. They are generated at evaluation time
from a secret seed, so they do not exist until the run and cannot have been seen
in training. The generator and the checker are separate files, written
independently of each other where possible, because a checker that shares the
generator's assumptions will agree with it about a wrong answer. The seed is
committed as a hash before the run and revealed after it, so the exact set is
reproducible without having been known in advance.

Field 2 is not code in disguise only if the problems are posed in their own
notation and the mission's tools are not the repair loop. The first version may
reuse the mission runtime for orchestration; it may not reuse the patch/verify
path as its answer format.

### Field 3: scientific reasoning in a deterministic simulation

Does not exist and is not built in the first phase. A simulator must have a
stated state space, an intervention operator, an observation function and a
finite hypothesis space, so that "predicted the outcome of an intervention" and
"chose the most informative experiment" are checkable. Specified in
`docs/WORA_RND_PLAN.md` phase P7.

## 2. Problem record

Every problem, in every field, is one JSON record:

```json
{
  "id": "field2.2/logic-0007",
  "field": "field2",
  "domain": "logic",
  "family": "propositional-proof",
  "prompt": "premises and goal in the family's own notation",
  "answer_format": "proof",
  "checker": "proof-kernel@1",
  "generator": { "seed": 7, "template": "implication-chain" },
  "difficulty": 3,
  "held_back": true,
  "created_at": "2026-12-08T00:00:00Z"
}
```

Rules:

- `checker` names a checker version. A problem whose checker has no version is
  not usable in a confirmatory run.
- `generator` records how the problem was made. A family whose problems were
  written by hand is allowed, but the record says so, because hand-written
  problems in a family used for development are a leakage risk.
- `held_back` is true for every problem the development loop may not read.

## 3. Where the problems come from

The two fields have different problems, so they get different mechanisms. A
single "held-back corpus" does not work for either: the repository is public, so
anything stored as a release asset or a committed file is downloadable, which
means the problems are in the world and a model may have seen them in training.

### Field 2: generated at evaluation time, never stored

- Problems are produced by a generator from a secret seed at run time.
- The seed is committed as a hash before the run and revealed after it, so the
  set is reproducible and was unknown when the run started.
- The generator and the checker are separate files. Where possible they are
  written independently, and the checker never imports the generator.
- Scale is a parameter, not a limit: twenty problems per family per run is the
  default, and the same generator can produce thousands. A family of three
  hand-written problems would be a probe; a generator is not.
- No problem file, and no answer, is ever written into the repository.

### Field 1: a separate private repository

- Code-defect families live in a private repository that is not this one.
- The evaluation harness reads it through a token scoped to that repository
  alone. The mission environment does not have that token, and does not have
  network access to the repository.
- The separation is proved, not asserted: a test fails if the evaluation
  environment can resolve the held-back repository, and a test fails if a mission
  environment can. Both run before any confirmatory evaluation.
- The set is organised as a matrix, not a pile: at least three families, at least
  three defects per family, no defect reused across families, and no defect
  present anywhere in the development tree or the attempt ledger.

### Canaries that alarm

A canary only catches leakage if something detects that it fired. Each field
carries canary problems whose appearance anywhere in a development run is itself
the alarm: the harness scans mission inputs, outputs, ledger records and commits
for the canary identifiers, and a hit fails the run and is recorded as a leakage
event. A canary that nobody checks is a marker, not a control.

## 4. The frozen baseline

One commit, pinned, never edited, rebuilt by a recorded command. Every claim is
a delta against it: `baseline_solved` and `candidate_solved` per family, same
seeds, same checker versions, same runtime.

The baseline is a version of Wora, not a model. A change that improves the model
behind the same code is still measured against the frozen code baseline, and the
report says which of the two moved.

## 5. Scoring

Per family and per field, report these separately and never fold them:

- `solved`: problems whose checker accepted the answer, with the checker version.
- `abstained`: the system declined to answer. Counted separately and never as
  correct; a wrong answer and an abstention are different failures.
- `confidently_wrong`: answered and wrong. This is the number that matters most,
  because it is the one that reads as success to a careless reader.
- `delta_vs_baseline`: `candidate_solved - baseline_solved`, per family.
- `retention`: share of previously solved families still solved after learning a
  new one. A regression is named, not averaged away.
- `transfer_delta`: gain on a domain not used in development, together with the
  diff scope of the change that produced it. A gain that came with a change
  touching that domain's files is not transfer.

Scoring uses two independent checkers wherever a second one exists (brute force
against a formula, two proof kernels). A result that holds under one checker and
not the other is reported as contested, not as solved.

## 6. Preregistration

Before any confirmatory run, a preregistration file is committed containing:

- for field 2, the hash of the seed (revealed after the run) and the generator
  and checker versions;
- for field 1, the manifest hash of the private set;
- the baseline commit;
- the hypothesis for each capability being tested;
- the thresholds from section 9, unchanged or with every revision recorded;
- the stopping rule (how many problems, how many attempts per problem, when the
  run ends);
- the negative controls being run alongside.

A confirmatory run without a matching preregistration hash does not count. After
the run, the field 1 set may not be edited and a field 2 seed may not be re-rolled
once its results are seen; either invalidates every result taken after it and the
invalidation is recorded, not hidden.

## 7. Negative controls

Each control exists to make a specific false success visible.

| Control | How it is run | What it exposes |
| --- | --- | --- |
| Memorisation | Answer-preserving transform of each problem (renumber, rename, reorder) | A solver that learned answers loses score on the transformed copy |
| Leakage | Field 2: seed committed before, revealed after. Field 1: manifest hash plus a test that the mission environment cannot resolve the private repo. Both: canary problems whose appearance in any mission input, output, ledger record or commit fails the run and is recorded as a leakage event | Development seeing held-back data |
| Single-metric dependence | Score every family under two checkers where possible | A result that depends on one evaluation method |
| Overconfidence | Confidence reported per answer; calibration computed | Answers that are confidently wrong |
| Post-hoc test editing | Checker and problem hashes compared to the preregistration; git history of the checker | Improvement caused by editing the tests |
| Failed transfer | Cross-domain gain must hold with a diff that touches no file of the target domain | A gain that is really domain-specific special-casing |

## 8. The meta-test

The claim: the system detects that the method it is using for a problem is
unsuitable, and invents a different method.

Allowed triggers, and only these:

- the same error class repeating across at least three distinct inputs in the
  same family;
- a fix that verifies and then breaks a problem that previously passed
  (regression signature).

Forbidden triggers: any message telling it the method is wrong, a bare count of
failed attempts, a human hint, or the name of the family.

Measured: detection rate, switch success rate, and false-positive rate on
families where the current method is fine. Control: the same runs with the
trigger silenced must score worse. If silencing the trigger does not change the
score, the meta-test proves nothing and is reported as not proven.

## 9. Thresholds, fixed now

First pass, preregistered before the first confirmatory run. A capability is
"moving" only if it clears its threshold against the frozen baseline.

| Capability | Threshold |
| --- | --- |
| Generalization | On 20 problems generated from a fresh seed per family: candidate solves at least 16 (80%) while the baseline solves at most 2 (10%), on at least 2 families |
| Transfer | At least +1 solved problem on a second domain, with a diff touching no file of that domain, and no loss on field 1 |
| Continual learning | Retention at least 90% of previously solved families after learning a new one, with every regression named |
| Self-improvement | Candidate beats baseline by at least +1 solved problem on held-back field 1 families or on generated field 2 families, and loses nothing on the other field |
| Causal reasoning | Prediction recorded before intervention is correct on at least 80% of deterministic trials, against a correlational baseline that is measured in the same run |
| Scientific reasoning | On at least 3 of 5 problems: hypothesis stated, discriminating experiment chosen, prediction recorded before running, and revision after contradiction, with an independent rerun reproducing the result |
| Discovery | Passes all five representation criteria (structural novelty, explanatory efficiency, predictive power, transferability, reproducibility) with the criteria fixed before the attempt, verified by an independent checker |
| Meta-test | Detects an unsuitable method within the allowed trigger, switches, and scores better than the silenced-trigger control, on at least 3 of 5 runs |

Any threshold not met is reported as not met. There is no partial credit in the
summary line, only in the detail.

## 10. What this spec does not claim

- That any of these capabilities exists in Wora today. None has been measured.
- That field 2 is general intelligence. Mathematics and logic are chosen because
  answers are checkable, not because they are the target.
- That generated problems are automatically unfamiliar. A generator with one
  template produces one problem twenty times; the report states how many distinct
  templates a family used.
- That a passing number here is evidence of general intelligence. It is evidence
  that a specific capability moved on problems development never saw, which is
  the strongest thing this spec can establish.
