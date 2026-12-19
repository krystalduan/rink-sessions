// Rink Sessions front end: no build step, no dependencies.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon → Sun

// ---------- date helpers (dates are 'YYYY-MM-DD' strings, Sydney wall-clock) ----------
const toD = (s) => new Date(`${s}T12:00:00Z`);
const fromD = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return fromD(d); };
const dow = (s) => toD(s).getUTCDay();
const mondayOf = (s) => addDays(s, -((dow(s) + 6) % 7));
const firstOfMonth = (s) => `${s.slice(0, 7)}-01`;
const addMonths = (s, n) => { const d = toD(firstOfMonth(s)); d.setUTCMonth(d.getUTCMonth() + n); return fromD(d); };
const dayNum = (s) => Number(s.slice(8));
const monthIdx = (s) => Number(s.slice(5, 7)) - 1;
const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const fmtTime = (hhmm) => {
  const h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3);
  return `${h % 12 || 12}${m === '00' ? '' : `:${m}`}${h < 12 ? 'am' : 'pm'}`;
};
const fmtRange = (s) => `${fmtTime(s.start)}–${fmtTime(s.end)}`;
const longDate = (s) => `${DAYS_LONG[dow(s)]} ${dayNum(s)} ${MONTHS[monthIdx(s)]}`;

// Static mode (GitHub Pages build): sessions come from a pre-built file and there's no server to edit.
const STATIC = document.documentElement.dataset.static === 'true';
// "Today" in Sydney, from the viewer's clock (a static build can be days old).
const todaySydney = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());

// ---------- persisted UI prefs (best effort) ----------
const prefs = {
  get(k, d) { try { const v = localStorage.getItem(`rs.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`rs.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

// ---------- people (ops + friends) ----------
// Each visitor's people live only in their own browser: nothing personal is stored on the server
// or in the repo, and a new visitor starts with an empty list.
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
function normalisePerson(p) {
  if (!p || typeof p !== 'object') return null;
  const rinks = (Array.isArray(p.rinks) ? p.rinks : []).filter((r) => typeof r === 'string' && /^[a-z]+$/.test(r));
  return {
    id: typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : crypto.randomUUID(),
    name: String(p.name ?? '').trim().slice(0, 60) || 'Unnamed',
    type: p.type === 'friend' ? 'friend' : 'op', // old ops.json entries have no type: they're ops
    rinks: rinks.length ? rinks.slice(0, 1) : ['all'],
    rules: (Array.isArray(p.rules) ? p.rules : []).slice(0, 30).map((r) => ({
      days: [...new Set((r?.days || []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(),
      start: r?.start, end: r?.end,
    })).filter((r) => r.days.length && CLOCK.test(r.start) && CLOCK.test(r.end) && r.start < r.end),
  };
}
const loadPeople = () => (prefs.get('people', []) || []).map(normalisePerson).filter(Boolean);
function savePeople(list) { state.people = list; prefs.set('people', list); }

const state = {
  meta: null,
  view: ['week', 'month'].includes(new URLSearchParams(location.search).get('view')) ? new URLSearchParams(location.search).get('view') : prefs.get('view', 'week'),
  anchor: null,
  selected: null,
  rinks: new Set(prefs.get('rinks', [])),
  cats: new Set(prefs.get('cats', ['public', 'figure'])),
  // Ops clashes are only ever marked, never hidden ('hide' from older versions becomes 'flag').
  opsMode: prefs.get('opsMode', 'flag') === 'off' ? 'off' : 'flag',
  token: prefs.get('token', null),
  planned: new Set(prefs.get('planned', [])), // session ids; personal, kept in this browser
  plannedOnly: false,
  people: [],
  sessions: [],
  sources: {},
  loadedKey: null,
  loading: false,
  error: null,
};

// ---------- API ----------
async function api(path, { method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  if (body) headers['content-type'] = 'application/json';
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; throw e; }
  return data;
}

function visibleRange() {
  if (state.view === 'week') { const from = mondayOf(state.anchor); return { from, to: addDays(from, 6) }; }
  const first = firstOfMonth(state.anchor);
  const from = mondayOf(first);
  const last = addDays(addMonths(first, 1), -1);
  return { from, to: addDays(mondayOf(last), 6) };
}

let staticData = null;
async function staticSessions(from, to) {
  staticData ??= await api('api/sessions.json');
  return { ...staticData, sessions: staticData.sessions.filter((s) => s.date >= from && s.date <= to) };
}

async function loadSessions() {
  const { from, to } = visibleRange();
  const key = `${from}|${to}`;
  if (key === state.loadedKey) return;
  state.loadedKey = key; state.loading = true; state.error = null; render();
  try {
    const data = STATIC ? await staticSessions(from, to) : await api(`api/sessions?from=${from}&to=${to}`);
    if (state.loadedKey !== key) return; // user navigated away meanwhile
    state.sessions = data.sessions; state.sources = data.sources;
  } catch (e) {
    state.error = e.message; state.sessions = [];
  } finally {
    if (state.loadedKey === key) { state.loading = false; render(); }
  }
}

// ---------- matching people to sessions ----------
const overlaps = (p, s) => (p.rinks.includes('all') || p.rinks.includes(s.rink)) &&
  p.rules.some((r) => r.days.includes(s.dow) && s.start < r.end && s.end > r.start);
const peopleAt = (s, type) => state.people.filter((p) => p.type === type && overlaps(p, s));

function visibleSessions() {
  return state.sessions
    .filter((s) => state.rinks.has(s.rink) && state.cats.has(s.category))
    // Friends are always shown; ops only when the Ops toggle is on.
    .map((s) => ({ ...s, clash: state.opsMode === 'off' ? [] : peopleAt(s, 'op'), friends: peopleAt(s, 'friend'), planned: state.planned.has(s.id) }))
    .filter((s) => !state.plannedOnly || s.planned);
}

function togglePlanned(id) {
  state.planned.has(id) ? state.planned.delete(id) : state.planned.add(id);
  // Drop plans for dates more than a month in the past so storage doesn't grow forever.
  const cutoff = addDays(state.meta.today, -31);
  for (const p of state.planned) if (p.split(':')[1] < cutoff) state.planned.delete(p);
  prefs.set('planned', [...state.planned]);
}

const cls = (s) => [s.friends.length && 'friend', s.clash.length && 'clash', s.planned && 'planned'].filter(Boolean).join(' ');
const names = (list) => esc(list.map((p) => p.name).join(', '));
const friendTag = (s) => s.friends.length ? `<span class="friend-tag">★ ${names(s.friends)}</span>` : '';
const plannedTag = (s) => s.planned ? '<span class="planned-tag">✓ Planned visit</span>' : '';

const rinkOf = (id) => state.meta.rinks.find((r) => r.id === id);
// Colour by rink: Macquarie blue, Alexandria (Ice Zoo) green.
const rkStyle = (s) => `--rk: var(--rk-${s.rink}); --fill: var(--fill-${s.rink})`;
function skates(s, { long = false } = {}) {
  if (!s.busy) return long ? '<span class="skates none">Not rated yet</span>' : '';
  const scale = state.meta.busyScale.find((b) => b.level === s.busy.level);
  return `<span class="skates" title="${esc(`${scale.label} · ${scale.range}`)}">${'⛸'.repeat(s.busy.level)}</span>${long ? ` ${esc(scale.label)} · ${esc(scale.range)}` : ''}`;
}
const clashTag = (s) => s.clash.length ? `<span class="clash-tag">⚠ ${names(s.clash)}</span>` : '';

// ---------- render ----------
function render() {
  const { meta } = state;
  if (!meta) return;

  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === state.opsMode)));

  const enabled = meta.rinks.filter((r) => r.enabled);
  const allOn = enabled.every((r) => state.rinks.has(r.id));
  $('#rink-chips').innerHTML =
    `<button class="chip" data-rink="all" aria-pressed="${allOn}">All</button>` +
    meta.rinks.map((r) => `<button class="chip" data-rink="${r.id}" aria-pressed="${state.rinks.has(r.id)}" ${r.enabled ? '' : 'disabled title="Coming soon"'}>
      <span class="dot" style="--c: var(--rk-${r.id})"></span>${esc(r.short)}${r.enabled ? '' : ' · soon'}</button>`).join('');
  $('#cat-chips').innerHTML = meta.categories.map((c) =>
    `<button class="chip" data-cat="${c.id}" aria-pressed="${state.cats.has(c.id)}">${esc(c.label)}</button>`).join('') +
    `<button class="chip chip-planned" data-planned-only aria-pressed="${state.plannedOnly}">✓ Planned only${state.planned.size ? ` (${state.planned.size})` : ''}</button>`;

  const edit = $('#edit-btn');
  edit.hidden = STATIC;
  edit.textContent = state.token ? 'Editing on' : 'Edit';
  edit.classList.toggle('on', !!state.token);

  const { from } = visibleRange();
  $('#range-title').textContent = state.view === 'week'
    ? (() => { const to = addDays(from, 6); return monthIdx(from) === monthIdx(to)
      ? `${dayNum(from)}–${dayNum(to)} ${MONTHS[monthIdx(to)]} ${to.slice(0, 4)}`
      : `${dayNum(from)} ${MONTHS[monthIdx(from)].slice(0, 3)} – ${dayNum(to)} ${MONTHS[monthIdx(to)].slice(0, 3)} ${to.slice(0, 4)}`; })()
    : `${MONTHS[monthIdx(state.anchor)]} ${state.anchor.slice(0, 4)}`;

  renderBanner();
  const cal = $('#cal');
  if (state.loading && !state.sessions.length) cal.innerHTML = '<div class="loading">Fetching the latest timetables…</div>';
  else if (state.error) cal.innerHTML = `<div class="empty">Couldn't load sessions: ${esc(state.error)}</div>`;
  else if (state.view === 'week') renderWeek(cal);
  else renderMonth(cal);

  const panel = $('#panel');
  const showPanel = state.view === 'month';
  panel.hidden = !showPanel;
  $('#main').classList.toggle('with-panel', showPanel);
  if (showPanel) renderPanel(panel);

  $('#legend').innerHTML = '<span class="key key-macquarie">Macquarie</span><span class="key key-icezoo">Alexandria</span><span class="key key-friend">★ Friend there</span><span class="key key-op">⚠ Op there</span><span class="key key-planned">✓ Planned visit</span><b>Busyness</b> ' + meta.busyScale.map((b) => `<span>${'⛸'.repeat(b.level)} ${esc(b.range)}</span>`).join('');
  const times = Object.values(state.sources).map((s) => Date.parse(s.fetchedAt)).filter(Boolean);
  const cover = STATIC && meta.coverage ? `covers ${dayNum(meta.coverage.from)} ${MONTHS[monthIdx(meta.coverage.from)].slice(0, 3)} – ${dayNum(meta.coverage.to)} ${MONTHS[monthIdx(meta.coverage.to)].slice(0, 3)}` : '';
  $('#status').textContent = [times.length && `Timetables checked ${ago(Math.min(...times))}`, cover].filter(Boolean).join(' · ');
}

function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

function renderBanner() {
  const msgs = [];
  for (const [id, src] of Object.entries(state.sources)) {
    if (!state.rinks.has(id) || src.ok) continue;
    const r = rinkOf(id);
    for (const e of src.errors) {
      const [y, m] = e.month.split('-').map(Number);
      msgs.push(`<b>${esc(r.short)}</b> ${esc(MONTHS[m - 1])} ${y}: ${e.stale ? 'showing the last copy we got; ' : 'not available; '}${esc(e.error)}`);
    }
  }
  const b = $('#banner');
  b.hidden = !msgs.length;
  b.innerHTML = msgs.join('<br>');
}

// Rinks that share a time slot sit side by side in this order: Macquarie always on the left.
const RINK_ORDER = ['macquarie', 'icezoo', 'canterbury'];
const rinkRank = (id) => { const i = RINK_ORDER.indexOf(id); return i < 0 ? RINK_ORDER.length : i; };

function layoutLanes(list) {
  // Group sessions that overlap in time into clusters. Inside a cluster each rink gets its own block
  // of columns (Macquarie first, then Ice Zoo), packed greedily so back-to-back sessions share a column.
  const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const out = []; let cluster = []; let clusterEnd = '';
  const flush = () => {
    const placed = []; let offset = 0;
    const rinks = [...new Set(cluster.map((s) => s.rink))].sort((a, b) => rinkRank(a) - rinkRank(b));
    for (const rink of rinks) {
      const lanes = [];
      for (const s of cluster.filter((x) => x.rink === rink)) {
        let i = lanes.findIndex((end) => end <= s.start);
        if (i < 0) { i = lanes.length; lanes.push(''); }
        lanes[i] = s.end; placed.push({ s, lane: offset + i });
      }
      offset += lanes.length;
    }
    for (const p of placed) p.lanes = offset;
    out.push(...placed);
    cluster = [];
  };
  for (const s of sorted) {
    if (cluster.length && s.start >= clusterEnd) flush();
    cluster.push(s); clusterEnd = cluster.length === 1 ? s.end : (s.end > clusterEnd ? s.end : clusterEnd);
  }
  if (cluster.length) flush();
  return out;
}

// Months in view that a selected rink hasn't published yet (week view: the week's months; month view: that month).
function unpublishedNotes() {
  const months = state.view === 'week'
    ? [...new Set(WEEK_ORDER.map((_, i) => addDays(mondayOf(state.anchor), i).slice(0, 7)))]
    : [state.anchor.slice(0, 7)];
  const notes = [];
  for (const r of state.meta.rinks) {
    const pending = state.sources[r.id]?.pending || [];
    if (!state.rinks.has(r.id)) continue;
    for (const m of months.filter((x) => pending.includes(x))) {
      notes.push(`<b>${esc(r.short)}</b>: session times not published for ${MONTHS[Number(m.slice(5)) - 1]}`);
    }
  }
  return notes;
}
const notesHtml = (notes) => notes.length ? `<div class="unpublished">${notes.join('<br>')}</div>` : '';

function renderWeek(cal) {
  const from = mondayOf(state.anchor);
  const days = WEEK_ORDER.map((_, i) => addDays(from, i));
  const list = visibleSessions();
  let lo = 7, hi = 22;
  for (const s of list) { lo = Math.min(lo, Math.floor(mins(s.start) / 60)); hi = Math.max(hi, Math.ceil(mins(s.end) / 60)); }
  const hourPx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour')) || 52;
  const height = (hi - lo) * hourPx;
  const y = (t) => ((mins(t) - lo * 60) / 60) * hourPx;
  const today = state.meta.today;

  let html = '<div class="week"><div class="wk-head"><div></div>' +
    days.map((d) => `<div class="${d === today ? 'is-today' : ''}">${DAYS[dow(d)]}<b>${dayNum(d)}</b></div>`).join('') + '</div>';
  html += `<div class="wk-body" style="height:${height}px"><div class="gutter">` +
    Array.from({ length: hi - lo }, (_, i) => i ? `<span style="top:${i * hourPx}px">${fmtTime(`${String(lo + i).padStart(2, '0')}:00`)}</span>` : '').join('') + '</div>';
  for (const d of days) {
    html += `<div class="daycol ${d === today ? 'is-today' : ''}">`;
    for (const { s, lane, lanes } of layoutLanes(list.filter((s) => s.date === d))) {
      const top = y(s.start), h = Math.max(y(s.end) - top - 2, 22);
      const w = 100 / lanes;
      html += `<button class="ev ${cls(s)}" data-id="${esc(s.id)}" style="${rkStyle(s)};top:${top}px;height:${h}px;left:calc(${lane * w}% + 2px);width:calc(${w}% - 4px)"
        title="${esc(`${s.kind} · ${rinkOf(s.rink).abbr} · ${fmtRange(s)}`)}">
        <span class="t">${esc(s.kind)}</span><span class="r">${esc(rinkOf(s.rink).abbr)}</span>
        <span class="m">${fmtRange(s)} ${skates(s)}</span>${plannedTag(s)}${friendTag(s)}${clashTag(s)}</button>`;
    }
    html += '</div>';
  }
  html += '</div></div>';
  const notes = unpublishedNotes();
  cal.innerHTML = notesHtml(notes) + html;
  if (!list.length && !notes.length && !state.loading) cal.insertAdjacentHTML('beforeend', '<div class="empty">No matching sessions this week.</div>');
}

function renderMonth(cal) {
  const { from, to } = visibleRange();
  const month = monthIdx(state.anchor);
  const list = visibleSessions();
  const byDay = Map.groupBy ? Map.groupBy(list, (s) => s.date) : list.reduce((m, s) => m.set(s.date, [...(m.get(s.date) || []), s]), new Map());
  let html = '<div class="month"><div class="mo-head">' + WEEK_ORDER.map((d) => `<div>${DAYS[d]}</div>`).join('') + '</div><div class="mo-grid">';
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const items = byDay.get(d) || [];
    const cellCls = [monthIdx(d) !== month && 'out', d === state.meta.today && 'is-today', d === state.selected && 'selected'].filter(Boolean).join(' ');
    // Show every session (a busy day is ~10). On the rare day with more, planned visits that would
    // fall into "+N more" jump to the top of the cell so they're always visible.
    const LIMIT = 12;
    const hiddenPlanned = items.slice(LIMIT).filter((s) => s.planned);
    const shown = (hiddenPlanned.length ? [...hiddenPlanned, ...items.filter((s) => !hiddenPlanned.includes(s))] : items).slice(0, LIMIT);
    html += `<button class="cell ${cellCls}" data-day="${d}" aria-label="${esc(longDate(d))}, ${items.length} sessions"><span class="num">${dayNum(d)}</span>` +
      shown.map((s) => `<span class="pill ${cls(s)}" style="${rkStyle(s)}">${s.planned ? '✓ ' : ''}${s.friends.length ? '★ ' : ''}${fmtTime(s.start)} ${esc(s.kind)} · ${esc(rinkOf(s.rink).abbr)}</span>`).join('') +
      (items.length > shown.length ? `<span class="more">+${items.length - shown.length} more</span>` : '') + '</button>';
  }
  cal.innerHTML = notesHtml(unpublishedNotes()) + html + '</div></div>';
}

function cardHtml(s) {
  return `<button class="card ${cls(s)}" data-id="${esc(s.id)}" style="${rkStyle(s)}">
    <span class="row"><span class="time">${fmtRange(s)}</span>${skates(s)}</span>
    <span>${esc(s.kind)} · ${esc(rinkOf(s.rink).abbr)}</span>
    ${s.kind !== s.title ? `<span class="meta">${esc(s.title)}</span>` : ''}${plannedTag(s)}${friendTag(s)}${clashTag(s)}</button>`;
}

function renderPanel(panel) {
  const d = state.selected;
  const items = visibleSessions().filter((s) => s.date === d);
  panel.innerHTML = `<h3>${esc(longDate(d))}</h3>` +
    (items.length ? `<div class="list">${items.map(cardHtml).join('')}</div>` : '<p class="hint">No matching sessions this day.</p>');
}

// ---------- session dialog (details + busyness editor) ----------
function openSession(id) {
  const s = visibleSessions().find((x) => x.id === id);
  if (!s) return;
  const dlg = $('#session-dlg');
  const r = rinkOf(s.rink);
  const weeklyKey = `${s.rink}|dow${s.dow}|${s.start}`;
  const dateKey = `${s.rink}|${s.date}|${s.start}`;
  dlg.innerHTML = `<div class="dlg-head"><div><h3>${esc(s.kind)} · ${esc(r.abbr)}</h3><p class="hint">${esc(longDate(s.date))}</p></div>
      <button class="icon-btn" data-close aria-label="Close">×</button></div>
    <div class="dlg-body">
      ${s.friends.length ? `<div class="friendly">★ Friends there: ${names(s.friends)}</div>` : ''}
      ${s.clash.length ? `<div class="warn">⚠ Ops there: ${names(s.clash)}</div>` : ''}
      <button class="btn plan-btn ${s.planned ? 'on' : ''}" data-plan aria-pressed="${s.planned}">${s.planned ? '✓ Planned visit · remove' : 'Plan to visit'}</button>
      <dl class="kv"><dt>Time</dt><dd>${fmtRange(s)}</dd><dt>Rink</dt><dd>${esc(r.name)}</dd>
        <dt>Listed as</dt><dd>${esc(s.title)}</dd>${s.note ? `<dt>Note</dt><dd>${esc(s.note)}</dd>` : ''}<dt>Busyness</dt><dd>${skates(s, { long: true })}${s.busy?.scope === 'date' ? ' (this date only)' : ''}</dd></dl>
      ${r.website ? `<a href="${esc(r.website)}" target="_blank" rel="noopener">Check the rink's own timetable ↗</a>` : ''}
      ${state.token ? `<fieldset><legend>Set busyness</legend>
        <div class="busy-pick">${state.meta.busyScale.map((b) => `<button data-level="${b.level}" aria-pressed="${s.busy?.level === b.level}" title="${esc(b.range)}">${'⛸'.repeat(b.level)}</button>`).join('')}
          <button data-level="clear">Clear</button></div>
        <label class="radio"><input type="radio" name="scope" value="weekly" ${s.busy?.scope !== 'date' ? 'checked' : ''}> Every ${DAYS_LONG[s.dow]} ${fmtTime(s.start)} session at ${esc(r.short)}</label>
        <label class="radio"><input type="radio" name="scope" value="date" ${s.busy?.scope === 'date' ? 'checked' : ''}> Only ${esc(longDate(s.date))}</label>
        <p class="hint">A one-date rating overrides the weekly one.</p></fieldset>`
      : `<p class="hint">${STATIC ? 'Busyness ratings come from regular skaters.' : 'Turn on Edit (top right) to rate how busy this session gets.'}</p>`}
    </div>`;
  dlg.onclick = async (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    if (e.target.closest('[data-plan]')) { togglePlanned(s.id); dlg.close(); return render(); }
    const btn = e.target.closest('[data-level]');
    if (!btn) return;
    const scope = $('input[name="scope"]:checked', dlg)?.value || 'weekly';
    const level = btn.dataset.level === 'clear' ? null : Number(btn.dataset.level);
    try {
      await api('api/busyness', { method: 'PUT', body: { key: scope === 'date' ? dateKey : weeklyKey, level } });
      dlg.close();
      state.loadedKey = null; await loadSessions();
    } catch (err) { handleAuthError(err); }
  };
  dlg.showModal();
}

// ---------- people dialog (ops + friends, saved in this browser) ----------
function openPeople() {
  const dlg = $('#ops-dlg');
  let draft = structuredClone(state.people);
  const rinkOpts = (sel) => `<option value="all" ${sel === 'all' ? 'selected' : ''}>Any rink</option>` +
    state.meta.rinks.map((r) => `<option value="${r.id}" ${sel === r.id ? 'selected' : ''}>${esc(r.short)}</option>`).join('');
  const sorted = () => draft.map((p, i) => [p, i]).sort((a, b) => (a[0].type === b[0].type ? 0 : a[0].type === 'friend' ? -1 : 1));

  const draw = () => {
    dlg.innerHTML = `<div class="dlg-head"><div><h3>People</h3><p class="hint">Friends are always marked in yellow. Ops are marked in pink when the Ops toggle is on. Saved in this browser only.</p></div>
        <button class="icon-btn" data-close aria-label="Close">×</button></div>
      <div class="dlg-body">
        ${sorted().map(([p, pi]) => `<div class="profile ${p.type}" data-pi="${pi}">
          <div class="profile-top">
            <div class="seg small type-seg" role="group" aria-label="Type">
              <button data-type="friend" aria-pressed="${p.type === 'friend'}">★ Friend</button>
              <button data-type="op" aria-pressed="${p.type === 'op'}">⚠ Op</button>
            </div>
            <input type="text" value="${esc(p.name)}" data-f="name" aria-label="Name">
            <select data-f="rink" aria-label="Rink">${rinkOpts(p.rinks[0] || 'all')}</select>
            <button class="btn danger" data-act="del-profile">Delete</button>
          </div>
          ${p.rules.map((r, ri) => `<div class="rule" data-ri="${ri}">
            <div class="days">${WEEK_ORDER.map((d) => `<button data-day="${d}" aria-pressed="${r.days.includes(d)}">${DAYS[d].slice(0, 2)}</button>`).join('')}</div>
            <input type="time" value="${r.start}" data-f="start" aria-label="From"> to
            <input type="time" value="${r.end}" data-f="end" aria-label="Until">
            <button class="icon-btn" data-act="del-rule" aria-label="Remove time window">×</button>
          </div>`).join('')}
          <div><button class="btn ghost" data-act="add-rule">+ Time window</button></div>
        </div>`).join('') || '<p class="hint">No one added yet. Add a friend to see when they skate, or an op to avoid.</p>'}
        <div class="add-row">
          <button class="btn add-friend" data-act="add-friend">+ Add friend</button>
          <button class="btn add-op" data-act="add-op">+ Add op</button>
        </div>
        <p class="hint" id="ops-err"></p>
      </div>
      <div class="dlg-foot">
        <button class="btn ghost" data-act="import">Import…</button>
        <button class="btn ghost" data-act="export" ${draft.length ? '' : 'disabled'}>Export</button>
        <span class="spacer"></span>
        <button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save</button>
      </div>
      <input type="file" accept="application/json,.json" id="people-file" hidden>`;
  };

  dlg.oninput = (e) => {
    const pEl = e.target.closest('[data-pi]'); if (!pEl) return;
    const p = draft[pEl.dataset.pi]; const f = e.target.dataset.f;
    const rEl = e.target.closest('[data-ri]');
    if (f === 'name') p.name = e.target.value;
    if (f === 'rink') p.rinks = [e.target.value];
    if (rEl && (f === 'start' || f === 'end')) p.rules[rEl.dataset.ri][f] = e.target.value;
  };
  dlg.onchange = async (e) => {
    if (e.target.id !== 'people-file' || !e.target.files[0]) return;
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const list = Array.isArray(data) ? data : data.people || data.profiles || [];
      const ids = new Set(draft.map((p) => p.id));
      const added = list.map(normalisePerson).filter(Boolean).map((p) => (ids.has(p.id) ? { ...p, id: crypto.randomUUID() } : p));
      draft.push(...added);
      draw();
      $('#ops-err', dlg).textContent = `Imported ${added.length} ${added.length === 1 ? 'person' : 'people'}. Press Save to keep them.`;
    } catch { $('#ops-err', dlg).textContent = "That file isn't a people/ops JSON file."; }
  };
  dlg.onclick = (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    const pEl = e.target.closest('[data-pi]'); const p = pEl && draft[pEl.dataset.pi];
    const rEl = e.target.closest('[data-ri]');
    const typeBtn = e.target.closest('[data-type]');
    if (typeBtn && p) { p.type = typeBtn.dataset.type; return draw(); }
    const dayBtn = e.target.closest('[data-day]');
    if (dayBtn && p && rEl) {
      const r = p.rules[rEl.dataset.ri]; const d = Number(dayBtn.dataset.day);
      r.days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d].sort();
      return draw();
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add-friend' || act === 'add-op') {
      draft.push({ id: crypto.randomUUID(), name: '', type: act === 'add-friend' ? 'friend' : 'op', rinks: ['all'], rules: [{ days: [6], start: '10:00', end: '12:00' }] });
      draw();
      return [...dlg.querySelectorAll('[data-f=name]')].find((i) => !i.value)?.focus();
    }
    if (act === 'del-profile') draft.splice(pEl.dataset.pi, 1);
    if (act === 'add-rule') p.rules.push({ days: [], start: '18:00', end: '19:00' });
    if (act === 'del-rule') p.rules.splice(rEl.dataset.ri, 1);
    if (act === 'import') return $('#people-file', dlg).click();
    if (act === 'export') {
      const url = URL.createObjectURL(new Blob([JSON.stringify({ people: draft }, null, 2)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'rink-people.json' }).click();
      return setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    if (act === 'save') {
      const bad = draft.flatMap((p) => p.rules).find((r) => !r.days.length || !r.start || !r.end || r.start >= r.end);
      if (bad) { $('#ops-err', dlg).textContent = 'Each time window needs at least one day and an end time after its start time.'; return; }
      if (draft.some((p) => !p.name.trim())) { $('#ops-err', dlg).textContent = 'Give everyone a name.'; return; }
      savePeople(draft.map(normalisePerson).filter(Boolean));
      dlg.close(); return render();
    }
    if (act) draw();
  };
  draw();
  dlg.showModal();
  dlg.querySelector('[data-f=name]')?.blur();
}

// ---------- edit mode ----------
function handleAuthError(err) {
  if (err.status === 401) { state.token = null; prefs.set('token', null); render(); alert('Edit token was rejected. Turn Edit on again.'); }
  else alert(err.message);
}

async function toggleEdit() {
  if (state.token) { state.token = null; prefs.set('token', null); return render(); }
  const t = prompt('Edit token (printed in the server console, or the ADMIN_TOKEN env var):');
  if (!t) return;
  state.token = t.trim();
  try { await api('api/admin/check'); prefs.set('token', state.token); render(); }
  catch (err) { state.token = null; alert(err.status === 401 ? 'That token is wrong.' : err.message); render(); }
}

// ---------- events ----------
function bind() {
  document.addEventListener('click', (e) => {
    const t = e.target;
    const view = t.closest('[data-view]')?.dataset.view;
    if (view) { state.view = view; prefs.set('view', view); if (view === 'month') state.anchor = state.selected; loadSessions(); return render(); }
    const mode = t.closest('[data-mode]')?.dataset.mode;
    if (mode) { state.opsMode = mode; prefs.set('opsMode', mode); return render(); }
    const rinkBtn = t.closest('[data-rink]');
    if (rinkBtn) {
      const id = rinkBtn.dataset.rink;
      const enabled = state.meta.rinks.filter((r) => r.enabled).map((r) => r.id);
      if (id === 'all') state.rinks = new Set(enabled);
      else state.rinks.has(id) ? state.rinks.delete(id) : state.rinks.add(id);
      prefs.set('rinks', [...state.rinks]); return render();
    }
    if (t.closest('[data-planned-only]')) { state.plannedOnly = !state.plannedOnly; return render(); }
    const cat = t.closest('[data-cat]')?.dataset.cat;
    if (cat) { state.cats.has(cat) ? state.cats.delete(cat) : state.cats.add(cat); prefs.set('cats', [...state.cats]); return render(); }
    const day = t.closest('.cell[data-day]')?.dataset.day;
    if (day) { state.selected = day; return render(); }
    const id = t.closest('#cal [data-id], #panel [data-id]')?.dataset.id;
    if (id) return openSession(id);
  });
  $('#prev').onclick = () => step(-1);
  $('#next').onclick = () => step(1);
  $('#today').onclick = () => { state.anchor = state.selected = state.meta.today; loadSessions(); render(); };
  $('#ops-btn').onclick = openPeople;
  $('#edit-btn').onclick = toggleEdit;
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || /input|select|textarea/i.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
}

function step(n) {
  state.anchor = state.view === 'week' ? addDays(state.anchor, 7 * n) : addMonths(state.anchor, n);
  if (state.view === 'month') state.selected = state.anchor.slice(0, 7) === state.meta.today.slice(0, 7) ? state.meta.today : state.anchor;
  else state.selected = state.anchor;
  loadSessions(); render();
}

async function init() {
  bind();
  try {
    const meta = await api(STATIC ? 'api/meta.json' : 'api/meta');
    meta.today = todaySydney();
    state.meta = meta; state.people = loadPeople();
    state.anchor = state.selected = meta.today;
    const enabled = meta.rinks.filter((r) => r.enabled).map((r) => r.id);
    state.rinks = new Set([...state.rinks].filter((r) => enabled.includes(r)));
    if (!state.rinks.size) state.rinks = new Set(enabled);
    render();
    await loadSessions();
  } catch (e) {
    $('#cal').innerHTML = `<div class="empty">Couldn't reach the server: ${esc(e.message)}</div>`;
  }
}
init();
