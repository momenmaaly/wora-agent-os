# WORA Personal — cloud-first Alpha with local fallback

> **Operational entry point:** use `scripts/alpha-start.sh`, `alpha-stop.sh`,
> `alpha-status.sh` and `alpha-smoke.sh`. See
> [WORA_PERSONAL_ALPHA_OPERATIONS.md](WORA_PERSONAL_ALPHA_OPERATIONS.md) for the
> verified runbook, backup/restore, restart recovery and known limits. The
> `ADMIN_API_KEY` examples below are the local bootstrap credential; day-to-day
> owner access uses `scripts/alpha-owner-token.sh`.

This is the working command path for the first WORA Personal Alpha. It is not a
claim that the full autonomous R&D product is finished. It is the durable
execution substrate the rest of the product can now use.

## What runs

- `cloud.exec`, `cloud.write_file`, `cloud.read_file` and `cloud.list_files`
  use the isolated cloud computer by default.
- If cloud is not operational and a local worker is online, `auto` falls back
  to that worker. An explicit `target: "local"` never silently uses cloud.
- A local worker is a real process on the owner's machine. It polls over an
  authenticated device channel, executes shell/file jobs inside
  `WORA_LOCAL_ROOT`, can drive a real local Chromium and, where the host has a
  display plus `xdotool`/`wmctrl`, can drive the owner's desktop. It returns
  stdout, stderr, exit status and artifacts.
- Jobs are persisted in SQLite, leased, redacted before storage, audited and
  tied to the mission/task that requested them. A missing worker produces a
  failure, never a fabricated success.
- Pairing capabilities are granted by the owner. The worker reports what it
  supports; the effective set is the intersection. Revocation invalidates the
  device token immediately.
- Cloud/local shell and filesystem commands are non-financial by default and
  run without a generic approval. Shell commands and browser interactions that
  look like payments/purchases are classified high risk and require an
  independent human approval. The direct-host `host.exec` test runner now
  follows the same financial-only policy: its high-risk metadata remains for
  auditing and admin capability controls, but a non-financial test command no
  longer creates a generic approval. Authentication, permissions, workspace
  confinement and execution isolation are unchanged.

## Run the API

```bash
cd api-server
npm install
npm run typecheck
npm test
npm run dev
```

For a local development cloud provider only:

```bash
NODE_ENV=development WORA_CLOUD_PROVIDER=process WORA_CLOUD_ALLOW_PROCESS_PROVIDER=1 npm run dev
```

Production uses the isolated Docker runtime. The process provider is not an
isolation boundary.

## Install the local worker binary

On the machine that will be the local worker:

```bash
api-server/scripts/install-local-worker.sh
```

It builds `dist/local-worker.mjs` if needed and installs it under
`~/.wora` with a 0600 environment template. Pairing is still explicit (below).

## Pair a local worker

1. Create a workspace and get the admin key into the API environment.
2. In the UI (Security/System Console) or API, request a pairing:

```bash
curl -sS -X POST http://127.0.0.1:4000/api/os/devices/pair \
  -H "Authorization: Bearer $OWNER_TOKEN" \
  -H "x-workspace: $WORA_WORKSPACE_ID" \
  -H 'content-type: application/json' \
  -d '{"name":"My laptop","platform":"linux","capabilities":["shell","fs.read","fs.write","fs.list","browser"]}'
```

3. Redeem the one-time code from the machine being paired:

```bash
curl -sS -X POST http://127.0.0.1:4000/api/os/devices/DEVICE_ID/redeem \
  -H 'content-type: application/json' \
  -d '{"code":"PAIRING_CODE","fingerprint":"machine-fingerprint"}'
```

Keep the returned `deviceToken`. It is shown once and stored hashed.

4. Start the worker:

```bash
cd api-server
WORA_API_URL=http://127.0.0.1:4000 \
WORA_DEVICE_ID=DEVICE_ID \
WORA_DEVICE_TOKEN=DEVICE_TOKEN \
WORA_LOCAL_ROOT=$HOME/wora-local \
npm run worker:local
# Or run the compiled bundle:
npm run build && npm run worker:local:dist
```

The worker sends an authenticated heartbeat, reports its capabilities and
polls for jobs. Restart it after a revocation only by pairing again.

Local browser jobs need a Chromium/Chrome executable. Set
`WORA_BROWSER_EXECUTABLE_PATH` if it is not in a standard location. The
installer copies `playwright-core` into `~/.wora/node_modules`; a worker run
from this repository uses the API package's dependency. Local desktop jobs
need `DISPLAY` (or `WAYLAND_DISPLAY`) and `xdotool` or `wmctrl`.

`browser.open`, `browser.inspect`, `browser.click`, `browser.type`,
`browser.select`, `browser.scroll`, `browser.wait`, `browser.screenshot` and
`browser.close` accept `target: "local"` (or `requiredCapabilities:
["browser"]`). They default to the cloud browser and fall back to an
authenticated local browser worker only when cloud browser capacity is not
available. Local browser close is executed on the worker, not faked in the API.

## Exercise the routing

List live environments:

```bash
curl -sS http://127.0.0.1:4000/api/os/environments \
  -H "Authorization: Bearer $OWNER_TOKEN" \
  -H "x-workspace: $WORA_WORKSPACE_ID"
```

Cloud-first command:

```bash
curl -sS -X POST http://127.0.0.1:4000/api/os/environments/exec \
  -H "Authorization: Bearer $OWNER_TOKEN" \
  -H "x-workspace: $WORA_WORKSPACE_ID" \
  -H 'content-type: application/json' \
  -d '{"tool":"cloud.exec","input":{"command":"printf cloud-ok"}}'
```

Explicit local command that creates a returned artifact:

```bash
curl -sS -X POST http://127.0.0.1:4000/api/os/environments/exec \
  -H "Authorization: Bearer $OWNER_TOKEN" \
  -H "x-workspace: $WORA_WORKSPACE_ID" \
  -H 'content-type: application/json' \
  -d '{"tool":"cloud.exec","input":{"target":"local","command":"printf local > proof.txt","artifactPaths":["proof.txt"]}}'
```

Required capabilities use the capability vocabulary (`shell`, `fs.read`,
`fs.write`, `fs.list`, `browser`, `desktop`) plus explicit local-only aliases
(`local-shell`, `local-files`). A task with `local-files`, or a desktop tool,
routes to the authenticated local worker even when cloud is operational; an
unknown capability is rejected instead of being silently downgraded to shell.

Desktop tools are `desktop.list_windows`, `desktop.focus`, `desktop.type`,
`desktop.key` and `desktop.click`. They fail closed when no display or desktop
backend is available; the API never fabricates a desktop result.

The response includes `environment: "local"`, `deviceId`, `jobId`, real
`stdout`/`exitCode`, and the job records artifact IDs. `GET /api/os/devices/:id/jobs`
shows durable job state; `GET /api/os/artifacts/:id` returns the stored content.

## Candidate self-improvement loop

A verified lesson is still a candidate. `POST /api/os/lessons/:id/evolve`
rechecks its independent verification evidence, runs the real benchmark suite
and promotes the lesson only when every benchmark check passes. The promotion
writes semantic memory with provenance. `POST /api/os/lessons/:id/rollback`
revokes that memory and the lesson with a required reason. A failed benchmark
gate rejects the candidate instead of promoting it. Both endpoints are
admin-only; no auto-merge, release push or deployment happens.

Code changes remain a separate candidate path: `POST /api/os/code-repair`
reproduces a defect, applies a bounded unified diff in a temporary copy, runs
targeted and regression tests and independently checks the diff. The real
repository is never edited; applying the verified patch to a feature branch is
an explicit owner action.

## Verification

The integration suite is `api-server/src/os/cloud-local-routing.test.ts`. It
pairs a device over HTTP, exercises token rejection, checks the live capability
registry, runs a real shell command in the local executor, verifies a cloud
autonomous command, verifies local artifact return, forces cloud failure to
prove local fallback, revokes the device, and proves cloud remains usable while
local-only execution fails honestly.

Run it with:

```bash
cd api-server
npx tsx --test src/os/cloud-local-routing.test.ts
```

## Real runtime verification

The Docker integration suite creates real containers and a real browser
container; it is skipped unless `WORA_DOCKER_INTEGRATION=1`:

```bash
cd api-server
docker build -f docker/browser-runtime.Dockerfile -t wora-browser-runtime:1.0.0 .
WORA_DOCKER_INTEGRATION=1 WORA_TEST_BROWSER_IMAGE=wora-browser-runtime:1.0.0 \
  npx tsx --test src/runtime/runtime-docker.test.ts
```

It proves: the cloud computer runs a real command, network egress is blocked,
the root filesystem is read-only, timeouts terminate the command, browser pages
are reached only through the internal proxy, a real screenshot is captured and
both containers are removed.

The local-worker process suite is
`api-server/src/os/local-worker-process.test.ts`. It starts the actual worker
binary, returns a real routed artifact, opens and inspects a page in the local
Chromium, captures a screenshot and verifies the browser close action.

## Known Alpha boundaries

- Desktop automation is implemented behind a granted capability, but the CI
  container has no display, so only its fail-closed path is exercised here. A
  live owner desktop with `xdotool`/`wmctrl` is still required for real keyboard
  and pointer actions.
- Cloud browser execution in this PR is verified with the real Docker browser
  image. Cloud computer execution is verified with the real Docker provider;
  the process provider remains a non-isolated development fallback.
- Training/fine-tuning and model registry promotion are not implemented. The
  candidate loop covers verified lessons/methods; code candidates remain
  temp-copy verified patches and are not auto-applied or auto-merged.
- The worker is a long-polling client, not a peer-to-peer tunnel.
- Auth is workspace/admin key based in this Alpha; account signup and multi-user
  billing are separate product work.
- Long-horizon autonomous R&D is driven by existing missions, workers and
  research programs; no paid search provider or training compute is provisioned.
