# Single-container build for the WORA personal version

Files in this folder:

- `Dockerfile`
- `entrypoint.sh`
- `env.template`

## Build and publish

The build context is the repository root, because the image needs `shared/` and `api-server/`.

```bash
docker build -f deploy/single-container/Dockerfile -t ghcr.io/momenmaaly/wora-personal:dev .
echo "$GHCR_TOKEN" | docker login ghcr.io -u momenmaaly --password-stdin
docker push ghcr.io/momenmaaly/wora-personal:dev
```

On a small build host (2 GiB, the target VM's size) the typecheck step is the one that dies
first. Keep the type gate where you can; when you cannot, run the build alone and let CI own the
types:

```bash
docker build --build-arg SKIP_TYPECHECK=1 -f deploy/single-container/Dockerfile -t ghcr.io/momenmaaly/wora-personal:dev .
```

The build has to happen on a machine with Docker. The repository's CI runs no steps on any
workflow run, so a GitHub Actions build would not produce an image today; publish from a local
or host Docker daemon until that is fixed.

If the panel cannot pull a private image, make the GHCR package public instead. The image
contains no secrets; they arrive as environment variables at runtime.

## Panel configuration

- Image: `ghcr.io/momenmaaly/wora-personal:dev`
- Start command: leave empty. The image's entrypoint does the work.
- Data folder: `/data`. SQLite, the workspace and runtime artifacts live there and must survive
  restarts. The image creates `/data` owned by `node`, so it boots even without a volume; mount
  one anyway, or everything is lost on restart.
- Port: the allocated port must equal `WORA_PUBLIC_PORT` (8080 by default), because socat
  publishes the API on that port inside the container.
- Variables: paste `env.template` and fill `AUTH_SECRET` with `openssl rand -hex 32`. The planner
  makes model calls only when `WORA_PLANNER_PROVIDER=google` and `GEMINI_API_KEY` are both set;
  the default model is `gemini-2.5-flash`.

## What starts, in order

1. `redis-server` on 127.0.0.1:6379, no persistence, 256 MB cap.
2. `socat` publishing 0.0.0.0:`WORA_PUBLIC_PORT` to the API on 127.0.0.1:4000, because
   development mode binds loopback only.
3. `node dist/index.mjs`.
4. A wait on `/health`, then an owner token from `dist/issue-session.mjs` and one authenticated
   `GET /api/os/roles`, which creates the owner row the worker's workspace check looks for.
5. `node dist/os-worker.mjs`.
6. Supervision: if any process exits, the container stops so the panel restarts it.

## Verifying it came up

```bash
# inside the container, or from the panel console
node -e "fetch('http://127.0.0.1:4000/health').then(r=>r.json()).then(console.log)"
# expect status: ok, redis: connected, mongodb: not_configured

# owner token, then a read that proves auth and workspace
TOKEN="$(node dist/issue-session.mjs owner 480)"
node -e "fetch('http://127.0.0.1:4000/api/os/roles',{headers:{Authorization:'Bearer '+process.env.TOKEN}}).then(r=>r.json()).then(j=>console.log(j.me))"
```

From outside, the same read goes through the published port:

```bash
curl -H "Authorization: Bearer $TOKEN" http://<app-host>:<port>/api/os/roles
```

## What was verified, and what was not

Verified against this repository: `sh -n` and `bash -n` pass on `entrypoint.sh`; `npm run
typecheck` exits 0 (it needs about 2-3 GB of heap, which is why the builder sets
`NODE_OPTIONS=--max-old-space-size=4096`) and `npm run build` produces `dist/index.mjs`,
`dist/issue-session.mjs` and `dist/os-worker.mjs`, which is the Dockerfile's own build step;
`node dist/issue-session.mjs owner 10` mints a token whose payload is `{"sub":"owner",...}`; the
four startup guards each exit 2 (NODE_ENV, path outside `/data`, short AUTH_SECRET, workspace id
that is not `wora-<owner>`); with stubbed `redis-server`/`redis-cli`/`socat`/`node`, the
entrypoint runs the whole order through to the worker, `SIGTERM` stops all four processes and
exits 0, and a worker that dies makes it exit 1 so the panel restarts the container.

Not verified: an actual `docker build`, a real boot of the API against a real Redis, the
`SKIP_TYPECHECK=1` branch of the builder's RUN, and the root-to-`node` drop (no root here). Those
need a Docker host, which was not available. Treat the first build as the first test.

If the panel runs the container as a non-root user and mounts `/data` root-owned, the first write
to SQLite will fail. Either let it start as root so the entrypoint can chown `/data` and drop to
`node`, or chown the volume once from the panel console.

## Known limits of this shape

- **No isolation.** Missions run as plain processes owned by the container user, on the container
  network. There is no `runtime-docker` boundary. This is a single-user, loopback-origin
  deployment that must not be shared.
- **`/ready` stays red** because it requires a Mongo connection and a seeded roster. `/health` is
  the signal; the alpha scripts that wait on `/ready` do not apply here.
- **Redis is in-container and unpersisted.** A restart loses queue and presence state. Missions
  and artifacts live in SQLite and the workspace, so they survive.
- **Development mode is required.** `NODE_ENV=production` refuses to boot without a TLS Docker
  host, and it would bind 0.0.0.0 but with no isolation at all to justify it.
- **The UI is not served.** The client is a separate React build in the compose stack. This image
  exposes the API only; the UI needs its own static host, or the compose deployment.
