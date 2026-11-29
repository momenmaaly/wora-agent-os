#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ "${1:-}" == "" || "${1:-}" == "--help" ]]; then
  echo "Usage: scripts/alpha-restore.sh <backup-dir> --force" >&2
  exit 2
fi
BACKUP="$(cd "$1" && pwd)"
if [[ "${2:-}" != "--force" ]]; then
  echo "Restore replaces the persistent WORA volumes. Re-run with --force." >&2
  exit 2
fi
if [[ ! -f .env ]]; then
  echo "Missing .env; restore the matching env.backup first or run setup." >&2
  exit 2
fi
set -a; . ./.env; set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)
PROJECT="${COMPOSE_PROJECT_NAME:-wora-personal}"
for volume in os-data runtime-data redis-data mongo-data; do
  [[ -f "$BACKUP/${volume}.tgz" ]] || { echo "Missing $BACKUP/${volume}.tgz" >&2; exit 2; }
done
echo "Stopping services before restore..."
"${COMPOSE[@]}" stop
for volume in os-data runtime-data redis-data mongo-data; do
  echo "Restoring $volume"
  docker run --rm \
    -v "${PROJECT}_${volume}:/data" \
    -v "$BACKUP:/backup:ro" \
    alpine:3.20 sh -ec "rm -rf /data/* /data/.[!.]* /data/..?* 2>/dev/null || true; tar xzf /backup/${volume}.tgz -C /data"
done
"${COMPOSE[@]}" start mongo redis runtime-docker client
"${COMPOSE[@]}" up -d --no-deps api os-worker nginx
echo "Restore complete. Core services are starting; browser bootstrap remains optional/degraded."
