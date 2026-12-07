# WORA deployment environment

What a fresh host must set. The first section is the one that fails quietly if
it is missed, so it comes first.

## Repo checkouts (required for missions that change code)

| Variable | Required | What it does |
| --- | --- | --- |
| `WORA_GIT_TOKEN` | yes, for code missions | The host-side git token. Read only by the api-server process, passed to git through `GIT_CONFIG_COUNT`/`KEY_0`/`VALUE_0` so it never appears in argv and never enters a checkout. |
| `WORA_GIT_REMOTE_BASE` | no | Defaults to `https://github.com`. Used to build the clone and push URLs, and to scope the auth header. |

**If `WORA_GIT_TOKEN` is missing**, `code.repair` and `code.author_patch` with a
`repo` fail with `Host mirror sync needs WORA_GIT_TOKEN; the sandbox must never
fetch for itself`, and `pushPatch` fails with `Host push needs WORA_GIT_TOKEN`.
They do not fall back to a stale mirror and they do not fetch from the sandbox:
the worker has no network credential by design, so a mission cannot reach the
remote even if it is compromised. A missing token is a broken deployment, not a
degraded one.

The mirror lives at `<WORA_WORKSPACE>/<workspaceId>/repos/.cache/<owner>/<repo>.git`
and is refreshed by the host step before every checkout acquisition and again
before a patch is read for push. Checkouts live beside it under
`<WORA_WORKSPACE>/<workspaceId>/repos/`, capped at 4 per workspace.

## Other variables this deployment relies on

| Variable | Notes |
| --- | --- |
| `WORA_WORKSPACE` | Root for every file WORA writes. Defaults to `./data/workspace`. |
| `WORA_OS_DB` | SQLite path. `:memory:` only for tests. |
| `WORA_RUNTIME_ROOT` | Root for cloud session directories. Defaults to `./data/runtime`. |
| `WORA_CLOUD_PROVIDER` | `auto`, `docker` or `process`. |
| `WORA_CLOUD_ALLOW_PROCESS_PROVIDER` | Required to allow the non-isolated `process` provider in production. Leave unset in production. |

## Verify on a fresh host

1. `npm run typecheck` in `api-server` exits 0.
2. `node --import tsx --test src/os/repo-sync.test.ts` passes; it asserts the
   sandbox shell cannot read `WORA_GIT_TOKEN`.
3. A mission whose task calls `code.repair` with a `repo` completes and leaves
   its checkout `idle` (`node --import tsx --test src/os/repo-checkout-mission.test.ts`).
