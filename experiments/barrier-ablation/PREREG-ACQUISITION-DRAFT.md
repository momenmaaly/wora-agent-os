# DRAFT - acquisition sprint preregistration. UNRUN. Waits on the user's word.

Status: draft, committed so the protocol is ready the moment he answers. **Nothing here has
been run, and nothing runs until he says yes.** Four items are marked OPEN because they
cannot be fixed without a decision from him; they are listed in section 7 and left marked
rather than guessed.

## 1. Question

The library the whole chain rests on came from #79's functional-coverage lot: four families,
one attempt each, all four exact, maxmin covered on its first and only attempt. The separate
maxmin-only seed-lot replication that stopped at attempt 7 covered all four chains at index 7
on one shared draw, which is a robustness-to-a-bad-first-draw result and not an acquisition
rate. There is no one-in-seven rate. Given that, does the unchanged acquisition procedure,
run on eight fresh maxmin seeds, clear a bar of five of eight?

## 2. Seeds, drawn and committed before any attempt

Domain `wora-acquisition-sprint-v1`, used by no prior run on any branch. Seed formula is the
repository's own, `uint32BE(SHA256("<domain>:<kind>:<i>"))` with kind `acq-maxmin`:

| attempt | i | seed (uint32) | sha256 prefix |
| --- | --- | --- | --- |
| 1 | 0 | 3783973302 | e18ad9b6604329c4 |
| 2 | 1 | 2200067276 | 83225ccce31efd8e |
| 3 | 2 | 2275758025 | 87a54fc980642eb4 |
| 4 | 3 | 1799707267 | 6b455a832251196d |
| 5 | 4 | 753190449 | 2ce4c63192d694ba |
| 6 | 5 | 432432288 | 19c664a0a30d067d |
| 7 | 6 | 2272096164 | 876d6fa4ffd1b2e1 |
| 8 | 7 | 909857981 | 363b54bd54971b39 |

These eight values are fixed by this commit. No seed is redrawn, replaced or added after any
attempt, whatever the outcome.

## 3. Procedure, unchanged

The acquisition procedure exactly as it stands in the functional-coverage experiment
(`experiments/functional-coverage/PREREG.md`, PR #79, unmerged), not modified in any way:

- one attempt = one seed presented to the procedure once, 36 training examples with distinct
  (x, z) uniform in [-6, 6]^2, held-out 24 extrapolation points with max(|x|, |z|) in [7, 12]
  disjoint from training and used for scoring only;
- discovery settings, caps and abstention rule as that experiment registers them;
- success = functional core-coverage of maxmin: one exact-status program whose canonical
  atoms include both core renders `sq(max(x,z))` and `sq(min(x,z))`, per single program and
  not cumulative across programs. This is the same criterion #79 uses; it is not redefined
  here.

## 4. Attempt index

Fixed in advance: the attempt index of a success is the 1-based presentation index of the
seed, in the order of section 2. Every success reports its index. An attempt on which the
procedure abstains is still an attempt and still consumes an index; it is a failure, not a
gap.

## 5. Falsifier

The claim fails if either holds:
- fewer than five of the eight seeds are covered; or
- any success is reported without its attempt index.

Failing is a reportable result. It is not a reason to run again with different seeds, and a
second run on a new domain would be a new preregistration with its own seeds, disclosed as
such.

## 6. Cost, capped so the sprint cannot quietly grow

- Per attempt: at most 20,000,000 evaluations and 120,000 ms wall, the caps the discovery
  arms use and the same order as the acquisition arms recorded in #79's EVIDENCE.
- Whole sprint: at most 8 attempts, therefore at most 160,000,000 evaluations and 16 minutes
  of wall time. If an attempt hits either cap it is recorded as a failed attempt with the
  reason, not retried.

## 7. OPEN - needs his decision, not guessed here

1. **The bar's unit.** I have written "five of eight seeds covered", one attempt per seed.
   The alternative reading is five of eight attempts inside the unchanged round-robin
   procedure, which schedules maxmin once per cycle across four families. The two readings
   give different denominators and different attempt indices.
2. **Maxmin-only or round-robin.** Whether the sprint presents maxmin alone (my reading,
   which makes attempt index equal to seed index) or runs the full round-robin procedure on
   the fresh domain, where a maxmin attempt is one slot in a cycle.
3. **The reference number, resolved.** Earlier drafts of this section said "one in seven"
   could not be reconstructed. It is resolved and the rate does not exist: the library came
   from #79's four-attempt functional-coverage lot with maxmin covered on its first and only
   attempt (seed 2873500600, exact at 12,160,290 evaluations), and the "seven" is a separate
   maxmin-only replication that stopped at attempt 7 on one shared draw. No comparison is
   computed against any rate. Whether this sprint runs at all is now his decision and not a
   scheduling question.
4. **The per-attempt cap.** 20,000,000 evaluations and 120 s wall is inherited from the
   discovery arms. If the acquisition arms registered a tighter cap in #79, that number
   governs and this section changes before the run.

## 8. What this draft does not do

It does not run anything, does not create a branch beyond this one, does not open a PR, and
does not change any metric or procedure. It exists so that the protocol is frozen before the
first attempt rather than written around the result.
