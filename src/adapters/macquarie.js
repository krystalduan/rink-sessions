// Macquarie Ice Rink: their site's calendar widget reads a JSON endpoint backed by Google Calendar.
//   GET https://macquarieicerink.com.au/api/calendar?year=2026&month=12  (month is 1-based)
//   -> { events: [{ id, title: "Public Session 2:30pm - 4:30pm", start, end, allDay }] }
// `start`/`end` are a mix of naive local times and UTC ("…Z"), so everything goes through toLocal().
import { get } from './http.js';
import { toLocal } from '../time.js';

export const sourceUrl = (y, m) => `https://macquarieicerink.com.au/api/calendar?year=${y}&month=${m}`;

export async function fetchMonth(year, month, opts) {
  const res = await get(sourceUrl(year, month), { ...opts, accept: 'application/json' });
  return parse(await res.json());
}

export function parse(json) {
  return (json?.events ?? [])
    .filter((e) => !e.allDay && e.start && e.end)
    .map((e) => {
      const s = toLocal(e.start);
      const en = toLocal(e.end);
      return {
        sourceId: e.id,
        // "Public Session 2:30pm - 4:30pm" -> "Public Session"
        title: e.title.replace(/\s+\d{1,2}(?::\d\d)?\s*(?:am|pm)\b.*$/i, '').trim(),
        date: s.date,
        start: s.time,
        end: en.date === s.date ? en.time : '23:59',
      };
    });
}
