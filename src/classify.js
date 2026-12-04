// Maps a rink's free-text session title to one of our categories.
// category: 'public' (public / general / disco / cheap skate / flat rate), 'figure', or 'other' (dropped).
// kind: the short label shown on the calendar.
const RULES = [
  // Notices placed in the timetable, not sessions ("PUBLIC HOLIDAY CLOSING", "MERRY CHRISTMAS"…).
  [/clos(?:ed|ing)|public holiday|christmas|not available|private/i, 'other', 'Notice'],
  [/figure|freestyle|patch/i, 'figure', 'Figure'],
  [/disco/i, 'public', 'Disco'],
  [/che(?:a|e)p\s*skate/i, 'public', 'Cheap skate'],
  [/flat\s*rate/i, 'public', 'Flat rate'],
  [/public|general/i, 'public', 'Public'],
];

export function classify(title) {
  for (const [re, category, kind] of RULES) if (re.test(title)) return { category, kind };
  return { category: 'other', kind: title };
}
