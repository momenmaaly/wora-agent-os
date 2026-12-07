#!/bin/sh
# Entrypoint for the single-container WORA personal build.
#
# Order, and why:
#   1. redis-server  - the API refuses to boot without a reachable Redis
#   2. socat         - publishes the API, which development mode binds to loopback only
#   3. api-server    - node dist/index.mjs
#   4. bootstrap     - mint an owner token, make one authenticated read so the
#                      workspace exists in SQLite before the worker looks for it
#   5. os-worker     - node dist/os-worker.mjs, drains the mission queue
#
# /health is the readiness signal. /ready stays red without Mongo, by design.

set -eu

API_PORT="${PORT:-4000}"
PUBLIC_PORT="${WORA_PUBLIC_PORT:-8080}"
REDIS_PORT="${REDIS_PORT:-6379}"
OWNER_USER="${WORA_OWNER_USER:-owner}"
HEALTH_TIMEOUT="${WORA_BOOT_TIMEOUT_SECONDS:-180}"

REDIS_PID=''
SOCAT_PID=''
API_PID=''
WORKER_PID=''

log() { printf '%s [entrypoint] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# Stop whatever boot got as far as. PIDs start empty, so this is safe from the
# first line and a signal during boot still cleans up.
stop_all() {
  for pid in "$WORKER_PID" "$API_PID" "$SOCAT_PID" "$REDIS_PID"; do
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
  done
  wait 2>/dev/null || true
}
trap 'log "signal received, stopping"; stop_all; exit 0' TERM INT

# Panels often start a container as root and mount the data volume root-owned.
# Create the mount point, fix ownership once, then continue as the node user.
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data 2>/dev/null || true
  chown -R node:node /data 2>/dev/null || true
  exec su-exec node:node "$0" "$@"
fi

# Development mode is not a preference here: production refuses to boot without
# a TLS Docker host, and development is what binds the API to loopback.
if [ "${NODE_ENV:-}" != "development" ]; then
  log "NODE_ENV must be development in this image; got '${NODE_ENV:-unset}'."
  exit 2
fi

# The database and workspace must sit on the mounted volume or nothing survives
# a restart. The panel mounts the data folder at /data.
for v in WORA_OS_DB WORA_WORKSPACE WORA_RUNTIME_ROOT; do
  eval "value=\${$v:-}"
  case "$value" in
    /data/*) ;;
    *) log "$v must be set to a path under /data (got '${value:-unset}')."; exit 2 ;;
  esac
done
if [ -z "${AUTH_SECRET:-}" ] || [ "${#AUTH_SECRET}" -lt 32 ]; then
  log "AUTH_SECRET must be set to 32 or more characters, or the owner cannot be created."
  exit 2
fi

# The API derives its workspace from the signed-in session as `wora-<userId>`,
# while the worker polls WORA_OS_WORKSPACE_ID. A mismatch is silent: missions
# queue in one workspace and the queue never drains. Pin both to the owner.
EXPECTED_WORKSPACE="wora-${OWNER_USER}"
if [ -n "${WORA_OS_WORKSPACE_ID:-}" ] && [ "$WORA_OS_WORKSPACE_ID" != "$EXPECTED_WORKSPACE" ]; then
  log "WORA_OS_WORKSPACE_ID='${WORA_OS_WORKSPACE_ID}' is not the workspace the API uses for owner '${OWNER_USER}' ('${EXPECTED_WORKSPACE}'); the worker would poll a workspace nothing writes to."
  exit 2
fi
WORA_OS_WORKSPACE_ID="$EXPECTED_WORKSPACE"
export WORA_OS_WORKSPACE_ID

mkdir -p "$(dirname "$WORA_OS_DB")" "$WORA_WORKSPACE" "$WORA_RUNTIME_ROOT" || {
  log "cannot create the data paths; mount a writable volume at /data owned by uid 1000 (node)."
  exit 2
}

# ── 1. Redis, loopback only ──────────────────────────────────────────────
log "starting redis on 127.0.0.1:${REDIS_PORT}"
redis-server --bind 127.0.0.1 --port "$REDIS_PORT" \
  --save '' --appendonly no --maxmemory 256mb --maxmemory-policy noeviction &
REDIS_PID=$!

i=0
while [ "$i" -lt 60 ]; do
  if redis-cli -h 127.0.0.1 -p "$REDIS_PORT" ping 2>/dev/null | grep -q PONG; then break; fi
  kill -0 "$REDIS_PID" 2>/dev/null || { log "redis exited during boot"; exit 1; }
  i=$((i + 1)); sleep 1
done
redis-cli -h 127.0.0.1 -p "$REDIS_PORT" ping 2>/dev/null | grep -q PONG \
  || { log "redis did not answer within 60s"; exit 1; }
log "redis ready"

# ── 2. Forwarder ────────────────────────────────────────────────────────
# Development mode listens on 127.0.0.1 inside the container, so a mapped port
# would never reach it. socat republishes it on 0.0.0.0:$PUBLIC_PORT.
log "forwarding 0.0.0.0:${PUBLIC_PORT} -> 127.0.0.1:${API_PORT}"
socat TCP-LISTEN:"$PUBLIC_PORT",fork,reuseaddr TCP:127.0.0.1:"$API_PORT" &
SOCAT_PID=$!

# ── 3. API ──────────────────────────────────────────────────────────────
log "starting api on 127.0.0.1:${API_PORT}"
node dist/index.mjs &
API_PID=$!

health() {
  node -e "fetch('http://127.0.0.1:${API_PORT}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null
}

i=0
until health; do
  kill -0 "$API_PID" 2>/dev/null || { log "api exited during boot"; exit 1; }
  i=$((i + 2))
  if [ "$i" -ge "$HEALTH_TIMEOUT" ]; then log "api not healthy after ${HEALTH_TIMEOUT}s"; exit 1; fi
  sleep 2
done
log "api healthy"

# ── 4. Workspace bootstrap ──────────────────────────────────────────────
# The worker exits 2 if its workspace is not in the database yet. The first
# authenticated read creates the owner, so do that before starting it.
log "bootstrapping owner '${OWNER_USER}'"
WORA_BOOT_TOKEN="$(node dist/issue-session.mjs "$OWNER_USER" 10)"
export WORA_BOOT_TOKEN

bootstrap_ok=0
i=0
while [ "$i" -lt 30 ]; do
  if node -e "
    fetch('http://127.0.0.1:${API_PORT}/api/os/roles', { headers: { Authorization: 'Bearer ' + process.env.WORA_BOOT_TOKEN } })
      .then(async (r) => { if (!r.ok) process.exit(1); const j = await r.json(); process.exit(j.me && j.me.role === 'owner' ? 0 : 1); })
      .catch(() => process.exit(1));
  " 2>/dev/null; then
    bootstrap_ok=1; break
  fi
  i=$((i + 1)); sleep 2
done
unset WORA_BOOT_TOKEN
if [ "$bootstrap_ok" = "1" ]; then
  log "owner bootstrap ok"
else
  log "owner bootstrap did not confirm the owner role; starting the worker anyway"
fi

# ── 5. Worker ───────────────────────────────────────────────────────────
log "starting os-worker"
node dist/os-worker.mjs &
WORKER_PID=$!

# ── Supervision ─────────────────────────────────────────────────────────
while :; do
  for pid in "$REDIS_PID" "$SOCAT_PID" "$API_PID" "$WORKER_PID"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      log "process ${pid} exited; stopping the container so the panel restarts it"
      stop_all
      exit 1
    fi
  done
  sleep 5
done
