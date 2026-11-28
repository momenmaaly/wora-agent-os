#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
API="http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}"
WS="${WORA_OS_WORKSPACE_ID:?WORA_OS_WORKSPACE_ID missing}"
OWNER_TOKEN="$(scripts/alpha-owner-token.sh 20)"
AUTH=(-H "Authorization: Bearer ${OWNER_TOKEN}" -H "x-workspace: ${WS}" -H 'content-type: application/json')
TMP="$(mktemp -d)"
WORKER_PID=""
cleanup() {
  if [[ -n "$WORKER_PID" ]]; then
    kill -- -"$WORKER_PID" 2>/dev/null || true
    sleep 1
  fi
  if [[ -n "${DEVICE_ID:-}" ]]; then
    curl -sS -X POST "${AUTH[@]}" -d '{}' "$API/api/os/devices/$DEVICE_ID/revoke" >/dev/null 2>&1 || true
  fi
  if [[ "${WORA_KEEP_LOCAL_CHECK_TMP:-0}" != "1" ]]; then rm -rf "$TMP"; else echo "local-check temp kept: $TMP" >&2; fi
}
trap cleanup EXIT

pair="$(curl -fsS -X POST "${AUTH[@]}" -d '{"name":"alpha-local-check","platform":"linux","capabilities":["shell","fs.read","fs.write","fs.list"]}' "$API/api/os/devices/pair")"
DEVICE_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' <<<"$pair")"
CODE="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["pairingCode"])' <<<"$pair")"
redeem="$(curl -fsS -X POST "${AUTH[@]}" -d "{\"code\":\"$CODE\",\"fingerprint\":\"alpha-local-check\"}" "$API/api/os/devices/$DEVICE_ID/redeem")"
TOKEN="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["deviceToken"])' <<<"$redeem")"

set +e
setsid env WORA_API_URL="$API" WORA_DEVICE_ID="$DEVICE_ID" WORA_DEVICE_TOKEN="$TOKEN" \
  WORA_LOCAL_ROOT="$TMP/root" WORA_LOCAL_CAPABILITIES=shell,fs.read,fs.write,fs.list \
  npm --prefix "$ROOT/api-server" run worker:local >"$TMP/worker.log" 2>&1 &
WORKER_PID=$!
set -e

for attempt in $(seq 1 25); do
  devices="$(curl -fsS "${AUTH[@]}" "$API/api/os/devices")"
  if python3 -c 'import json,sys; d=json.load(sys.stdin); raise SystemExit(0 if any(x.get("id")==sys.argv[1] and x.get("online") and "shell" in (x.get("reportedCapabilities") or []) for x in d) else 1)' "$DEVICE_ID" <<<"$devices"; then
    break
  fi
  sleep 1
  if ! kill -0 "$WORKER_PID" 2>/dev/null; then
    echo "Local worker exited. Log:" >&2
    tail -40 "$TMP/worker.log" >&2 || true
    exit 1
  fi
  if [[ "$attempt" == "25" ]]; then
    echo "Local worker did not report online. Log:" >&2
    tail -40 "$TMP/worker.log" >&2
    exit 1
  fi
done

local_result="$(curl -sS -X POST "${AUTH[@]}" -d '{"tool":"cloud.exec","input":{"target":"local","command":"printf local-worker-ok"}}' "$API/api/os/environments/exec")"
if ! python3 -c 'import json,sys; d=json.load(sys.stdin); assert d.get("ok"), d; assert "local-worker-ok" in json.dumps(d.get("output")), d; print("local execution: PASS")' <<<"$local_result"; then
  echo "Local worker log:" >&2
  tail -80 "$TMP/worker.log" >&2 || true
  exit 1
fi

kill -- -"$WORKER_PID" 2>/dev/null || true
WORKER_PID=""
sleep 65

local_after="$(curl -sS -o "$TMP/local-after.json" -w '%{http_code}' -X POST "${AUTH[@]}" -d '{"tool":"cloud.exec","input":{"target":"local","command":"printf should-not-run"}}' "$API/api/os/environments/exec")"
if [[ "$local_after" == "200" ]]; then
  echo "Expected local execution to fail after worker disconnect" >&2
  cat "$TMP/local-after.json" >&2
  exit 1
fi
echo "local disconnect fail-closed: PASS (HTTP $local_after)"

auto_result="$(curl -fsS -X POST "${AUTH[@]}" -d '{"tool":"cloud.exec","input":{"target":"auto","command":"printf cloud-still-works"}}' "$API/api/os/environments/exec")"
python3 -c 'import json,sys; d=json.load(sys.stdin); assert d.get("ok"), d; assert "cloud-still-works" in json.dumps(d.get("output")), d; print("auto cloud after local disconnect: PASS")' <<<"$auto_result"
