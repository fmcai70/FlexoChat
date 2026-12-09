#!/usr/bin/env bash
# Restore Flexo Chat from a backup archive.
#   sudo /opt/flexo-chat/deploy/restore.sh /var/backups/flexo-chat/flexo-2026-12-09_0200.tar.gz
#   sudo /opt/flexo-chat/deploy/restore.sh latest-offsite     # newest archive from OneDrive + all uploads
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/flexo-chat}"
REMOTE="${BACKUP_REMOTE:-onedrive:FlexoChatBackup}"
SRC="${1:?Give a backup .tar.gz path, or latest-offsite}"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

if [ "$SRC" = latest-offsite ]; then
  NAME=$(rclone lsf "$REMOTE/db" --include 'flexo-*.tar.gz' | sort | tail -1)
  [ -n "$NAME" ] || { echo "No archives found in $REMOTE/db"; exit 1; }
  echo "Downloading $NAME…"
  rclone copy "$REMOTE/db/$NAME" "$WORK"
  SRC="$WORK/$NAME"
  RESTORE_UPLOADS=1
fi
[ -f "$SRC" ] || { echo "Not found: $SRC"; exit 1; }

read -r -p "This replaces the current chat database with $(basename "$SRC"). Continue? [y/N] " ok
[ "$ok" = y ] || [ "$ok" = Y ] || exit 1

mkdir -p "$WORK/x"
tar -xzf "$SRC" -C "$WORK/x"
sqlite3 "$WORK/x/chat.db" "PRAGMA integrity_check" | grep -qx ok || { echo "Archive database is damaged"; exit 1; }

systemctl stop flexo-chat
# Keep the current data just in case.
SAFETY="$DATA_DIR/../flexo-chat-before-restore-$(date +%F_%H%M)"
mkdir -p "$SAFETY"
cp -p "$DATA_DIR"/chat.db* "$SAFETY"/ 2>/dev/null || true
rm -f "$DATA_DIR"/chat.db-wal "$DATA_DIR"/chat.db-shm
cp -p "$WORK/x"/* "$DATA_DIR"/
if [ "${RESTORE_UPLOADS:-0}" = 1 ]; then
  echo "Downloading uploaded files…"
  rclone copy "$REMOTE/uploads" "$DATA_DIR/uploads" --transfers 8
fi
chown -R flexo:flexo "$DATA_DIR"
systemctl start flexo-chat
echo "Restored. Previous database kept in $SAFETY"
