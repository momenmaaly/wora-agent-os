# The gate

The personal system does not become the global one because time passed or because
it feels ready. It crosses when it has produced research of its own - discoveries,
inventions, algorithms, languages, results - and reached a professor-level
standard in all of it. This document says what that means in artifacts.

Every condition below has four parts: the claim, the acceptance criteria, the
artifact that proves it, and the checker. A condition is met when the artifact
exists, the checker passes on it, and a person has read it and agreed. No
condition is met by a summary of itself.

---

## Condition 1 - It invented an algorithm that beat a known baseline on a public benchmark

**Acceptance criteria**
- The benchmark is public, versioned, and was chosen before the run, not after.
- The baseline is the published result for that benchmark, cited with a URL and
  the date it was read.
- The invented method beats that baseline by a margin larger than the benchmark's
  own reported variance, on the frozen evaluation split.
- The run is reproducible: the same code, seed and data produce the same score on
  a second machine or a second day.
- The method is described well enough that someone else could implement it from
  the description alone.

**Artifact**: a benchmark run record with suite version, per-instance results and
summary; the method write-up; the reproduction log.

**Where it lives**: `os_benchmark_runs` (suite_version, results, summary) plus an
`os_artifacts` row holding the write-up, plus the frozen suite on disk outside the
workspace the sandbox can write to.

**Checker**: the harness scorecard (condition 1 is the first thing it measures),
then a person.

**Status today: not measurable.** The benchmark machinery exists
(`os_benchmark_runs`, `alpha-benchmarks.ts`) but runs internal suites. There is no
public benchmark wired, no frozen split, and no stored published baseline to
compare against. This is the harness's job.

---

## Condition 2 - It built a language, DSL or formalism that solved what existing ones could not

**Acceptance criteria**
- The problem is stated first, with a reference to how the existing languages or
  formalisms handle it and where they stop. The gap is named before the language
  exists.
- The language has a written specification: grammar, semantics, and the smallest
  complete example.
- There is an implementation that parses and runs the examples, and a test suite
  that shows it does.
- The same problem, written in the two closest existing languages and in the new
  one, is compared on a stated measure (lines of code, errors, runtime, proof
  length - whichever the problem makes honest), with the raw inputs kept.
- The comparison shows the new language does something the others did not, not
  merely that it is shorter.

**Artifact**: the problem statement and prior-art note; the specification; the
implementation with its test suite; the three-way comparison with raw programs.

**Where it lives**: an `os_artifacts` row per piece, grouped by the mission that
produced them, plus `os_knowledge` entries for the specification and the comparison
result so later work can find them.

**Checker**: the harness comparison runner (it re-runs all three programs), then a
person.

**Status today: not measurable.** Nothing in the schema holds a language
specification or a differential comparison, and no runner exists that executes the
same problem in three languages. Both have to be built. Note the honest risk: a DSL
that only its author can use is not a contribution. The specification criterion is
there to catch that.

---

## Condition 3 - It completed research end to end with no human in the loop

**Acceptance criteria**
- The research has a stated question and a falsifiable hypothesis, recorded before
  the experiment ran.
- The experiment has a design, a result, and metrics - not a narrative.
- It is reproducible: the reproduction record contains what to run, and a second
  run produced the same result within the stated tolerance.
- Limitations are recorded, in the system's own words, and they are specific
  enough to be wrong about something.
- No human supplied the hypothesis, the method, the data, or the interpretation.
  A person may have read the output; a person may not have steered it.
- The finding is stated as a claim someone else could test.

**Artifact**: a research experiment record with question, hypothesis, design,
metrics, result, reproducible and limitations filled in, linked to the dossier and
mission that produced it.

**Where it lives**: `os_research_experiments` (question, hypothesis, design,
metrics, evidence, reproducible, limitations, result), linked by `dossier_id` and
`mission_id`.

**Checker**: an automated completeness check over the record fields, plus a
provenance check that no human message entered the mission after the hypothesis
was recorded, plus a person reading the result.

**Status today: partly measurable.** The storage and the fields exist and the
research path writes them. Missing: the completeness check, the reproduction
re-run, and the provenance check that proves no human steered it. Those three are
harness work. Until they exist, "no human intervention" is a claim, not a
measurement.

---

## Condition 4 - It changed its own code and proved the change made it better

**Acceptance criteria**
- The hypothesis is recorded before the change: what it expects to improve and by
  how much.
- The evaluation set was frozen before the change and the changing agent did not
  see it. Frozen means: stored outside the workspace the sandbox can write to, its
  hash recorded, and the run that scores the candidate uses it read-only.
- Baseline and candidate are scored on the same frozen set, same harness, same
  seeds, in the same session.
- The improvement is larger than the run-to-run variance of the harness, measured
  by scoring the unchanged baseline twice.
- Nothing outside the eval regressed: the existing test suite and the other
  benchmark suites still pass at their previous scores, within tolerance.
- The change is revertible, and the record names the commit.

**Artifact**: an improvement cycle record with hypothesis, baseline, candidate and
evidence, plus two baseline runs proving variance and a regression run over the
rest of the suites.

**Where it lives**: `os_improvement_cycles` (hypothesis, branch, pr_url, baseline,
candidate, evidence), with the frozen set and its hash on disk under a path the
sandbox cannot write.

**Checker**: the harness scorecard, which is the only thing allowed to declare a
win. Then a person.

**Status today: partly measurable.** The cycle record and its baseline/candidate
fields exist. What does not exist is the frozen set, the variance measurement, or
the regression sweep. Without those, a self-modification can look like an
improvement and be noise. Do not accept condition 4 on stored numbers alone.

---

## Condition 5 - It ran unattended for 30 continuous days, with evidence for every claim it made

**Acceptance criteria**
- The system ran for 30 continuous days with no human operating it. Restarts for
  deploys are allowed if recorded; silent gaps are not.
- Every mission that completed in those 30 days has an evidence bundle: what it
  was asked, what it did, what it produced, and how the result was checked.
- A sample of those bundles, chosen by a rule fixed in advance rather than by the
  system, was opened and the claims held up.
- Claims that could not be evidenced are listed, with the reason. A month with an
  honest list of unproven claims is stronger than a month that claims everything.
- The daily digests exist for all 30 days and match the mission records.

**Artifact**: a 30-day ledger: uptime record, one evidence bundle per completed
mission, the daily digests, the sampling rule, and the list of unproven claims.

**Where it lives**: evidence bundles as `os_artifacts` rows written by the mission
finalizer; digests in `os_briefings`; the ledger itself as a document under
`docs/` or an `os_artifacts` row.

**Checker**: `scripts/alpha-evidence-check.sh` for the per-mission part, plus an
auditor that walks the 30 days and reports gaps, plus a person reading the sample.

**Status today: partly measurable.** Patch 0007 writes the evidence bundle at the
interrupt and cancel writers as well as normal completion, and the check script
asserts it. What is missing is the ledger: a continuous record of the 30 days that
a reader can walk, and the sampling rule fixed before the month starts. The clock
also cannot start until conditions 1 to 4 are the version being run, or the month
proves the wrong system.

---

## What does not count

These are the ways a system like this can look like it passed when it did not.
Each one is a rule, not a warning.

1. **A benchmark it could tune to.** If the evaluation set was visible to the
   agent that produced the result, the result is a training score. The frozen set
   rule in condition 4 exists for this reason and applies to conditions 1 and 2 as
   well.
2. **A baseline recomputed after the fact.** The baseline is the published number,
   read before the run. Recomputing the baseline with your own harness measures
   your harness.
3. **Self-reported scores.** A number the system wrote into its own record is not
   evidence. The harness recomputes it or it does not exist.
4. **A summary standing in for the work.** "Completed research on X" is not
   research. The artifact is the experiment record with metrics and limitations, or
   it is nothing.
5. **A claim whose evidence is another claim.** Evidence chains have to end in
   something checkable: a file, a run, a URL read at a recorded time, a test that
   passes.
6. **Cherry-picked instances.** Per-instance results are kept in full. A summary
   over a subset is a different claim and has to say so.
7. **A human-written hypothesis.** Condition 3 fails the moment a person supplied
   the idea, however small the help looked at the time. A person may read output;
   a person may not steer.
8. **Time served in the wrong version.** Thirty days on a system that does not yet
   meet conditions 1 to 4 proves the wrong thing. The clock starts on the version
   that is being judged.

---

## Status at the time of writing

| Condition | Storage exists | Checker exists | Measurable today |
| --- | --- | --- | --- |
| 1. Algorithm beats a public baseline | partial (`os_benchmark_runs`) | no | no |
| 2. Language beats existing ones | no | no | no |
| 3. Research with no human in the loop | yes (`os_research_experiments`) | no | partly |
| 4. Self-modification proved on a frozen eval | partial (`os_improvement_cycles`) | no | partly |
| 5. 30 days unattended with evidence | partial (artifacts, briefings) | partial (0007 script) | partly |

Nothing in this table is a schedule. The honest reading is that the storage is
mostly there because the system already writes records, and almost none of the
checking is, because nobody has had to check yet. That is what the eval harness is
for.

---

## How the gate opens

The gate is not opened by the system, and not by a passing run. It opens when one
evidence package per condition exists, each one readable by someone who does not
trust the system, and the owner has read them and said so. A condition that fails
does not reset the others. A condition that passes on a technicality is a failure
that will be found later, at a worse time.
