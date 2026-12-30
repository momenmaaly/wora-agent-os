# Inventory - every arm run this week, its falsifier, its result, and what it ruled out

Branch `sprint-alphabet-harvest`, off `main` 30f591b. Nothing merged, no PR, flag off,
metric untouched throughout (`solved = accepted && heldout 40 && grid 961`). Each arm was
registered in its own commit before it ran; the registrations and results files are in this
directory.

| # | arm | registered | result | registered falsifier | outcome | what it ruled out |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Coefficient alphabet: 35 out-of-alphabet tasks against 31 matched controls | 2dddd74 | 27ac399 | "the same rate within 2 tasks", registered as a task count and applied as one | affected 23/35 (65.7%), control 25/31 (80.6%); difference exactly 2 tasks, so the falsifier did not fire, at its own boundary; read as a rate the gap is 14.9 points, which was not the registered reading and was not used to fire anything; evaluations 13.78M against 11.94M; intervals overlap | render alignment (0 of 48 solved tasks render in the truth's own terms in either group). Unreachability was withdrawn on a separate observation, not by this falsifier: 7 of the 12 affected maxmin tasks solved. That observation is sound but it is not what the falsifier governs |
| 2 | Exact-only against tolerant harvest, fresh domain | 86b5b0b | 9d4d8ff | tolerant solves no task exact-only failed | exact-only 51/96, tolerant 47/96; no gains, four losses named; zero false acceptances in both | the exact-only harvest rule as the constraint |
| 3 | Beam width: is the correct partial present but excluded, or absent | 988b38d, amended ad5691f | 4d31c26 | a majority keeps the partial and still fails | present 19/19 at depth 1, retained 14/19, absent 0/19, all 19 still fail | width and rank-based retention, **for the 14 that retained the partial and still failed**. Residue not covered by that ruling-out, and where width or rank could still be the cause: disc-abs_bilinear-15, -16, -18 and disc-maxmin_square-1, which are present but not retained, and disc-maxmin_square-8, which retains the piece, reaches an exact fit and fails on uniqueness. Also corrected the audit's rank-versus-width framing, since retention is signature-based, not rank-based |
| 4 | The stage after the first correct partial | d2a9cea | eb55dfd | no common pattern in the retained 14 | coefficient wrong from the start 0/14; stays right and composition fails 8/14; starts right and drifts 6/14 | coefficient selection at the first step; and a single-mechanism story for the stage |
| 5 | Twin-blind retention (intervention) plus plateau measurement | 1168f12 | c49d8df | keeping both twins recovers no task | 0/19 recovered, drift depths unchanged; and on all eight composition cases best error strictly decreases through depth 5 | twin collapse as what the beam loses; plateau and divergence as the composition failure mode |
| 6 | Extension depth at a fixed cap | 36a9444 | EVIDENCE-DEPTH.md | a solve at depth 7 inside the same cap | depth 7 hit the cap on 18 of 19 (19,999,998 evaluations), depth 5 spent 16.1M mean; D8 not run per registration | nothing about depth: the cap binds, so depth is untested rather than falsified |
| 7 | Uniqueness: how many failing tasks are refused for ambiguity | 7086ec7 | EVIDENCE-UNIQUE.md | one case means a single hole rather than a category | 18 of 19 end `no_exact_fit`; only disc-maxmin_square-8 reaches an exact fit and is refused, with 21 exact fits, 3 distinct signatures, 15 of them matching the truth on the full grid and 6 differing on exactly one point | the falsifier fired: it is a single case | uniqueness costs one task in nineteen, and on that task the refusal is correct, since the competing programs agree on every training example and differ on one grid point |

## Standing, in one place

- Ruled out as the constraint: render alignment, the exact-only harvest rule, beam width
  and rank-based retention for the retained 14 only (five tasks are residue, named in arm 3),
  twin collapse, coefficient selection at the first step, plateau, divergence. Unreachability
  is withdrawn as a claim rather than ruled out by a falsifier; the observation that withdrew
  it is 7 of the 12 affected maxmin tasks solving.
- Not ruled out, and untested: extension depth, which cannot be reached inside the
  registered cap because depth 5 already spends 81 percent of it.
- The library everything else rests on came from #79's functional-coverage lot: four
  families, one attempt each, all four exact, maxmin covered on its first and only attempt,
  seed 2873500600, exact at 12,160,290 evaluations. The 45,020,896-evaluation fixed
  acquisition cost carried in #83/#84/#85 provenance matches a four-attempt lot.
- The "seven" is a different experiment: a maxmin-only seed-lot replication with an
  eight-attempt per-family budget that stopped at attempt 7, with attempt 0 replaced by a
  known failure. All four chains covered at index 7 because they share attempts 1 through 7,
  so it is one shared draw. It is a robustness-to-a-bad-first-draw result, not the provenance
  of the library. There is no one-in-seven acquisition rate.
- What follows: the single provenance we have was not a late draw, and the reliability of
  acquisition is unmeasured rather than established. What the week's arms locate is where the
  loss happens on the tasks that fail, which is after the first correct piece.

## Records kept, including the failures of method

- The withdrawn unreachability claim and its mechanism (8e84951).
- The shuffled-input artifact that produced 0/35 and 0/31 and was caught against #85's
  reference (27ac399).
- The width-512 reference run that exhausted its budget and defined no representation, and
  the amendment that replaced it before any usable row (ad5691f).
- The empty-beam crash in the tolerant patch, fixed before any result row existed (b30b913).
- Reference checks against #85 before trusting any row, on every arm.
