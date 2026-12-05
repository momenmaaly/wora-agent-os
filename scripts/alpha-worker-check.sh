#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
TOKEN="$(scripts/alpha-owner-token.sh 20)"
AUTH=(-H "Authorization: Bearer ${TOKEN}" -H 'content-type: application/json')

CREATED="$(curl -fsS -X POST "${AUTH[@]}" \
  -d '{"objective":"Summarize this note as a durable-worker check: the queue must survive a restart.","execute":false}' \
  "$API/api/os/missions")"
MISSION_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' <<<"$CREATED")"
echo "queued mission for durable worker: $MISSION_ID"

for attempt in $(seq 1 40); do
  DETAIL="$(curl -fsS -H "Authorization: Bearer ${TOKEN}" "$API/api/os/missions/$MISSION_ID")"
  STATUS="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("status",""))' <<<"$DETAIL")"
  [[ "$STATUS" == "completed" ]] && break
  [[ "$STATUS" == "failed" ]] && break
  sleep 2
done

python3 -c 'import json,sys; d=json.load(sys.stdin); assert d.get("status")=="completed", d.get("status"); print("durable worker execution: PASS", sys.argv[1])' "$MISSION_ID" <<<"$DETAIL"
