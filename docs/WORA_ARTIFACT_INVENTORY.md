# Artifact inventory: the plaintext database copies

An independent audit found plaintext `wora-os.db` copies inside Actions artifacts on a
public repository. A signed-in GitHub account could download them. All of them were
deleted on 2026-12-08 after the research record was extracted to
`docs/evidence/window-artifacts.json`, so the record survives the bytes.

The artifacts are recorded here with the values the API reported before deletion.

## Deleted (pre-migration, plaintext database inside)

| id | name | bytes | run | created (UTC) | expires (UTC) | contents |
| --- | --- | --- | --- | --- | --- | --- |
| 16079399454 | `mission-window-47868299606-real` | 67382 | 47868299606 | 2026-12-07T16:35:37Z | 2026-12-21T16:35:36Z | wora-os.db + summary.json |
| 16079764906 | `mission-window-47868717912-self-test` | 70441 | 47868717912 | 2026-12-07T16:37:49Z | 2026-12-21T16:37:48Z | wora-os.db + summary.json |
| 16080361687 | `mission-window-47866178250-real` | 69698 | 47866178250 | 2026-12-07T16:25:38Z | 2026-12-21T16:25:36Z | wora-os.db + summary.json |
| 16080742149 | `mission-window-47866018446-self-test` | 62164 | 47866018446 | 2026-12-07T16:24:36Z | 2026-12-21T16:24:36Z | wora-os.db + summary.json |
| 16081698187 | `mission-window-47868416025-real` | 67417 | 47868416025 | 2026-12-07T16:36:15Z | 2026-12-21T16:36:14Z | wora-os.db + summary.json |
| 16082051553 | `mission-window-47869154383-real` | 67455 | 47869154383 | 2026-12-07T16:40:14Z | 2026-12-21T16:40:13Z | wora-os.db + summary.json |
| 16082169938 | `mission-window-47871339370-real` | 75310 | 47871339370 | 2026-12-07T16:50:48Z | 2026-12-21T16:50:47Z | wora-os.db + summary.json |
| 16082411236 | `mission-window-47868116376-real` | 67375 | 47868116376 | 2026-12-07T16:34:53Z | 2026-12-21T16:34:53Z | wora-os.db + summary.json |
| 16082980059 | `mission-window-47869050071-self-test` | 73360 | 47869050071 | 2026-12-07T16:39:09Z | 2026-12-21T16:39:09Z | wora-os.db + summary.json |
| 16083157359 | `mission-window-47871193143-real` | 69810 | 47871193143 | 2026-12-07T16:49:50Z | 2026-12-21T16:49:49Z | wora-os.db + summary.json |
| 16090412055 | `wora-block-47888478931-real` | 109164 | 47888478931 | 2026-12-07T18:16:16Z | 2026-12-21T18:16:14Z | wora-os.db + block-summary.json + block-state.json |
| 16091391279 | `wora-block-47888868212-real` | 142288 | 47888868212 | 2026-12-07T18:18:09Z | 2026-12-21T18:18:08Z | wora-os.db + block-summary.json + block-state.json |
| 16091756018 | `mission-window-47889866595-real` | 227386 | 47889866595 | 2026-12-07T18:24:04Z | 2026-12-21T18:24:02Z | wora-os.db + summary.json |

Total: 13 artifacts.

## Kept

| id | name | bytes | run | created (UTC) | expires (UTC) | contents |
| --- | --- | --- | --- | --- | --- | --- |
| 16120917503 | `wora-block-47956643683-self-test` | 487 | 47956643683 | 2026-12-08T00:46:06Z | 2026-12-22T00:46:05Z | block-summary.json only |
| 16122130478 | `wora-block-47956950508-self-test` | 487 | 47956950508 | 2026-12-08T00:48:11Z | 2026-12-22T00:48:10Z | block-summary.json only |

Since the checkpoint publication gate, the block's evidence artifact carries
`block-summary.json` alone: counts and a stop reason, never the database or the
block state. Those two are the only artifacts that remain.

## What was extracted before deletion

`docs/evidence/window-artifacts.json` holds, merged by id across all thirteen
databases: 18 missions with their objectives, statuses and outcome summaries; 38
tasks with tool, status and failure detail; 42 runs with summaries and issues; 32
handoffs including the five real `code.repair` inputs, which are the patches the
Phase 3 root cause was established from; 22 artifacts; and per-artifact row counts
for eleven tables. Operational tables that are not research results were not carried
over: `os_audit`, `os_memory`, `os_ai_usage`, and anything under the secrets tables.
