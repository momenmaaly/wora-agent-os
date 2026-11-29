#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
WS="${WORA_OS_WORKSPACE_ID:?WORA_OS_WORKSPACE_ID missing}"
TOKEN="$(scripts/alpha-owner-token.sh 20)"
HEALTH="$(curl -fsS -H "Authorization: Bearer ${TOKEN}" -H "x-workspace: ${WS}" \
  "$API/api/os/operations/continuous")"
python3 - "$HEALTH" <<'PY'
import json, sys
record = json.loads(sys.argv[1])
health = record.get("health")
age = record.get("heartbeatAgeMs")
stale_after = record.get("staleAfterMs")
print(f"worker health: {health} (heartbeat age: {age}ms, stale after: {stale_after}ms)")
if health not in ("healthy", "delayed"):
    raise SystemExit(1)
PY
