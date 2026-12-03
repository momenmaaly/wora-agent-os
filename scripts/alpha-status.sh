#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)
"${COMPOSE[@]}" ps
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
curl -fsS "$API/health" >/dev/null && echo "health: PASS" || echo "health: FAIL"
curl -fsS "$API/ready" >/dev/null && echo "readiness: PASS" || echo "readiness: FAIL"
