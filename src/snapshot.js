// Saved copies of each rink's timetable, kept in the repo under data/snapshots/.
// Some rinks block requests from cloud servers (Macquarie returns 403 to GitHub Actions), so the
// timetables are fetched on a normal connection with `npm run snapshot`, committed, and the
// GitHub Pages build falls back to them whenever a live fetch fails.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const monthKey = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
export const snapshotFile = (dir, rink, month) => join(dir, `${rink}-${month}.json`);

export async function readSnapshot(dir, rink, month) {
  try { return JSON.parse(await readFile(snapshotFile(dir, rink, month), 'utf8')); } catch { return null; }
}

export async function writeSnapshot(dir, rink, month, sessions, savedAt = new Date().toISOString()) {
  await mkdir(dir, { recursive: true });
  await writeFile(snapshotFile(dir, rink, month), JSON.stringify({ rink, month, savedAt, sessions }, null, 1) + '\n');
}

/**
 * A drop-in for the session service's cache: fetch live, and if that fails use the saved copy.
 * With neither, a month other than the current one is reported as "not published yet" (pending),
 * so only a missing *current* month fails the build.
 */
export function withSnapshotFallback({ dir, currentMonth, log = () => {}, now = Date.now }) {
  return async (key, loader) => {
    const [rink, ym] = key.split(':');
    const [y, m] = ym.split('-').map(Number);
    const month = monthKey(y, m);
    try {
      return { at: now(), value: await loader(), error: null };
    } catch (err) {
      const snap = await readSnapshot(dir, rink, month);
      if (snap) {
        log(`${rink} ${month}: live fetch failed (${err.message}); using saved copy from ${snap.savedAt.slice(0, 10)}`);
        return { at: now(), dataAt: Date.parse(snap.savedAt), value: snap.sessions, error: null };
      }
      const notYet = /published yet/.test(err.message);
      if (notYet || month !== currentMonth) {
        return { at: now(), value: [], error: notYet ? err.message : `not published yet, or no saved copy (${err.message})` };
      }
      return { at: now(), value: [], error: `${err.message}; no saved copy (run npm run snapshot)` };
    }
  };
}
