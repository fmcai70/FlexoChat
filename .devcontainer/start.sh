#!/usr/bin/env bash
# Runs every time the codespace starts: launch Flexo Chat in the background on port 3000.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p server/data
if curl -fsS http://localhost:3000/healthz >/dev/null 2>&1; then
  echo "Flexo Chat is already running."
  exit 0
fi
export TRUST_PROXY=true   # Codespaces forwards traffic through its own proxy
# setsid fully detaches the app so it keeps running after this script ends.
if [ ! -f client/dist/index.html ]; then
  echo "App not built yet, building now…"
  { [ -d node_modules ] || npm ci; } && npm run build || { echo "Build failed, see output above."; exit 1; }
fi
setsid nohup npm start > server/data/preview.log 2>&1 < /dev/null &
disown || true
for _ in $(seq 1 30); do
  curl -fsS http://localhost:3000/healthz >/dev/null 2>&1 && break
  sleep 1
done
if ! curl -fsS http://localhost:3000/healthz >/dev/null 2>&1; then
  echo "Flexo Chat did not start. Last log lines:"; tail -20 server/data/preview.log; exit 1
fi
# Try to make the preview link shareable (works if the codespace token allows it).
if [ -n "${CODESPACE_NAME:-}" ] && command -v gh >/dev/null; then
  gh codespace ports visibility 3000:public -c "$CODESPACE_NAME" >/dev/null 2>&1 \
    && echo "Port 3000 set to Public." \
    || echo "Set port 3000 to Public in the Ports tab to share the link."
fi
echo "Flexo Chat preview: https://${CODESPACE_NAME:-<codespace>}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
