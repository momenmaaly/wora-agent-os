#!/usr/bin/env bash
set -euo pipefail

# WORA Personal Alpha bootstrap. Generates local secrets, a self-signed TLS
# certificate and a loopback-only .env. It does not provision external
# infrastructure or open public ports.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ENV_FILE="$ROOT/.env"
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

if [[ -f "$ENV_FILE" && "$FORCE" != "1" ]]; then
  echo ".env already exists. Use --force only if you intend to replace it." >&2
  exit 1
fi

umask 077
random_hex() { openssl rand -hex "${1:-32}"; }
MONGO_PASSWORD="$(random_hex 24)"
REDIS_PASSWORD="$(random_hex 24)"
ADMIN_API_KEY="$(random_hex 32)"
AUTH_SECRET="$(random_hex 32)"
OWNER_USER="${WORA_OWNER_USER:-owner}"
OWNER_WORKSPACE="${WORA_OWNER_WORKSPACE:-wora-${OWNER_USER}}"
HTTP_PORT="${WORA_HTTP_PORT:-8080}"
HTTPS_PORT="${WORA_HTTPS_PORT:-8443}"
LOCAL_API_PORT="${WORA_LOCAL_API_PORT:-4000}"

mkdir -p "$ROOT/nginx/ssl"
if [[ ! -f "$ROOT/nginx/ssl/fullchain.pem" || ! -f "$ROOT/nginx/ssl/privkey.pem" ]]; then
  openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
    -keyout "$ROOT/nginx/ssl/privkey.pem" \
    -out "$ROOT/nginx/ssl/fullchain.pem" \
    -subj "/CN=localhost" \
    -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
  chmod 600 "$ROOT/nginx/ssl/privkey.pem"
fi

cat > "$ENV_FILE" <<ENV
COMPOSE_PROJECT_NAME=wora-personal
NODE_ENV=production
LOG_LEVEL=info
WORA_API_IMAGE=wora-api:alpha
WORA_HTTP_PORT=$HTTP_PORT
WORA_HTTPS_PORT=$HTTPS_PORT
WORA_LOCAL_API_PORT=$LOCAL_API_PORT
ALLOWED_ORIGINS=https://localhost:$HTTPS_PORT
ADMIN_API_KEY=$ADMIN_API_KEY
AUTH_SECRET=$AUTH_SECRET
MONGO_ROOT_USER=wora
MONGO_PASSWORD=$MONGO_PASSWORD
MONGO_DATABASE=wora
MONGO_URI=mongodb://wora:$MONGO_PASSWORD@mongo:27017/wora?authSource=admin
REDIS_PASSWORD=$REDIS_PASSWORD
WORA_OWNER_USER=$OWNER_USER
WORA_OS_WORKSPACE_ID=$OWNER_WORKSPACE
WORA_OS_WORKER_INTERVAL_MS=15000
WORA_SECRET_KEY_FILE=/app/data/.wora-secret-key
WORA_CLOUD_PROVIDER=docker
WORA_BROWSER_PROVIDER=docker
WORA_CLOUD_IMAGE=node:22-alpine
WORA_BROWSER_IMAGE=wora-browser-runtime:1.0.1
WORA_BROWSER_SANDBOX=container
WORA_BROWSER_ALLOW_CONTAINER_SANDBOX=1
WORA_RUNTIME_ROOT=/app/data/runtime
# Leave paid model/search providers disabled for the first Alpha.
WORA_PLANNER_PROVIDER=
GEMINI_API_KEY=
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GROQ_API_KEY=
ENV
chmod 600 "$ENV_FILE"

echo "Created $ENV_FILE (mode 0600)."
echo "Owner user: $OWNER_USER"
echo "Owner workspace: $OWNER_WORKSPACE"
echo "Admin key and secrets are in $ENV_FILE; they are not printed here."
echo "UI will bind only to https://localhost:$HTTPS_PORT (loopback)."
echo "Local worker API will bind only to http://127.0.0.1:$LOCAL_API_PORT (loopback)."
