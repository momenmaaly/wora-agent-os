#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)
if [[ "${1:-}" == "--down" ]]; then
  "${COMPOSE[@]}" down
  echo "WORA Personal stopped. Persistent volumes are retained."
else
  "${COMPOSE[@]}" stop
  echo "WORA Personal services stopped. Run scripts/alpha-start.sh to resume."
fi
