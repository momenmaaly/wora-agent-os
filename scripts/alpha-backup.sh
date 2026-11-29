#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${1:-$ROOT/backups/$STAMP}"
mkdir -p "$OUT"
chmod 700 "$OUT"

COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)
PROJECT="${COMPOSE_PROJECT_NAME:-wora-personal}"
echo "Backing up WORA Personal to $OUT (services will pause briefly)."

# Logical MongoDB backup while it is running.
"${COMPOSE[@]}" exec -T mongo mongodump \
  --username "${MONGO_ROOT_USER:-wora}" --password "$MONGO_PASSWORD" \
  --authenticationDatabase admin --archive --gzip > "$OUT/mongo.archive"
"${COMPOSE[@]}" stop

for volume in os-data runtime-data redis-data mongo-data; do
  docker run --rm \
    -v "${PROJECT}_${volume}:/data:ro" \
    -v "$OUT:/backup" \
    alpine:3.20 sh -ec "tar czf /backup/${volume}.tgz -C /data ."
done

cp "$ROOT/.env" "$OUT/env.backup"
chmod 600 "$OUT/env.backup"
if [[ -d "$ROOT/nginx/ssl" ]]; then
  tar czf "$OUT/nginx-ssl.tgz" -C "$ROOT/nginx/ssl" .
fi
(
  cd "$OUT"
  FILES=(mongo.archive os-data.tgz runtime-data.tgz redis-data.tgz mongo-data.tgz env.backup)
  [[ -f nginx-ssl.tgz ]] && FILES+=(nginx-ssl.tgz)
  sha256sum "${FILES[@]}" > manifest.sha256
)
"${COMPOSE[@]}" start mongo redis runtime-docker client
"${COMPOSE[@]}" up -d --no-deps api os-worker nginx
echo "Backup complete: $OUT"
echo "This backup contains secrets and private runtime data. Keep it encrypted and offline."
