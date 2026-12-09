# The mission evidence record

One mission, end to end, with a record a stranger can audit: what was attempted,
what ran, what came out, and where the artifact is, joined by id.

The record is built from the store (`api-server/src/os/mission-audit-record.ts`,
`buildEvidenceRecord`), written once per mission the run executed, uploaded with the
run's artifact, and then read back from the checkpoint the run stored and compared
against it (`api-server/src/scripts/assert-evidence.mjs`). A record that only exists
in the process that made it is not evidence, which is the same rule the checkpoint
follows.

## What it holds

| Field | What it answers |
| --- | --- |
| `missionId`, `backlogId`, `masterId` | The join: mission, the queue item that produced it, the master it belongs to. |
| `objective` | What was attempted. |
| `missionStatus`, `outcomeStatus` | Where the mission ended, and what the outcome verifier concluded. |
| `outcomeGap` | What part was not verified. |
| `tasks[]`, `runs[]` | What ran: each task with its status and tool, each run by id. |
| `artifact` | What came out: id, name, kind, byte size, and the sha256 of its content. |
| `verifications[]` | The independent verification records by id and result. |
| `generatedAt`, `version` | When the record was written, and the shape it has. |

## The `partially_verified` rule

`partially_verified` is not allowed to carry the meaning on its own. If the outcome
is partial, the record has to name what was not verified, taken from the outcome
verifier's own reasons and from the checks it marked `not_run`. A partial outcome with
an empty `outcomeGap` is an incomplete record, and an incomplete record fails the run
rather than being reported as a completed mission.

## How it is checked

`assert-evidence.mjs` opens the database that was read back from the release, not the
one the run wrote, and for every record:

- the mission exists, with the recorded status and outcome;
- the queue item exists, is the one named, and points at that mission;
- the artifact exists, belongs to that mission, has the recorded name, and its bytes
  hash to the recorded sha256;
- a `partially_verified` outcome names its gap.

The workflow runs this after the checkpoint assertion and fails when it fails, and a
drain run that produces no records at all fails too. A run that cannot produce an
evidence record does not get to report a mission completed.

## What it does not claim

It proves the artifact exists, is bound to the mission by id, and that its bytes are
the bytes recorded. It does not judge whether the report inside is right. That is what
the verification records and the outcome checks are for, and they are listed in the
record so a reader can go and look.
