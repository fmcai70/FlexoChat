#!/usr/bin/env bash
# Flexo Chat backup: database + secrets every night, uploads copied off-site.
#   Local:     /var/backups/flexo-chat/flexo-YYYY-MM-DD_HHMM.tar.gz  (14 daily + first of each month for 12 months)
#   Off-site:  rclone remote "onedrive:" (if configured) → FlexoChatBackup/{db,uploads}
# Run as root. The systemd timer runs it nightly; run it by hand before upgrades.
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/flexo-chat}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/flexo-chat}"
REMOTE="${BACKUP_REMOTE:-onedrive:FlexoChatBackup}"
STAMP=$(date +%F_%H%M)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$BACKUP_DIR"

# Consistent copy of the live database (safe while the app is running).
sqlite3 "$DATA_DIR/chat.db" "VACUUM INTO '$WORK/chat.db'"
sqlite3 "$WORK/chat.db" "PRAGMA integrity_check" | grep -qx ok || { echo "Backup copy failed integrity check"; exit 1; }
# Secrets: without these every user is signed out and file links break after a restore.
for f in "$DATA_DIR"/*; do
  [ -f "$f" ] && case "$(basename "$f")" in chat.db*) ;; *) cp -p "$f" "$WORK/" ;; esac
done

ARCHIVE="$BACKUP_DIR/flexo-$STAMP.tar.gz"
tar -czf "$ARCHIVE" -C "$WORK" .
chmod 600 "$ARCHIVE"
echo "Saved $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"

# Keep the 14 newest daily archives plus the first archive of each month for a year.
mapfile -t ALL < <(ls -1 "$BACKUP_DIR"/flexo-*.tar.gz 2>/dev/null | sort -r)
declare -A MONTH_KEEP=()
for f in $(printf '%s\n' "${ALL[@]}" | sort); do
  m=$(basename "$f" | cut -c7-13)            # YYYY-MM
  [ -z "${MONTH_KEEP[$m]:-}" ] && MONTH_KEEP[$m]=$f
done
i=0
for f in "${ALL[@]}"; do
  i=$((i + 1))
  [ $i -le 14 ] && continue
  m=$(basename "$f" | cut -c7-13)
  if [ "${MONTH_KEEP[$m]}" = "$f" ] && [ "$(basename "$f" | cut -c7-16)" \> "$(date -d '-12 months' +%F)" ]; then continue; fi
  rm -f "$f"
done

# Off-site copy (skipped until OneDrive is connected with `rclone config`).
if rclone listremotes 2>/dev/null | grep -q "^${REMOTE%%:*}:$"; then
  rclone copy "$ARCHIVE" "$REMOTE/db" --quiet
  # Uploads are never changed once saved, so copying only adds new files.
  rclone copy "$DATA_DIR/uploads" "$REMOTE/uploads" --quiet --transfers 4
  # Off-site daily database copies older than 60 days are removed (monthly ones stay locally).
  rclone delete "$REMOTE/db" --min-age 60d --quiet || true
  echo "Copied to $REMOTE"
else
  echo "Off-site copy skipped: no '${REMOTE%%:*}' rclone remote yet (see DEPLOY.md)."
fi
date -Iseconds > "$BACKUP_DIR/last-success"
