// Shared test helpers. Owner: lead. Each *.test.js file runs in its own process with its own in-memory DB.
process.env.DB_PATH = ':memory:';
const { before, after } = require('node:test');
const app = require('../server');

let base, server;
before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(() => server.close());

// A client with its own cookie jar and its own fake IP (X-Forwarded-For is trusted from loopback),
// so tests can act as different owners / anonymous clients without tripping per-IP rate limits.
let ipSeq = 0;
function client() {
  let cookie = '';
  const ip = `10.0.${Math.floor(++ipSeq / 250)}.${ipSeq % 250 + 1}`;
  const call = async (method, url, body, { anon = false } = {}) => {
    const r = await fetch(base + url, {
      method, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(!anon && cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc && !anon) cookie = sc.split(';')[0];
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return { call, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

let phoneSeq = 0;
// Signs up a new owner and returns { c (client), me, services, slug, byName(name) }.
async function newOwner(overrides = {}) {
  const c = client();
  const phone = overrides.phone || `98${String(76500000 + ++phoneSeq).padStart(8, '0')}`;
  const r = await c.call('POST', '/api/signup', { name: 'Priya', business: `Priya Beauty ${phoneSeq}`, phone, password: 'password1', upi_id: 'priya@okhdfcbank', ...overrides });
  if (r.status !== 200) throw new Error('signup failed: ' + JSON.stringify(r.json));
  const me = (await c.call('GET', '/api/me')).json;
  const services = (await c.call('GET', '/api/services')).json;
  return { c, me, slug: me.slug, services, byName: (n) => services.find((s) => s.name === n) };
}

// Dates far enough ahead that "today" / lead-time logic doesn't interfere (IST-agnostic).
function nextWeekday(dow, minDaysAhead = 8) {
  const d = new Date(Date.now() + minDaysAhead * 86400000);
  while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const MON = nextWeekday(1);
const SUN = addDays(MON, -1);

const baseUrl = () => base; // for tests that need raw fetch

module.exports = { client, newOwner, nextWeekday, addDays, MON, SUN, baseUrl };
