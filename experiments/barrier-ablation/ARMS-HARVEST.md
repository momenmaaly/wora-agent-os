# Registered arms - exact-only against tolerant harvesting (approved by parent)

Registered before any arm runs.

## Population

Fresh seed domain `wora-barrier-ablation-v1`, derived by the registered formula
`uint32BE(SHA256("<domain>:" + kind + ":" + i))`. No seed in this population has been
used by any prior run on any branch. All 96 discovery tasks of the unmodified
generator, four families, 24 maxmin_square, 24 abs_bilinear, 12 cubic_mixed,
12 quartic_interaction. Inputs are `task.training`, the array the harness arm uses.

## Arms

- B0 exact-only: `diverse.mjs` pinned at sha256
  525991742de69eb88ac27964f1e802ef9be1c79a3d424276fcab2818f76f5655, unmodified.
  ranking `diverse`, scanBound 2048, beamWidth 64, maxDepth 5, evalCap 20,000,000,
  wallCapMs 120,000.
- B1 tolerant: `diverse-tolerant.mjs`, the same file plus one declared patch of eleven
  added lines and four edited ones, and nothing else:
  - a `tolerantEps` option, default 0, which leaves every code path identical when unset;
  - candidates whose mean absolute training error is above `tolerantEps` are dropped
    from the candidate pool instead of every non-exact candidate being dropped;
  - the descent continues to maxDepth instead of stopping at the first depth that yields
    an exact fit, so a near miss can seed a deeper exact fit;
  - exact fits are accumulated across depths rather than replaced;
  - `firstExactDepth` is reported, which is the attempt index of the success.
  `tolerantEps = 0.5`, i.e. a candidate survives when `err <= 0.5 * examples.length`.

Equivalence requirement, checked and recorded before the arms run: with `tolerantEps`
unset, the patched file must return the same status, program and evaluation count as B0
on sampled tasks. If it does not, B1 is void and nothing is reported from it.

## Measurements

- Solved per arm and per family. The metric is unchanged and is the harness's own:
  `solved = accepted && heldoutCorrect === 40 && gridMatches === 961`. A tolerant run
  that reaches only a near fit abstains exactly as before; no threshold is introduced
  into scoring.
- Evaluations per task, mean and total, per arm.
- Attempt index for every success: `firstExactDepth`, the beam depth at which the exact
  fit was first found.
- False acceptances per arm, meaning accepted but not solved.

## What settles it

- Barrier two holds if B1 solves at least 3 tasks more than B0 and its false acceptances
  stay at or below 1.
- Barrier two is falsified if B1 solves no task that B0 failed.
- If B1 costs more than twice B0's mean evaluations, the measured ratio is reported in
  place of any claim about its cost.
- Every negative result is kept in the results file. Nothing is deleted.
