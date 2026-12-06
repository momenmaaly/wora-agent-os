#!/usr/bin/env bash
# Proof assertion for the 72-hour run: every mission inside the window must have
# an artifact and an outcome evidence record. Prints a summary and exits non-zero
# listing the missions that do not.
#
# Usage: scripts/alpha-evidence-check.sh [hours]   (default 72)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a; . ./.env; set +a
# These are for the API container, not the host Compose client.
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
HOURS="${1:-72}"
WS="${WORA_OS_WORKSPACE_ID:-}"
COMPOSE=(docker compose --env-file .env -f docker-compose.prod.yml)

"${COMPOSE[@]}" exec -T -e "WINDOW_HOURS=${HOURS}" -e "WINDOW_WS=${WS}" api \
  node --input-type=module <<'NODE'
import { DatabaseSync } from 'node:sqlite';

const hours = Number(process.env.WINDOW_HOURS ?? 72);
const workspace = (process.env.WINDOW_WS ?? '').trim();
const since = new Date(Date.now() - hours * 3_600_000).toISOString();
const db = new DatabaseSync(process.env.WORA_OS_DB ?? '/app/data/wora-os.db', { readOnly: true });
const rows = (workspace
  ? db.prepare('SELECT id, status, created_at, artifact_id, outcome_evidence FROM os_missions WHERE created_at >= ? AND workspace_id = ? ORDER BY created_at ASC').all(since, workspace)
  : db.prepare('SELECT id, status, created_at, artifact_id, outcome_evidence FROM os_missions WHERE created_at >= ? ORDER BY created_at ASC').all(since));

const hasEvidence = (row) => Boolean(row.outcome_evidence) && row.outcome_evidence !== '{}';
const missing = rows
  .filter((row) => !row.artifact_id || !hasEvidence(row))
  .map((row) => ({
    id: row.id, status: row.status, createdAt: row.created_at,
    artifact: Boolean(row.artifact_id), evidence: hasEvidence(row),
  }));
const byStatus = {};
for (const row of rows) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;

console.log(JSON.stringify({ windowHours: hours, since, workspace: workspace || '(all)', missions: rows.length, byStatus, missingEvidence: missing }, null, 2));
if (rows.length === 0) {
  console.error(`NOTE: no missions were created in the last ${hours}h; nothing to assert yet.`);
  process.exit(0);
}
if (missing.length > 0) {
  console.error(`FAIL: ${missing.length} of ${rows.length} mission(s) in the last ${hours}h have no artifact or no outcome evidence.`);
  process.exit(1);
}
console.log(`PASS: all ${rows.length} mission(s) in the last ${hours}h have an artifact and outcome evidence.`);
NODE
