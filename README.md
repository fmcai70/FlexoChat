# Flexo Chat

An internal, Slack-style messaging app for the company. It has real-time channels, private channels, direct messages, unread counts, presence, typing indicators, and desktop notifications.

**Stack:** Node.js 22 + Express 5 + Socket.IO (server) · React 19 + Vite (client) · SQLite via Node's built-in `node:sqlite` (no native build tools needed).

## Features (MVP)

- Sign up and sign in with work email and password (bcrypt hashes, 30-day JWT sessions)
- Optionally limit sign-ups to one company email domain
- `#general` channel that everyone joins automatically
- Public channels: create, browse, join, leave, and set a topic
- Private channels: hidden from browse, invite-only ("Add people")
- 1:1 direct messages (click anyone's name to message them)
- Real-time messages, plus editing and deleting your own messages
- Unread badges, a total unread count in the tab title, and desktop notifications
- Online presence dots and "X is typing…"
- Older history loads as you scroll up; messages grouped by sender and day; links are clickable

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
| `DATA_DIR` | `server/data` | Where the SQLite database lives |

Example:

```powershell
$env:ALLOWED_EMAIL_DOMAIN = 'yourcompany.com'; npm start
```

**Back up `server/data/`**: it holds every message and account.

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

## Before going company-wide

- Put it behind **HTTPS** (for example IIS, Caddy, or nginx as a reverse proxy). Passwords and tokens must not travel in plain HTTP outside a trusted LAN.
- Set `ALLOWED_EMAIL_DOMAIN` so only staff can sign up.
- Add login rate limiting and an admin role (deactivate users, manage channels).

## Possible next features

File/image uploads · threads · emoji reactions · @mentions · message search · group DMs · password reset by email · Microsoft 365 / Google SSO · mobile-friendly layout / PWA.
