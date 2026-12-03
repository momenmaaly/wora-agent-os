#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
WS="${WORA_OS_WORKSPACE_ID:?WORA_OS_WORKSPACE_ID missing}"
TOKEN="$(scripts/alpha-owner-token.sh 20)"

ROLE="$(curl -fsS -H "Authorization: Bearer ${TOKEN}" -H "x-workspace: ${WS}" \
  "$API/api/os/roles" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("me",{}).get("role",""))')"
if [[ "$ROLE" != "owner" ]]; then
  echo "Owner role required to enable autonomy (current role: ${ROLE:-unknown})." >&2
  exit 1
fi

curl -fsS -X POST \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "x-workspace: ${WS}" \
  -H 'content-type: application/json' \
  -d '{"reason":"owner explicitly enabled autonomy"}' \
  "$API/api/os/operations/resume" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("autonomy:", d.get("control"), "enabled:", d.get("state",{}).get("enabled"))'
