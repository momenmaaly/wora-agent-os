#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ ! -f .env ]]; then
  scripts/alpha-setup.sh
fi

set -a
# shellcheck disable=SC1091
. ./.env
set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH

COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)
"${COMPOSE[@]}" build

# If the host already has the pinned runtime images, load them into the
# dedicated Docker daemon. This also allows a pre-seeded offline install.
"${COMPOSE[@]}" up -d runtime-docker
for attempt in $(seq 1 30); do
  if "${COMPOSE[@]}" exec -T runtime-docker docker info >/dev/null 2>&1; then break; fi
  sleep 1
done
DIND_CONTAINER="${COMPOSE_PROJECT_NAME:-wora-personal}-runtime-docker-1"
for image in "${WORA_CLOUD_IMAGE:-node:22-alpine}" "${WORA_BROWSER_IMAGE:-wora-browser-runtime:1.0.1}"; do
  if docker image inspect "$image" >/dev/null 2>&1; then
    docker save "$image" | docker exec -i "$DIND_CONTAINER" docker load >/dev/null 2>&1 || true
  fi
done

"${COMPOSE[@]}" up -d

API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
READY=0
for attempt in $(seq 1 120); do
  if curl -fsS "$API/health" >/tmp/wora-alpha-health.json 2>/dev/null; then
    READY=1
    break
  fi
  sleep 2
done
if [[ "$READY" != "1" ]]; then
  echo "API did not become healthy. Recent logs:" >&2
  "${COMPOSE[@]}" logs --tail=120 api >&2 || true
  exit 1
fi

READY=0
for attempt in $(seq 1 90); do
  if curl -fsS "$API/ready" >/tmp/wora-alpha-ready.json 2>/dev/null; then
    READY=1
    break
  fi
  sleep 2
done
if [[ "$READY" != "1" ]]; then
  echo "API is running but not ready:" >&2
  cat /tmp/wora-alpha-ready.json >&2 || true
  "${COMPOSE[@]}" logs --tail=120 api os-worker runtime-bootstrap >&2 || true
  exit 1
fi

scripts/alpha-owner-init.sh

WORKER_CONTAINER="${COMPOSE_PROJECT_NAME:-wora-personal}-os-worker-1"
WORKER_HEALTH=""
for attempt in $(seq 1 45); do
  WORKER_HEALTH="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$WORKER_CONTAINER" 2>/dev/null || true)"
  [[ "$WORKER_HEALTH" == "healthy" ]] && break
  sleep 2
done
if [[ "$WORKER_HEALTH" != "healthy" ]]; then
  echo "Durable worker is not healthy (${WORKER_HEALTH:-missing}). Logs:" >&2
  "${COMPOSE[@]}" logs --tail=120 os-worker >&2 || true
  exit 1
fi

echo "WORA Personal Alpha is ready."
echo "UI: https://localhost:${WORA_HTTPS_PORT:-8443} (self-signed certificate)"
echo "API health: $API/health"
echo "API readiness: $API/ready"
echo "Owner token: scripts/alpha-owner-token.sh (480 minutes by default)"
echo "Smoke test: scripts/alpha-smoke.sh"
echo "Stop: scripts/alpha-stop.sh | Status: scripts/alpha-status.sh | Logs: scripts/alpha-logs.sh"
