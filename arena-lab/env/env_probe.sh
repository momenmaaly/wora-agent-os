#!/usr/bin/env bash
# Environment probe for the ARENA capability assessment.
# Writes machine-readable facts; prints nothing it has not measured.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
OUT="$DIR/env_probe.json"
TMP="$(mktemp)"

have() { command -v "$1" >/dev/null 2>&1 && echo true || echo false; }
net() { # net <url> -> seconds or "unreachable"
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "$1" 2>/dev/null)
  if [ -n "$code" ] && [ "$code" != "000" ]; then echo "\"http_$code\""; else echo '"unreachable"'; fi
}

cat > "$TMP" <<JSON
{
  "probed_utc": "$(date -u +%FT%TZ)",
  "host": {
    "kernel": "$(uname -sr)",
    "arch": "$(uname -m)",
    "cpus": $(nproc),
    "memory_kb": $(awk '/MemTotal/ {print $2}' /proc/meminfo),
    "disk_free_kb": $(df -k --output=avail /home/user | tail -1 | tr -d ' '),
    "user": "$(id -un)"
  },
  "toolchain": {
    "node": "$(node -v 2>/dev/null || echo missing)",
    "npm": "$(npm -v 2>/dev/null || echo missing)",
    "python3": "$(python3 -V 2>&1 | awk '{print $2}')",
    "pip": "$(pip3 -V 2>/dev/null | awk '{print $2}' || echo missing)",
    "git": "$(git --version | awk '{print $3}')",
    "gh": "$(gh --version 2>/dev/null | head -1 | awk '{print $3}' || echo missing)",
    "numpy_in_venv": "$("$DIR/../.venv/bin/python" -c 'import numpy;print(numpy.__version__)' 2>/dev/null || echo missing)"
  },
  "binaries": {
    "curl": $(have curl), "jq": $(have jq), "rg": $(have rg), "make": $(have make),
    "gcc": $(have gcc), "docker": $(have docker), "sqlite3": $(have sqlite3),
    "git": $(have git), "gh": $(have gh), "ssh": $(have ssh)
  },
  "network": {
    "github_api": $(net https://api.github.com),
    "npm_registry": $(net https://registry.npmjs.org),
    "pypi": $(net https://pypi.org/simple/),
    "arxiv": $(net https://arxiv.org),
    "example_com": $(net https://example.com)
  },
  "git_context": {
    "branch": "$(git -C "$ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)",
    "head": "$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)",
    "remote": "$(git -C "$ROOT" remote get-url origin 2>/dev/null || echo none)",
    "worktree_clean": "$(test -z "$(git -C "$ROOT" status --porcelain 2>/dev/null)" && echo true || echo false)"
  }
}
JSON

python3 -c "import json,sys; json.load(open('$TMP')); print('probe json valid')" || { echo "INVALID JSON"; exit 1; }
mv "$TMP" "$OUT"
cat "$OUT"
