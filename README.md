# Flexo Chat

An internal, Slack-style messaging app for the company. It has real-time channels, private channels, direct messages, threads, reactions, file sharing, @mentions, search, presence, and desktop notifications.

**Stack:** Node.js 22 + Express 5 + Socket.IO (server) · React 19 + Vite (client) · SQLite via Node's built-in `node:sqlite`, including its full-text search (no native build tools needed).

## Features

**Basics**
- Sign up and sign in with work email and password (bcrypt hashes, 30-day JWT sessions)
- Optionally limit sign-ups to one company email domain
- `#general` channel that everyone joins automatically
- Public channels: create, browse, join, leave, and set a topic
- Private channels: hidden from browse, invite-only ("Add people")
- 1:1 direct messages (click anyone's name to message them)
- Real-time messages, plus editing and deleting your own messages
- Online presence dots and "X is typing…"
- Older history loads as you scroll up; messages grouped by sender and day; links are clickable

**Threads.** Hover a message and click **💬 Reply** to discuss it in a side panel. The message then shows "3 replies · last reply 10:42". Replies don't add to the channel's unread count. You get a notification when someone replies in a thread you started or replied in.

**Reactions.** Hover a message and click **😊**, then pick from 12 emojis. Click a reaction to add or remove yours; hover it to see who reacted.

**Files and images**
- Attach with 📎, drag and drop onto the conversation, or paste a screenshot.
- Images show inline; click one to view it full size. Other files show as a download card.
- Up to 25 MB per file (set with `MAX_UPLOAD_MB`). Program and script files (`.exe`, `.bat`, `.ps1`, `.js`, etc.) are blocked.
- Download links are signed and expire after 1–2 days, and only images and PDFs open in the browser. Everything else is downloaded, which prevents a malicious upload from running as a web page.
- Files are stored in `server/data/uploads/`.

**@mentions**
- Type `@` to pick a person. Mentions are highlighted, and messages that mention you get a yellow bar.
- `@channel` or `@here` notifies everyone in the channel.
- Sidebar: a red badge counts mentions (and all unread DMs); other unread channels just show in bold.
- Desktop notifications fire for DMs, mentions and thread replies, not for every channel message.

**Search**
- Use the box at the top of the sidebar. It searches every channel and DM you're a member of.
- Filters: `in:#sales`, `from:@maria`. Results highlight the matched words.
- Click a result to jump to the message in context; **Jump to latest** takes you back.

## Run it

Requires **Node.js 22.13 or newer**.

```powershell
npm install
```

**Development** (auto-reload; open http://localhost:5173):

```powershell
npm run dev
```

**Production** (build once, then serve everything from one port, http://localhost:3000):

```powershell
npm run build
```

```powershell
npm start
```

Other people on the office network can connect at `http://<this-PC's-IP>:3000`. You may need to allow port 3000 through Windows Firewall.

## Demo data

Fill the app with 8 fictional employees, sample channels (`#announcements`, `#sales`, `#production`, `#warehouse`, private `#management`) and a few days of conversations:

```powershell
npm run seed:demo
```

Every demo person signs in with their `@demo.local` email (e.g. `maria.santos@demo.local`, `jose.reyes@demo.local`, `ramon.dela.cruz@demo.local`) and the password `FlexoDemo2026!` (set in `server/scripts/seed-demo.js`). Refresh the browser after seeding if the app is already open.

**Before going live**, remove all demo people, their messages and the demo channels (real accounts are untouched):

```powershell
npm run seed:demo -- --remove
```

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Server port |
| `ALLOWED_EMAIL_DOMAIN` | *(none)* | e.g. `yourcompany.com`: only these emails can sign up |
| `JWT_SECRET` | auto-generated in `server/data/jwt-secret` | Signs login tokens |
| `TOKEN_TTL` | `30d` | How long a login lasts |
| `DATA_DIR` | `server/data` | Where the SQLite database and uploaded files live |
| `MAX_UPLOAD_MB` | `25` | Largest file people can share |
| `REQUIRE_APPROVAL` | `true` | New sign-ups wait until an admin approves them |
| `ADMIN_EMAIL` | *(none)* | If set, only this email can claim the first admin account |
| `HOST` | *(all interfaces)* | Set `127.0.0.1` behind a reverse proxy |
| `TRUST_PROXY` | `loopback` | Which proxies to trust for the visitor's IP (Express `trust proxy`) |

Settings can also go in a `.env` file in the project folder (see `.env.example`).

Example:

```powershell
$env:ALLOWED_EMAIL_DOMAIN = 'yourcompany.com'; npm start
```

**Back up `server/data/`**: it holds every message, account and uploaded file.

## Project layout

```
server/src/
  index.js    HTTP server, static hosting of the built client
  db.js       SQLite schema + setup
  store.js    all database queries
  auth.js     JWT + auth middleware
  routes.js   REST API (/api/...)
  socket.js   real-time events (messages, typing, presence)
client/src/
  Workspace.jsx   app state + socket wiring
  Sidebar.jsx, ChannelView.jsx, Dialogs.jsx, Auth.jsx
```

## Accounts and admins

- The **first account** created becomes the admin (or only `ADMIN_EMAIL`, if set).
- Later sign-ups wait for approval. Admins use **👥 Manage people** (bottom-left) to approve or reject sign-ups, disable people who leave, make other admins, and reset forgotten passwords (a temporary password is shown once).
- Everyone can change their password with **⚙** next to their name.
- Logins and sign-ups are rate-limited.

## Deploying

- **Real server:** see [DEPLOY.md](DEPLOY.md) (Hostinger VPS, Ubuntu 24.04, Caddy HTTPS, nightly OneDrive backups).
- **Temporary online preview:** see [docs/CODESPACES.md](docs/CODESPACES.md) (GitHub Codespaces, with demo data).

## Possible next features

Group DMs · user groups (`@production`) · guest accounts · audit log · AI summaries · SAP Business One bot · huddles (calls) · password reset by email · Microsoft 365 / Google SSO · mobile-friendly layout / PWA.
