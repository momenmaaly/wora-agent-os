#!/usr/bin/env bash
# Repeatable, non-destructive WORA Personal soak.
# Defaults to a temporary file-backed SQLite database; it never touches os-data.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/api-server"
exec npm run soak -- "$@"
