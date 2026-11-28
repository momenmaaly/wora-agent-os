# WORA Personal Alpha — operations runbook

This is the working, one-host Alpha. It is operational software, not a
production HA claim. The verified scope is a private owner-operated stack on a
single Linux host, with isolated cloud execution, an owner session, durable
missions, backup/restore, restart recovery and a local-compute fallback.

## Prerequisites

- Linux with Docker Engine and Docker Compose v2.
- `openssl`, `curl`, `python3`, `openssl` and at least 4 GB of free RAM.
- The UI and API bind to loopback only. There is no public ingress.
- The Docker daemon must be able to start the privileged `runtime-docker`
  service. On hosts that block user namespaces, the Alpha uses the explicit
  container-only Chromium boundary described below.

## First start

```bash
cd /path/to/wora-agent-os
scripts/alpha-setup.sh        # once; writes .env with mode 0600
scripts/alpha-start.sh        # build, start, wait for health/readiness, bootstrap owner
```

`alpha-setup.sh` creates a self-signed certificate, random Mongo/Redis/AUTH/admin
secrets and an owner workspace. It does not print the secrets. If `.env`
already exists, pass `--force` only when you intend to replace it.

Open `https://localhost:8443/` and accept the self-signed certificate. The local
API is `http://127.0.0.1:4000/`; `/health` is liveness and `/ready` is readiness.

## Day-to-day commands

```bash
scripts/alpha-status.sh                 # compose ps + health + readiness
scripts/alpha-logs.sh api 200          # follow API logs; also client, os-worker, ...
scripts/alpha-stop.sh                  # stop containers, keep volumes
scripts/alpha-start.sh                 # resume and verify
scripts/alpha-stop.sh --down           # remove containers, keep volumes
```

### Owner session

```bash
TOKEN="$(scripts/alpha-owner-token.sh 480)"
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/roles
```

The owner token is an HMAC workspace session for the local owner. It is not the
`ADMIN_API_KEY`. The admin key is a local bootstrap credential only; after the
first owner exists it is not the owner's day-to-day credential. Tokens expire
after 1–480 minutes.

## Acceptance checks

```bash
scripts/alpha-smoke.sh
scripts/alpha-restart-test.sh
scripts/alpha-local-check.sh
scripts/alpha-worker-check.sh
```

The smoke mission creates a real `cloud.exec` task inside the dedicated Docker
runtime, captures `alpha-smoke.txt`, verifies its bytes and records an
independent verification. It returns JSON with `ok: true`, a mission ID, an
artifact ID and a verification ID. It also accepts an existing mission ID:

```bash
scripts/alpha-smoke.sh <mission-id>    # verify persistence, do not rerun work
```

The restart test runs a smoke mission, restarts `api` and `os-worker`, waits for
readiness and re-verifies the same mission and artifact. The local check pairs a
real local worker, runs a local command, disconnects it, confirms local
execution fails closed and confirms cloud execution still works.

Verified on 2026-11-28 on this host:

- production Compose build and startup: PASS
- owner token and owner role: PASS
- cloud smoke mission, artifact and verification: PASS
- restart durability: PASS
- local worker, revocation and cloud fallback: PASS
- durable worker executes an API-queued mission: PASS
- browser session, real navigation and PNG screenshot: PASS
- rebuilt `wora-browser-runtime:1.0.1` navigation to MDN and example.com with no
  leaked browser container: PASS
- backup, mutate, restore, verify old mission and confirm post-backup mission
  absent: PASS
- owner Alpha demo: real browser research, cloud write, implementation, tests,
  independent verification and screenshot artifact: PASS
- durable research dossier with two real sources, citations, credibility and
  versioned history: PASS
- browser container cleanup after success, forced failure and navigation
  timeout: PASS
- full runtime restart (`docker compose down` / `up`, volumes preserved):
  mission, six runtime artifacts and research dossier survived byte counts and
  status: PASS
- API suite: 599 tests, 594 pass, 5 skipped, 0 fail
- client suite: 71 pass
- real Docker runtime suite: 4 pass

## Backup and restore

Backups pause the services and copy `os-data`, `runtime-data`, `redis-data` and
`mongo-data`, plus a logical Mongo dump, `.env` and the nginx certificate.

```bash
scripts/alpha-backup.sh /secure/path/wora-backup
scripts/alpha-restore.sh /secure/path/wora-backup --force
scripts/alpha-start.sh
scripts/alpha-smoke.sh <mission-id-from-before-the-backup>
```

The backup contains secrets and private mission data. Store it encrypted and
offline. `alpha-restore.sh` replaces the current volumes and requires `--force`.

## What runs

- `api` — loopback API and UI reverse proxy; one replica because the OS store is
  file-backed SQLite.
- `os-worker` — separate durable mission worker using `dist/os-worker.mjs`; it
  shares SQLite serialization and mission/task leases but has no API listener.
- `runtime-docker` — dedicated privileged Docker-in-Docker execution boundary.
  The API receives mutual-TLS client certificates, never the host socket.
- `runtime-bootstrap` — builds/loads the pinned cloud and browser images inside
  the runtime daemon.
- `client` and `nginx` — React bundle and loopback HTTPS ingress.
- `mongo`, `redis`, `seed`, `keyring-init`, `runtime-certs-init` — support
  services. SQLite lives in the `os-data` volume.

## Local-compute fallback

`scripts/alpha-local-check.sh` is the supported acceptance path. For a persistent
owner machine, pair a device and run the worker from `docs/WORA_PERSONAL_CLOUD_LOCAL_ALPHA.md`
(`npm run worker:local`). Cloud `target: "auto"` falls back only to an online,
paired worker with the required capability. An explicit `target: "local"` never
uses cloud. A disconnected or revoked worker fails closed.

## Known limits and risks

- Single host, single API replica and file-backed SQLite. No HA, multi-node
  consensus or PostgreSQL migration yet.
- The compose browser uses `WORA_BROWSER_SANDBOX=container` with the explicit
  allow flag because Chromium's user-namespace sandbox probe fails on this host.
  This is a weaker boundary than Chromium's own sandbox. Do not present it as
  equivalent, and do not expose this deployment publicly.
- Backups are plaintext tarballs of private data; encrypt them outside these
  scripts. There is no automated off-site replication.
- The local worker is not installed as a system service by the Alpha scripts.
  The check starts and revokes a temporary worker.
- Paid model providers are disabled by default. The Alpha runs deterministic
  planning and tools; it does not claim autonomous model-driven R&D without keys.
- There is no automatic release, push to `main`, deployment or PR merge.
- UI access still needs the owner session token; there is no account/password
  provisioning flow in this Alpha.
