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

# Capture exact expectations before pausing services so the restore check can
# assert values instead of only printing counts.
"${COMPOSE[@]}" exec -T api node --input-type=module > "$OUT/backup-expectations.json" <<'NODE'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.WORA_OS_DB ?? '/app/data/wora-os.db', { readOnly: true });
const count = (table) => {
  try { return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n); }
  catch { return null; }
};
const latestMission = db.prepare('SELECT id, workspace_id, objective, status, created_at FROM os_missions ORDER BY created_at DESC, rowid DESC LIMIT 1').get();
const workspaceId = latestMission?.workspace_id
  ?? db.prepare('SELECT workspace_id FROM os_research_runs ORDER BY created_at DESC LIMIT 1').get()?.workspace_id
  ?? db.prepare('SELECT workspace_id FROM os_settings ORDER BY updated_at DESC LIMIT 1').get()?.workspace_id
  ?? '';
const latestRun = db.prepare(`SELECT id, status, result, duration_ms, created_at, evidence, metrics, limitations
  FROM os_research_runs ORDER BY created_at DESC, rowid DESC LIMIT 1`).get();
const latestCycle = db.prepare(`SELECT id, status, reason, error, started_at, completed_at, created_at
  FROM os_research_cycles ORDER BY created_at DESC, rowid DESC LIMIT 1`).get();
const budgetRow = db.prepare("SELECT value, workspace_id FROM os_settings WHERE key = 'execution_budget' ORDER BY updated_at DESC LIMIT 1").get();
const control = db.prepare('SELECT workspace_id, enabled, reason, updated_at FROM os_autonomy_state ORDER BY updated_at DESC LIMIT 1').get();
const worker = db.prepare('SELECT workspace_id, status, cycles, last_heartbeat_at, updated_at FROM os_continuous_tests ORDER BY last_heartbeat_at DESC LIMIT 1').get();
let budget = null;
try { budget = budgetRow?.value ? JSON.parse(budgetRow.value) : null; } catch { budget = null; }
console.log(JSON.stringify({
  schemaVersion: '1.0',
  generatedAt: new Date().toISOString(),
  workspaceId,
  migrationVersion: Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0),
  migrationRows: count('os_schema_migrations'),
  counts: {
    os_missions: count('os_missions'), os_tasks: count('os_tasks'), os_artifacts: count('os_artifacts'),
    os_research_backlog: count('os_research_backlog'), os_research_manifests: count('os_research_manifests'),
    os_research_runs: count('os_research_runs'), os_research_cycles: count('os_research_cycles'),
    os_research_state: count('os_research_state'), os_research_workspace_leases: count('os_research_workspace_leases'),
    os_research_daily_admissions: count('os_research_daily_admissions'), os_autonomy_state: count('os_autonomy_state'),
    os_continuous_tests: count('os_continuous_tests'), os_settings: count('os_settings'),
  },
  latestResearchRun: latestRun ?? null,
  latestResearchCycle: latestCycle ?? null,
  budget,
  control: control ?? null,
  worker: worker ?? null,
}, null, 2));
NODE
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
  [[ -f backup-expectations.json ]] && FILES+=(backup-expectations.json)
  sha256sum "${FILES[@]}" > manifest.sha256
)
"${COMPOSE[@]}" start mongo redis runtime-docker client
"${COMPOSE[@]}" up -d --no-deps api os-worker nginx
echo "Backup complete: $OUT"
echo "This backup contains secrets and private runtime data. Keep it encrypted and offline."
