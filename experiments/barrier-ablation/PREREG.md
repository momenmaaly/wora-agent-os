# PREREG - barrier ablation: coefficient alphabet, exact-only harvesting

Lands before any measurement run. At the time of this commit no ablation arm has
been executed. Nothing here is merged, no PR is open, nothing is wired to run by
default.

## 0. Provenance and pinned code

- Base: `main` @ 30f591b.
- Measured code is pinned from `research/discovery-replication` (the #85 line),
  path `experiments/discovery-replication/`, by sha256:
  - lib.mjs       c41d1a68827f807fcc95a8aca56013b5131b4f01d2a60165632820a0c8ec5059
  - generator.mjs 17ef25ae410cf9b63bfa9c565edf3d0a5f7ce3ff54f001c8c34928cc779794af
  - diverse.mjs   525991742de69eb88ac27964f1e802ef9be1c79a3d424276fcab2818f76f5655
  - run.mjs       79dbb8344132d4a239834339c12eac2fed331145ee12bb221b2136473f662e7a
- Arms are run by copying those files unmodified into a scratch dir and applying
  exactly the one edit each arm declares. Any other change voids the arm.

## 1. Cost basis, measured before this commit

- Full harness run (`run.log`, node v22.23.5): wallMs 2,913,738 = 48.6 min,
  totalEvals 6,311,962,337, 59 ARM lines.
- Smoke run (`run-smoke.log`): wallMs 87,835, totalEvals 371,556,634.
- Budget rule, applied before starting: an arm plan whose measured or estimated
  total exceeds 4 h of wall time is reported to the parent, not started.

## 2. Barrier one - coefficient alphabet

Claim under test: two of six truths fall outside the learner's coefficient
alphabet, alignment does not recover them, and the widening costs about 1.5x.

Code facts in the pinned files:

- The learner's coefficient alphabet is `coeffsFor`: non-constant terms
  [-2,-1,1,2], constant term [-5..5] excluding 0. lib.mjs:132, and the same set
  appears at :380 (random candidate) and :582 (library representability).
- The truth generator draws its non-constant coefficients from [-3,3]:
  generator.mjs cubic_mixed c,d (:82-83), abs_bilinear (:92-93), maxmin_square
  (:102-103), quartic_interaction b,c,d (:111-113).

Prediction that follows from the code alone: a truth carrying |coeff| = 3 on a
non-constant term is unreachable at any beam width, because no candidate in the
learner's grammar can emit that coefficient. Widening the non-constant set to
[-3..3] makes exactly those truths reachable and changes nothing else.

Arms, on the existing seed domain `wora-discovery-replication-v1` so that seeds
are byte-identical across arms:

- A0 baseline: pinned code, unmodified.
- A1 widened: `coeffsFor` non-constant set becomes [-3,-2,-1,1,2,3]. No other edit.

Falsifiers:

- The barrier did NOT hold as the limiting factor if A0 solves every truth whose
  truth-coefficients are out of alphabet, or if A1 solves no truth that A0 failed.
- The 1.5x cost figure is NOT reproduced if A1's wall time on the same tasks is
  above 2.5x A0's; the measured ratio is then reported in place of 1.5x.
- A truth solved by A1 and not A0 is recorded with its family, its coefficients,
  and the attempt index at which the fit was found.

## 3. Barrier two - exact-only harvesting

Claim under test: harvesting keeps only exact fits, so near and structural
matches are discarded; permitting them moves 4/8 to 6/8 on one seed lot.

Code facts in the pinned files:

- lib.mjs:170-171 harvests `exactFits = beam.filter((c) => c.err === 0)`.
- lib.mjs:137 keeps descending only while `exactFits.length === 0`, so the
  search stops at the first depth that yields any exact fit.
- lib.mjs:175 records status `no_exact_fit` when none is found, and every
  non-exact candidate is dropped rather than retained.

Arms, on a fresh domain `wora-barrier-ablation-v1` derived by the registered
formula `uint32BE(SHA256("<domain>:" + kind + ":" + i))`, so no seed in this arm
has been used by any prior run:

- B0 exact-only: pinned code, unmodified.
- B1 tolerant: harvest accepts `err <= EPS`, with EPS declared in the arm patch
  before it runs, and the descent continues past the first exact depth. No other
  edit.

Falsifiers:

- The barrier did NOT hold if B1 solves no task that B0 failed on the fresh seeds.
- The barrier did not hold benignly if B1's false acceptances exceed 1 task, in
  which case the tolerant harvest is reported as a loss of soundness, not a gain.
- Every success in either arm is reported with its attempt index, and every
  negative result is kept in the results file. Nothing is deleted.

## 4. Rules of execution

- Preregistration first, in this commit, before any arm runs.
- Seeds by formula only; no seed chosen on an outcome; no consecutive-seed blocks.
- No claim of a pass without the printed ARM line and its numbers.
- No paid compute, no new providers, no new agents.
- If the arm plan needs more than a few hours, stop and report the estimate
  instead of starting it.

## 5. Amendment 1, recorded before any arm runs

Correction to section 2. The count stands; the inference drawn from it does not.

- The count is unchanged: 35 of 96 discovery tasks on `wora-discovery-replication-v1`
  carry a truth coefficient with |coeff| >= 3 on a non-constant term.
- The inference "unreachable at any beam width" is withdrawn as false. `buildLibrary()`
  (lib.mjs:51-76) dedupes a 429-term composite library by function signature on a probe
  grid, and that library contains terms functionally equal to 3x and 3z: exactly one each,
  `((x+x)+x)` and `((z+z)+z)`, both size 5, each usable at coefficient 1. The coefficient
  alphabet at lib.mjs:132 constrains the multiplier in front of a library term, not the
  functions the learner can build.
- Evidence that it is reachable but costly rather than impossible: three out-of-alphabet
  cubic tasks (disc-cubic_mixed-0, -2, -5) run at registered settings each ended
  `no_exact_fit` after about 16.08M evaluations, which is the evaluation cap and not a
  proof of impossibility. #84's maxmin arm solved 15 of 24 while 12 of 24 maxmin tasks
  carry such a coefficient, so at least three of them were solved on that line.
- Therefore barrier one is a search-cost and render-alignment barrier, not an arithmetic
  one. "Alignment does not recover them" is the observable consequence: the discovered
  program renders as `((x+x)+x)` rather than `x`, so a check that compares renders cannot
  align it with the truth even when the function fits.
- Consequence for the arms: A0/A1 as written in section 2 test the wrong hypothesis and
  are not run as written. The revised question is (i) solved rate and evaluation cost on
  the 35 out-of-alphabet tasks against 35 matched controls drawn from the same families
  without such a coefficient, so the comparison is not confounded by family mix, and
  (ii) how many tasks are solved exactly but scored as failures because the render does
  not align. The revised arms are registered in a later commit after the parent approves
  the design. No arm runs before that.
- Disclosure added to the record: no arm had run at the time of the initial commit; one
  unmodified smoke run of the existing harness was timed at 88 s beforehand, purely to
  price a full run.
