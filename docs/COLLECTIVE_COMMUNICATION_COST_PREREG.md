# Collective active selection — communication cost and dropout pre-registration

Date: 2026-12-18. Status: written and committed before any family in
this experiment was generated or run, and before the experiment code
was written. Stacked on PR #67 (`research/collective-active-hardening`,
head `73dc30f`), whose result this tests: communicating_active_seq
48/48 primary (heldout+transfer, 24 families per set) at 1,847,377
actual evaluations with exact-fit signature computation charged,
vs pooled_single_union_twostage 48/48 at 5,177,737 and the
identical-algorithm pooled_single_union_active_seq 45/48 at
2,053,830; shuffled 0/24 on every set. The main resource still
uncounted after PR #67 is communication itself: fit-record exchanges
were reported as record counts (83 + 79 on the primary sets) but not
charged, not byte-measured, and not limited, and no agent ever
dropped out. No algorithm parameter is re-tuned here; every parameter
below is inherited unchanged from PR #67 (itself inherited from
PR #66) except the communication/dropout conditions under test.

## Hypothesis

The collective contribution beyond active selection survives honest
communication accounting: with every transmitted fit record charged
in bytes and converted to evaluation-equivalents at the conservative
rate below, inside the same per-family cap, the communicating active
collective still (a) beats pooled_single_union_twostage on the
primary metric by the PR #66/PR #67 rule (more solved at no greater
spend, or equal solved at at most 70% of twostage spend), and
(b) shows a collective contribution beyond active selection itself
against the identical-algorithm active single (more solved, or equal
solved at fewer total evaluation-equivalents), combined
heldout+transfer. Separately, under a hard bandwidth limit and under
agent dropout (conditions below), the communicating collective still
solves at least as many primary families as the identical-algorithm
active single.

## What changes vs PR #67 (only these)

1. Fresh sets, same shape: 24 families per set, seeds not used in any
   earlier design or reported set (earlier seeds: 101, 202, 303, 505,
   606, 707, 808, 909, 1111, 12018, 22018, 32018).
   - heldout: seed 41018, shifts [3,-3,4], mods [5,7,9], n=24
   - transfer_new_primitives: seed 42018, shifts [6,-5,2],
     mods [4,6,11], n=24
   - replication: seed 43018, shifts [3,-3,4], mods [5,7,9], n=24
   Primary metric: combined heldout+transfer, solved/48.
   Family forms, blocks A/B (5+5), candidate spaces (MULT, ADD,
   UNION), out-of-range scoring (x in 40,42,...,58; solved =
   out-accuracy 1.0), query pool Q = {-15,...,39}, validation points,
   rounds (10), per-round candidate counts, disambiguation rule
   (max prediction entropy, tie smallest x, at most 10 queries per
   phase), purge/resume rules, no-fallback rule, signature charging
   (151 evaluations per exact fit), and per-family cap (120,000) are
   exactly as PR #67. Oracle condition is the PR #67 primary
   (unlimited, noiseless) condition for every arm; the limited/noisy
   condition is not repeated here.
2. Communication charged in bytes. The exchange semantics are exactly
   PR #67's: after each round's scans, every agent offers all of its
   current fit records, and the A/B intersection per space is computed
   from the records actually transmitted that round. A transmitted
   record is the minimal payload a receiver needs to use it:
   space (1 byte), block (1), description length (1), candidate tuple
   kind+i+j+a+b+c+d (7 signed bytes), and a 16-byte truncated hash of
   the 151-point signature identifying it for intersection; the
   receiver recomputes the signature from the candidate tuple, which
   is the signature computation already charged at 151 evaluations
   when the fit was found. Payload is therefore 26 bytes, charged
   rounded up to a 32-byte wire record (framing/alignment). Every
   record transmitted in every round is charged 32 bytes, including
   re-offers of records sent in earlier rounds, records later purged,
   and records in the shuffled arm. Conversion, pre-registered:
   primary rate 1 byte = 1 evaluation-equivalent (deliberately
   conservative: a transmitted byte is charged as a full point
   evaluation); sensitivity totals at 1 byte = 1/16 and 1/256
   evaluation are also reported per arm. Communication
   evaluation-equivalents count toward the 120,000 per-family cap:
   a record is transmitted only if its charge fits in the family's
   remaining cap, so the cap is a hard bound on total actual
   consumption (point + signature + disambiguation + validation +
   oracle-query charges as in PR #67, plus communication). Bytes,
   records, and communication evaluation-equivalents are reported as
   their own subtotals per arm. Single-agent and independent arms
   transmit nothing and are charged 0 bytes.
3. Bandwidth-limited condition: at most 256 transmitted bytes per
   family in total (8 wire records), charged as in (2). When the
   round's offered records exceed the remaining bandwidth, records
   are transmitted in a fixed pre-registered order — ascending
   (description length, description) across all offering agents —
   and the rest stay local and are re-offered in later rounds (and
   charged again if then transmitted). Only transmitted records take
   part in that round's intersection.
4. Dropout condition: exactly 2 of the 8 specialist agents (25%) are
   unavailable for the whole family: they do not scan, hold no fits,
   transmit nothing, and consume nothing. Which 2 is drawn per family
   from an RNG seeded 700000 + 1000*set_index + family_index, the
   same dropped pair for the dropout arm and the combined
   bandwidth+dropout arm on that family. Remaining agents keep their
   PR #67 spaces, blocks, shards, and per-round candidate counts;
   no re-sharding or compensation.

## Arms (cap 120,000 total evaluation-equivalents per family, every arm)

1. `communicating_active_charged` — 8 specialists as PR #67,
   communication charged per (2), unlimited bandwidth.
2. `communicating_active_bandwidth` — arm 1 under condition (3).
3. `communicating_active_dropout` — arm 1 under condition (4).
4. `communicating_active_bandwidth_dropout` — arm 1 under (3)+(4).
5. `pooled_single_union_active_seq` — identical-algorithm active
   single, same query access (simulation-ceiling control), 0 bytes.
6. `pooled_single_union_twostage` — strongest pooled union baseline,
   PR #67 arm unchanged, 0 bytes.
7. `independent_active` — 8 specialists, no exchange, predeclared
   responder (MULT, block B, shard 0), as PR #67, 0 bytes.
8. `shuffled_active_charged` — as arm 1 but block-A specialists
   receive the next family's rule (false evidence), communication
   charged; no fallback.

## Gate (checked before interpreting arm comparisons)

- `shuffled_active_charged` solves 0/24 on every set. If not, the
  false-evidence control has failed and no collective claim is made;
  numbers are reported as they fall, with no re-tuning or re-run
  under changed parameters.
- No arm's total evaluation-equivalents (communication included at
  the primary rate) exceed 120,000 x 24 = 2,880,000 on any set, and
  no family exceeds 120,000.
- Bandwidth arms transmit at most 256 bytes per family (6,144 per
  set); dropout arms drop exactly 2 agents per family.

## Metrics and decision rule

Primary: combined heldout+transfer solved/48 and total
evaluation-equivalents at the primary conversion rate,
communicating_active_charged vs pooled_single_union_twostage
(rule (a) above) and vs pooled_single_union_active_seq (rule (b)
above). The charged-communication hypothesis is supported only if
the gate passes and both rules hold; each rule's outcome is reported
separately either way. Bandwidth and dropout survival, each reported
separately: the condition survives if that arm's primary solved
count is at least the active single's primary solved count.
Secondary: solved/24 per set including replication, pooled
out-accuracy, actual evaluations with signature subtotal, oracle
queries, rounds, wall seconds, transmitted records and bytes,
communication evaluation-equivalents at all three conversion rates,
and total spend at the sensitivity rates.
Negative or tied results are reported exactly as they fall. No
breakthrough or general collective-intelligence claim beyond these
numbers. Agents are programmatic strategies, not independent models;
the 32-byte record and the byte-to-evaluation conversion are stated
modelling choices, with sensitivity rates reported so the conclusion
can be read at other rates. Family form classes and primitive
classes overlap PR #64-#67 by design; the families themselves, at
these seeds, were not generated or inspected during design.
