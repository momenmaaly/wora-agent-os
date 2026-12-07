# Wora personal version — local runbook (Linux, Docker)

Written from the repository at commit `0310215` (main, 7 December 2026). The stack, scripts and expected outputs below come from `docs/WORA_PERSONAL_ALPHA_OPERATIONS.md`, `docker-compose.prod.yml`, `scripts/alpha-*.sh`, `api-server/src/wora-server.ts`, `api-server/src/lib/config.ts` and `.env.example`. Nothing here is from memory of the project.

The real path is Linux with Docker Engine and Compose v2, running the production Compose file. That is the only configuration the code treats as a supported deployment: production mode refuses to boot without `WORA_CLOUD_PROVIDER=docker` and the isolated runtime.

## 1. What you are running

One host, loopback only, no public ingress. `docker-compose.prod.yml` defines these services:

| Service | Role |
| --- | --- |
| `api` | API on `127.0.0.1:4000`, one replica (the OS store is file-backed SQLite) |
| `os-worker` | Durable mission worker, `dist/os-worker.mjs`, no API listener |
| `runtime-docker` | Privileged Docker-in-Docker execution boundary; the API gets mutual-TLS client certs, never the host socket |
| `runtime-bootstrap` | Builds or loads the pinned cloud and browser images inside that runtime |
| `client` | React bundle, served by nginx |
| `nginx` | Loopback HTTPS ingress: `127.0.0.1:8080` and `127.0.0.1:8443` |
| `mongo`, `redis` | Support services; the OS core itself lives in the `os-data` volume |
| `seed`, `keyring-init`, `runtime-certs-init` | One-shot initialisation jobs |
| `redis-insight` | Optional, `127.0.0.1:8001` |

## 2. Prerequisites

- **Ubuntu 22.04 or 24.04, x86_64 or arm64, 4 GB RAM free.** The runtime builds and runs container images inside a privileged container, so give the VM 4 GB; less will OOM during the image build.
- **Docker Engine and the Compose v2 plugin.** Compose v1 (`docker-compose`) is not used: the scripts call `docker compose`.
- **The daemon must allow a privileged container.** `runtime-docker` is `privileged: true` by design. A rootful Docker install does; a rootless one does not.
- **`openssl`, `curl`, `python3`, `git`.** `alpha-setup.sh` uses `openssl` for the self-signed certificate and the secrets; the scripts use `curl` for health checks.
- **No Node.js, npm, Mongo or Redis on the host.** Everything runs in containers. Node only matters if you want to run the test suite.

On a bare Ubuntu box:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git openssl python3
# Docker Engine + Compose v2 plugin (official convenience script)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"     # then log out and back in
docker compose version               # expect v2.x
```

If you would rather not pipe a script into a shell, use Docker's apt repository instead; the requirement is the same: `docker compose version` prints v2.

## 3. First start

```bash
git clone https://github.com/momenmaaly/wora-agent-os
cd wora-agent-os
scripts/alpha-setup.sh     # once: writes .env (mode 0600), a self-signed cert, random secrets
scripts/alpha-start.sh     # build, start, wait for health and readiness, init the owner
```

`alpha-setup.sh` generates the Mongo password, Redis password, `AUTH_SECRET`, `ADMIN_API_KEY`, a certificate for `localhost`/`127.0.0.1`, and an owner workspace named `wora-<WORA_OWNER_USER>` (default `wora-owner`). It prints only the file path and the owner workspace; the secrets stay in `.env`. Re-running it without `--force` refuses, which is the safe default.

`alpha-start.sh` is the part that takes minutes on a cold host: `docker compose build`, then `runtime-docker` up, then the runtime images loaded into it, then the full stack, then it polls `http://127.0.0.1:4000/health` for up to four minutes and `/ready` for up to three. If health never arrives it prints the last 120 API log lines and exits 1; if readiness fails it prints the readiness JSON and the API, worker and bootstrap logs.

The `.env` it writes is production mode:

```
NODE_ENV=production
WORA_CLOUD_PROVIDER=docker
WORA_BROWSER_PROVIDER=docker
WORA_CLOUD_IMAGE=node:22-alpine
WORA_BROWSER_IMAGE=wora-browser-runtime:1.0.1
WORA_HTTP_PORT=8080
WORA_HTTPS_PORT=8443
WORA_LOCAL_API_PORT=4000
ALLOWED_ORIGINS=https://localhost:8443
MONGO_URI=mongodb://wora:<random>@mongo:27017/wora?authSource=admin
REDIS_PASSWORD=<random>
AUTH_SECRET=<random>
ADMIN_API_KEY=<random>
WORA_OWNER_USER=owner
WORA_OS_WORKSPACE_ID=wora-owner
WORA_RUNTIME_ROOT=/app/data/runtime
WORA_SECRET_KEY_FILE=/app/data/.wora-secret-key
WORA_PLANNER_PROVIDER=
GEMINI_API_KEY=
```

In production these are mandatory and the API fails fast, listing key names only: `AUTH_SECRET`, `MONGO_URI`, `REDIS_URL`, `ALLOWED_ORIGINS`, and `WORA_CLOUD_PROVIDER=docker` (`api-server/src/lib/config.ts`). That is why the setup script exists rather than a hand-written `.env`.

## 4. Reaching the UI from your laptop

The UI binds to loopback inside the VM, so a browser on your machine cannot reach it directly. Tunnel it:

```bash
ssh -N -L 8443:127.0.0.1:8443 you@your-vm
```

Then open `https://localhost:8443/` and accept the self-signed certificate warning. Add `-L 4000:127.0.0.1:4000` if you want the API directly for `curl`. Keep the tunnel up for as long as you are using the UI.

## 5. Confirming it is healthy

```bash
scripts/alpha-status.sh     # compose ps + /health + /ready in one view
curl -s http://127.0.0.1:4000/health   # liveness
curl -s http://127.0.0.1:4000/ready    # readiness
```

`/health` is liveness: 200 with `{"status":"ok","redis":"connected","mongodb":"connected",...}` when Redis answers and Mongo is connected. `"status":"degraded"` with 503 means one of them is down. `/ready` is stricter: Redis, Mongo, `AUTH_SECRET`, seeded agents, and in production an operational isolated runtime plus a browser.

Owner session, which the UI and the API both need:

```bash
TOKEN="$(scripts/alpha-owner-token.sh 480)"      # minutes, 1-480
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/roles
```

That token is an HMAC workspace session for the local owner, not the admin key. The admin key in `.env` is a bootstrap credential only.

## 6. Pointing it at Gemini

The setup script deliberately writes `WORA_PLANNER_PROVIDER=` empty, so the first Alpha runs deterministic planning with no paid calls. To enable model-backed planning, edit `.env`:

```
GEMINI_API_KEY=<your key>
WORA_PLANNER_PROVIDER=google
WORA_PLANNER_MODEL=gemini-2.5-flash
```

`gemini-2.5-flash` is the default for the google provider, so the model line is optional; `WORA_PLANNER_MODEL=gemini-2.5-pro` is the reasoning option in the static catalog (`api-server/src/os/model-registry.ts`). The value `gemini` is accepted and mapped to `google`. Then restart the API so it picks the new environment:

```bash
scripts/alpha-start.sh      # or: docker compose --env-file .env -f docker-compose.prod.yml up -d api
```

Two rules the code enforces and you should not fight: a provider key alone does not enable planning (only `WORA_PLANNER_PROVIDER` does, by design, so a key added for another feature cannot start paid calls), and the key is read in-process only, never stored in Redis.

## 7. The smallest end-to-end proof that a real mission ran

```bash
scripts/alpha-smoke.sh
```

It creates a mission with a real `cloud.exec` task, runs it in the dedicated Docker runtime, writes `alpha-smoke.txt`, captures the artifact, reads the bytes back and records an independent verification. Expected output is JSON like:

```json
{
  "ok": true,
  "workspaceId": "wora-owner",
  "missionId": "msn_...",
  "status": "completed",
  "taskId": "tsk_...",
  "environment": "cloud",
  "stdout": "alpha-smoke-ok",
  "artifactId": "rta_...",
  "artifactName": "alpha-smoke.txt",
  "artifactBytes": 14,
  "verificationId": "ver_..."
}
```

`artifactBytes: 14` is `alpha-smoke-ok` plus a newline, read back from the captured artifact, so a byte count that differs means the artifact was not what the command wrote. Re-verifying the same mission after a restart, without re-running the work:

```bash
scripts/alpha-smoke.sh <mission-id>
```

The other acceptance checks, in increasing order of what they touch:

```bash
scripts/alpha-restart-test.sh    # smoke, restart api + os-worker, re-verify the same mission and artifact
scripts/alpha-local-check.sh     # pairs a real local worker, proves local execution fails closed, cloud still works
scripts/alpha-worker-check.sh    # durable worker executes an API-queued mission
```

## 8. Day to day

```bash
scripts/alpha-status.sh            # ps + health + readiness
scripts/alpha-logs.sh api 200      # follow API logs; also client, os-worker, runtime-bootstrap
scripts/alpha-stop.sh              # stop containers, keep volumes
scripts/alpha-stop.sh --down       # remove containers, keep volumes
scripts/alpha-start.sh             # resume and verify
scripts/alpha-backup.sh /secure/path/wora-backup
scripts/alpha-restore.sh /secure/path/wora-backup --force
```

Backups are plaintext tarballs of private mission data plus `.env`; encrypt them yourself and keep them off the host.

## 9. GitHub Codespaces (browser-only trial)

The same scripts work in a Codespace, which gives you Docker inside the VM and removes the SSH tunnel: forward the port instead.

1. Open the repo in GitHub, **Code → Codespaces → Create codespace on main**, pick at least a 4-core / 8 GB machine.
2. In the Codespace terminal: `scripts/alpha-setup.sh && scripts/alpha-start.sh`.
3. In the **Ports** panel, find `8443`, set its visibility to **Private**, and open the forwarded `https://...app.github.dev` URL. Accept the certificate warning.

The certificate was generated for `localhost`/`127.0.0.1`, so the forwarded hostname will always warn; that is expected, not a failure. Untested here: this environment has no Docker and no Codespaces, so treat the Codespaces path as plausible rather than verified.

## 10. Windows

Not a supported path, and not the deliverable. The only thing that runs on Windows is development mode on the `process` provider, which executes mission commands in a plain child process with no filesystem or network jail, and production refuses that provider outright. If you must work from a Windows machine, use WSL2 and follow the Linux steps inside it.

## 11. What I could not verify here

- **Any of the Docker steps.** This environment has no Docker Engine, so nothing in sections 3 to 8 was executed. The steps and expected outputs come from the repo's own ops doc and scripts, not from a run.
- **A healthy `/health` or `/ready`.** Same reason. What I did verify on the API is the failure path in development: with no Redis listening the process logs `connect ECONNREFUSED 127.0.0.1:6379` and exits with `Failed to boot Wora server`.
- **A real Gemini call.** The variable names, the opt-in rule and the default model come from `planner.ts` and `model-registry.ts`; no call was made with a real key.
- **Codespaces**, as noted in section 9.
- The one end-to-end mission I did run here used the development process provider and is not evidence for the Docker path: a mission completed, `alpha-smoke.txt` was captured at 14 bytes, and an independent verification passed.
