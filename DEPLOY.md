# Deploying Flexo Chat

Target: **Hostinger KVM 1 · Ubuntu 24.04 · Malaysia · https://chat.flexo.com.ph**

```
Browser ──HTTPS──▶ Caddy (ports 80/443, automatic Let's Encrypt)
                     └──▶ Flexo Chat (Node.js, 127.0.0.1:3000, runs as user "flexo")
                              └── /var/lib/flexo-chat  (chat.db, uploads/, secrets)
Nightly 2:00 AM ──▶ /var/backups/flexo-chat  +  OneDrive (FlexoChatBackup/)
```

| What | Where on the server |
|---|---|
| App code | `/opt/flexo-chat` (from GitHub) |
| Data | `/var/lib/flexo-chat` |
| Settings | `/etc/flexo-chat.env` |
| Local backups | `/var/backups/flexo-chat` |
| Logs | `journalctl -u flexo-chat` |

---

## 1. Buy and create the VPS (Hostinger)

1. Order **KVM 1**, location **Malaysia**. Skip the paid *Daily auto-backup* add-on.
2. Operating system: **Plain OS → Ubuntu 24.04**. No control panel, no apps.
3. Set a **long root password** and keep it in your password manager.
4. **SSH key**: paste the public key from this PC (see step 2) if the setup offers it.
   You can also add it later in hPanel → VPS → *Settings → SSH keys*.
5. Note the server's **IP address** (VPS overview page). It is a dedicated IP that
   doesn't change.

## 2. SSH key on this PC (once)

In PowerShell:

```powershell
ssh-keygen -t ed25519 -C "flexo-admin"
```

Press Enter for the default location and choose a passphrase. Then show the public key:

```powershell
Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub
```

Copy the whole line into Hostinger (step 1.4). Test:

```powershell
ssh root@YOUR_SERVER_IP
```

## 3. Point the subdomain at the server (dotPH)

In the DNS manager for `flexo.com.ph` (dotPH, or wherever the nameservers point):

| Type | Host | Value | TTL |
|---|---|---|---|
| A | `chat` | `YOUR_SERVER_IP` | default |

Don't touch the other records (especially **MX**, which runs company email).
Check from PowerShell after a few minutes: `Resolve-DnsName chat.flexo.com.ph`.

## 4. Run the setup script

Copy the script from this PC to the server (PowerShell, in the project folder):

```powershell
scp deploy\setup-vps.sh root@YOUR_SERVER_IP:/root/
```

Then on the server:

```bash
DOMAIN=chat.flexo.com.ph ADMIN_EMAIL=your.name@flexo.com.ph \
REPO=git@github.com:fmcai70/FlexoChat.git bash /root/setup-vps.sh
```

The **first run stops** and prints a *deploy key*. Add it on GitHub:
**FlexoChat repository → Settings → Deploy keys → Add deploy key**, title
`flexo-chat-vps`, leave *Allow write access* **unticked**. Then run the same command
again. It takes about 5 minutes and is safe to re-run.

What it does: updates Ubuntu and turns on automatic security updates, sets the time
zone to Manila, adds a 2 GB swap file, installs Node.js 22, Caddy, fail2ban and rclone,
enables the firewall (SSH, 80, 443 only), creates the `flexo` user, downloads and builds
the app, starts it as a service, enables nightly backups and configures HTTPS.

## 5. Create the admin account

Open **https://chat.flexo.com.ph** → *Create an account* with the `ADMIN_EMAIL` you used.
That account becomes the admin straight away. Everyone else who signs up
(only `@flexo.com.ph` addresses are accepted) waits until an admin approves them in
**👥 Manage people**.

## 6. Connect OneDrive for off-site backups (once)

The server has no browser, so the sign-in happens on this PC.

1. On **this PC**, download rclone for Windows from <https://rclone.org/downloads/>,
   unzip it, and in that folder run `.\rclone.exe authorize "onedrive"`. Sign in to
   the company OneDrive in the browser that opens. Copy the token text it prints
   (everything between the `--->` and `<---` lines).
2. On the **server**: `rclone config` → `n` (new remote) → name **`onedrive`** →
   storage **onedrive** → leave client id/secret empty → region **global** →
   *Edit advanced config?* **n** → *Use web browser to automatically authenticate?* **n** →
   paste the token from step 1 → choose **OneDrive Personal or Business** →
   pick the drive → confirm → **q** to quit.
3. Test: `sudo /opt/flexo-chat/deploy/backup.sh` should end with
   `Copied to onedrive:FlexoChatBackup`.

Treat the OneDrive token like a password: anyone with it can read the backups.

---

## Everyday operations (all as root / with sudo)

| Task | Command |
|---|---|
| Health report | `sudo /opt/flexo-chat/deploy/status.sh` |
| Deploy the latest version from GitHub | `sudo /opt/flexo-chat/deploy/update.sh` |
| Backup now | `sudo /opt/flexo-chat/deploy/backup.sh` |
| Restart the app | `sudo systemctl restart flexo-chat` |
| Live logs | `sudo journalctl -u flexo-chat -f` |
| Change settings | `sudo nano /etc/flexo-chat.env` then restart the app |

`update.sh` backs up first, downloads the new version, builds it while the chat keeps
running, then restarts (about 5 seconds of downtime) and checks it came back.

### Restore

- From a local archive:
  `sudo /opt/flexo-chat/deploy/restore.sh /var/backups/flexo-chat/flexo-2026-12-09_0200.tar.gz`
- Server lost? Create a new VPS, do steps 1–4 and 6, then
  `sudo /opt/flexo-chat/deploy/restore.sh latest-offsite`
  (downloads the newest database from OneDrive plus all uploaded files).
- The current database is kept in `/var/lib/flexo-chat-before-restore-…` just in case.

**Test a restore once after go-live, then every few months.**

### Monthly check (5 minutes)

Run `status.sh` and look at:

- **Memory** regularly above ~70% or **disk** above ~80% → upgrade the plan in hPanel
  (VPS → ⋮ → Upgrade; data is kept). Back up first.
- **Last backup** is from last night, and OneDrive's `FlexoChatBackup` folder has new files.
- *reboot recommended* → `sudo reboot` outside working hours (the app restarts by itself).
- Manage people: disable accounts of staff who have left.

### Before a Hostinger plan upgrade

Run `backup.sh`, take a snapshot in hPanel, then upgrade outside working hours.

---

## Settings (`/etc/flexo-chat.env`)

| Setting | Meaning |
|---|---|
| `ALLOWED_EMAIL_DOMAIN` | Only these addresses can sign up (`flexo.com.ph`) |
| `ADMIN_EMAIL` | Who can claim the first admin account |
| `REQUIRE_APPROVAL` | `true` = new sign-ups wait for an admin |
| `MAX_UPLOAD_MB` | Largest file people can share (keep Caddy's `max_size` a bit above it) |
| `HOST`, `PORT` | Where the app listens; keep `127.0.0.1` so only Caddy can reach it |
| `DATA_DIR` | Data folder |
| `TOKEN_TTL` | How long people stay signed in (default `30d`) |

## Security notes

- The app is only reachable through Caddy over HTTPS. Port 3000 is closed by the firewall
  and only listens locally.
- Logins are rate-limited (per network and per email). fail2ban blocks SSH password guessing.
- Once your SSH key works, consider turning off SSH passwords:
  set `PasswordAuthentication no` in `/etc/ssh/sshd_config.d/50-cloud-init.conf`
  (or `/etc/ssh/sshd_config`), then `systemctl reload ssh`. Keep Hostinger's browser
  terminal (hPanel) as the fallback.
- Ubuntu installs security updates automatically every day.
