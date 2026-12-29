# Inventory - every arm run this week, its falsifier, its result, and what it ruled out

Branch `sprint-alphabet-harvest`, off `main` 30f591b. Nothing merged, no PR, flag off,
metric untouched throughout (`solved = accepted && heldout 40 && grid 961`). Each arm was
registered in its own commit before it ran; the registrations and results files are in this
directory.

| # | arm | registered | result | registered falsifier | outcome | what it ruled out |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Coefficient alphabet: 35 out-of-alphabet tasks against 31 matched controls | 2dddd74 | 27ac399 | affected and control solve at the same rate within 2 tasks | affected 23/35 (65.7%), control 25/31 (80.6%); evaluations 13.78M against 11.94M; intervals overlap | unreachability (7 of the 12 supposedly unreachable maxmin tasks solved) and render alignment (0 of 48 solved tasks render in the truth's own terms in either group) |
| 2 | Exact-only against tolerant harvest, fresh domain | 86b5b0b | 9d4d8ff | tolerant solves no task exact-only failed | exact-only 51/96, tolerant 47/96; no gains, four losses named; zero false acceptances in both | the exact-only harvest rule as the constraint |
| 3 | Beam width: is the correct partial present but excluded, or absent | 988b38d, amended ad5691f | 4d31c26 | a majority keeps the partial and still fails | present 19/19 at depth 1, retained 14/19, absent 0/19, all 19 still fail | width and rank-based retention as the constraint; also the audit's rank-versus-width framing, since retention is signature-based, not rank-based |
| 4 | The stage after the first correct partial | d2a9cea | eb55dfd | no common pattern in the retained 14 | coefficient wrong from the start 0/14; stays right and composition fails 8/14; starts right and drifts 6/14 | coefficient selection at the first step; and a single-mechanism story for the stage |
| 5 | Twin-blind retention (intervention) plus plateau measurement | 1168f12 | c49d8df | keeping both twins recovers no task | 0/19 recovered, drift depths unchanged; and on all eight composition cases best error strictly decreases through depth 5 | twin collapse as what the beam loses; plateau and divergence as the composition failure mode |
| 6 | Extension depth at a fixed cap | 36a9444 | EVIDENCE-DEPTH.md | a solve at depth 7 inside the same cap | depth 7 hit the cap on 18 of 19 (19,999,998 evaluations), depth 5 spent 16.1M mean; D8 not run per registration | nothing about depth: the cap binds, so depth is untested rather than falsified |

## Standing, in one place

- Ruled out as the constraint: unreachability, render alignment, the exact-only harvest
  rule, beam width, rank-based retention, twin collapse, coefficient selection at the first
  step, plateau, divergence.
- Not ruled out, and untested: extension depth, which cannot be reached inside the
  registered cap because depth 5 already spends 81 percent of it.
- Still standing from before this week: primitive acquisition succeeds on 1 of 7 permitted
  attempts, and the library everything else rests on came from that one draw.

## Records kept, including the failures of method

- The withdrawn unreachability claim and its mechanism (8e84951).
- The shuffled-input artifact that produced 0/35 and 0/31 and was caught against #85's
  reference (27ac399).
- The width-512 reference run that exhausted its budget and defined no representation, and
  the amendment that replaced it before any usable row (ad5691f).
- The empty-beam crash in the tolerant patch, fixed before any result row existed (b30b913).
- Reference checks against #85 before trusting any row, on every arm.
