#!/usr/bin/env bash
# Deploy the latest version from GitHub:  sudo /opt/flexo-chat/deploy/update.sh
set -euo pipefail
APP_DIR=/opt/flexo-chat
BRANCH="${BRANCH:-main}"
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo."; exit 1; }

echo "Backing up first…"
"$APP_DIR/deploy/backup.sh"

OLD=$(sudo -u flexo git -C "$APP_DIR" rev-parse --short HEAD)
sudo -u flexo git -C "$APP_DIR" fetch --quiet origin "$BRANCH"
sudo -u flexo git -C "$APP_DIR" reset --quiet --hard "origin/$BRANCH"
NEW=$(sudo -u flexo git -C "$APP_DIR" rev-parse --short HEAD)
if [ "$OLD" = "$NEW" ] && [ "${FORCE:-0}" != 1 ]; then echo "Already up to date ($NEW)."; exit 0; fi
chmod +x "$APP_DIR"/deploy/*.sh

echo "Updating $OLD → $NEW (building, the chat stays up meanwhile)…"
sudo -u flexo bash -c "cd '$APP_DIR' && npm ci --no-audit --no-fund && npm run build"
install -m 644 "$APP_DIR/deploy/flexo-chat.service" /etc/systemd/system/flexo-chat.service
systemctl daemon-reload
systemctl restart flexo-chat
for _ in $(seq 1 20); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/healthz >/dev/null && echo "Updated to $NEW and running." || {
  echo "The app did not come back. Recent logs:"; journalctl -u flexo-chat -n 40 --no-pager; exit 1; }
