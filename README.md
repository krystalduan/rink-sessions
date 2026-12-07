# Rink Sessions

Public, disco, cheap skate and figure sessions at Macquarie Ice Rink and Ice Zoo, on one calendar. It also has:

- **Week / month views.** In month view, click a day to see its sessions in the side panel.
- **Rink and session-type filters.**
- **People: friends and ops.** Add people with a rink and weekly time windows, and mark each one as a **friend** or an **op**. Sessions a friend is usually at are always marked in yellow; sessions an op is at are marked in pink when the Ops toggle is on. Nothing is ever hidden.
- **Busyness.** 1–5 ⛸ estimates, set per weekly slot or for a single date.

The timetables are fetched live from the rinks' sites and cached for 30 minutes, so new months show up on their own.

```sh
npm start                      # http://localhost:3000  (Node 20+, no dependencies)
ADMIN_TOKEN=something npm start
npm test
```

To rate busyness, click **Edit** and enter the token. If `ADMIN_TOKEN` isn't set, a token is printed in the console on startup.

Data lives in `data/*.json`:
- `busyness.json`: busyness estimates
- `manual-sessions.json`: sessions the rinks' calendars leave out. Use `"date": "2026-12-24"` for a one-off, or `"dow": 2` (0 = Sunday) for every week, with optional `from`, `until` and `except: [dates]`. Where the rink's own feed has the same session, the two copies merge.

**People and planned visits are saved in each visitor's own browser**, never on the server or in the repo, so everyone starts with an empty list and manages their own. Use **People → Export / Import** to move them to another browser. An older `data/ops.json` (git-ignored) can be brought in with **Import**.

## Deploying

It runs anywhere Node 20+ runs as a single always-on process (Render, Railway, Fly.io, a VPS). It won't work on Vercel or Netlify serverless functions, which can't keep files.

| Setting | Value |
|---|---|
| Start command | `npm start` (there's no build step or `npm install`) |
| `NODE_ENV` | `production` (the server then refuses to start without `ADMIN_TOKEN`) |
| `ADMIN_TOKEN` | A long random string (16+ characters), e.g. `openssl rand -base64 24` |
| `DATA_DIR` | A path on a **persistent disk**, e.g. `/var/data`. Without one, busyness ratings are lost on every redeploy. Files missing there are read from the repo's `data/` folder. |
| Health check | `GET /api/health` |

Run a single instance: the timetable cache is in memory and the data files aren't safe to share between servers.

See [DESIGN.md](DESIGN.md) for the API, data flow, and the plan for a public, multi-user version.
