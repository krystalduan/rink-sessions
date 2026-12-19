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

## Publishing on GitHub Pages (static, no server)

The rinks publish monthly, so the public site is a static build refreshed on a schedule rather than a live server. `.github/workflows/pages.yml`:

- runs on the **1st and 15th of each month**, on every push to `develop`, and from **Actions → Publish to GitHub Pages → Run workflow**
- runs the tests, then `npm run build:static`, which fetches every rink once (the Monday before the 1st of this month to the end of the month after next) and writes `dist/` with the sessions saved as `dist/api/sessions.json`
- **fails without publishing if a rink can't be read**, so the last good version stays live (GitHub emails you about the failed run)

**Macquarie blocks GitHub's servers** (HTTP 403), so the build falls back to saved copies in `data/snapshots/`. Refresh them from your own computer every couple of weeks; pushing also republishes the site:

```sh
npm run snapshot && git add data/snapshots && git commit -m "Update timetables" && git push
```

The site's footer shows when its timetables were last fetched. A month with no saved copy (and no live access) counts as "not published yet", except the current month, which fails the build.

One-time setup: repo **Settings → Pages → Source: GitHub Actions**. The repo must be public (or on GitHub Pro). The site appears at `https://<user>.github.io/rink-sessions/`.

In the static site, people and planned visits work as usual (they're in the browser); busyness ratings and manual sessions come from `data/*.json` at build time, so edit those files and push to update them. There's no Edit button.

Try the build locally: `npm run build:static`, then serve `dist/` with any static file server.

## Running as a live server instead

`npm start` also runs anywhere Node 20+ runs as a single always-on process (Render, Railway, Fly.io, a VPS), with live fetching and the Edit button for busyness. It won't work on Vercel or Netlify serverless functions, which can't keep files.

| Setting | Value |
|---|---|
| Start command | `npm start` (there's no build step or `npm install`) |
| `NODE_ENV` | `production` (the server then refuses to start without `ADMIN_TOKEN`) |
| `ADMIN_TOKEN` | A long random string (16+ characters), e.g. `openssl rand -base64 24` |
| `DATA_DIR` | A path on a **persistent disk**, e.g. `/var/data`. Without one, busyness ratings are lost on every redeploy. Files missing there are read from the repo's `data/` folder. |
| Health check | `GET /api/health` |

Run a single instance: the timetable cache is in memory and the data files aren't safe to share between servers.

See [DESIGN.md](DESIGN.md) for the API, data flow, and the plan for a public, multi-user version.
