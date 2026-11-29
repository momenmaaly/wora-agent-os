#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
MINUTES="${1:-480}"
docker compose --env-file .env -f docker-compose.prod.yml exec -T -e AUTH_SECRET="$AUTH_SECRET" api \
  node dist/issue-session.mjs "${WORA_OWNER_USER:-owner}" "$MINUTES"
