#!/usr/bin/env bash
set -euo pipefail

# Installs the built local worker into ~/.wora and prints the exact startup
# command. It does not pair the device or create credentials; use the API/UI.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${WORA_LOCAL_INSTALL_DIR:-$HOME/.wora}"
mkdir -p "$DEST"
chmod 700 "$DEST"

command -v node >/dev/null || { echo "Node.js 22+ is required" >&2; exit 1; }
if [[ ! -f "$ROOT/dist/local-worker.mjs" ]]; then
  echo "Building the API package first..."
  (cd "$ROOT" && npm run build)
fi
install -m 700 "$ROOT/dist/local-worker.mjs" "$DEST/local-worker.mjs"
if [[ -d "$ROOT/node_modules/playwright-core" ]]; then
  mkdir -p "$DEST/node_modules"
  rm -rf "$DEST/node_modules/playwright-core"
  cp -R "$ROOT/node_modules/playwright-core" "$DEST/node_modules/playwright-core"
fi
cat > "$DEST/local-worker.env.example" <<ENV
WORA_API_URL=http://127.0.0.1:4000
WORA_DEVICE_ID=
WORA_DEVICE_TOKEN=
WORA_LOCAL_ROOT=$HOME/wora-local
WORA_LOCAL_CAPABILITIES=shell,fs.read,fs.write,fs.list,browser,desktop
WORA_BROWSER_EXECUTABLE_PATH=
WORA_LOCAL_POLL_MS=1000
ENV
chmod 600 "$DEST/local-worker.env.example"
echo "Installed $DEST/local-worker.mjs"
echo "Copy local-worker.env.example to local-worker.env, fill the pairing values, then run:"
echo "  set -a; . $DEST/local-worker.env; set +a; node $DEST/local-worker.mjs"
