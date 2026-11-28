#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)
SERVICE="${1:-api}"
LINES="${2:-100}"
"${COMPOSE[@]}" logs --tail="$LINES" -f "$SERVICE"
