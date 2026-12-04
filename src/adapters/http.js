// Shared fetch for adapters: identifies itself honestly and times out.
export const USER_AGENT = 'rink-sessions/0.1 (personal session calendar; caches results)';

export async function get(url, { accept = 'text/html', fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(url, {
    headers: { 'user-agent': USER_AGENT, accept },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res;
}
