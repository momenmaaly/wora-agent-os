# E8 pre-registration v3 (append-only successor to v2)

Supersedes: v2, 15,113 bytes, sha256 ce61b2e177435f159c8d35250850c07718979434d9f1ebdc5ccfa7625406c10e (docs/E8_PREREG.md as landed). v2 stays landed and unedited. Where v3 is silent, v2 stands (families, blocks A/B/C, survivor counts 59/87/139/76/47, leak-surface list, null probabilities, power section for the uniform null, pilot definition).

## 1. Defects in v2, disclosed

1. Retention order was all ties. v2 ordered survivors by L1 over signature vectors on A's points. Every survivor fits A exactly, so all distances to the pick are 0 and R_k beyond k=1 is undefined. Found by the track before any code, reported to the parent at 10:04.
2. Selection over R_k always returned the pick. The pick is the key-minimal exact fit on A, so it is key-minimal in every subset that contains it, and v2 selected by that key. clean_k was flat at "is the pick right", and padded_k (which keeps the pick) equalled clean_k. The store arm was empty. Same report.
3. v2 was approved by the parent without either defect being seen. That is recorded as it happened.

## 2. v3 choices, fixed before any count or run

1. Retention. Probe set PROBE = range(-20,0) plus range(14,131), the same for every family. R_k is the block-A pick first, then survivors in increasing L1 distance to the pick over signature vectors on PROBE, ties by the key (description length, description). Nested. Gate: PROBE intersect (A,B,C) is 0 for every family; the C-correct function's PROBE vector differs from the pick's, else that family-k is void.
2. Selection inside R_k is a new rule, not E7's: the medoid, the member of R_k with the smallest summed L1 distance on PROBE to the members of R_k, ties by the key. At k=1 it is the pick. Every result is about this rule only.
3. Gate line per family and k: whether the selected member differs from the pick. If it equals the pick in every family and k, the store arm is void and E8 is reported as a derived null.
4. padded_k as in v2, with selection by the medoid. Direction expected, no magnitude: impostors drag the medoid away from the pick. Reason: the medoid moves toward the centre of the retained set and impostors are drawn from the survivors outside R_k. Exploratory if the clean set does not hold the correct function.
5. No intermediate-k prediction, since it needs C.

## 3. Predictions as held before any count under v3

- k=1: 1 or 2 of 5 solved, from E7's 0.2 (imported, different family set). 0 of 5 or 3 or more is the harness-difference outcome, as in v2.
- Intermediate k: not predicted.
- Padded: direction as in 2.4.

## 4. Order of events

1. v3 choices in section 2 were fixed (parent message 10:04:50).
2. count_v3.py (2,243 bytes, sha256 7a01d803f595dc5904b2d0390aff890966d94440ff4ed821ca0ca4c961cd7c3c) was then run once. No arm was run and no rule changed afterwards. The count read C, as gate lines may.
3. Its result, the pre-v3 derivation. Position of the C-correct function in the retention order, 0 being the pick: x%9 40 of 59, x%7 55 of 87, x%5 76 of 139, 2*(x%9)+1 71 of 76, 3*(x%9)+2 46 of 47. The pick is wrong on C in all five families. The C-correct function is not in R_k for k in 1, 2, 3, 5, 10; it enters only at k=N. The medoid equals the pick at k=1 and 2, differs from it at k=3, 5, 10, N in all five, and is wrong on C in all five families at every k, including N.
4. The predictions in section 3 were not rewritten to match. The k=1 prediction was 1 or 2 of 5; the derivation says 0 of 5. So the derivation lands in the harness-difference outcome. Under v2's rule 0 of 5 reads as a contradiction of E7's choice-only result, but the family sets differ, the null probability of 0 of 5 is 0.932 and a true rate of 0.2 gives 0.328, so it is stated as not separable and not as a contradiction.
5. Arms are run once, as a harness consistency check against this derivation, not as a measurement. Every arm row is labelled "derived, confirmed by run". A mismatch between run and derivation is the primary outcome and is reported first.

## 5. Falsifiers

1. Run disagrees with the derivation in section 4.3 on any item: harness defect, reported first.
2. Harness defects as in v2 (correct function leaving R_k as k rises, joint differing from clean_N, nesting broken).
3. Padded: void when no family has the C-correct function in R_k below N. The derivation says it is void.
4. Store arm void if the medoid equals the pick in every family and k. The derivation says it does not.

## 6. Claim to be written if the run matches the derivation

In a harness where the available blocks underdetermine the answer, a retention rule built from the available evidence cannot rank the correct function, because nothing in A or B distinguishes it, so capacity is not a lever there. This sharpens the E6/E7 pair sentence rather than testing it. Limit: it concerns similarity-to-pick retention on PROBE and medoid selection only. Nothing transfers to another retention or selection rule without re-running it.
