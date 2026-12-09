#!/usr/bin/env bash
# Flexo Chat — one-time setup for a fresh Ubuntu 24.04 VPS. Safe to re-run.
#
# Run as root:
#   DOMAIN=chat.flexo.com.ph ADMIN_EMAIL=you@flexo.com.ph \
#   REPO=git@github.com:fmcai70/FlexoChat.git bash setup-vps.sh
#
# Optional: EMAIL_DOMAIN (default: the part after @ in ADMIN_EMAIL), BRANCH (default main).
set -euo pipefail

DOMAIN="${DOMAIN:?Set DOMAIN, e.g. chat.flexo.com.ph}"
ADMIN_EMAIL="${ADMIN_EMAIL:?Set ADMIN_EMAIL, the email of the first admin}"
REPO="${REPO:?Set REPO, e.g. git@github.com:fmcai70/FlexoChat.git}"
BRANCH="${BRANCH:-main}"
EMAIL_DOMAIN="${EMAIL_DOMAIN:-${ADMIN_EMAIL#*@}}"

APP_DIR=/opt/flexo-chat
DATA_DIR=/var/lib/flexo-chat
BACKUP_DIR=/var/backups/flexo-chat
ENV_FILE=/etc/flexo-chat.env

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Run this as root (sudo -i)."; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || echo "Warning: written for Ubuntu 24.04, this is ${PRETTY_NAME:-unknown}."

export DEBIAN_FRONTEND=noninteractive

step "System updates, time zone and basic tools"
timedatectl set-timezone Asia/Manila || true
apt-get update -y
apt-get upgrade -y
apt-get install -y curl git ufw fail2ban unattended-upgrades sqlite3 rclone ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban

step "Swap file (helps during builds)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

step "Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

step "Caddy (web server with automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

step "Firewall: allow SSH, HTTP and HTTPS only"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

step "App user and folders"
id flexo >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash flexo
install -d -o flexo -g flexo -m 750 "$DATA_DIR"
install -d -o root -g root -m 700 "$BACKUP_DIR"
install -d -o flexo -g flexo "$APP_DIR"

step "GitHub access (read-only deploy key)"
KEY=/home/flexo/.ssh/id_ed25519
if [ ! -f "$KEY" ]; then
  sudo -u flexo mkdir -p /home/flexo/.ssh
  sudo -u flexo ssh-keygen -t ed25519 -N '' -C "flexo-chat-vps" -f "$KEY" -q
fi
sudo -u flexo bash -c 'ssh-keyscan -t ed25519 github.com >> ~/.ssh/known_hosts 2>/dev/null; sort -u -o ~/.ssh/known_hosts ~/.ssh/known_hosts'
if ! sudo -u flexo git ls-remote "$REPO" >/dev/null 2>&1; then
  echo
  echo "This server can't read the GitHub repository yet. Add this deploy key:"
  echo "  GitHub → the repository → Settings → Deploy keys → Add deploy key"
  echo "  Title: flexo-chat-vps   (leave 'Allow write access' unticked)"
  echo
  cat "$KEY.pub"
  echo
  echo "Then run this script again."
  exit 2
fi

step "Download the app"
if [ -d "$APP_DIR/.git" ]; then
  sudo -u flexo git -C "$APP_DIR" fetch --quiet origin "$BRANCH"
  sudo -u flexo git -C "$APP_DIR" checkout --quiet "$BRANCH"
  sudo -u flexo git -C "$APP_DIR" reset --quiet --hard "origin/$BRANCH"
else
  sudo -u flexo git clone --quiet --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
chmod +x "$APP_DIR"/deploy/*.sh

step "Settings ($ENV_FILE)"
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
DATA_DIR=$DATA_DIR
ALLOWED_EMAIL_DOMAIN=$EMAIL_DOMAIN
ADMIN_EMAIL=$ADMIN_EMAIL
REQUIRE_APPROVAL=true
MAX_UPLOAD_MB=25
EOF
fi
chown root:flexo "$ENV_FILE"
chmod 640 "$ENV_FILE"

step "Install and build (a few minutes)"
sudo -u flexo bash -c "cd '$APP_DIR' && npm ci --no-audit --no-fund && npm run build"

step "Start Flexo Chat as a service"
install -m 644 "$APP_DIR/deploy/flexo-chat.service" /etc/systemd/system/flexo-chat.service
install -m 644 "$APP_DIR/deploy/flexo-backup.service" /etc/systemd/system/flexo-backup.service
install -m 644 "$APP_DIR/deploy/flexo-backup.timer" /etc/systemd/system/flexo-backup.timer
systemctl daemon-reload
systemctl enable --now flexo-chat
systemctl restart flexo-chat
systemctl enable --now flexo-backup.timer

step "HTTPS for $DOMAIN"
sed "s/__DOMAIN__/$DOMAIN/" "$APP_DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

step "Checks"
for _ in $(seq 1 20); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/healthz && echo "  ← app is running"
PUBLIC_IP=$(curl -fsS -4 https://api.ipify.org || echo "?")
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')
echo "Server IP: $PUBLIC_IP   $DOMAIN points to: ${DNS_IP:-nothing yet}"
if [ "$PUBLIC_IP" != "$DNS_IP" ]; then
  echo "DNS is not pointing here yet. Add an A record 'chat' → $PUBLIC_IP at your DNS provider."
  echo "Caddy will fetch the HTTPS certificate automatically once it does."
fi

cat <<EOF

Done. Next:
  1. Open https://$DOMAIN and create the first account with $ADMIN_EMAIL (it becomes admin).
  2. Connect OneDrive for off-site backups:  sudo -u root rclone config   (see DEPLOY.md)
  3. Check everything any time:              sudo $APP_DIR/deploy/status.sh
EOF
