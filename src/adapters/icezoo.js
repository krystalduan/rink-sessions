// Ice Zoo publishes one WordPress page per month (https://icezoo.com/december-2026/) rendered with the
// MotoPress Timetable plugin. The page holds several tables per week: `id="#all"` plus one per event
// category (duplicates). We read only the `#all` tables:
//   <th data-column-id="17714">Mon Nov 30</th>                       column -> date
//   <td class="mptt-shortcode-event" data-column-id="17714">          cell in that column
//     <span class="event-title">Open General Skating (All Welcome)</span>
//     <time datetime="06:00" class="timeslot-start"> … <time datetime="08:45" class="timeslot-end">
//     <p class="event-subtitle">…</p>
// Weeks overflow the month (Nov 30, Jan 1–3 on the December page); the aggregator dedupes those.
import { get } from './http.js';
import { pad } from '../time.js';

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];
const MON3 = MONTH_NAMES.map((m) => m.slice(0, 3));

export const sourceUrl = (y, m) => `https://icezoo.com/${MONTH_NAMES[m - 1]}-${y}/`;

export async function fetchMonth(year, month, opts) {
  let res;
  try {
    res = await get(sourceUrl(year, month), opts);
  } catch (e) {
    if (/HTTP 404/.test(e.message)) throw new Error('timetable for this month isn\'t published yet');
    throw e;
  }
  const sessions = parse(await res.text(), year, month);
  if (!sessions.length) throw new Error('page loaded but no timetable was found (layout may have changed)');
  return sessions;
}

const decode = (s) => s
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;|&#0?38;/g, '&').replace(/&nbsp;|&#160;/g, ' ')
  .replace(/&#8211;|&ndash;/g, '–').replace(/&#8217;|&rsquo;/g, '’')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/\s+/g, ' ').trim();

/** "Tues Dec 1" on the 2026-12 page -> "2026-12-01"; "Fri Jan 1" -> "2027-01-01". */
function labelToDate(label, year, month) {
  const m = label.match(/([a-z]{3})[a-z]*\.?\s+(\d{1,2})\b/gi)?.map((x) => x.match(/([a-z]{3})[a-z]*\.?\s+(\d{1,2})/i))
    .find((x) => MON3.includes(x[1].toLowerCase()));
  if (!m) return null;
  const mi = MON3.indexOf(m[1].toLowerCase()) + 1;
  let y = year;
  if (mi - month > 6) y--; else if (month - mi > 6) y++;
  return `${y}-${pad(mi)}-${pad(Number(m[2]))}`;
}

export function parse(html, year, month) {
  const out = [];
  const tables = html.match(/<table[^>]*class="[^"]*mptt-shortcode-table[^"]*"[^>]*id="#all"[\s\S]*?<\/table>/g) || [];
  for (const table of tables) {
    const columns = {};
    for (const [, id, label] of table.matchAll(/<th[^>]*data-column-id="(\d+)"[^>]*>([^<]+)<\/th>/g)) {
      const date = labelToDate(decode(label), year, month);
      if (date) columns[id] = date;
    }
    for (const cell of table.split(/<td\b/).slice(1)) {
      const col = cell.match(/^[^>]*class="[^"]*mptt-shortcode-event[^"]*"[^>]*data-column-id="(\d+)"/)?.[1];
      const date = col && columns[col];
      if (!date) continue;
      for (const ev of cell.split(/class="mptt-event-container/).slice(1)) {
        const title = ev.match(/class="event-title"[^>]*>([\s\S]*?)<\/(?:span|a)>/)?.[1];
        const start = ev.match(/datetime="(\d\d:\d\d)"\s+class="timeslot-start"/)?.[1];
        const end = ev.match(/datetime="(\d\d:\d\d)"\s+class="timeslot-end"/)?.[1];
        if (!title || !start || !end) continue;
        const note = ev.match(/class="event-subtitle"[^>]*>([\s\S]*?)<\/p>/)?.[1];
        out.push({
          sourceId: `${date}|${start}|${end}|${decode(title)}`,
          title: decode(title), date, start, end: end > start ? end : '23:59',
          ...(note && { note: decode(note) }),
        });
      }
    }
  }
  return out;
}
