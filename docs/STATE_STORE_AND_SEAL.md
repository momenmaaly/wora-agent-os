# The state store and its seal

The block's durable state is a SQLite database (`wora-os.db`) and a small JSON
sidecar (`block-state.json`). A GitHub-hosted runner keeps nothing after the job,
so both are checkpointed to a release in this repository and restored at the start
of the next run.

- Release: tag `wora-state` in `momenmaaly/wora-agent-os`. Assets `wora-os.db.sealed`
  and `block-state.json.sealed`, one mutable slot each, overwritten at every
  checkpoint.
- Writer: `api-server/src/scripts/checkpoint-store.mjs`, called by the restore,
  checkpoint and read-back steps of `.github/workflows/queue-block.yml` and
  `.github/workflows/wora-block.yml`.
- Seal: `api-server/src/security/store-seal.mjs`.

The release is on a public repository, so the assets are downloadable by anyone
who has the URL. What protects them is the seal, not the URL.

## The seal

AES-256-GCM, an authenticated cipher. The key is 32 bytes, accepted as 64 hex
characters or base64, and rejected unless it decodes to exactly 32 bytes. It comes
from the repository secret `WORA_SECRET_KEYS`, a JSON keyring
`{"active":"v1","keys":{"v1":"..."}}`, where the active id selects the key; a single
`WORA_SECRET_KEY` labelled `env-v1` is the alternative. There is no generated
fallback in this path: with no key configured the seal refuses and nothing is
published, rather than falling back to plaintext.

Frame: `"WORA1" | 1-byte key-id length | key id | 12-byte IV | 16-byte tag |
ciphertext`. Every seal call draws a fresh random IV, so two seals of identical
bytes differ. Every asset in a run uses the same active key, and each frame carries
its key id, so an asset sealed under an older key still opens while that key stays
in the keyring.

What a bad input does, checked against the module rather than assumed:

| Input | Result |
| --- | --- |
| one flipped ciphertext bit | throws `Unsupported state or unable to authenticate data` |
| truncated frame | same error |
| wrong key | same error |
| frame whose key id is not in the keyring | `The sealing key <id> is not in this deployment's keyring` |

In the restore path a throw is an uncaught exception, node exits 1, and the
workflow's default branch fails the run. A bad seal cannot produce a corrupt
database quietly.

## Three states, never one

`checkpoint-store.mjs` exits 0 when it is done, 2 when there is genuinely nothing to
restore, 3 when the credential is missing or was rejected (401/403 at any call), and
4 for anything else that failed. The workflow branches on those: only exit 2
continues as a fresh start; 3 and 4 fail the run with that reason in the job
summary.

This exists because of a real failure. On 9 December 2026 the first run of the queue
workflow had no `GITHUB_TOKEN` in its restore step, the script reported a missing
credential with the same exit code it used for an empty store, and the run went on
to queue its item into a throwaway database and report that it had started from a
fresh state. A run that loses state has to look like a run that lost state, not like
a first run.

## What the seal does not do

Stated plainly, because the store sits on a public repository and the guarantee
should not be read as wider than it is.

1. **It does not bind the bytes to the file they belong to.** There is no AAD
   carrying the asset name, so someone with write access to the release could swap
   one sealed asset for another and the seal would still open. Only a repository
   writer can do that; a public downloader cannot.
2. **There is no rollback protection.** A repository writer who kept an older
   sealed checkpoint could put it back, and it would verify.
3. **The key lives beside the ciphertext.** `WORA_SECRET_KEYS` is a secret on the
   same repository that holds the assets, so anyone who can read this repository's
   secrets, which means repository admins and Actions, can decrypt. The seal
   protects against a public download; it does not protect against a compromised
   repository.

## Single point of loss

The store's only copy and the key that opens it both live in this repository, so a
lost `WORA_SECRET_KEYS` makes every existing asset unreadable and the contents
unrecoverable. A recovery copy of the keyring is therefore kept in the owner's vault,
as its own entry, never in this repository and never in a log, artifact or commit.
If that copy is used, it goes back in as `WORA_SECRET_KEYS`; it is the same keyring,
not a new one.

## Rotation

Add the new key id to `keys`, switch `active` to it, run a checkpoint, read it back
with the verify step, and only then remove the old key. Removing the old key before a
green checkpoint under the new one exists makes the current asset unreadable.

## What a checkpoint has to prove

A step whose job is to move state must assert the state moved, from the destination.
Two failures on 9 December 2026 came from steps that reported success without looking:

1. The restore step could not tell an absent store from a missing credential, so a run
   with no token started from an empty database and called it a fresh start.
2. The checkpoint step uploaded `wora-os.db` without folding its write-ahead log. The
   database runs in WAL mode, so the run's committed rows were still in
   `wora-os.db-wal` and the uploaded file held none of them. The read-back step
   downloaded it, opened it and passed SQLite's integrity check, because an empty
   database passes an integrity check too.

So the workflow now does three things it did not do before:

- The restore names what it restored, and branches on the script's exit code: only a
  genuine absence continues as a fresh start, and a missing or rejected credential
  fails the run.
- The checkpoint folds the write-ahead log into the database file before sealing it
  (`PRAGMA wal_checkpoint(TRUNCATE)`) and refuses to upload if the log still holds
  bytes.
- `assert-checkpoint.mjs` compares the store that was read back from the release with
  the database the run wrote and the state it reported: every backlog item id and
  mission id the run listed must be present, and the row counts must match table for
  table. It prints a verdict, and the workflow fails if the verdict is not there.

A step that cannot verify now says so and fails, rather than passing because it did
not look.

## Carry-over was not proven before 9 December 2026

Nothing written before that date, in this repository's documents, its reports or in
messages about them, should be read as evidence that state carried from one block to
the next. What had been observed was that a restored store opened and passed
integrity; nobody compared its rows with what the previous run wrote, and with the
checkpoint uploading an unfolded write-ahead log it could not have been assumed. The
12-block soak premise rests on carry-over, so it does not stand on that evidence.

## Green that proved nothing

Two runs on 9 December 2026 completed with every step green and proved nothing about
carry-over:

| Run | Workflow | Mode | Result | Why it proves nothing |
| --- | --- | --- | --- | --- |
| 48332860455 | Mission queue | seed | success | It queued an item and checkpointed a database whose rows were still in the write-ahead log, so the stored checkpoint did not contain the item. |
| 48333043699 | Mission queue | drain | success | It restored that checkpoint, found an empty queue, did nothing, and reported success. |

They are recorded here because a green run that proves nothing is the thing most
likely to be quoted later as success.
