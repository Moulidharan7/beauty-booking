// Shared test helpers. Owner: lead. Each *.test.js file runs in its own process with its own in-memory DB.
// The real worker (src/worker.js) runs against tests/d1-shim.js (D1 API over node:sqlite), wrapped in a
// node:http server on a random port, so tests make real HTTP requests just like a browser would.
import { before, after } from 'node:test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './d1-shim.js';
import worker from '../src/worker.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { d1, sqlite } = createD1();
sqlite.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf8'));

// Raw synchronous node:sqlite handle on the same database (for test setup and checks).
export const db = sqlite;

// Stand-in for the Workers Static Assets binding, with html_handling "auto-trailing-slash":
// /book -> book.html, /app/ -> app/index.html, /book.html -> 307 /book.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PUBLIC = path.join(ROOT, 'public');
const ASSETS = {
  async fetch(req) {
    const url = new URL(req.url);
    const p = decodeURIComponent(url.pathname);
    if (p.endsWith('.html')) {
      const pretty = p.endsWith('/index.html') ? p.slice(0, -'index.html'.length) : p.slice(0, -'.html'.length);
      return new Response(null, { status: 307, headers: { location: pretty } });
    }
    const candidates = p.endsWith('/') ? [p + 'index.html'] : [p, p + '.html'];
    for (const c of candidates) {
      const file = path.join(PUBLIC, c);
      if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile())
        return new Response(fs.readFileSync(file), { headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' } });
    }
    return new Response('Not found', { status: 404 });
  },
};

// The worker's env. DEMO is off, as in the old tests (555 numbers rejected).
export const env = { DB: d1, ASSETS };
export { worker };

let base, server;
before(() => new Promise((r) => {
  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    const request = new Request(base + req.url, { method: req.method, headers, body: body.length ? body : undefined });
    const out = await worker.fetch(request, env, { waitUntil() {}, passThroughOnException() {} });
    const h = {};
    out.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
    const cookies = out.headers.getSetCookie();
    if (cookies.length) h['set-cookie'] = cookies;
    res.writeHead(out.status, h);
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); });
}));
after(() => server.close());

// A client with its own cookie jar and its own fake IP (sent as CF-Connecting-IP, which Cloudflare sets),
// so tests can act as different owners / anonymous clients without tripping per-IP rate limits.
let ipSeq = 0;
export function client() {
  let cookie = '';
  const ip = `10.0.${Math.floor(++ipSeq / 250)}.${ipSeq % 250 + 1}`;
  const call = async (method, url, body, { anon = false } = {}) => {
    const r = await fetch(base + url, {
      method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(!anon && cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc && !anon) cookie = sc.split(';')[0];
    return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
  };
  return { call, ip, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

let phoneSeq = 0;
// Signs up a new owner and returns { c (client), me, services, slug, byName(name) }.
export async function newOwner(overrides = {}) {
  const c = client();
  const phone = overrides.phone || `98${String(76500000 + ++phoneSeq).padStart(8, '0')}`;
  const r = await c.call('POST', '/api/signup', { name: 'Priya', business: `Priya Beauty ${phoneSeq}`, phone, password: 'password1', upi_id: 'priya@okhdfcbank', ...overrides });
  if (r.status !== 200) throw new Error('signup failed: ' + JSON.stringify(r.json));
  const me = (await c.call('GET', '/api/me')).json;
  const services = (await c.call('GET', '/api/services')).json;
  return { c, me, slug: me.slug, services, byName: (n) => services.find((s) => s.name === n) };
}

// Dates far enough ahead that "today" / lead-time logic doesn't interfere (IST-agnostic).
export function nextWeekday(dow, minDaysAhead = 8) {
  const d = new Date(Date.now() + minDaysAhead * 86400000);
  while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const MON = nextWeekday(1);
export const SUN = addDays(MON, -1);

export const baseUrl = () => base; // for tests that need raw fetch
