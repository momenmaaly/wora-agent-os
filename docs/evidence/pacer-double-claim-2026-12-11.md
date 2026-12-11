# One boundary, two pacers

Boundary `2026-12-11T02:52:07Z` was claimed by two pacer runs, and each dispatched its own block and its own owner-inbox poll. Nothing executed twice. This note records why, so the question of whether it matters can be decided from the record.

## What was observed

| pacer run | created | steps began | claim printed | dispatched block | dispatched poll |
| --- | --- | --- | --- | --- | --- |
| 48656222354 | 21:52:34Z (by block 48656118202) | 21:52:49Z | 21:52:50Z `claimed=yes` | 48701604441, ran, success | 48701607063, queued, cancelled |
| 48675923486 | 23:48:48Z (by block 48675888012) | 02:53:24Z | 02:53:25Z `claimed=yes` | 48701645771, queued, cancelled | 48701648479, ran, success |

Both printed the same boundary and both read `last_block_start=2026-12-10T21:52:07Z`. The first slept 18,016 seconds inside the pacer script; the second began its steps 16 seconds after the first run ended.

## Why it happens

1. Every block run dispatches a pacer (`PACER dispatched_by=<block run>`). The 23:48Z block run dispatched pacer 48675923486 while pacer 48656222354 was already asleep toward the 02:52Z boundary.
2. Pacers share the concurrency group `wora-pacer` with `cancel-in-progress: false` (`.github/workflows/wora-pacer.yml`), so the second pacer waited in the queue for the whole of the first pacer's run. A pacer that sleeps for hours therefore holds the pacer queue for hours.
3. The store the second pacer restored still said `last_block_start = 2026-12-10T21:52:07Z`. A block's start reaches the store when that block run finishes and uploads its copy, and the block for this boundary had started at 02:53:07Z and had not finished. From the second pacer's point of view the boundary was still due, so it claimed it.
4. The claim cannot stop this. `claimBoundary` inserts into `os_block_boundaries` keyed on the boundary, but the pacer downloads the checkpoint read-only and never uploads it: `.github/workflows/wora-pacer.yml` has no upload step, and the workflow comment says it writes nothing to the store or the release. A claim lives and dies inside the run that made it, so the table is empty at the start of every pacer and `claimed=yes` means only "this run made a row in its own copy".

## What kept it harmless

The block and the poll share the concurrency group `wora-state-store` with `cancel-in-progress: false`, so of the four dispatches two ran and two never started. No step in this repository cancels a run (no `cancel` appears in the workflows; the only cancellation tool used is `concurrency`), so the cancellation of the two queued duplicates is the platform's own handling of queued runs in one group. Which dispatch for a boundary wins is therefore decided by the queue, not by the claim.

## What would make it dangerous

- `cancel-in-progress: true` on `wora-state-store`, or a group of the block's own: both blocks would run, each would execute the queue from its own copy of the store, and the later upload would erase the earlier one's writes.
- Making the claim load-bearing in a decision before it survives a run: today nothing reads it.

## Not fixed

No change was made for this. The options, for the diagnosis rather than for tonight:

- Upload the store after the claim. This makes the boundary owned across runs, but gives the pacer a write path into the store, which the pacer's own comment rules out and which the store's group would have to serialise.
- Have the block record its start before it begins work rather than when it finishes, so the next pacer sees the boundary as taken.
- Stop dispatching a pacer from every block run, so a boundary has one pacer rather than one per block run that precedes it.
