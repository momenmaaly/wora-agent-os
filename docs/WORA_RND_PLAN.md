# Wora R&D plan

The target is `docs/WORA_ARCHITECTURE.md`. The measurement is
`docs/WORA_EVAL_SPEC.md`. This file is the plan that connects them: what exists,
what has to be built, in what order, and what each phase has to prove before the
next one starts.

Status: written before any confirmatory run. Nothing in this plan has been
measured yet. Where this plan says "proves", it means the phase is not finished
until a test in the repo fails without the work and passes with it.

## 1. What exists today

Working code, all of it in the Execution OS layer:

- mission runtime with tool dispatch and per-tool isolation (`api-server/src/os`);
- the repair loop: plan, apply, targeted test, regression test, verdict;
- re-plan with the failure attached, gated (unknown, missing and identical inputs
  rejected);
- the protected-write gate: a repair may not write a test, an acceptance check or
  the harness, as a hard refusal;
- the block runner: checkpointed blocks, three separate counts, state restored
  from a release asset;
- the attempt ledger, as data shapes and queries: every attempt keyed by defect
  type, with the raw failure reason kept;
- the candidate runner: N candidates drawn, gated, run one at a time on isolated
  workspaces, winner only if its own verification passed, losers kept with reasons;
- the architecture document and the per-block track line.

## 2. What does not exist

- Any evaluation outside software engineering.
- Any evaluation problem that development has not seen. Every test today was
  written while building the feature it tests.
- A frozen baseline. Nothing has been compared to anything.
- Any measure of a new representation.
- A deterministic simulator for scientific reasoning.
- Abstention: the mission output has no way to say "I do not know", so
  overconfidence cannot be measured.

## 3. Phases

Each phase is small, has its own test, and lands as its own change. A phase that
cannot state its test does not start.

### P0. Preregistration and baseline pin (first, because everything else is void without it)

Build: a preregistration file format (`docs/eval/preregistration.template.json`),
a held-back manifest format with per-problem sha256, and a checker that refuses to
start a confirmatory run when the manifest hash does not match the
preregistration, or when a checker's version changed after preregistration.

Test: a run with a mismatched manifest hash is refused; a run with a checker whose
version moved after preregistration is refused; a run that matches proceeds and
writes the hashes it used into its result.

### P1. Field 1 private families and the baseline delta harness

Build: new code-defect families in a separate private repository that the
development loop has never seen (each family a small repository with a real
failing test), the separation test that fails if a mission environment can
resolve that repository, a baseline pin (one commit, one rebuild command), and a
harness that runs baseline and candidate over the same
seeds and prints `solved`, `abstained`, `confidently_wrong` and
`delta_vs_baseline` per family.

Test: the harness prints three separate counts and a delta for a run where the
baseline solves 0 and the candidate solves 2; a candidate that "improves" by
editing the family's test is rejected by the protected-write gate and scores 0,
not 2.

### P2. Field 2, mathematics and logic

Build: the four families from the eval spec, each with a versioned checker and a
generator, the generator and the checker in separate files, a proof kernel of
about two hundred lines, and the seed commitment (hash before the run, reveal
after). Problems are generated at evaluation time and posed in the family's own
notation.

Test: the seed commitment refuses a run whose seed does not match its committed
hash; each checker accepts a known-good answer and rejects a subtly wrong one
(off by one, a proof step that does not follow, an assignment that violates one
constraint); a lookup-table solver scores high on the original problems and drops
on the answer-preserving transform, which is the memorisation control working.

### P3. Transfer measurement

Build: the cross-domain delta, plus the diff-scope check that decides whether a
gain came from a change that touches the target domain's files.

Test: a change that special-cases a field 2 family is flagged as domain-specific
and its gain is not counted as transfer; a change confined to the shared runtime
that improves both fields is counted.

### P4. The meta-test

Build: failure-shape triggers (same error class across three distinct inputs; a
fix that verifies then breaks a previously passing problem) and a switch step that
proposes a different method. The trigger reads the ledger, not a counter.

Test: on a trace where the method is unsuitable, the detector fires and the switch
scores better; on a trace with the same number of failures but no shape signal, it
does not fire; with the trigger silenced, the score is worse. If the last one is
not worse, the meta-test is reported as not proven.

### P5. Continual learning on the ledger

Build: retention measured across blocks from the attempt ledger: which families
were solved before, which are still solved after learning new ones, and every
regression named.

Test: a run that loses a previously solved family reports it as a regression and
not as a pass; a run that keeps every prior family reports retention 100%.

### P6. Representation discovery, rubric only

Build: the five criteria as a fixed rubric with an independent verification step.
No attempt is announced as a discovery until it passes criteria that were fixed
before the attempt.

Test: a proposed "representation" that only renames variables fails structural
novelty; one that only reshapes data fails explanatory efficiency; the rubric
cannot be edited after an attempt without invalidating it.

### P7. Scientific reasoning simulator, spec only for now

Build: a deterministic simulator with a stated state space, an intervention
operator, an observation function and a finite hypothesis space, so that
"predicted before intervening" and "chose the most informative experiment" are
checkable.

Test: on a simulator with a known causal structure, a correlational strategy and a
causal strategy score differently, and the difference is reproducible across
seeds.

## 4. Architecture changes needed

1. An evaluation harness module, separate from the mission runtime, that owns
   seeds, checker versions, manifests and results. The mission runtime must not be
   able to write into it.
2. Problem supply: field 2 generates at evaluation time from a secret seed, with
   the generator and checker in separate files; field 1 lives in a separate
   private repository read through a token scoped to it, which the mission
   environment does not have, with a test that proves the separation.
3. A baseline pin: commit, rebuild command, and the record of which of code or
   model moved.
4. Abstention in the mission output: an explicit "I do not know" that flows into
   the result as `abstained` rather than as a failed attempt.
5. Ledger extension: field, domain, family, baseline delta and abstention on each
   record, so retention and transfer are queries over the ledger rather than
   separate bookkeeping.
6. The preregistration checker, wired so that a confirmatory run cannot start
   without it.
7. The track line already exists and needs nothing.

## 5. Independent verification

The mechanism, not the intention:

- a separate process runs the checkers, never the solver's own verdict;
- the manifest and checker hashes are pinned in the preregistration and compared
  before and after the run;
- where two checkers exist, both run and a disagreement is reported as contested;
- the held-back set is read-only during a run and hashed afterwards;
- a mission's own "verified" is not evidence for an evaluation claim, because the
  mission's verification is what is being evaluated.

## 6. Priority order

1. P0 (preregistration and baseline pin). Without it every number is unfalsifiable.
2. P1 (field 1 held-back families and the delta harness). Gives the first real
   numbers on the domain we already have.
3. P2 (field 2). The first evidence that is not about code.
4. P4 (meta-test), because it is the capability most likely to be faked and
   cheapest to get wrong.
5. P3 (transfer), P5 (continual learning), P6 (representation rubric), P7
   (simulator spec).

## 7. Risks and honest limits

- There is no honest criterion yet for a new and useful representation outside a
  formal domain such as mathematics. P6 is a rubric, not a discovery pipeline, and
  will say so.
- Scientific reasoning needs a domain whose results can be checked. Until P7
  exists, the capability cannot be measured at all.
- The repository is public. Any problem stored as a file or a release asset is
  downloadable, so field 2 is generated at run time and field 1 is a private
  repository; neither is ever committed here.
- Every test in the repo today is about code. A system that generalises across
  families of code defects is a good code-repair agent, not general intelligence,
  and field 2 is the first thing that can change that.
- Field 2 is small at first. Three families with three problems each is a probe,
  not a benchmark, and the report will say which it is.

## 8. Constraints on the work itself

- No paid service, no paid compute, no financial commitment without explicit
  approval.
- No research record, failed attempt or rejected hypothesis is deleted. The
  ledger keeps failures by design.
- No large change merges without documented justification, and no change merges
  on a red CI.
- Small verifiable phases, each with tests and documentation.

## 9. The eight deliverables

| # | Deliverable | State as of this plan |
| --- | --- | --- |
| 1 | Technical plan | This document |
| 2 | Specs for the new domain tests | `docs/WORA_EVAL_SPEC.md` section 1 (field 2 families, checkers, generation at evaluation time), section 2 (problem record format), section 3 (where problems come from, per field). Spec only: no generator and no checker exists yet |
| 3 | Measurement criteria and scoring | `docs/WORA_EVAL_SPEC.md` sections 5 and 9, thresholds fixed before any confirmatory run |
| 4 | Architecture changes needed | Section 4 above |
| 5 | Independent verification mechanism | Section 5 above and `docs/WORA_EVAL_SPEC.md` sections 6 and 7. Design only: nothing built |
| 6 | Development priority order | Section 6 above |
| 7 | Actual test results with evidence | Empty. No confirmatory run has happened. The only measurements that exist are the block runs on the code fixtures, which are field 1 development data and count for nothing here |
| 8 | Report separating proven, experimental and unproven | This section. Proven: nothing in this plan. Experimental: nothing yet. Unproven: all eight capabilities, including the meta-test |
