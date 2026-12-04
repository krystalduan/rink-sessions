import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { RINKS, publicRink } from './src/rinks.js';
import { createCache } from './src/cache.js';
import { createStore } from './src/store.js';
import { createSessionService, BUSY_SCALE } from './src/sessions.js';
import { isDate, isClock, TZ, todayInSydney } from './src/time.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
if (process.env.NODE_ENV === 'production' && !(process.env.ADMIN_TOKEN?.length >= 16)) {
  console.error('ADMIN_TOKEN must be set (16+ characters) when NODE_ENV=production.');
  process.exit(1);
}
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || randomBytes(9).toString('base64url');
if (!process.env.ADMIN_TOKEN) console.log(`No ADMIN_TOKEN set; edit token for this run: ${ADMIN_TOKEN}`);

// DATA_DIR should point at a persistent disk in production; the repo's data/ seeds it.
const SEED_DIR = join(ROOT, 'data');
const store = createStore(process.env.DATA_DIR || SEED_DIR, SEED_DIR);
const service = createSessionService({ cache: createCache(), store });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function isAdmin(req) {
  const got = Buffer.from((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(ADMIN_TOKEN);
  return got.length === want.length && timingSafeEqual(got, want);
}
function requireAdmin(req) { if (!isAdmin(req)) throw new HttpError(401, 'Edit token required'); }

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 100_000) throw new HttpError(413, 'Body too large'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

function cleanOps(body) {
  if (!Array.isArray(body?.profiles)) throw new HttpError(400, 'Expected { profiles: [] }');
  return body.profiles.slice(0, 100).map((p) => {
    const rinks = (Array.isArray(p.rinks) ? p.rinks : []).filter((r) => r === 'all' || RINKS[r]);
    return {
      id: typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) ? p.id : randomUUID(),
      name: String(p.name ?? '').trim().slice(0, 60) || 'Unnamed',
      rinks: rinks.length ? [...new Set(rinks)] : ['all'],
      rules: (Array.isArray(p.rules) ? p.rules : []).slice(0, 30).map((r) => ({
        days: [...new Set((r.days || []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(),
        start: r.start, end: r.end,
      })).filter((r) => r.days.length && isClock(r.start) && isClock(r.end) && r.start < r.end),
    };
  });
}

const routes = {
  'GET /api/meta': async () => ({
    tz: TZ, today: todayInSydney(), busyScale: BUSY_SCALE,
    rinks: Object.values(RINKS).map(publicRink),
    categories: [{ id: 'public', label: 'Public, disco & cheap skate' }, { id: 'figure', label: 'Figure' }],
  }),

  'GET /api/sessions': async (req, url) => {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'from/to must be YYYY-MM-DD');
    if ((Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new HttpError(400, 'Range too large (max 62 days)');
    return service.getSessions({ from, to, include: url.searchParams.get('include') || 'relevant' });
  },

  'GET /api/ops': async () => store.read('ops', { profiles: [] }),
  'PUT /api/ops': async (req) => {
    requireAdmin(req);
    const profiles = cleanOps(await readJson(req));
    await store.write('ops', { profiles });
    return { profiles };
  },

  'GET /api/busyness': async () => store.read('busyness', { estimates: {} }),
  'PUT /api/busyness': async (req) => {
    requireAdmin(req);
    const { key, level } = await readJson(req);
    const m = typeof key === 'string' && key.match(/^([a-z]+)\|(dow[0-6]|\d{4}-\d\d-\d\d)\|(\d\d:\d\d)$/);
    if (!m || !RINKS[m[1]] || !isClock(m[3])) throw new HttpError(400, 'Bad key');
    if (level !== null && !(Number.isInteger(level) && level >= 1 && level <= 5)) throw new HttpError(400, 'level must be 1–5 or null');
    const data = await store.read('busyness', { estimates: {} });
    data.estimates ??= {};
    if (level === null) delete data.estimates[key]; else data.estimates[key] = level;
    await store.write('busyness', data);
    return data;
  },

  'GET /api/admin/check': async (req) => { requireAdmin(req); return { ok: true }; },
  'GET /api/health': async () => ({ ok: true }),
};

async function serveStatic(res, pathname) {
  const rel = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)).replace(/^([/\\])+/, '');
  const file = join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) throw new HttpError(404, 'Not found');
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch { throw new HttpError(404, 'Not found'); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return send(res, 200, await route(req, url));
    if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Unknown endpoint');
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    await serveStatic(res, url.pathname);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    send(res, status, { error: status === 500 ? 'Server error' : err.message });
  }
});

server.listen(PORT, () => console.log(`Rink sessions on http://localhost:${PORT}`));
