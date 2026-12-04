// Tiny JSON-file store for shared data (ops profiles, busyness estimates, manual sessions).
// Reads from `dir` first, then falls back to `seedDir` (the repo's data/ folder), so a fresh
// persistent volume starts with the committed defaults. Writes always go to `dir`.
// Swap for Postgres/SQLite when going public; see DESIGN.md.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export function createStore(dir, seedDir = dir) {
  const path = (base, name) => join(base, `${name}.json`);
  const tryRead = async (base, name) => JSON.parse(await readFile(path(base, name), 'utf8'));
  return {
    async read(name, fallback) {
      try { return await tryRead(dir, name); } catch { /* not written yet */ }
      if (seedDir !== dir) try { return await tryRead(seedDir, name); } catch { /* no seed */ }
      return fallback;
    },
    async write(name, value) {
      await mkdir(dir, { recursive: true });
      const tmp = `${path(dir, name)}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(value, null, 2) + '\n');
      await rename(tmp, path(dir, name));
    },
  };
}
