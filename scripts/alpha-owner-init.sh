#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
WS="${WORA_OS_WORKSPACE_ID:?WORA_OS_WORKSPACE_ID missing}"
OWNER="${WORA_OWNER_USER:-owner}"

owner_role() {
  local token="$1"
  curl -fsS -H "Authorization: Bearer $token" "$API/api/os/roles" \
    | python3 -c 'import json,sys; me=json.load(sys.stdin).get("me",{}); print(me.get("role",""))'
}

# The first authenticated read bootstraps the owner in an empty workspace.
TOKEN="$(scripts/alpha-owner-token.sh 10)"
if [[ "$(owner_role "$TOKEN")" == "owner" ]]; then
  echo "owner auth: PASS $OWNER owner"
  exit 0
fi

ADMIN=(-H "Authorization: Bearer ${ADMIN_API_KEY}" -H "x-workspace: ${WS}" -H 'content-type: application/json')
curl -fsS "${ADMIN[@]}" "$API/api/os/roles" >/dev/null
ADMIN_ROLE="$(curl -fsS "${ADMIN[@]}" "$API/api/os/roles" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("me",{}).get("role",""))')"
if [[ "$ADMIN_ROLE" != "owner" && "$ADMIN_ROLE" != "admin" ]]; then
  echo "Owner $OWNER is $ADMIN_ROLE and the admin bootstrap key is $ADMIN_ROLE; cannot grant owner." >&2
  exit 1
fi

ROLE_STATUS="$(curl -sS -o /tmp/wora-owner-role.json -w '%{http_code}' -X POST "${ADMIN[@]}" \
  -d "{\"userId\":\"${OWNER}\",\"role\":\"owner\"}" "$API/api/os/roles")"
if [[ "$ROLE_STATUS" != "200" ]]; then
  echo "Could not grant owner role (HTTP $ROLE_STATUS):" >&2
  cat /tmp/wora-owner-role.json >&2
  exit 1
fi

TOKEN="$(scripts/alpha-owner-token.sh 10)"
ROLE="$(owner_role "$TOKEN")"
[[ "$ROLE" == "owner" ]] || { echo "Owner auth check failed: $ROLE" >&2; exit 1; }
echo "owner auth: PASS $OWNER owner"
