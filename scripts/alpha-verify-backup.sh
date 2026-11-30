#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ "${1:-}" == "" || "${1:-}" == "--help" ]]; then
  echo "Usage: scripts/alpha-verify-backup.sh <backup-dir> [backup-expectations.json]" >&2
  exit 2
fi
BACKUP="$(cd "$1" && pwd)"
EXPECT="${2:-$BACKUP/backup-expectations.json}"
for file in mongo.archive os-data.tgz runtime-data.tgz redis-data.tgz mongo-data.tgz env.backup manifest.sha256; do
  [[ -s "$BACKUP/$file" ]] || { echo "Missing or empty backup file: $file" >&2; exit 1; }
done
[[ -s "$EXPECT" ]] || { echo "Missing backup expectations: $EXPECT. Regenerate the backup with scripts/alpha-backup.sh." >&2; exit 1; }
(cd "$BACKUP" && sha256sum -c manifest.sha256)
gzip -t "$BACKUP/mongo.archive"
for archive in os-data runtime-data redis-data mongo-data; do
  tar tzf "$BACKUP/${archive}.tgz" >/dev/null
done
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar xzf "$BACKUP/os-data.tgz" -C "$TMP"
DB="$TMP/wora-os.db"
[[ -s "$DB" ]] || { echo "Backup has no os-data/wora-os.db" >&2; exit 1; }
DB_PATH="$DB" EXPECT_PATH="$EXPECT" node --input-type=module > "$TMP/restore-read.json" <<'NODE'
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
const integrity = db.prepare('PRAGMA integrity_check').get();
const migrationVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
const count = (table) => {
  try { return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n); }
  catch { return null; }
};
const counts = {};
for (const table of [
  'os_missions', 'os_tasks', 'os_artifacts', 'os_research_dossiers', 'os_briefings',
  'os_capability_candidates', 'os_improvement_cycles', 'os_schema_migrations',
  'os_research_backlog', 'os_research_manifests', 'os_research_runs', 'os_research_cycles',
  'os_research_state', 'os_research_workspace_leases', 'os_research_daily_admissions',
  'os_autonomy_state', 'os_continuous_tests', 'os_settings',
]) counts[table] = count(table);

const latestMission = db.prepare('SELECT id, objective, status, created_at FROM os_missions ORDER BY created_at DESC, rowid DESC LIMIT 1').get() ?? null;
const latestResearchRun = db.prepare(`SELECT id, manifest_id, status, result, duration_ms, created_at, evidence, metrics, limitations
  FROM os_research_runs ORDER BY created_at DESC, rowid DESC LIMIT 1`).get() ?? null;
const latestResearchCycle = db.prepare(`SELECT id, status, reason, error, started_at, completed_at, created_at
  FROM os_research_cycles ORDER BY created_at DESC, rowid DESC LIMIT 1`).get() ?? null;
const budgetRow = db.prepare("SELECT value, workspace_id FROM os_settings WHERE key = 'execution_budget' ORDER BY updated_at DESC LIMIT 1").get();
let budget = null;
try { budget = budgetRow?.value ? JSON.parse(budgetRow.value) : null; } catch { budget = null; }
const control = db.prepare('SELECT workspace_id, enabled, reason, updated_at FROM os_autonomy_state ORDER BY updated_at DESC LIMIT 1').get() ?? null;
const worker = db.prepare('SELECT workspace_id, status, cycles, last_heartbeat_at, updated_at FROM os_continuous_tests ORDER BY last_heartbeat_at DESC LIMIT 1').get() ?? null;

const failures = [];
const assertEqual = (label, actual, expected) => {
  if (actual !== expected) failures.push(`${label}: expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
};
const migrationRows = counts.os_schema_migrations;
if (!integrity || String(integrity.integrity_check ?? '') !== 'ok') failures.push(`integrity_check: ${JSON.stringify(integrity)}`);
if (migrationRows !== null && migrationRows !== migrationVersion) failures.push(`migration rows ${migrationRows} do not match user_version ${migrationVersion}`);
if (!counts.os_missions && !counts.os_artifacts && !counts.os_research_runs) failures.push('restored database contains no missions, artifacts or research runs');

if (latestResearchRun) {
  if (!['completed', 'failed'].includes(String(latestResearchRun.status))) failures.push(`latest research run status is invalid: ${JSON.stringify(latestResearchRun.status)}`);
  if (!['supported', 'refuted', 'inconclusive'].includes(String(latestResearchRun.result))) failures.push(`latest research run result is invalid: ${JSON.stringify(latestResearchRun.result)}`);
  if (!(Number(latestResearchRun.duration_ms) >= 0)) failures.push(`latest research run duration is invalid: ${JSON.stringify(latestResearchRun.duration_ms)}`);
  try {
    const evidence = JSON.parse(String(latestResearchRun.evidence));
    if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) failures.push('latest research run evidence is not a JSON object');
  } catch { failures.push('latest research run evidence is not valid JSON'); }
  try {
    if (!Array.isArray(JSON.parse(String(latestResearchRun.metrics)))) failures.push('latest research run metrics is not a JSON array');
  } catch { failures.push('latest research run metrics is not valid JSON'); }
}
if (budget) {
  for (const field of ['maxResearchRuntimeMinutesPerDay', 'maxAiTokensPerDay', 'maxCostUsdPerDay', 'maxMissionsPerDay']) {
    if (!Number.isFinite(Number(budget[field]))) failures.push(`budget.${field} is not a finite number`);
  }
}

let expectations = null;
if (existsSync(process.env.EXPECT_PATH)) {
  try { expectations = JSON.parse(readFileSync(process.env.EXPECT_PATH, 'utf8')); }
  catch (error) { failures.push(`backup expectations are not valid JSON: ${error.message}`); }
}
if (!expectations) {
  failures.push('backup expectations are missing; exact restored values cannot be asserted');
} else {
  if (expectations.migrationVersion !== undefined) assertEqual('migrationVersion', migrationVersion, Number(expectations.migrationVersion));
  if (expectations.migrationRows !== undefined) assertEqual('migrationRows', migrationRows, Number(expectations.migrationRows));
  for (const [table, expected] of Object.entries(expectations.counts ?? {})) assertEqual(`counts.${table}`, counts[table], Number(expected));
  if (expectations.latestMission?.id !== undefined) assertEqual('latestMission.id', latestMission?.id ?? null, expectations.latestMission.id);
  if (expectations.latestMission?.status !== undefined) assertEqual('latestMission.status', latestMission?.status ?? null, expectations.latestMission.status);
  if (expectations.latestResearchRun?.id !== undefined) assertEqual('latestResearchRun.id', latestResearchRun?.id ?? null, expectations.latestResearchRun.id);
  if (expectations.latestResearchRun?.status !== undefined) assertEqual('latestResearchRun.status', latestResearchRun?.status ?? null, expectations.latestResearchRun.status);
  if (expectations.latestResearchRun?.result !== undefined) assertEqual('latestResearchRun.result', latestResearchRun?.result ?? null, expectations.latestResearchRun.result);
  const expectedDuration = expectations.latestResearchRun?.durationMs ?? expectations.latestResearchRun?.duration_ms;
  if (expectedDuration !== undefined) assertEqual('latestResearchRun.durationMs', Number(latestResearchRun?.duration_ms ?? -1), Number(expectedDuration));
  if (expectations.latestResearchCycle?.id !== undefined) assertEqual('latestResearchCycle.id', latestResearchCycle?.id ?? null, expectations.latestResearchCycle.id);
  if (expectations.latestResearchCycle?.status !== undefined) assertEqual('latestResearchCycle.status', latestResearchCycle?.status ?? null, expectations.latestResearchCycle.status);
  if (expectations.latestResearchCycle?.reason !== undefined) assertEqual('latestResearchCycle.reason', latestResearchCycle?.reason ?? null, expectations.latestResearchCycle.reason);
  if (expectations.budget?.maxResearchRuntimeMinutesPerDay !== undefined) assertEqual('budget.maxResearchRuntimeMinutesPerDay', Number(budget?.maxResearchRuntimeMinutesPerDay ?? -1), Number(expectations.budget.maxResearchRuntimeMinutesPerDay));
  if (expectations.budget?.maxAiTokensPerDay !== undefined) assertEqual('budget.maxAiTokensPerDay', Number(budget?.maxAiTokensPerDay ?? -1), Number(expectations.budget.maxAiTokensPerDay));
  const expectedControlWorkspace = expectations.control?.workspaceId ?? expectations.control?.workspace_id;
  if (expectedControlWorkspace !== undefined) assertEqual('control.workspaceId', control?.workspace_id ?? null, expectedControlWorkspace);
  if (expectations.control?.enabled !== undefined) assertEqual('control.enabled', control ? Number(control.enabled) : null, Number(expectations.control.enabled));
  const expectedWorkerWorkspace = expectations.worker?.workspaceId ?? expectations.worker?.workspace_id;
  if (expectedWorkerWorkspace !== undefined) assertEqual('worker.workspaceId', worker?.workspace_id ?? null, expectedWorkerWorkspace);
  if (expectations.worker?.status !== undefined) assertEqual('worker.status', worker?.status ?? null, expectations.worker.status);
  const expectedHeartbeat = expectations.worker?.lastHeartbeatAt ?? expectations.worker?.last_heartbeat_at;
  if (expectedHeartbeat !== undefined) assertEqual('worker.lastHeartbeatAt', worker?.last_heartbeat_at ?? null, expectedHeartbeat);
}

const result = {
  restoredDatabase: true, integrity, migrationVersion, migrationRows, counts,
  latestMission, latestResearchRun, latestResearchCycle, budget, control, worker,
  expectationsPath: process.env.EXPECT_PATH, expectationsChecked: Boolean(expectations), failures,
};
console.log(JSON.stringify(result, null, 2));
db.close();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(5);
}
NODE
mkdir -p "$TMP/workspace"
BOOT_SCRIPT="$ROOT/api-server/src/scripts/verify-backup-boot.ts"
BOOT_DIST="$ROOT/api-server/dist/verify-backup-boot.mjs"
TSX="$ROOT/api-server/node_modules/.bin/tsx"
if [[ -f "$BOOT_DIST" ]]; then
  BOOT_CMD=(node "$BOOT_DIST")
elif [[ -x "$TSX" ]]; then
  BOOT_CMD=("$TSX" "$BOOT_SCRIPT")
else
  echo "Isolated boot requires api-server/dist/verify-backup-boot.mjs or api-server/node_modules/.bin/tsx; build or install dependencies before verifying a backup." >&2
  exit 6
fi
WORKSPACE_ID="$(node -e 'const fs=require("node:fs"); const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(String(value.workspaceId ?? ""));' "$EXPECT")"
BOOT_JSON="$TMP/backup-boot.json"
if ! WORA_OS_DB="$DB" WORA_OS_ROLE=worker WORA_WORKSPACE="$TMP/workspace" WORA_BACKUP_WORKSPACE_ID="$WORKSPACE_ID" "${BOOT_CMD[@]}" > "$BOOT_JSON" 2> "$TMP/backup-boot.err"; then
  cat "$TMP/backup-boot.err" >&2
  echo "Isolated application boot against restored data failed." >&2
  exit 7
fi
node -e 'const fs=require("node:fs"); const boot=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const restore=JSON.parse(fs.readFileSync(process.argv[2],"utf8")); if (!boot.ok) { console.error(JSON.stringify(boot.failures ?? boot, null, 2)); process.exit(8); } console.log(JSON.stringify({restoreRead:restore,boot:{ok:boot.ok,workspaceId:boot.workspaceId,databaseStatus:boot.databaseStatus,overall:boot.overall,control:boot.control,migrationVersion:boot.migrationVersion,counts:boot.counts,operations:boot.operations}}, null, 2));' "$BOOT_JSON" "$TMP/restore-read.json"
echo "Backup integrity, restore-read and isolated application boot passed: $BACKUP"
