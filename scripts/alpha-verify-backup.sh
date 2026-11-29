#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ "${1:-}" == "" || "${1:-}" == "--help" ]]; then
  echo "Usage: scripts/alpha-verify-backup.sh <backup-dir>" >&2
  exit 2
fi
BACKUP="$(cd "$1" && pwd)"
for file in mongo.archive os-data.tgz runtime-data.tgz redis-data.tgz mongo-data.tgz env.backup manifest.sha256; do
  [[ -s "$BACKUP/$file" ]] || { echo "Missing or empty backup file: $file" >&2; exit 1; }
done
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
DB_PATH="$DB" node --input-type=module <<'NODE'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.DB_PATH);
const counts = {};
for (const table of ['os_missions', 'os_tasks', 'os_artifacts', 'os_research_dossiers', 'os_briefings', 'os_capability_candidates', 'os_improvement_cycles']) {
  try { counts[table] = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n); }
  catch { counts[table] = null; }
}
const mission = db.prepare('SELECT id, objective, status FROM os_missions ORDER BY created_at DESC LIMIT 1').get();
const dossier = db.prepare("SELECT id, name, created_at FROM os_artifacts WHERE kind = 'research-dossier' ORDER BY created_at DESC LIMIT 1").get();
console.log(JSON.stringify({ restoredDatabase: true, counts, latestMission: mission ?? null, latestDossier: dossier ?? null }, null, 2));
if (!counts.os_missions && !counts.os_artifacts) process.exit(3);
NODE
echo "Backup integrity and restore-read check passed: $BACKUP"
