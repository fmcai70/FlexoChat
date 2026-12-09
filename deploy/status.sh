#!/usr/bin/env bash
# Quick health report:  sudo /opt/flexo-chat/deploy/status.sh
DATA_DIR=/var/lib/flexo-chat
line() { printf '%-16s %s\n' "$1" "$2"; }
line "App:" "$(systemctl is-active flexo-chat) $(curl -fsS http://127.0.0.1:3000/healthz 2>/dev/null || echo '(health check failed)')"
line "Web server:" "$(systemctl is-active caddy)"
line "Memory:" "$(free -m | awk '/Mem:/{printf "%d of %d MB used (%d%%)", $3, $2, $3*100/$2}')"
line "Disk:" "$(df -h / | awk 'NR==2{print $3" of "$2" used ("$5")"}')"
line "Chat data:" "database $(du -sh $DATA_DIR/chat.db 2>/dev/null | cut -f1), uploads $(du -sh $DATA_DIR/uploads 2>/dev/null | cut -f1)"
line "Users:" "$(sqlite3 $DATA_DIR/chat.db "SELECT COUNT(*) FILTER (WHERE status='active') || ' active, ' || COUNT(*) FILTER (WHERE status='pending') || ' waiting for approval' FROM users" 2>/dev/null)"
line "Last backup:" "$(cat /var/backups/flexo-chat/last-success 2>/dev/null || echo never)"
line "Next backup:" "$(systemctl list-timers flexo-backup.timer --no-legend 2>/dev/null | awk '{print $1, $2, $3}')"
line "Updates:" "$( [ -f /var/run/reboot-required ] && echo 'security updates installed, reboot recommended' || echo 'no reboot needed')"
line "Load (1/5/15m):" "$(cut -d' ' -f1-3 /proc/loadavg)"
