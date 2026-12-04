// Per-key TTL cache with in-flight de-duplication and stale-on-error.
// This is what makes the site "self-updating": the first visitor after the TTL triggers a refetch.
export function createCache({ ttlMs = 30 * 60_000, errorTtlMs = 5 * 60_000, now = Date.now } = {}) {
  const entries = new Map();
  const inflight = new Map();

  return async function cached(key, loader) {
    const prev = entries.get(key);
    if (prev && now() - prev.at < (prev.error ? errorTtlMs : ttlMs)) return prev;
    if (inflight.has(key)) return inflight.get(key);

    const p = (async () => {
      try {
        const entry = { at: now(), value: await loader(), error: null, stale: false };
        entries.set(key, entry);
        return entry;
      } catch (err) {
        const msg = err?.message || String(err);
        // Keep serving the last good data, but don't retry on every request.
        const entry = prev && !prev.error
          ? { ...prev, at: now(), error: msg, stale: true, dataAt: prev.dataAt ?? prev.at }
          : { at: now(), value: prev?.value ?? [], error: msg, stale: !!prev };
        entries.set(key, entry);
        return entry;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, p);
    return p;
  };
}
