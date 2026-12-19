// Saves each rink's timetable to data/snapshots/ for the GitHub Pages build to fall back on.
// Run this on your own computer (where every rink's site loads), then commit and push:
//
//   npm run snapshot && git add data/snapshots && git commit -m "Update timetables" && git push
//
// Pushing to develop republishes the site.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RINKS } from '../src/rinks.js';
import { classify } from '../src/classify.js';
import { publishWindow } from '../src/time.js';
import { writeSnapshot } from '../src/snapshot.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'snapshots');
const { months } = publishWindow();
let failed = false;

for (const rink of Object.values(RINKS).filter((r) => r.enabled && r.adapter)) {
  for (const [y, m] of months) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    try {
      const sessions = (await rink.adapter.fetchMonth(y, m)).filter((s) => classify(s.title).category !== 'other');
      // An empty month usually means it isn't published yet; saving it would hide sessions later.
      if (!sessions.length) { console.log(`skip   ${rink.id} ${month}: nothing published yet`); continue; }
      await writeSnapshot(DIR, rink.id, month, sessions);
      console.log(`saved  ${rink.id} ${month}: ${sessions.length} sessions`);
    } catch (err) {
      const notYet = /published yet/.test(err.message);
      if (!notYet) failed = true;
      console.log(`${notYet ? 'skip ' : 'FAIL '}  ${rink.id} ${month}: ${err.message}`);
    }
  }
}
if (failed) { console.error('Some timetables could not be fetched; the saved copies for those months were left as they were.'); process.exit(1); }
