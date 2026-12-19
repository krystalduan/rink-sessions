// Builds a static copy of the site into dist/ for GitHub Pages (no server needed).
// Fetches every rink's timetable once, from the Monday before the 1st of this month to the end of
// the month after next, and saves the result as dist/api/sessions.json next to the front end.
// Run by .github/workflows/pages.yml on the 1st and 15th of each month (and on demand).
// When a rink blocks the live fetch (Macquarie blocks GitHub's servers), the saved copy in
// data/snapshots/ is used instead; refresh those with `npm run snapshot` on your own computer.
//
//   node scripts/build-static.js                 # fails if any rink couldn't be read
//   node scripts/build-static.js --allow-errors  # build anyway (local testing)
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RINKS, publicRink } from '../src/rinks.js';
import { withSnapshotFallback } from '../src/snapshot.js';
import { createStore } from '../src/store.js';
import { createSessionService, BUSY_SCALE, CATEGORIES } from '../src/sessions.js';
import { TZ, publishWindow } from '../src/time.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');
const allowErrors = process.argv.includes('--allow-errors');

const { from, to, currentMonth } = publishWindow();

const store = createStore(join(ROOT, 'data'));
const cache = withSnapshotFallback({ dir: join(ROOT, 'data', 'snapshots'), currentMonth, log: (msg) => console.log(msg) });
const service = createSessionService({ cache, store });
const { sessions, sources } = await service.getSessions({ from, to });

for (const [id, s] of Object.entries(sources)) {
  const counts = sessions.filter((x) => x.rink === id).length;
  console.log(`${id}: ${counts} sessions${s.pending?.length ? `, not published yet: ${s.pending.join(', ')}` : ''}${s.errors.length ? `, ERRORS: ${s.errors.map((e) => `${e.month} ${e.error}`).join('; ')}` : ''}`);
}
const failed = Object.values(sources).some((s) => !s.ok);
if (failed && !allowErrors) {
  console.error('A rink could not be read; not publishing so the last good version stays live.');
  process.exit(1);
}

await rm(OUT, { recursive: true, force: true });
await cp(join(ROOT, 'public'), OUT, { recursive: true });
const html = await readFile(join(OUT, 'index.html'), 'utf8');
await writeFile(join(OUT, 'index.html'), html.replace('<html lang="en">', '<html lang="en" data-static="true">'));
await mkdir(join(OUT, 'api'), { recursive: true });
const builtAt = new Date().toISOString();
await writeFile(join(OUT, 'api', 'meta.json'), JSON.stringify({
  tz: TZ, busyScale: BUSY_SCALE, categories: CATEGORIES,
  rinks: Object.values(RINKS).map(publicRink), static: true, builtAt, coverage: { from, to },
}));
await writeFile(join(OUT, 'api', 'sessions.json'), JSON.stringify({ sessions, sources, coverage: { from, to }, builtAt }));
console.log(`Built dist/ with ${sessions.length} sessions covering ${from} to ${to}.`);
