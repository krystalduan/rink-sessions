// All rinks are in Sydney; every date/time the API emits is Sydney wall-clock.
export const TZ = 'Australia/Sydney';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** ISO string (naive local, or UTC/offset) -> { date: 'YYYY-MM-DD', time: 'HH:MM' } in Sydney. */
export function toLocal(iso) {
  if (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(iso)) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  }
  const m = iso.match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/);
  if (!m) throw new Error(`Unrecognised datetime: ${iso}`);
  return { date: m[1], time: m[2] };
}

export function todayInSydney() {
  return toLocal(new Date().toISOString()).date;
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(date) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** [[year, month], …] for every month touched by the inclusive date range. */
export function monthsBetween(from, to) {
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  const out = [];
  while (y < ty || (y === ty && m <= tm)) {
    out.push([y, m]);
    if (++m > 12) { m = 1; y++; }
    if (out.length > 24) break;
  }
  return out;
}

export const pad = (n) => String(n).padStart(2, '0');
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s);
export const isClock = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

const addDaysTo = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Dates the published site covers: the Monday on/before the 1st of this month to the end of the month after next. */
export function publishWindow(today = todayInSydney()) {
  const [y, m] = today.split('-').map(Number);
  const first = `${today.slice(0, 7)}-01`;
  const from = addDaysTo(first, -((dayOfWeek(first) + 6) % 7));
  const to = new Date(Date.UTC(y, m + 2, 0)).toISOString().slice(0, 10);
  return { from, to, currentMonth: today.slice(0, 7), months: monthsBetween(from, to) };
}
