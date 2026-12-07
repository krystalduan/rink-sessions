# Rink Sessions — design

## How the data gets in

Neither rink offers a public API, but both have something structured behind their pages:

| Rink | What we read | Shape | Notes |
|---|---|---|---|
| Macquarie | `GET macquarieicerink.com.au/api/calendar?year=2026&month=12` | JSON from their own calendar widget (Google Calendar under the hood) | Titles like `Public Session 2:30pm - 4:30pm`. Times are a **mix** of naive local (`2026-12-05T14:30:00`) and UTC (`2026-12-18T21:30:00Z`), so everything goes through `toLocal()` in `Australia/Sydney`. No CORS headers, so a browser can't call it directly; that's one reason there's a server. |
| Ice Zoo | `GET icezoo.com/{month}-{year}/` | WordPress page with the MotoPress Timetable plugin | Each week is a `<table id="#all">`. A `<th data-column-id>` maps to a date label (`Tues Dec 1`), and every event has `<time datetime="06:00" class="timeslot-start">`. The same events repeat in per-category tables, which we skip. Weeks overflow the month (Nov 30, Jan 1–3). |
| Canterbury | — | — | Add `src/adapters/canterbury.js` exporting `fetchMonth(year, month)`, then register it in `src/rinks.js`. |

Every adapter returns the same raw shape: `{ sourceId, title, date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM', note? }`.
`src/classify.js` then maps titles to categories:

- **public**: Public / General / Disco / Cheap skate / Flat rate
- **figure**: Figure / Freestyle / Patch
- **other**: everything else (hockey, Learn to Skate, Coffee Club at Macquarie, private hire, and notices such as "PUBLIC HOLIDAY CLOSING"). These are dropped.

## Self-updating

```
browser ──GET /api/sessions?from&to──▶ server ──▶ cache (per rink × month, 30 min TTL)
                                                     │ miss/expired
                                                     ▼
                                              adapter.fetchMonth() ──▶ rink website
```

- **On demand:** the first visitor after the cache expires triggers a refetch, so a new month appears as soon as the rink publishes it, with no cron job.
- **Coalesced:** concurrent requests share one in-flight fetch. Each rink sees at most about 2 requests per 30 minutes, however many people use the site.
- **Stale on error:** if a rink is down or changes its layout, we keep serving the last good copy and show a banner. Failures are cached for 5 minutes so we don't hammer the rink.
- **Next month not published yet** (Ice Zoo 404) is reported as `pending`, not as an error.
- Requests identify themselves honestly (`User-Agent: rink-sessions/0.1 …`).

## API (v1, current)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/meta` | — | Rinks, categories, busyness scale, today's date (Sydney) |
| GET | `/api/sessions?from=YYYY-MM-DD&to=YYYY-MM-DD[&include=all]` | — | Normalised sessions + per-rink source status |
| GET | `/api/busyness` | — | Raw busyness estimates |
| PUT | `/api/busyness` `{ key, level }` | edit token | Set (1–5) or clear (`null`) one estimate |
| GET | `/api/admin/check` | edit token | Check a token |

Example session:

```json
{ "id": "icezoo:2026-12-01:18:00-19:30:cheap-skate", "rink": "icezoo", "date": "2026-12-01", "dow": 2,
  "start": "18:00", "end": "19:30", "title": "Cheap Skate (Open General Skating All Welcome)",
  "kind": "Cheap skate", "category": "public", "busy": { "level": 4, "scope": "weekly" } }
```

**People (friends and ops) live in the browser.** Each person is `{ id, name, type: 'friend' | 'op', rinks, rules: [{ days, start, end }] }`, stored in `localStorage` under `rs.people`. Nothing personal goes to the server, so every visitor starts blank and edits only their own list; Export/Import moves it between browsers. A session matches a person when the rink matches, the weekday matches, and the times overlap (`s.start < rule.end && s.end > rule.start`). Friends are always marked (yellow); ops only when the Ops toggle is on (pink).

**Busyness keys** let estimates carry across months even though the rinks re-publish every month:
- `icezoo|dow6|10:00`: every Saturday 10am Ice Zoo session
- `icezoo|2026-12-26|10:00`: a single date (overrides the weekly one, e.g. Boxing Day)

**Prices (later):** add `prices` per rink in `src/rinks.js`, keyed by session kind, e.g.
`{ Public: { adult: 23, adultHire: 28 }, Disco: {...} }`, then expose it via `/api/meta`.
Macquarie's prices are already embedded in its homepage data, so they could be scraped later; Ice Zoo's would need checking.

**Storage:** JSON files in `data/` through `src/store.js`. This is fine on a single small host (Render, Fly.io, Railway, a home server). It won't work on Vercel or Netlify serverless, which have read-only filesystems; for those, swap the store for a database (see below).

## Going public: logins and personal ops

What changes:

1. **People sync across devices.** Friends and ops are already personal (kept in each browser). With accounts they'd also sync between devices, and stay private by default. Public, named "avoid this person" lists of real people (often coaches) would be a bad look and a harassment risk. Sharing should be opt-in, via an unlisted link ("share my ops with friends").
2. **Busyness becomes crowd-sourced.** Instead of one curated number, signed-in users submit reports, and the displayed level is the median of recent reports, with your own curated value able to override it.
3. **Scraping moves off the request path.** A scheduled job (every 1–3 h, plus "refresh now" with a lock) writes to a `sessions` table. Public traffic then never reaches the rinks. Ask the rinks before launching publicly; they may simply give you a feed.

### Identity: start anonymous, upgrade to login

- First visit → server sets an httpOnly, `SameSite=Lax` cookie with a random anonymous user id. Ops work immediately, with no sign-up.
- "Sign in to sync across devices" → magic link or Google (e.g. Supabase Auth or Auth.js). On sign-in, the anonymous user's ops are merged into the account.
- Busyness reports require sign-in (to limit spam) and are rate-limited per user.

### Data model (Postgres, e.g. Supabase)

```sql
rinks          (id text pk, name, website, prices jsonb, enabled bool)
sessions       (id text pk, rink_id fk, date, start_time, end_time, title, kind, category,
                note, source_id, fetched_at)                 -- upserted by the scrape job
scrape_runs    (rink_id, month, ran_at, ok bool, error text) -- drives the "last checked" banner
users          (id uuid pk, email null, created_at, is_anonymous bool)
people         (id uuid pk, user_id fk, name, type text check (type in ('friend','op')), rinks text[], share_token text null, created_at)
people_rules   (id uuid pk, person_id fk, days int[], start_time, end_time)
busy_reports   (id uuid pk, user_id fk, rink_id, dow int null, date null, start_time, level int, created_at)
busy_overrides (rink_id, dow int null, date null, start_time, level int)   -- your curated values
-- busy_estimates: a view = coalesce(override, median(level) of last 90 days of reports)
```

Row-level security: users read and write only their own `people*` rows. Anyone can read a profile via its `share_token`.

### API v2

| Method | Path | Auth |
|---|---|---|
| GET | `/api/v2/sessions?from&to&rinks=` | public, CDN-cacheable for 5 min |
| GET | `/api/v2/me` | cookie (anon or signed in) |
| GET/POST | `/api/v2/me/people` | cookie |
| PATCH/DELETE | `/api/v2/me/people/:id` | cookie, owner |
| POST | `/api/v2/me/people/:id/share` → `{ url }` | cookie, owner |
| GET | `/api/v2/shared-people/:token` | public (read-only) |
| POST | `/api/v2/busy-reports` `{ sessionId, level }` | signed in, rate-limited |
| POST | `/api/v2/auth/…` | handled by the auth provider |
| POST | `/api/v2/admin/refresh?rink=` | admin |

The front end barely changes. `state.people` loads from `/api/v2/me/people` instead of `localStorage` once you sign in (with a one-time "save to account" for what's already in the browser).

### Suggested hosting for v2

Next.js or a plain Node API on Vercel/Fly, Supabase for Postgres and auth, a cron job for scraping (Vercel Cron, GitHub Actions or Supabase scheduled functions), and a CDN cache on `/sessions`.
