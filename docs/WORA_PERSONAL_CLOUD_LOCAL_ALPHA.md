# WORA Personal — cloud-first Alpha with local fallback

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
  `WORA_LOCAL_ROOT`, and returns stdout, stderr, exit status and artifacts.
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
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "x-workspace: $WORA_WORKSPACE_ID" \
  -H 'content-type: application/json' \
  -d '{"name":"My laptop","platform":"linux","capabilities":["shell","fs.read","fs.write","fs.list"]}'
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

## Exercise the routing

List live environments:

```bash
curl -sS http://127.0.0.1:4000/api/os/environments \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "x-workspace: $WORA_WORKSPACE_ID"
```

Cloud-first command:

```bash
curl -sS -X POST http://127.0.0.1:4000/api/os/environments/exec \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "x-workspace: $WORA_WORKSPACE_ID" \
  -H 'content-type: application/json' \
  -d '{"tool":"cloud.exec","input":{"command":"printf cloud-ok"}}'
```

Explicit local command that creates a returned artifact:

```bash
curl -sS -X POST http://127.0.0.1:4000/api/os/environments/exec \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "x-workspace: $WORA_WORKSPACE_ID" \
  -H 'content-type: application/json' \
  -d '{"tool":"cloud.exec","input":{"target":"local","command":"printf local > proof.txt","artifactPaths":["proof.txt"]}}'
```

Required capabilities use the cloud capability vocabulary (`shell`, `fs.read`,
`fs.write`, `fs.list`, `browser`) plus explicit local-only aliases (`local-shell`,
`local-files`, `desktop`). A task with `desktop` or `local-files` routes to the
authenticated local worker even when cloud is operational; an unknown capability
is rejected instead of being silently downgraded to shell.

The response includes `environment: "local"`, `deviceId`, `jobId`, real
`stdout`/`exitCode`, and the job records artifact IDs. `GET /api/os/devices/:id/jobs`
shows durable job state; `GET /api/os/artifacts/:id` returns the stored content.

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

## Known Alpha boundaries

- The local worker supports `shell` and filesystem capabilities. It does not
  yet execute browser or desktop actions on the local machine.
- Cloud execution depends on the isolated Docker runtime in production.
- The worker is a long-polling client, not a peer-to-peer tunnel.
- Auth is workspace/admin key based in this Alpha; account signup and multi-user
  billing are separate product work.
- Long-horizon autonomous R&D is driven by existing missions/workers; this
  change provides the durable environment substrate, not a new research loop.
