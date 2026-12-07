import { RINKS } from './rinks.js';
import { classify } from './classify.js';
import { dayOfWeek, monthsBetween } from './time.js';

const addDays = (date, n) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// 1 skate = up to 10 skaters, etc. Shown in the legend and used by the busyness editor.
export const BUSY_SCALE = [
  { level: 1, label: 'Quiet', range: '≤10 skaters' },
  { level: 2, label: 'Light', range: '10–20 skaters' },
  { level: 3, label: 'Moderate', range: '20–35 skaters' },
  { level: 4, label: 'Busy', range: '35–60 skaters' },
  { level: 5, label: 'Packed', range: '60+ skaters' },
];

export const CATEGORIES = [{ id: 'public', label: 'Public, disco & cheap skate' }, { id: 'figure', label: 'Figure' }];

/** Busyness keys: `${rink}|dow${0-6}|${HH:MM}` (every week) or `${rink}|${YYYY-MM-DD}|${HH:MM}` (one date). */
export const weeklyKey = (s) => `${s.rink}|dow${s.dow}|${s.start}`;
export const dateKey = (s) => `${s.rink}|${s.date}|${s.start}`;

export function createSessionService({ cache, store }) {
  async function getSessions({ from, to, include = 'relevant' }) {
    const months = monthsBetween(from, to);
    const sources = {};
    const raw = [];

    await Promise.all(Object.values(RINKS).filter((r) => r.enabled && r.adapter).map(async (rink) => {
      const results = await Promise.all(months.map(([y, m]) =>
        cache(`${rink.id}:${y}-${m}`, () => rink.adapter.fetchMonth(y, m))
          .then((e) => ({ ...e, month: `${y}-${String(m).padStart(2, '0')}` }))));
      // "Not published yet" is normal for next month, so it's reported as pending, not as an error.
      const notYet = (r) => /published yet/.test(r.error || '');
      sources[rink.id] = {
        ok: results.every((r) => !r.error || notYet(r)),
        fetchedAt: new Date(Math.min(...results.map((r) => r.dataAt ?? r.at))).toISOString(),
        errors: results.filter((r) => r.error && !notYet(r)).map((r) => ({ month: r.month, error: r.error, stale: r.stale })),
        pending: results.filter(notYet).map((r) => r.month),
      };
      for (const r of results) for (const s of r.value) raw.push({ ...s, rink: rink.id });
    }));

    // Manual sessions: one-off ({ date }) or weekly ({ dow, from?, until? }) for things a rink's own
    // calendar leaves out. Duplicates of feed sessions collapse via the id below.
    const manual = await store.read('manual-sessions', []);
    for (const s of manual) {
      if (!RINKS[s.rink]) continue;
      if (s.date) { raw.push({ ...s, manual: true }); continue; }
      if (!Number.isInteger(s.dow)) continue;
      for (let d = from; d <= to; d = addDays(d, 1)) {
        if (dayOfWeek(d) === s.dow && (!s.from || d >= s.from) && (!s.until || d <= s.until) && !(s.except || []).includes(d)) {
          raw.push({ rink: s.rink, title: s.title, start: s.start, end: s.end, note: s.note, date: d, manual: true });
        }
      }
    }

    const { estimates = {} } = await store.read('busyness', {});
    const seen = new Set();
    const sessions = [];
    for (const s of raw) {
      if (s.date < from || s.date > to) continue;
      const { category, kind } = classify(s.title);
      if (include !== 'all' && category === 'other') continue;
      const id = `${s.rink}:${s.date}:${s.start}-${s.end}:${kind.toLowerCase().replace(/\W+/g, '-')}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const out = { id, rink: s.rink, date: s.date, dow: dayOfWeek(s.date), start: s.start, end: s.end,
        title: s.title, kind, category, ...(s.note && { note: s.note }), ...(s.manual && { manual: true }) };
      const d = estimates[dateKey(out)];
      const w = estimates[weeklyKey(out)];
      if (d) out.busy = { level: d, scope: 'date' };
      else if (w) out.busy = { level: w, scope: 'weekly' };
      sessions.push(out);
    }
    // Same start time: Macquarie first, then Ice Zoo (registry order), so lists match the week view.
    const rank = Object.keys(RINKS);
    sessions.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || rank.indexOf(a.rink) - rank.indexOf(b.rink));
    return { sessions, sources };
  }

  return { getSessions };
}
