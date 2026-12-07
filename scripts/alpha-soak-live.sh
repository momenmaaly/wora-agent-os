#!/usr/bin/env bash
set -euo pipefail

# WORA Personal Alpha - unattended soak runner.
#
# The 72-hour readiness claim rests on this script's evidence, so it records
# instead of asserting. Every cycle it queues one mission for the durable
# worker, runs one cloud mission that must leave an artifact plus an
# independent verification record, and samples container health and restart
# counts. /health and /ready are probed on their own faster cadence. Results
# land in --run-dir as JSONL; the verdict is computed from those files.
#
# Usage:
#   scripts/alpha-soak-live.sh                              # 72h, mission every 30 min
#   scripts/alpha-soak-live.sh --hours 1 --interval-seconds 120
#   scripts/alpha-soak-live.sh --verify soak-runs/<stamp>    # recompute a verdict
#
# The stack must already be up: scripts/alpha-start.sh.
# A run resumes from its own state file, so a reboot continues the same window
# instead of restarting the clock.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

REQUESTED_SECONDS=$((72 * 3600))
INTERVAL_SECONDS=1800
PROBE_SECONDS=60
TOKEN_MINUTES=30
QUEUE_TIMEOUT_SECONDS=600
SMOKE_TIMEOUT_SECONDS=420
ALLOW_DOWNTIME_PCT=1.0
MAX_SINGLE_OUTAGE_SECONDS=600
MAX_RESTARTS_PER_SERVICE=5
RUN_DIR=""
API=""
STATIC_TOKEN=""
NO_DOCKER=0
FRESH=0
MODE="run"

usage() {
  cat <<'USAGE'
scripts/alpha-soak-live.sh [options]

  --hours N                 wall-clock length of the run (default 72)
  --minutes N               same, in minutes, for a short check
  --seconds N               same, in seconds
  --interval-seconds N      gap between mission cycles (default 1800)
  --probe-seconds N         gap between /health and /ready probes (default 60)
  --token-minutes N         lifetime of the owner token issued each cycle (default 30)
  --run-dir PATH            evidence directory (default soak-runs/<UTC stamp>)
  --api URL                 API base (default http://127.0.0.1:$WORA_LOCAL_API_PORT)
  --token TOKEN             use a fixed owner token instead of issuing one per cycle
  --no-docker               skip container sampling (the stack is not on this host)
  --fresh                   discard an existing run dir and start a new clock
  --verify PATH             recompute the verdict for a finished or partial run
  -h, --help                this text

Verdict: pass needs the full requested window, zero failed missions, every cloud
mission carrying an artifact and a verification record, downtime at or under the
allowance, no single outage over the cap, and no container restart loop. Anything
else is fail, and the reasons are written to summary.json.
USAGE
}

die() { echo "alpha-soak-live: $*" >&2; exit 2; }
now() { date +%s; }
iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }
scaled() { awk -v value="$1" -v factor="$2" 'BEGIN { printf "%d", value * factor }'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hours) [[ $# -ge 2 ]] || die "--hours needs a value"; REQUESTED_SECONDS="$(scaled "$2" 3600)"; shift 2 ;;
    --minutes) [[ $# -ge 2 ]] || die "--minutes needs a value"; REQUESTED_SECONDS="$(scaled "$2" 60)"; shift 2 ;;
    --seconds) [[ $# -ge 2 ]] || die "--seconds needs a value"; REQUESTED_SECONDS="$(scaled "$2" 1)"; shift 2 ;;
    --interval-seconds) [[ $# -ge 2 ]] || die "--interval-seconds needs a value"; INTERVAL_SECONDS="$2"; shift 2 ;;
    --probe-seconds) [[ $# -ge 2 ]] || die "--probe-seconds needs a value"; PROBE_SECONDS="$2"; shift 2 ;;
    --token-minutes) [[ $# -ge 2 ]] || die "--token-minutes needs a value"; TOKEN_MINUTES="$2"; shift 2 ;;
    --run-dir) [[ $# -ge 2 ]] || die "--run-dir needs a value"; RUN_DIR="$2"; shift 2 ;;
    --api) [[ $# -ge 2 ]] || die "--api needs a value"; API="$2"; shift 2 ;;
    --token) [[ $# -ge 2 ]] || die "--token needs a value"; STATIC_TOKEN="$2"; shift 2 ;;
    --no-docker) NO_DOCKER=1; shift ;;
    --fresh) FRESH=1; shift ;;
    --verify) [[ $# -ge 2 ]] || die "--verify needs a path"; MODE="verify"; RUN_DIR="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[[ "$INTERVAL_SECONDS" =~ ^[0-9]+$ ]] || die "--interval-seconds must be a whole number"
[[ "$PROBE_SECONDS" =~ ^[0-9]+$ ]] || die "--probe-seconds must be a whole number"
[[ "$INTERVAL_SECONDS" -ge 1 ]] || die "--interval-seconds must be at least 1"
[[ "$PROBE_SECONDS" -ge 1 ]] || die "--probe-seconds must be at least 1"
[[ "$REQUESTED_SECONDS" -ge 1 ]] || die "the requested window must be at least one second"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
# These belong to the API container, never to the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH 2>/dev/null || true
API="${API:-http://127.0.0.1:${WORA_LOCAL_API_PORT:-4000}}"

if [[ -z "$RUN_DIR" ]]; then
  RUN_DIR="$ROOT/soak-runs/$(date -u +%Y%m%dT%H%M%SZ)"
fi
STATE="$RUN_DIR/state.json"
CYCLES="$RUN_DIR/cycles.jsonl"
PROBES="$RUN_DIR/probes.jsonl"
LOG="$RUN_DIR/run.log"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$LOG"; }

json_obj() {
  # Typed key=value pairs: i:name=12 -> int, f:name=1.5 -> float, b:name=1 -> bool.
  python3 - "$@" <<'PY'
import json, sys
out = {}
for pair in sys.argv[1:]:
    kind, _, rest = pair.partition(':')
    key, _, value = rest.partition('=')
    if kind == 'i':
        try:
            out[key] = int(value)
        except ValueError:
            out[key] = None
    elif kind == 'f':
        try:
            out[key] = float(value)
        except ValueError:
            out[key] = None
    elif kind == 'b':
        out[key] = value == '1'
    else:
        out[key] = value
print(json.dumps(out, separators=(',', ':'), ensure_ascii=False))
PY
}

read_field() {
  python3 -c 'import json,sys
try:
    value = json.loads(sys.argv[1]).get(sys.argv[2], "")
except Exception:
    value = ""
print("" if value is None else value)' "$1" "$2"
}

issue_token() {
  if [[ -n "$STATIC_TOKEN" ]]; then
    printf '%s' "$STATIC_TOKEN"
    return 0
  fi
  scripts/alpha-owner-token.sh "$TOKEN_MINUTES" 2>>"$LOG"
}

probe_once() {
  local at health=0 ready=0
  at="$(now)"
  curl -fsS --max-time 5 "$API/health" >/dev/null 2>&1 && health=1
  curl -fsS --max-time 5 "$API/ready" >/dev/null 2>&1 && ready=1
  printf '{"at":%s,"health":%s,"ready":%s}\n' "$at" "$health" "$ready" >>"$PROBES"
}

sample_containers() {
  local project="${COMPOSE_PROJECT_NAME:-wora-personal}" svc name info rows=()
  for svc in api os-worker runtime-docker client nginx mongo redis; do
    name="${project}-${svc}-1"
    info="$(docker inspect -f '{{.RestartCount}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$name" 2>/dev/null || true)"
    rows+=("$svc|${info:-|missing}")
  done
  python3 -c 'import json,sys
out = {}
for row in sys.argv[1:]:
    svc, _, rest = row.partition("|")
    count, _, status = rest.partition("|")
    out[svc] = {"restarts": int(count) if count.isdigit() else None, "status": status or "missing"}
print(json.dumps(out, separators=(",", ":")))' "${rows[@]}"
}

sample_resources() {
  local free_kb avail_mb
  free_kb="$(df -Pk "$ROOT" 2>/dev/null | awk 'NR==2 {print $4}')"
  avail_mb="$(awk '/MemAvailable/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null)"
  json_obj "i:diskFreeMb=$(( ${free_kb:-0} / 1024 ))" "i:memAvailableMb=${avail_mb:-0}"
}

queue_mission() {
  # One mission through the durable queue: proves os-worker pulls and executes
  # work with no human in the loop. The plan is generated by the orchestrator,
  # so this half claims autonomy, not artifacts.
  local token="$1" started ended code out mission_id="" status="" err="" detail=""
  started="$(now)"
  out="$(mktemp)"
  code="$(curl -sS -o "$out" -w '%{http_code}' --max-time 60 -X POST \
    -H "Authorization: Bearer $token" -H 'content-type: application/json' \
    -d '{"objective":"Soak queue check: summarize this note so the durable worker has one mission to pull and execute without a human.","execute":false}' \
    "$API/api/os/missions" 2>>"$LOG" || true)"
  code="${code:-000}"
  if [[ "$code" == "200" ]]; then
    mission_id="$(read_field "$(cat "$out")" id)"
    [[ -n "$mission_id" ]] || err="queue create returned no mission id"
  else
    err="queue create returned HTTP $code"
  fi
  rm -f "$out"

  if [[ -z "$err" ]]; then
    while :; do
      detail="$(curl -sS --max-time 30 -H "Authorization: Bearer $token" "$API/api/os/missions/$mission_id" 2>>"$LOG" || true)"
      status="$(read_field "$detail" status)"
      case "$status" in
        completed|failed|cancelled) break ;;
      esac
      if [[ $(( $(now) - started )) -ge "$QUEUE_TIMEOUT_SECONDS" ]]; then
        err="queue mission did not finish within ${QUEUE_TIMEOUT_SECONDS}s (last status: ${status:-unknown})"
        break
      fi
      sleep 5
    done
  fi

  ended="$(now)"
  if [[ -z "$err" && "$status" != "completed" ]]; then
    err="queue mission ended $status"
  fi
  local ok=0
  if [[ -z "$err" ]]; then
    ok=1
  fi
  json_obj "b:ok=$ok" "s:missionId=$mission_id" "s:status=$status" "i:seconds=$(( ended - started ))" "s:error=$err"
}

smoke_mission() {
  # One cloud mission that must leave an artifact and an independent
  # verification record. This is the artifact-and-evidence half of the run.
  local token="$1" started ended code out body err="" ok=0
  local mission_ok=0 artifact_present=0 verification_present=0
  local mission_id="" artifact_id="" artifact_bytes="" verification_id=""
  started="$(now)"
  out="$(mktemp)"
  code="$(curl -sS -o "$out" -w '%{http_code}' --max-time "$SMOKE_TIMEOUT_SECONDS" -X POST \
    -H "Authorization: Bearer $token" -H 'content-type: application/json' -d '{}' \
    "$API/api/os/system/alpha-smoke" 2>>"$LOG" || true)"
  code="${code:-000}"
  body="$(cat "$out" 2>/dev/null || true)"
  rm -f "$out"
  mission_id="$(read_field "$body" missionId)"
  artifact_id="$(read_field "$body" artifactId)"
  artifact_bytes="$(read_field "$body" artifactBytes)"
  verification_id="$(read_field "$body" verificationId)"
  mission_ok=0
  artifact_present=0
  verification_present=0
  if [[ "$code" != "200" ]]; then
    err="alpha-smoke returned HTTP $code"
  elif [[ "$(read_field "$body" ok)" != "True" ]]; then
    err="$(read_field "$body" error)"
    [[ -n "$err" ]] || err="alpha-smoke did not report ok"
  else
    mission_ok=1
    [[ -n "$artifact_id" ]] && artifact_present=1
    [[ -n "$verification_id" ]] && verification_present=1
    if [[ "$artifact_present" == "0" ]]; then
      err="the cloud mission completed without an artifact"
    elif [[ "$verification_present" == "0" ]]; then
      err="the cloud mission completed without a verification record"
    else
      ok=1
    fi
  fi
  ended="$(now)"
  json_obj "b:ok=$ok" "b:missionOk=$mission_ok" "b:artifactPresent=$artifact_present" \
    "b:verificationPresent=$verification_present" "s:missionId=$mission_id" "s:artifactId=$artifact_id" \
    "s:artifactBytes=$artifact_bytes" "s:verificationId=$verification_id" "i:seconds=$(( ended - started ))" "s:error=$err"
}

write_state() {
  local started="$1" target="$2" cycle="$3" finished="$4" host commit
  host="$(hostname 2>/dev/null || true)"
  commit="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || true)"
  python3 - "$STATE" "$started" "$target" "$cycle" "$finished" "$REQUESTED_SECONDS" "$INTERVAL_SECONDS" \
    "$API" "$host" "$commit" "$PROBE_SECONDS" <<'PY'
import json, sys
path, started, target, cycle, finished, requested, interval, api, host, commit, probe = sys.argv[1:12]
state = {
    "schemaVersion": "1.0",
    "startedAt": int(started),
    "targetEnd": int(target),
    "lastCycle": int(cycle),
    "finished": finished == "1",
    "requestedSeconds": int(requested),
    "intervalSeconds": int(interval),
    "probeSeconds": int(probe),
    "api": api,
    "host": host,
    "commit": commit,
}
with open(path, "w", encoding="utf-8") as handle:
    json.dump(state, handle, separators=(",", ":"))
PY
}

finalize() {
  python3 - "$RUN_DIR" "$REQUESTED_SECONDS" "$INTERVAL_SECONDS" "$PROBE_SECONDS" "$ALLOW_DOWNTIME_PCT" \
    "$MAX_SINGLE_OUTAGE_SECONDS" "$MAX_RESTARTS_PER_SERVICE" "$1" <<'PY'
import json, os, sys

run_dir, requested, interval, probe, pct_cap, outage_cap, restart_cap, outcome = sys.argv[1:9]
requested = int(requested); interval = int(interval); probe = int(probe)
pct_cap = float(pct_cap); outage_cap = int(outage_cap); restart_cap = int(restart_cap)

def read_jsonl(name):
    path = os.path.join(run_dir, name)
    rows = []
    if not os.path.exists(path):
        return rows
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return rows

state = {}
state_path = os.path.join(run_dir, "state.json")
if os.path.exists(state_path):
    with open(state_path, encoding="utf-8") as handle:
        state = json.load(handle)

cycles = read_jsonl("cycles.jsonl")
probes = read_jsonl("probes.jsonl")

def as_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0

def stamp(epoch):
    import datetime
    return datetime.datetime.utcfromtimestamp(int(epoch)).strftime("%Y-%m-%dT%H:%M:%SZ") if epoch else ""

# A recorded run carries its own window, so --verify reproduces the verdict it
# earned instead of judging it against today's flags.
requested = as_int(state.get("requestedSeconds")) or requested
interval = as_int(state.get("intervalSeconds")) or interval
probe = as_int(state.get("probeSeconds")) or probe

started_at = as_int(state.get("startedAt")) or (as_int(cycles[0]["at"]) if cycles else 0)
target_end = as_int(state.get("targetEnd")) or (started_at + requested)
last_cycle_at = as_int(cycles[-1]["at"]) if cycles else started_at
last_probe_at = as_int(probes[-1]["at"]) if probes else started_at
now_at = max(last_cycle_at, last_probe_at)
elapsed = max(0, now_at - started_at)

queue = [row.get("queue", {}) for row in cycles]
smoke = [row.get("smoke", {}) for row in cycles]
queue_ok = [row for row in queue if row.get("ok") is True]
queue_failed = [row for row in queue if row.get("ok") is not True]
smoke_ok = [row for row in smoke if row.get("ok") is True]
smoke_failed = [row for row in smoke if row.get("ok") is not True]
missing_artifact = [row for row in smoke if row.get("missionOk") is True and row.get("artifactPresent") is not True]
missing_verification = [row for row in smoke if row.get("missionOk") is True and row.get("verificationPresent") is not True]

failed_probes = [row for row in probes if not (row.get("health") and row.get("ready"))]
probe_times = sorted(as_int(row.get("at")) for row in probes)

# Unobserved time counts against the run: the runner cannot claim uptime for a
# window in which it was not observing. Gaps larger than two probe intervals are
# the runner being down (host reboot, kill, hung process), not the API being up.
unobserved = 0
longest_gap = 0
gap_count = 0
edges = [started_at] + probe_times + [now_at]
for previous, current in zip(edges, edges[1:]):
    delta = current - previous
    if delta > probe:
        slack = delta - probe
        unobserved += slack
        gap_count += 1
        longest_gap = max(longest_gap, slack)

longest = 0
streak = 0
for row in probes:
    if row.get("health") and row.get("ready"):
        streak = 0
    else:
        streak += 1
        longest = max(longest, streak * probe)
longest_outage = max(longest, longest_gap)
span = max(1, now_at - started_at)
down_seconds = len(failed_probes) * probe + unobserved
downtime_pct = 100.0 * down_seconds / span

restarts = {}
for row in cycles:
    for svc, info in (row.get("containers") or {}).items():
        count = info.get("restarts")
        if isinstance(count, int):
            restarts[svc] = max(restarts.get(svc, 0), count)
restart_offenders = {svc: count for svc, count in restarts.items() if count > restart_cap}

reasons = []
if outcome == "interrupted":
    reasons.append("the run was interrupted before the window finished")
if outcome == "error":
    reasons.append("the runner stopped on an error before the window finished")
if elapsed < requested - interval:
    reasons.append("elapsed %ss is short of the requested %ss (allowance one interval: %ss)" % (elapsed, requested, interval))
if not queue:
    reasons.append("no queue mission was recorded")
if not smoke:
    reasons.append("no cloud mission was recorded")
if queue_failed:
    reasons.append("%d queue mission(s) failed" % len(queue_failed))
if smoke_failed:
    reasons.append("%d cloud mission(s) failed" % len(smoke_failed))
if missing_artifact:
    reasons.append("%d cloud mission(s) completed without an artifact" % len(missing_artifact))
if missing_verification:
    reasons.append("%d cloud mission(s) completed without a verification record" % len(missing_verification))
if downtime_pct > pct_cap:
    reasons.append("downtime %.2f%% exceeds the %s%% allowance (%ss down, %ss unobserved)" % (downtime_pct, pct_cap, len(failed_probes) * probe, unobserved))
if longest_outage > outage_cap:
    reasons.append("longest outage %ss exceeds the %ss cap" % (longest_outage, outage_cap))
if restart_offenders:
    reasons.append("container restart counts over the cap: " + ", ".join("%s=%s" % (svc, count) for svc, count in sorted(restart_offenders.items())))

verdict = "pass" if not reasons else "fail"

summary = {
    "schemaVersion": "1.0",
    "verdict": verdict,
    "reasons": reasons,
    "outcome": outcome,
    "startedAt": started_at,
    "startedAtIso": stamp(started_at),
    "targetEnd": target_end,
    "targetEndIso": stamp(target_end),
    "finishedAt": now_at,
    "finishedAtIso": stamp(now_at),
    "elapsedSeconds": elapsed,
    "requestedSeconds": requested,
    "intervalSeconds": interval,
    "host": state.get("host", ""),
    "commit": state.get("commit", ""),
    "cycles": {
        "recorded": len(cycles),
        "queueOk": len(queue_ok),
        "queueFailed": len(queue_failed),
        "cloudOk": len(smoke_ok),
        "cloudFailed": len(smoke_failed),
        "cloudMissingArtifact": len(missing_artifact),
        "cloudMissingVerification": len(missing_verification),
        "artifacts": sum(1 for row in smoke_ok if row.get("artifactId")),
        "verifications": sum(1 for row in smoke_ok if row.get("verificationId")),
    },
    "downtime": {
        "probes": len(probes),
        "failedProbes": len(failed_probes),
        "unobservedSeconds": unobserved,
        "unobservedGaps": gap_count,
        "downtimePct": round(downtime_pct, 3),
        "longestOutageSeconds": longest_outage,
        "allowancePct": pct_cap,
        "capSeconds": outage_cap,
    },
    "containerRestarts": restarts,
    "restartCap": restart_cap,
    "failures": [
        {"at": row.get("atIso") or stamp(as_int(row.get("at"))), "queue": row.get("queue"), "smoke": row.get("smoke")}
        for row in cycles
        if row.get("queue", {}).get("ok") is not True or row.get("smoke", {}).get("ok") is not True
    ][:50],
    "limitations": [
        "The record covers what this runner observed from the host: API health, readiness, durable queue execution, cloud artifacts and verification records.",
        "It does not prove model-driven autonomy; paid providers stay disabled in this Alpha.",
        "A passing run is evidence for one host, not a high-availability claim.",
    ],
}

with open(os.path.join(run_dir, "summary.json"), "w", encoding="utf-8") as handle:
    json.dump(summary, handle, indent=2, ensure_ascii=False)
    handle.write("\n")

lines = [
    "# WORA Personal Alpha - soak record",
    "",
    "- Verdict: **%s**" % verdict,
    "- Window: %ss of a requested %ss (%.2fh of %.2fh)" % (elapsed, requested, elapsed / 3600.0, requested / 3600.0),
    "- Cycles recorded: %d (queue ok %d, cloud ok %d)" % (len(cycles), len(queue_ok), len(smoke_ok)),
    "- Artifacts captured: %d; verification records: %d" % (summary["cycles"]["artifacts"], summary["cycles"]["verifications"]),
    "- Probes: %d; failed %d; downtime %.2f%%; longest outage %ss" % (len(probes), len(failed_probes), downtime_pct, longest_outage),
    "- Unobserved time (runner not running): %ss across %d gap(s)" % (unobserved, gap_count),
    "- Container restarts (max per service): %s" % (json.dumps(restarts) if restarts else "not sampled"),
    "- Host: %s; commit: %s" % (state.get("host", "") or "unknown", state.get("commit", "") or "unknown"),
    "",
]
if reasons:
    lines.append("## Why it is not a pass")
    lines.append("")
    lines.extend("- %s" % reason for reason in reasons)
    lines.append("")
if summary["failures"]:
    lines.append("## Failing cycles")
    lines.append("")
    for entry in summary["failures"][:20]:
        lines.append("- %s: queue=%s smoke=%s" % (entry.get("at"), json.dumps(entry.get("queue")), json.dumps(entry.get("smoke"))))
    lines.append("")
lines.append("## Limits of this record")
lines.append("")
lines.extend("- %s" % item for item in summary["limitations"])
lines.append("")
with open(os.path.join(run_dir, "SOAK.md"), "w", encoding="utf-8") as handle:
    handle.write("\n".join(lines))

print(json.dumps({"verdict": verdict, "reasons": reasons, "runDir": run_dir,
                  "elapsedSeconds": elapsed, "requestedSeconds": requested}, separators=(",", ":")))
sys.exit(0 if verdict == "pass" else 1)
PY
}

if [[ "$MODE" == "verify" ]]; then
  [[ -d "$RUN_DIR" ]] || die "no such run dir: $RUN_DIR"
  set +e
  finalize "verify"
  rc=$?
  set -e
  exit "$rc"
fi

if [[ "$FRESH" == "1" && -d "$RUN_DIR" ]]; then
  rm -rf "$RUN_DIR"
fi
mkdir -p "$RUN_DIR"

STARTED=0
TARGET=0
LAST=0
if [[ -f "$STATE" ]]; then
  read -r STARTED TARGET LAST < <(python3 -c 'import json,sys
state = json.load(open(sys.argv[1]))
print(int(state.get("startedAt") or 0), int(state.get("targetEnd") or 0), int(state.get("lastCycle") or 0))' "$STATE")
  if [[ "$(python3 -c 'import json,sys; print(1 if json.load(open(sys.argv[1])).get("finished") else 0)' "$STATE")" == "1" ]]; then
    log "run already finished: $RUN_DIR (pass --fresh to start a new window)"
    set +e
    finalize "finished"
    rc=$?
    set -e
    exit "$rc"
  fi
  log "resuming $RUN_DIR at cycle $LAST (started $STARTED, target end $TARGET)"
else
  STARTED="$(now)"
  TARGET=$(( STARTED + REQUESTED_SECONDS ))
  write_state "$STARTED" "$TARGET" 0 0
  log "starting soak in $RUN_DIR: ${REQUESTED_SECONDS}s requested, mission every ${INTERVAL_SECONDS}s, probes every ${PROBE_SECONDS}s"
fi

SAMPLER_PID=""
cleanup() {
  if [[ -n "$SAMPLER_PID" ]] && kill -0 "$SAMPLER_PID" 2>/dev/null; then
    kill "$SAMPLER_PID" 2>/dev/null || true
    wait "$SAMPLER_PID" 2>/dev/null || true
  fi
  SAMPLER_PID=""
}
INTERRUPTED=0
on_signal() { INTERRUPTED=1; }
trap cleanup EXIT
trap on_signal INT TERM

probe_once
( while :; do sleep "$PROBE_SECONDS"; probe_once; done ) &
SAMPLER_PID=$!

CYCLE="$LAST"
while [[ "$INTERRUPTED" == "0" ]]; do
  if [[ "$(now)" -ge "$TARGET" ]]; then
    break
  fi
  CYCLE=$(( CYCLE + 1 ))
  cycle_start="$(now)"
  at="$(iso "$cycle_start")"

  token=""
  token="$(issue_token 2>>"$LOG" || true)"
  if [[ -z "$token" ]]; then
    queue_json="$(json_obj "b:ok=0" "s:error=could not issue an owner token")"
    smoke_json="$queue_json"
  else
    queue_json="$(queue_mission "$token")"
    smoke_json="$(smoke_mission "$token")"
  fi
  if [[ "$NO_DOCKER" == "1" ]]; then
    containers_json="{}"
  else
    containers_json="$(sample_containers 2>>"$LOG" || echo '{}')"
  fi
  resources_json="$(sample_resources 2>>"$LOG" || echo '{}')"

  python3 - "$CYCLE" "$cycle_start" "$at" "$queue_json" "$smoke_json" "$containers_json" "$resources_json" >>"$CYCLES" <<'PY'
import json, sys
cycle, epoch, at, queue, smoke, containers, resources = sys.argv[1:8]
def load(value):
    try:
        return json.loads(value)
    except Exception:
        return {"unparsed": value}
row = {
    "cycle": int(cycle),
    "at": int(epoch),
    "atIso": at,
    "queue": load(queue),
    "smoke": load(smoke),
    "containers": load(containers),
    "resources": load(resources),
}
print(json.dumps(row, separators=(",", ":"), ensure_ascii=False))
PY

  write_state "$STARTED" "$TARGET" "$CYCLE" 0
  log "cycle $CYCLE queue=$(read_field "$queue_json" ok)/$(read_field "$queue_json" status) cloud=$(read_field "$smoke_json" ok) artifact=$(read_field "$smoke_json" artifactId) verification=$(read_field "$smoke_json" verificationId)"

  sleep_for=$(( INTERVAL_SECONDS - ( $(now) - cycle_start ) ))
  if [[ "$sleep_for" -lt 1 ]]; then
    sleep_for=1
  fi
  to_end=$(( TARGET - $(now) ))
  if [[ "$to_end" -lt "$sleep_for" ]]; then
    sleep_for="$to_end"
  fi
  if [[ "$sleep_for" -gt 0 && "$INTERRUPTED" == "0" ]]; then
    sleep "$sleep_for" || true
  fi
done

cleanup
probe_once
OUTCOME="complete"
if [[ "$INTERRUPTED" == "1" ]]; then
  # A signal is not the end of the window: leave the run resumable so a reboot
  # continues the same clock instead of failing the claim outright.
  OUTCOME="interrupted"
  write_state "$STARTED" "$TARGET" "$CYCLE" 0
  log "interrupted at cycle $CYCLE; $RUN_DIR stays resumable"
else
  write_state "$STARTED" "$TARGET" "$CYCLE" 1
fi
set +e
finalize "$OUTCOME"
rc=$?
set -e
log "verdict written: $RUN_DIR/summary.json"
exit "$rc"
