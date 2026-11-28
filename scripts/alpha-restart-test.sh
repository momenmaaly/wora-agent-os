#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)

echo "Running pre-restart smoke mission..."
BEFORE="$(scripts/alpha-smoke.sh)"
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d.get("ok"), d; print("pre-restart mission: PASS", d["missionId"])' "$BEFORE"
MISSION_ID="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["missionId"])' "$BEFORE")"

echo "Restarting API and worker..."
"${COMPOSE[@]}" restart api os-worker
for attempt in $(seq 1 90); do
  if curl -fsS "$API/health" >/dev/null 2>&1 && curl -fsS "$API/ready" >/dev/null 2>&1; then
    break
  fi
  sleep 2
  if [[ "$attempt" == "90" ]]; then
    echo "API did not recover after restart" >&2
    "${COMPOSE[@]}" logs --tail=120 api os-worker >&2 || true
    exit 1
  fi
done

AFTER="$(scripts/alpha-smoke.sh "$MISSION_ID")"
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d.get("ok"), d; assert d["missionId"]==sys.argv[2], d; print("post-restart persisted mission and artifact: PASS", d["missionId"])' "$AFTER" "$MISSION_ID"
echo "restart recovery: PASS"
