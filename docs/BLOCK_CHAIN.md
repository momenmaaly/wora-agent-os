# The block chain: gate, claim, boundary, and what counts as a block

Two workflows, and one rule that both of them read.

- `wora-block.yml` does the work. Its first step is the gate, and everything that does
  work or writes evidence is skipped when the gate says no. Its last step dispatches
  `wora-pacer.yml`, on every exit path.
- `wora-pacer.yml` does nothing but sleep and make one API call. It claims the next
  boundary, sleeps until a minute past it, and dispatches one block.
- The rule lives in `api-server/src/os/block-pacer.ts`. The gate reads it through
  `block-gate.mjs` and the pacer through `block-pacer.mjs`.

Why a second mechanism at all: the hourly cron in `wora-block.yml` is not dependable.
Between 8 and 10 December 2026 it produced four scheduled starts in 41 slots, with gaps
of 9h34m, 15h51m, 13h43m and 14h32m between block starts. The cron stays exactly as it
is. The gate makes an early cron fire cost seconds, and the chain gives the cadence a
carrier that does not depend on the scheduler.

## The gate

`isBlockDue` answers one question: has the boundary passed since the last block that
actually ran?

- The boundary is inclusive: at exactly five hours the answer is yes.
- The clock starts at the last recorded block start, so a block that records its own
  start cannot make itself due.
- No recorded start is not a due block. Absence is not a boundary.
- An unreadable or future timestamp is not due, and a store the gate cannot read is a
  no. A gate that cannot read its own record does not let work start.

When the gate says yes it records the start, before any work. That record is the only
thing that moves the clock, and it is written on one path only.

## The claim

The boundary instant is the claim key: `os_block_boundaries.boundary_at` is a primary
key, and the pacer claims it with `INSERT OR IGNORE` plus a check on the changed row
count. The first pacer to insert owns the boundary; every other pacer's insert changes
no row, so it prints who owns it and exits in seconds. Two pacers cannot both dispatch
for one boundary.

## The margin

The pacer dispatches at the boundary plus sixty seconds (`dispatchAt`), not at the
boundary. The gate's comparison stays inclusive. The two rules therefore never have to
agree about the same instant to the second, and a clock that disagrees by a second
cannot make the pacer start a block the gate immediately refuses.

## Five hours, and why the relationship is asserted

The boundary is five hours. Not six: one runner job cannot sleep a six-hour boundary
inside its own six-hour limit, and the pacer's sleep cap is five and a half hours
(19800 seconds), so a six-hour boundary would end the sleep early, dispatch the block
before the gate would allow it, and leave the boundary claimed by a pacer that had
already finished.

Rather than handle that at the cap, the pacer refuses to start when the boundary plus
the margin does not fit strictly inside the cap, and says which two numbers disagree and
which one to change. Measured on 10 December 2026 with `WORA_BOUNDARY_HOURS=6`:

```
PACER dispatch=no reason=a 6-hour boundary plus the 60-second margin needs 21660
seconds of sleep and the cap is 19800: set WORA_BOUNDARY_HOURS to 5.48 or less, or
raise WORA_PACER_MAX_SLEEP_SECONDS above 21660
exit=2
```

With the shipped constants the same check prints `required_sleep_seconds=18060
cap_seconds=19800 fits=yes` before anything else happens. A test asserts that
relationship, so the boundary cannot drift away from the cap without a red.

## Self-healing, and what it costs

The block dispatches a pacer on every exit path: after work, after a gate that said
`due=no` and exited in seconds, and after a failure. That is what keeps the chain from
dying quietly: an hourly cron fire that arrives early now repairs the chain instead of
being a second hope, and the claim keeps the repair cheap, because a pacer for a
boundary already owned exits in seconds.

The cost is named rather than hidden: a block that fails for a persistent reason is now
retried every five hours for as long as the cause lasts. That is the right default,
because a transient failure should heal itself, but it means a persistently failing
block looks like a steady rhythm of red rather than a single alarm. The digest is the
thing that has to carry that, and as of 10 December 2026 it cannot: the digest reads
backlog items, missions and approvals, and has no notion of a block run at all, so a
failed block appears as a recorded start with no failure attached rather than as a
failure. Closing that is an open item, not a reason to change the retry.

## A store that predates the gate: the bootstrap

A store that predates the gate is inert until it is seeded once, deliberately, with a
recorded source. That is a property of the design, not an incident.

The gate refuses to start a block when the store records no block start, because absence
is not a boundary. The rule is right: it is what stops a fresh store from inventing a
boundary. But it also means a store written before the gate existed can never start its
own clock, because no block may run and so no start is ever written. Nothing recovers
from that by itself.

The exception is one place, and a person has to type it. `wora-block.yml` takes
`seed_start` (an ISO instant) and `seed_source` (where the instant came from, for example
`run 48488565729`). A step runs only when `seed_start` is set: it records the instant
with its source, publishes the store again, and the gate reads that store and decides.
Nothing else about a block run changes, and `isBlockDue` is untouched, so a run without
the input behaves exactly as before, including refusing.

Three properties the step has to keep, and the tests that hold them:

- Idempotent. The start timestamp is the primary key and the insert ignores a duplicate,
  so a second seed writes no row, keeps the first provenance, and cannot move the clock.
- Provenance in the row, not in a commit message. `os_block_starts` carries a `source`
  column, so the row itself says where the instant came from. A store written before that
  column existed gains it in place, and its old rows read as `null` rather than as an
  invented source.
- Read back before the gate. The seed prints the row as the store returns it, not the
  write it attempted, and the gate then reads the same file the seed wrote.

Why the seed does not take the store's writer lease. The lease is an application-level row
that `getOsDb` enforces; the seed writes with a raw `DatabaseSync`, exactly as
`block-gate.mjs` already does, so the lease is not what protects this path. The seed and
the gate are consecutive steps in the same job against the same file, and the seed
publishes that file with `checkpoint-store upload` before the gate reads it, so there is
nothing to serialise. Taking a lease in the seed that the gate does not take would make
the two steps disagree about who owns the store, which would be a worse bug than the one
the lease exists to prevent. The migration follows the same principle: a guarded
`ALTER TABLE ADD COLUMN` and nothing else, no rebuild and no backfill, so a second run
does nothing and says so, and rows from before the column keep a null source rather than
an invented one.

Measured on 10 December 2026 against a scratch store: the gate refused with
`GATE due=no reason=no block start is recorded yet`; the seed printed
`SEED recorded=yes block_start_at=2026-12-10T06:35:17Z source=run 48488565729`; a second
seed printed `SEED skipped`; a seed with no source was refused with exit 2; and the gate
then measured from the seeded instant (`4.77 hours since the last block start is before
the 5-hour boundary`). The first real use of it was the store that produced this section:
it recorded no start at all, so both the gate and the pacer correctly refused to act
until it was seeded.

## What counts as a block

A block is a run that passed the gate and recorded a start. A run whose gate printed
`due=no` and exited in seconds is the gate working. It is not a block, it does not count
in any tally of blocks, and it does not move the clock, because it writes no start. The
tally and the digest cannot disagree about this, because there is one writer and it is
gated.

## Wiring

Both scripts are run with `npx tsx`, not `node`. They import the TypeScript module that
holds the rule, and node alone cannot resolve `../os/block-pacer.js` to
`block-pacer.ts`: measured on 10 December 2026, `node src/scripts/block-gate.mjs` fails
with `ERR_MODULE_NOT_FOUND`, and the same file runs under tsx. This matches how
`queue-digest.mjs` and `proof-seed.mjs` are already run.

## Status

As of 10 December 2026 the parts above are tested (`api-server/src/os/block-pacer.test.ts`,
17 tests, each change checked by reverting it), and the chain has not yet run end to end
in production. The first real boundary is the proof: a gate that says yes at five hours,
a block that does real work against the real store, and a pacer that starts the block
after it.
