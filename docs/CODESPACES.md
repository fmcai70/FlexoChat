# Flexo Chat — preview in GitHub Codespaces

A temporary online preview to try Flexo Chat with colleagues before the real server
(Hostinger KVM 1) is ready. **Not for daily use**: it sleeps when idle and has a
monthly hours limit.

## 1. Start the preview

1. Open the repository on GitHub: <https://github.com/fmcai70/FlexoChat>
2. Click the green **Code** button → **Codespaces** tab → **Create codespace on main**.
3. Wait 2–4 minutes the first time. It installs everything, builds the app,
   loads the demo people and starts Flexo Chat. A browser preview opens on its own.

## 2. Share the link

1. At the bottom of the codespace, open the **Ports** tab.
2. Find port **3000 (Flexo Chat)**. If **Visibility** says *Private*, right-click it →
   **Port Visibility** → **Public**.
3. Right-click the row → **Copy Local Address**. The link looks like
   `https://<name>-3000.app.github.dev`. Send it to colleagues — it works on phones too.

> While Private, only you (signed in to GitHub) can open the link.

## 3. Sign in

- **Demo people** (Maria, Jose, Ana, Mark, Grace, Paolo, Kevin, Ramon) sign in with
  `firstname.lastname@demo.local`, e.g. `ramon.dela.cruz@demo.local`. The shared demo password is in
  `server/scripts/seed-demo.js` (`DEMO_PASSWORD`).
- **Ramon Dela Cruz is the admin** in the preview.
- **Colleagues** click *Create an account*. They then wait for approval: sign in as
  Ramon → **👥 Manage people** (bottom-left) → **Approve**.

## 4. Things to know

| | |
|---|---|
| Sleeps | After ~30 minutes with nobody using the codespace editor. Raise it to 4 hours: GitHub → Settings → Codespaces → *Default idle timeout*. |
| Wake it up | GitHub → **Code** → **Codespaces** → click the codespace. Flexo Chat restarts by itself (about 1 minute). The link stays the same. |
| Data | Messages and accounts survive stops, but are lost if the codespace is deleted. GitHub deletes codespaces unused for 30 days. |
| Free hours | About 60 hours/month on a personal account. **Stop** the codespace when done: Code → Codespaces → ⋯ → *Stop codespace*. |
| Logs | `server/data/preview.log` inside the codespace. |

Nothing from the preview is moved to the real server; it starts empty.

## Troubleshooting

- **Link shows "502" or doesn't load**: the app may still be starting. Wait a minute.
  Otherwise, in the codespace terminal run `bash .devcontainer/start.sh`.
- **Start over with fresh demo data**: in the terminal, stop the app
  (`pkill -f src/index.js`), delete `server/data`, then run
  `npm run seed:demo && bash .devcontainer/start.sh`.
