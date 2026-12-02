#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
MISSION="${1:-}"
BODY="{}"
if [[ -n "$MISSION" ]]; then
  BODY="{\"missionId\":\"$MISSION\"}"
fi
TOKEN="$(scripts/alpha-owner-token.sh 10)"
RESPONSE_FILE="$(mktemp)"
trap 'rm -f "$RESPONSE_FILE"' EXIT
STATUS="$(curl -sS -o "$RESPONSE_FILE" -w '%{http_code}' -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d "$BODY" "$API/api/os/system/alpha-smoke")"
cat "$RESPONSE_FILE"
echo
if [[ "$STATUS" != "200" ]]; then
  echo "Alpha smoke failed (HTTP $STATUS)" >&2
  exit 1
fi
