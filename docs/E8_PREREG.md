# E8 pre-registration: capacity and content in a surviving-set store

Status: submitted for approval. No code written. Every count below was produced by a counting probe against E6's candidate space before any arm was designed.

## Question

Does a store's capacity, at fixed content, change what it recovers, and is a store carrying wrong content at full capacity worse than neutral?

E7 could not ask this. Its two blocks intersect to exactly one function in every family, so the store narrows to a single hypothesis before the selection rule runs and capacity cannot bind at any k. That was measured five times by the gate and it is a property of the harness, not a defect in E7. E8 departs from the union-leaves-one property deliberately: the intersection is left underdetermined so that capacity has something to bind on. The departure is the experiment. The union-leaves-one property is the mechanism that made E6 and E7 work, because exact intersection is what narrows the choice, and a store that narrows to one thing has nothing left to be wrong about.

## Structure

Three blocks per family.

- A and B are available to the search and to the store. Their intersection is deliberately underdetermined, leaving 47 to 139 distinct functions.
- C is never available to the search, the store, or the selection rule. It is used only to score which carried survivor generalises.

A and B lie inside the window where the modulus does not wrap. C lies past the wrap, so the survivors agree on everything the system can see and disagree only on data it has never seen. C is what makes "solved" definable: with several survivors indistinguishable on both available blocks there is no ground truth among them without a third block.

## Families

Five rules, each expressible in E6's candidate space so a correct answer exists. Distinct functions are keyed by signature over range(-20,131), the D8 rule.

| family | A | B | C | fits in A | fits in B | survivors A∩B | of those fit C | fits in C |
|---|---|---|---|---|---|---|---|---|
| x%9 | 0..4 | 4..8 | 9..13 | 139 | 140 | 59 | 1 | 181 |
| x%7 | 0..3 | 3..6 | 7..10 | 229 | 202 | 87 | 1 | 136 |
| x%5 | 0..2 | 2..4 | 5..8 | 273 | 201 | 139 | 1 | 194 |
| 2*(x%9)+1 | 0..4 | 4..8 | 9..13 | 186 | 203 | 76 | 1 | 240 |
| 3*(x%9)+2 | 0..4 | 4..8 | 9..13 | 112 | 120 | 47 | 1 | 115 |

The intersection leaves 47 to 139 functions, which is genuine ambiguity. Exactly one survivor is right on C in every family, which makes scoring well defined. C's own exact-fit counts of 115 to 240 are the harness check that C is not trivially satisfied.

## Rejected designs, recorded rather than deleted

**Modulus 23 and modulus 29 families.** Tried first. Neither rule is expressible in the candidate space, so although A had 139 exact fits and B had 117 and 171, leaving 42 and 37 survivors, not one survivor fit C. Nothing generalises, every arm scores zero, and the table would have read as a clean negative on the store. D4 one layer out, caught by counting survivors on C before designing an arm around them.

**Uniform subsample as the retention rule.** A uniform draw would make the measured rate equal the hypergeometric prediction by construction, because the code would implement exactly the sampling the prediction describes. The arm would report a perfect confirmation that means nothing and would look like the strongest line in the document. The uniform draw is therefore the null the store is measured against, not the store.

## Retention rule, fixed before the run

The store keeps the block-A selection pick first, then the survivors nearest that pick under L1 distance between signature vectors over the block's own points, up to k. Nothing from block C and nothing from outside block A enters it. The metric is fixed here by name and definition. Choosing a metric after seeing which one gives a curve is forbidden; the choice of L1 is a limit of the result, not a neutral detail.

The retained sets are nested: the set at k is a subset of the set at k+1. Retention is therefore non-decreasing in k by construction and equals 1 at k equal to the survivor count. The neighbourhood around the pick can only raise the rate above the pick's own, never lower it.

## Arms

Definitions first. The selection rule is E7's: among a set of exact fits, the one with the smallest (description length, description) key. The store's retained set at capacity k is R_k: the block-A pick first, then the A∩B survivors nearest that pick under L1 over signature vectors on A's points, up to k members. R_k is deterministic. "Solved" for a family means the function the selection rule picks from the arm's set is exactly right on all of block C.

- **clean_k**: the selection rule applied to R_k, for k in 1, 2, 3, 5, 10, and k equal to the survivor count N (full set). Deterministic. At k equal to 1 it returns the pick.
- **null_k**: the selection rule applied to a uniform k-subset of the A∩B survivors. Its solve probability is analytic, not simulated: with one C-correct function among N survivors, P(retained) is k over N, and the selection rule then also has to pick it, so k over N is an upper bound and the number reported is the exact enumeration of the rule over all subsets where tractable, otherwise a stated Monte Carlo with its size.
- **padded_k**: same cardinality k as clean_k, different content. It keeps whatever clean_k keeps up to the pick and the C-correct function if clean_k holds it, and replaces every other member with an impostor drawn uniformly, with a seed, from A∩B minus R_k minus the C-correct function. So padded_k and clean_k have the same size and share the pick and (when present) the correct function, and they differ only in the filler. This is the arm that asks whether wrong filler at equal size changes what the selection rule picks. It is defined for 2 <= k < N; at k equal to 1 there is no filler and at k equal to N there is nothing outside the set, so the arm does not exist there and is not reported.
- **joint**: pools the points of A and B only, never C, searches for exact fits on the pooled points, and applies the selection rule. Its exact-fit set is A∩B by construction, so joint must equal clean at k equal to N exactly. It is a consistency check on the harness, not a competitor: any difference between joint and clean_N is a harness defect and voids the run.

Why padded_k is built this way and not as "clean plus impostors": every A∩B member is already in the full clean set, so padding the full set with A∩B impostors changes nothing and the comparison would be arithmetic. Padding is only informative below full cardinality, where there are members outside R_k to substitute. A padded set that also dropped the C-correct function would score zero by construction, which is the same emptiness; the correct function is therefore kept whenever clean_k has it.

## Power

The store arms have no randomness. R_k is a deterministic function of the pick and the survivor set, and the selection rule is deterministic, so at each k a family either solves or does not. The store result is five binary outcomes per k, reported as a count out of five. No power framing applies to it and none is claimed. An earlier draft applied a 1,680-trial power table to the store arm; that measured a different quantity from the one reported and is withdrawn.

The uniform null is analytic and needs no trials: at capacity k a uniform subset of N survivors contains the C-correct function with probability k over N. Its values are 0.0169, 0.0115, 0.0072, 0.0132, 0.0213 at k equal to 1 for the five families, and 0.1695, 0.1149, 0.0719, 0.1316, 0.2128 at k equal to 10.

The only simulated arm is padded_k, where the seeded impostor draw varies. A trial is one draw of the filler followed by one application of the selection rule; it is a draw and a score, never a search, because the exact-fit sets are enumerated once per family per block. The number of trials per family per k is 1,000 with seeds 1 to 1,000, shared across every family and k so the draws are reproducible. For a rate near one half a standard error is about 0.016, so differences below 0.05 between padded_k and clean_k are reported as not separable.

## Predictions, stated before the run

Predictable, with numbers:

- At k of 1 the store retains the pick, so the outcome is whether the block-A pick is right on C, in each of five families. Imported estimate 0.2 per family from E7's block-B choice-only arm, a different family set and block, so expected count 1 of 5.
- Consistent with the estimate: 1 or 2 of 5. Anything else is the harness-difference outcome. In particular 0 of 5 is NOT consistent and is not inside the tolerance: it is the harness-difference outcome and reads as a contradiction of E7's choice-only result. 3 or more of 5 is also harness-difference, since it says the pick is right far more often than E7 measured.
- Strength of that test, stated so nobody reads it as stronger than it is. Under the uniform null at k of 1 the probability of 0 of 5 is 0.932; under a true per-family rate of 0.2 it is 0.328. So 0 of 5 is the likelier outcome under the null by a factor of about 2.8, but it is not rare under either, and it cannot separate them with confidence. A single run at k of 1 is weak evidence in either direction. The test earns its keep only as a harness consistency check, not as a test of the store.
- Retention is non-decreasing in k, so the number solved by clean_k is also non-decreasing in k whenever the selection rule picks the C-correct function once it is present; because the selection rule can pick a different member, solved count may fall as k rises. A fall is reported, not treated as a defect, and what is a defect is the C-correct function leaving R_k as k rises.
- The nesting R_k inside R_(k+1) is checked directly and printed.

Not predictable, and stated as such: how many families clean_k solves at intermediate k depends on where the C-correct function sits in the L1 order around the pick, which cannot be computed without reading C. Reading C to compute the prediction would make it a post-hoc fit to the held-out block. The measured counts are reported as measured, and no claim rests on any intermediate count.

Padded arm. The arm is informative only for families where clean_k contains the C-correct function, so the count of those families per k is printed as a gate line, and padded_k is compared with clean_k on those families only. If padded_k matches clean_k within 0.05 on every such family, the filler content does not change the selection and cardinality is not what matters. If padded_k solves less than clean_k on at least one such family by 0.05 or more, wrong filler displaces the correct function in the selection rule, and a store carrying wrong content is worse than neutral at equal size. If no family has the correct function in R_k at any k below N, the padded arm is void and reported as void.

## Falsifiers

1. Harness check: at k of 1, a count of 0, or of 3 or more, of 5 families solved. This is the harness-difference outcome. It does not falsify the store.
2. Harness defect: the C-correct function leaves R_k as k rises, or joint differs from clean_N.
3. Padded arm: matches clean_k within 0.05 on every informative family, or loses 0.05 or more on at least one, each a result with the numbers printed. Void if no family is informative.
4. Store against null: reported as counts out of five against the analytic null probabilities. With five outcomes per k, a store count is described, not tested, and the document will say so.

## Gate, checked and printed before any accuracy is read

1. Identification pilot, defined: cues only, no blocks. The five family cues are built exactly as in E6 and E7, cue offset 0.30 and query noise 0.40, seeds 11, 22, 33, one hundred queries per family per seed, scored by nearest cue. It must reach 0.90 pooled. It touches no A, B or C value.
2. Per family, printed ahead of every arm row: the survivor count in A∩B, the count of those that fit C, and, for each k, the set difference between padded_k and clean_k as a count of members. A family-k with an empty difference is void and printed as void.
3. Per k, the number of families whose R_k contains the C-correct function, so the informative families for the padded arm are visible before any padded number is read.
4. Block C's own exact-fit and out-vector counts, printed for every family, so a trivially satisfied C cannot pass unnoticed.
5. Nesting of R_k inside R_(k+1) and joint equal to clean_N, both printed as checks.
6. Every pre-registered value is checked at the point of use, not at the point of declaration.

## Leak surface: every place a C value could be read before scoring

A contaminated result looks exactly like a good one, so this is a list rather than an intention.

1. Exact-fit enumeration. A, B and C are enumerated by the same function but from separate calls with separate point lists. C's call happens only in the scoring step, after every arm has produced its prediction. Prevention: C's fit set is computed inside the scoring function and is never passed to any search or selection routine.
2. The retention rule's distance computation. L1 distance is taken over the block's own points, which are A's points at storage time. Prevention: the distance function receives only the block's point list and never C.
3. The selection rule's tie-break. Operates on descriptions within the retained set, with no reference to any block. Prevention: it takes the retained set only.
4. The padded arm's impostor selection. Excluding the C-correct function from the filler, and keeping it when R_k holds it, are uses of C. Prevention: both happen in the scoring harness that builds the padded set, never inside the arm or the selection rule, which receive a set and cannot tell which member is correct. The set difference between padded_k and clean_k is printed so the substitution is visible.
5. The imported 0.2 estimate. It comes from E7's measured numbers, not from E8's C. Prevention: stated as imported with a tolerance, and no E8 C value is used to set it.
6. Reporting. C's fit counts are printed only in the gate and scoring lines, never as an input to any arm.

Any arm that would need a C value to build its prediction is not admissible in this run.

## Limits

Five constructed families, one cue construction, one noise level, no efficiency claim. The family set is built so the intersection is underdetermined and C resolves it; that is a different property from E6 and E7 and the results are not interchangeable with theirs. A capacity curve is only as meaningful as the rule that decides what is kept, so E8 measures the retention rule under capacity, not capacity alone, and nothing from it transfers to a different retention rule without re-running it. At low k this arm is close to E7's choice-only by construction, so the region carrying new information is intermediate k, where the neighbourhood around the pick starts to matter; a flat curve at 0.2 across all k would mean capacity above one function adds nothing the pick did not already give.
