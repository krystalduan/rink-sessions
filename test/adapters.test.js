import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as macquarie from '../src/adapters/macquarie.js';
import * as icezoo from '../src/adapters/icezoo.js';
import { classify } from '../src/classify.js';
import { toLocal, monthsBetween } from '../src/time.js';
import { createCache } from '../src/cache.js';
import { createSessionService } from '../src/sessions.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/macquarie-2026-12.json', import.meta.url)));

test('toLocal converts UTC to Sydney (AEDT, +11) and leaves naive times alone', () => {
  assert.deepEqual(toLocal('2026-12-26T02:45:00Z'), { date: '2026-12-26', time: '13:45' });
  assert.deepEqual(toLocal('2026-12-18T21:30:00Z'), { date: '2026-12-19', time: '08:30' });
  assert.deepEqual(toLocal('2026-12-05T14:30:00'), { date: '2026-12-05', time: '14:30' });
});

test('monthsBetween spans year boundaries', () => {
  assert.deepEqual(monthsBetween('2026-11-30', '2027-01-03'), [[2026, 11], [2026, 12], [2027, 1]]);
});

test('macquarie: parses real December 2026 feed; titles match converted times', () => {
  const s = macquarie.parse(fixture);
  assert.equal(s.length, fixture.events.length);
  const utc = s.find((x) => x.sourceId === '6ej2lo2dq69lsh20h0cdi20io6@google.com');
  assert.deepEqual([utc.date, utc.start, utc.end, utc.title], ['2026-12-19', '08:30', '10:30', 'Public Session']);
  // Every "Public Session 2:30pm - 4:30pm" style title should agree with the parsed start time.
  for (const e of fixture.events) {
    const m = e.title.match(/(\d{1,2})(?::(\d\d))?\s*(am|pm)\s*-/i);
    if (!m) continue;
    const h = (Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
    const want = `${String(h).padStart(2, '0')}:${m[2] || '00'}`;
    assert.equal(s.find((x) => x.sourceId === e.id).start, want, e.title);
  }
});

test('classify', () => {
  assert.deepEqual(classify('Public Session'), { category: 'public', kind: 'Public' });
  assert.deepEqual(classify('Public Flat Rate Session'), { category: 'public', kind: 'Flat rate' });
  assert.deepEqual(classify('Disco Session'), { category: 'public', kind: 'Disco' });
  assert.deepEqual(classify('Cheap Skate'), { category: 'public', kind: 'Cheap skate' });
  assert.deepEqual(classify('General Skating'), { category: 'public', kind: 'Public' });
  assert.deepEqual(classify('Figure Session'), { category: 'figure', kind: 'Figure' });
  assert.equal(classify('Learn to Skate').category, 'other');
  assert.equal(classify('Ice Hockey').category, 'other');
});

test('icezoo: parses the real MotoPress timetable (only #all tables, year rollover)', () => {
  const html = readFileSync(new URL('./fixtures/icezoo-2026-12.html', import.meta.url), 'utf8');
  const s = icezoo.parse(html, 2026, 12);
  const brief = (x) => `${x.date} ${x.start}-${x.end} ${x.title}`;
  const all = s.map(brief);
  assert.equal(new Set(all).size, all.length, 'category tables must not duplicate #all rows');
  assert.ok(all.includes('2026-11-30 06:00-08:45 Figure Skating Practice'));
  assert.ok(all.includes('2026-12-01 18:00-19:30 Cheap Skate (Open General Skating All Welcome)'));
  assert.ok(all.includes('2026-12-05 18:00-20:00 General Skating Ice Disco (All Welcome)'));
  assert.ok(s.some((x) => x.date === '2027-01-01'), 'Jan days on the December page roll into 2027');
  assert.ok(s.every((x) => /^\d\d:\d\d$/.test(x.start) && x.start < x.end));
  assert.match(s.find((x) => x.title === 'Figure Skating Practice').note, /Public Skating Not Permitted/);
});

test('classify drops timetable notices that mention "public"', () => {
  assert.equal(classify('PUBLIC HOLIDAY CLOSING').category, 'other');
  assert.equal(classify('* - *  Public Holiday  * - *    Late Opening').category, 'other');
  assert.equal(classify('MERRY CHRISTMAS').category, 'other');
  assert.equal(classify('PRIVATE ICE HIRE AVAILABLE').category, 'other');
  assert.deepEqual(classify('Open General Skating & Coffee Club (All Welcome)'), { category: 'public', kind: 'Public' });
  assert.deepEqual(classify('Figure Skating Practice'), { category: 'figure', kind: 'Figure' });
});

test('cache: serves fresh, refetches after TTL, keeps stale data on error', async () => {
  let t = 0; let calls = 0; let fail = false;
  const cache = createCache({ ttlMs: 100, errorTtlMs: 10, now: () => t });
  const load = async () => { calls++; if (fail) throw new Error('down'); return [calls]; };
  assert.deepEqual((await cache('k', load)).value, [1]);
  assert.deepEqual((await cache('k', load)).value, [1]);
  t = 200; fail = true;
  const e = await cache('k', load);
  assert.deepEqual([e.value, e.error, e.stale], [[1], 'down', true]);
  assert.equal(calls, 2);
});

test('session service: merges rinks, drops "other", attaches busyness (date beats weekly)', async () => {
  const store = {
    async read(name, d) {
      if (name === 'busyness') return { estimates: { 'macquarie|dow6|14:30': 3, 'macquarie|2026-12-12|14:30': 5 } };
      return d;
    },
  };
  const { RINKS } = await import('../src/rinks.js');
  const orig = { m: RINKS.macquarie.adapter, i: RINKS.icezoo.adapter };
  RINKS.macquarie.adapter = { fetchMonth: async () => macquarie.parse(fixture) };
  RINKS.icezoo.adapter = { fetchMonth: async () => { throw new Error('HTTP 406'); } };
  try {
    const svc = createSessionService({ cache: createCache(), store });
    const { sessions, sources } = await svc.getSessions({ from: '2026-12-01', to: '2026-12-31' });
    assert.ok(sessions.length > 50);
    assert.ok(sessions.every((s) => s.category !== 'other'));
    assert.equal(sources.icezoo.ok, false);
    assert.equal(sessions.find((s) => s.date === '2026-12-05' && s.start === '14:30').busy.level, 3);
    assert.deepEqual(sessions.find((s) => s.date === '2026-12-12' && s.start === '14:30').busy, { level: 5, scope: 'date' });
  } finally {
    RINKS.macquarie.adapter = orig.m; RINKS.icezoo.adapter = orig.i;
  }
});

test('session service: weekly manual sessions fill gaps and merge with feed copies', async () => {
  const store = {
    async read(name, d) {
      if (name === 'manual-sessions') return [{ rink: 'macquarie', dow: 2, start: '18:00', end: '20:00', title: 'Public Session', note: 'manual' }];
      return d;
    },
  };
  const { RINKS } = await import('../src/rinks.js');
  const orig = { m: RINKS.macquarie.adapter, i: RINKS.icezoo.adapter };
  RINKS.macquarie.adapter = { fetchMonth: async () => macquarie.parse(fixture) };
  RINKS.icezoo.adapter = { fetchMonth: async () => [] };
  try {
    const svc = createSessionService({ cache: createCache(), store });
    const { sessions } = await svc.getSessions({ from: '2026-12-01', to: '2026-12-31' });
    const tue6 = sessions.filter((s) => s.rink === 'macquarie' && s.dow === 2 && s.start === '18:00');
    assert.deepEqual(tue6.map((s) => s.date), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']);
    assert.equal(tue6.find((s) => s.date === '2026-12-15').manual, true, 'gap filled manually');
    assert.equal(tue6.find((s) => s.date === '2026-12-08').manual, undefined, 'feed copy wins');
  } finally {
    RINKS.macquarie.adapter = orig.m; RINKS.icezoo.adapter = orig.i;
  }
});

test('snapshot fallback: live first, saved copy when blocked, pending for other months', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { withSnapshotFallback, writeSnapshot } = await import('../src/snapshot.js');
  const dir = await mkdtemp(join(tmpdir(), 'snap-'));
  await writeSnapshot(dir, 'macquarie', '2026-12', [{ title: 'Public Session', date: '2026-12-05', start: '14:30', end: '16:30' }], '2026-12-01T00:00:00Z');
  const cache = withSnapshotFallback({ dir, currentMonth: '2026-12' });
  const blocked = async () => { throw new Error('HTTP 403 from macquarieicerink.com.au'); };

  const live = await cache('macquarie:2026-12', async () => [{ live: true }]);
  assert.deepEqual([live.value, live.error], [[{ live: true }], null]);

  const saved = await cache('macquarie:2026-12', blocked);
  assert.equal(saved.error, null);
  assert.equal(saved.value.length, 1);
  assert.equal(saved.dataAt, Date.parse('2026-12-01T00:00:00Z'));

  const future = await cache('macquarie:2027-02', blocked);
  assert.match(future.error, /published yet/, 'other months without a copy count as pending');

  const current = await cache('icezoo:2026-12', blocked);
  assert.match(current.error, /HTTP 403.*no saved copy/, 'current month without a copy fails');
});
