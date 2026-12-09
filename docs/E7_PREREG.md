# E7 pre-registration, v3. Selection under genuine ambiguity, and carrying evidence across a task switch.

v1 was read and approved by the lead at sha256 5b954c036e073444ea41ea6245cccd0d254e2d986e48cc3a06e8e089b2053495, 9,904 bytes. v2 adds the lead's four clauses and changes no design element: attribution of a miss in arm (a), the mechanical-consequence disclosure, independent re-verification of the union column, and the expected shape for arm (g).

Status: approved. v2 is the governing pre-registration; this v3 appends the approval block below and corrects this line only.

## Hypothesis

When several distinct programs fit a block's training points exactly and disagree outside them, the system's selection rule alone will not reliably pick the one that generalises, and carrying the surviving set of exact fits from an earlier block of the same rule to a later block with different training points will narrow the choice to the correct program.

Two claims, tested separately. Claim A, selection: the selection rule picks the generalising program from a genuinely ambiguous block. Claim B, carry: evidence carried from an earlier block improves out-of-range accuracy in a later block beyond what the later block's own points support.

## What E6 did not test, and the defect it left

E6's exact-fit counts, 10, 2, 1, 2, 2 over the five composite families, counted descriptions, not functions. On the twelve even training points each of the five families had exactly one distinct function fitting it, because the composite space lists a*p*q+c and a*q*p+c as separate descriptions of the same function. So E6's selection rule had nothing to choose between, which is why every growth arm recovered the true rule and both held-out sets sat at 1.0. E6 established reachability, which is what it was asked to establish, but its disclosure that "exact fit is not cheap here" was wrong in the opposite direction from the concern it was answering, and no reading of E6 supports any claim about selection quality. E7 counts distinct functions, not descriptions, everywhere.

## Task design

Five families over integers. Each family is one rule, and each appears in two blocks with different training points. Both blocks are training data. No test point ever enters a search or a selection.

Block A points, five, ascending: 0, 1, 2, 3, 4.
Block B points, five, ascending, per family, given in the table below.
Discriminating held-out set, ten points, ascending, identical for every family and every arm: 40, 42, 44, 46, 48, 50, 52, 54, 56, 58.
Secondary far set, ten points, reported but entering no gate and no denominator: 100, 102, 104, 106, 108, 110, 112, 114, 116, 118.

Why the ambiguity is real. Block A lies inside the window where a modulus is the identity, so a plain polynomial fits it exactly and agrees with the true rule on all five points. The polynomial and the modular rule diverge at 40 to 58, where the modulus wraps and the polynomial does not. Block B lies in a different window, where a different impostor fits. Each block alone is ambiguous, the two blocks together are not.

## Families, blocks, and the pre-registered exact-fit counts

Counts are distinct functions in the arm's candidate space that fit that block's five points exactly, and for each block the number of distinct prediction vectors those functions produce on the discriminating set. Counted before any code, in the environment that will do the independent re-run.

| family | rule | block B | A: functions / out-vectors / selection right | B: functions / out-vectors / selection right | union: functions |
|---|---|---|---|---|---|
| e7_abs3_mod5 | abs(x+3)*(x%5) | 5..9 | 7 / 7 / no | 2 / 2 / no | 1 |
| e7_2mod5_absm3 | 2*(x%5)+abs(x-3) | 5..9 | 17 / 9 / yes | 92 / 8 / no | 1 |
| e7_mod9_abs3 | (x%9)*abs(x+3) | 10..14 | 7 / 7 / no | 2 / 2 / no | 1 |
| e7_mod5_abs4 | (x%5)*abs(x+4) | 15..19 | 7 / 7 / no | 2 / 2 / yes | 1 |
| e7_2mod9mod5p1 | 2*(x%9)*(x%5)+1 | 10..14 | 7 / 7 / no | 3 / 3 / yes | 1 |

"Selection right" means the program the selection rule picks from that block alone gets the discriminating set exactly right. Three of five families have the selection rule wrong in block B when the block is solved alone, two have it right. That mix is deliberate: it lets the falsifier fire in both directions, and it is recorded here before the run rather than discovered afterwards.

Families screened out and why, so the screen is on the record: abs(x+4)*(x%7), (x%7)*(x%9) and (x%9)*abs(x+4) have a single distinct exact fit in every block B window tested, so they cannot test selection; 2*(x%7)+abs(x+4) and 3*(x%9)+abs(x+3) leave two or more functions in the union, so the carried evidence does not resolve them.

## Components, unchanged from E6

E1's growing abstraction library over the fixed basis, and E5c's clean exemplar store. The warm-up block, the six primitives, the canonical order, the permuted control and the full candidate space are exactly as E6 Amendment 3 specifies, with no change: fixed basis 12,451 programs, composite space 432,468, growth arm space 444,919, no cap, every arm enumerating its whole space, same sort key, same tie-break.

## The store in E7

The store is keyed by cue and carries, for each family, the set of distinct functions that fit the blocks seen so far, not the selection rule's pick. In a later block the arm intersects the carried set with the block's own exact fits and applies the selection rule to the intersection. That is training evidence carried forward, not a decision carried forward, and no held-out point enters it.

Arm (g) exists to separate those two things: it carries only the block-A pick, a single program, and reuses it directly.

## Arms

- (a) both: growth and the surviving-set store.
- (b) e1 only: growth, no store, each block solved from its own points.
- (c) e5c only: store, no growth, search limited to the fixed basis.
- (d) neither: fixed basis only, no store.
- (e) shuffled: the permuted library plus the surviving-set store, same size and cost, no usable content.
- (f) joint: both blocks' points pooled, no switch cost, upper bound, not a competitor.
- (g) choice only: growth plus a store that carries the block-A pick as a single program.

Every arm reports solved rate and retention separately, and in-range and out-of-range exact match separately, per family, per block, per seed.

## Metrics

Per-family solved on the discriminating set means all ten out-of-range points correct for that family. The solved rate is out of 5 and only the five composite families enter it. Pooled out-of-range accuracy is reported per arm, per block, per seed, with seed spread as the range across seeds. Retention is block-B out-of-range accuracy on families seen in block A. In-range accuracy on each block's own five points is reported as the harness check, and base_solvable enters no denominator.

## Attribution of a miss in arm (a)

If arm (a) fails a family, the result must state which of two things happened, and the two have opposite implications. Either the store carried another family's surviving set, which is an identification failure, or it carried the correct set and the selection rule then picked a non-generalising function from it, which is a selection failure. A count out of five without that attribution is uninterpretable.

This is pre-registered as an expected possibility rather than a surprise. E6's pilot passed at 0.9856 pooled identification and the store still misidentified once in seed 33, so across nine arm-seeds a repeat is the likelier outcome. No arm and no mechanism is added for it: the attribution is read from the identification distance and the carried set recorded per block, and it is reported alongside the miss.

## Store calibration pilot, before any arm

With the cue construction of E6, cue offset 0.30 and query noise 0.40, identification of the five families must reach 0.90 pooled across the three seeds. Below 0.90 after one recorded adjustment the run is void and is reported as void.

## Gate, stated as numbers, checked before any other accuracy

- the pilot is at least 0.90 pooled;
- for every one of the five families, both blocks have at least two distinct exact-fit functions producing at least two distinct prediction vectors on the discriminating set, and the union of the two blocks leaves exactly one distinct function, as tabulated above;
- the growth arm (b) reaches in-range 1.0 on all five families in both blocks, since exact fits exist by construction.

If any of the three fails, the run is void in both directions and is reported as void with the gate figures and no interpretation.

## Falsifier, stated in both directions before the run

The store is load-bearing if arm (a) exceeds arm (b) on block-B pooled out-of-range accuracy by more than the seed spread and solves strictly more of the five families on the discriminating set. On the pre-registered table the expected shape is (b) at 2 of 5 and (a) at 5 of 5.

The combination still adds nothing if arm (b) is within the seed spread of arm (a) on block-B pooled out-of-range accuracy, meaning the selection rule alone already picks the generalising program in every family. That is a negative result on the store claim and is reported as plainly as the E6 negative was, with no reframing.

Expected shape, written down before the run so that arm (g) is a prediction and not a post-hoc observation: block A's selection is right in one family of five and block B's in two, so arm (g) is expected at about 1 of 5 on the discriminating set against arm (b)'s 2 of 5.

A third pre-registered outcome stands on its own: if arm (g), carrying the earlier pick, falls below arm (b), then carrying a decision propagates an error that fresh search would have avoided, and that is reported as a finding about the store's failure mode rather than as support for either claim.

Claim A and Claim B are judged separately. Claim A is judged on arm (b)'s block-B solved rate against the pre-registered per-family selection outcomes. Claim B is judged on (a) against (b).

## What this run does and does not show

This is a test of selection quality under genuine ambiguity, not a search-budget or efficiency test; no efficiency claim may come from E7. If arm (a) reaches 5 of 5, that means carrying training evidence resolved the ambiguity in this family set, not that the mechanism is generally good at choosing among hypotheses.

Because the union of the two blocks leaves exactly one function for every family, arm (a) reaching 5 of 5 follows mechanically from correct identification and correct intersection. It is a demonstration that carrying the surviving set resolves the ambiguity, not a discovery that it does, and the result must say that in those words. The informative comparisons in E7 are (a) against (g) and (a) against (b), not (a) against 5 of 5.

## Ceiling and constraints

Wall-clock ceiling 900 seconds per arm across all three seeds and both blocks, with stop-and-report if any arm would exceed it; nothing is truncated or retried silently. No paid compute. Stdlib only, three files: E7/prereg.md, E7/gen.py, E7/run.py. Seeds 11, 22, 33. Per-piece sha256 and byte count on every transfer. Append-only amendments with the head-c hash proof, and a new pre-registration hash before any code.

## Defects found before this run

D7, recorded above: E6's exact-fit counts were counts of descriptions, and the distinct-function count was 1 for every family, which removes any selection-quality reading of E6. E7 counts distinct functions. D3 to D6 from E6 are unchanged and stay in the E6 record.

## Independent verification

Before any arm runs, the union-leaves-one column of the family table is re-verified independently from this document itself: the family definitions, the block points and the space definition are extracted from the prereg text and the column recomputed, the way clause 4 of E6 Amendment 3 was extracted and executed rather than trusted from the track's own script. The whole design rests on that column and it is the one number a reader cannot check.

Every file transferred in 500-byte base64 pieces with per-piece hashes, reassembled and re-run in the track's own environment, with the two-line label: the pre-registered claim, then the claim the code supports, with any gap leading.

## Approval

Approval block, 2026-12-09 09:29. The lead read v1 in full at sha256 5b954c036e073444ea41ea6245cccd0d254e2d986e48cc3a06e8e089b2053495, 9,904 bytes, and read v2 as a diff against it: four hunks, additions only, no design element touched. The four clauses are approved as written, namely attribution of a miss in arm (a), the mechanical-consequence disclosure for arm (a) reaching 5 of 5, independent re-verification of the union column, and the expected shape for arm (g). v2 at sha256 779fe7e5f93c00611891816f6e8deb219e081843e35763758714ff8a6d5dfec2, 12,269 bytes, is the governing pre-registration for E7. This v3 changes no design element: it appends this block and corrects the status line, and it is the document landed at docs/E7_PREREG.md.
