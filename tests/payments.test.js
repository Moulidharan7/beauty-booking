// Payments: per-service deposits, smart deposit rule, "I've paid", stats, settings. Owner: W2.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MON, addDays } = require('./helpers');
const db = require('../db');

// helpers.js doesn't export its base URL, so listen on the same app (same in-memory DB) ourselves.
let base, server;
before(() => new Promise((r) => { server = require('../server').listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(() => server.close());

// Public calls with their own fake client IP (server trusts X-Forwarded-For from loopback),
// so the per-IP rate limits on /book and /paid don't trip across tests.
let ipSeq = 0;
const nextIp = () => `10.0.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;
const anonFrom = async (ip, method, url, body, cookie) => {
  const r = await fetch(base + url, {
    method, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null), setCookie: r.headers.get('set-cookie') };
};
const pub = (method, url, body) => anonFrom(nextIp(), method, url, body);

// Like helpers.newOwner(), but signs up from its own fake IP (signup allows 10/min per IP).
let ownerSeq = 0;
async function newOwner(overrides = {}) {
  const ip = nextIp();
  const phone = `81${String(++ownerSeq).padStart(8, '0')}`;
  const su = await anonFrom(ip, 'POST', '/api/signup', { name: 'Priya', business: `Pay Salon ${ownerSeq}`, phone, password: 'password1', upi_id: 'priya@okhdfcbank', ...overrides });
  if (su.status !== 200) throw new Error('signup failed: ' + JSON.stringify(su.json));
  const cookie = su.setCookie.split(';')[0];
  const c = { call: async (m, u, b) => { const r = await anonFrom(ip, m, u, b, cookie); delete r.setCookie; return r; } };
  const me = (await c.call('GET', '/api/me')).json;
  const services = (await c.call('GET', '/api/services')).json;
  return { c, me, slug: me.slug, services, byName: (n) => services.find((x) => x.name === n) };
}

let phoneSeq = 0;
const newPhone = () => `70000${String(++phoneSeq).padStart(5, '0')}`;
const book = (o, service, time, extra = {}) => pub('POST', `/api/public/${o.slug}/book`, {
  service_id: service.id, date: MON, time, name: 'Anita', phone: newPhone(), address: 'HSR', ...extra,
});
// Past history for a phone with an owner, written straight to the DB.
const history = (o, phone, status) => db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date,
    start_min, end_min, customer_name, customer_phone, status) VALUES (?, ?, 'Facial', 800, '2026-01-05', 600, 660, 'X', ?, ?)`)
  .run(providerId(o), o.byName('Facial').id, phone, status);
const providerId = (o) => db.prepare('SELECT id FROM providers WHERE slug = ?').get(o.slug).id;
const setRule = (o, rule, extra = {}) => o.c.call('PUT', '/api/settings', { ...o.me, deposit_rule: rule, ...extra });

test('services: deposit validated (integer, 0..price) and stored', async () => {
  const o = await newOwner();
  const ok = await o.c.call('POST', '/api/services', { name: 'Saree draping', price: 500, duration_minutes: 30, deposit: 200 });
  assert.equal(ok.status, 200);
  for (const deposit of [-1, 501, 12.5, 'abc']) {
    assert.equal((await o.c.call('POST', '/api/services', { name: 'Bad', price: 500, duration_minutes: 30, deposit })).status, 400, `deposit ${deposit}`);
  }
  assert.equal((await o.c.call('PUT', `/api/services/${ok.json.id}`, { name: 'Saree draping', price: 600, duration_minutes: 30, deposit: 600 })).status, 200);
  assert.equal((await o.c.call('PUT', `/api/services/${ok.json.id}`, { name: 'Saree draping', price: 100, duration_minutes: 30, deposit: 600 })).status, 400);
  const s = (await o.c.call('GET', '/api/services')).json.find((x) => x.id === ok.json.id);
  assert.equal(s.deposit, 600);
  assert.equal(s.price, 600);
});

test('public page: has deposit_rule, client_whatsapp, services[].deposit; never phone; no deposit_percent', async () => {
  const o = await newOwner();
  assert.equal(o.me.deposit_percent, undefined);
  const r = await pub('GET', `/api/public/${o.slug}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.phone, undefined);
  assert.equal(r.json.deposit_percent, undefined);
  assert.equal(r.json.deposit_rule, 'new_and_noshow');
  assert.equal(r.json.client_whatsapp, o.me.phone);
  assert.equal(r.json.services.find((s) => s.name === 'Bridal makeup').deposit, 5000);
  assert.equal(r.json.services.find((s) => s.name === 'Facial').deposit, 0);
});

test('booking: ₹0-deposit service has no upi_link; bridal deposit 5000 comes from the service', async () => {
  const o = await newOwner();
  const f = await book(o, o.byName('Facial'), '10:00');
  assert.equal(f.status, 200);
  assert.equal(f.json.deposit_amount, 0);
  assert.equal(f.json.upi_link, null);
  assert.match(f.json.token, /^[0-9a-f]{32,}$/);
  assert.equal(f.json.client_whatsapp, o.me.phone);

  const b = await pub('POST', `/api/public/${o.slug}/book`, { service_id: o.byName('Bridal makeup').id, date: addDays(MON, 1), time: '10:00', name: 'Meena', phone: newPhone(), address: 'Koramangala' });
  assert.equal(b.status, 200);
  assert.equal(b.json.deposit_amount, 5000);
  assert.equal(b.json.hold_minutes, 60);
  assert.equal(b.json.upi_link, `upi://pay?pa=priya%40okhdfcbank&pn=${encodeURIComponent(o.me.business)}&am=5000&cu=INR&tn=Booking%20%23${b.json.id}`);
  // response only has the amount, nothing about the client's history
  assert.deepEqual(Object.keys(b.json).sort(), ['client_whatsapp', 'deposit_amount', 'hold_minutes', 'id', 'token', 'upi_id', 'upi_link']);
  const row = db.prepare('SELECT client_token, source FROM bookings WHERE id = ?').get(b.json.id);
  assert.equal(row.client_token, b.json.token);
  assert.equal(row.source, 'link');
});

test('deposit rule new_and_noshow: new pays, regular skips, past no-show pays, 1 completed + 1 no-show pays', async () => {
  const o = await newOwner();
  const party = o.byName('Party makeup');
  const regular = newPhone(), flaky = newPhone(), mixed = newPhone();
  history(o, regular, 'completed');
  history(o, flaky, 'no_show');
  history(o, mixed, 'completed'); history(o, mixed, 'no_show');

  assert.equal((await book(o, party, '10:00')).json.deposit_amount, 1000); // new client
  const reg = await book(o, party, '12:00', { phone: regular });
  assert.equal(reg.json.deposit_amount, 0);
  assert.equal(reg.json.upi_link, null);
  assert.equal((await book(o, party, '14:00', { phone: flaky })).json.deposit_amount, 1000);
  assert.equal((await book(o, party, '16:00', { phone: mixed })).json.deposit_amount, 1000);
});

test('deposit rule: regulars of one owner are new to another; cancelled/pending history does not count', async () => {
  const a = await newOwner(), b = await newOwner();
  const phone = newPhone();
  history(a, phone, 'completed');
  assert.equal((await book(b, b.byName('Party makeup'), '10:00', { phone })).json.deposit_amount, 1000);
  const p2 = newPhone();
  history(a, p2, 'cancelled'); history(a, p2, 'pending');
  assert.equal((await book(a, a.byName('Party makeup'), '10:00', { phone: p2 })).json.deposit_amount, 1000);
});

test("deposit rule 'all' charges regulars; 'none' charges nobody; no upi_id charges nobody", async () => {
  const o = await newOwner();
  const party = o.byName('Party makeup');
  const regular = newPhone();
  history(o, regular, 'completed');
  assert.equal((await setRule(o, 'all')).status, 200);
  assert.equal((await book(o, party, '10:00', { phone: regular })).json.deposit_amount, 1000);

  assert.equal((await setRule(o, 'none')).status, 200);
  const n = await book(o, party, '12:00');
  assert.equal(n.json.deposit_amount, 0);
  assert.equal(n.json.upi_link, null);

  const noUpi = await newOwner({ upi_id: '' });
  assert.equal((await setRule(noUpi, 'all')).status, 200);
  const x = await book(noUpi, noUpi.byName('Bridal makeup'), '10:00');
  assert.equal(x.json.deposit_amount, 0);
  assert.equal(x.json.upi_link, null);
});

test("I've paid: wrong token 404, bad ref 400, right token ok, idempotent, keeps first claim time", async () => {
  const o = await newOwner();
  const b = (await book(o, o.byName('Party makeup'), '10:00')).json;
  const url = `/api/public/bookings/${b.id}/paid`;
  assert.equal((await pub('POST', url, { token: 'nope' })).status, 404);
  assert.equal((await pub('POST', url, { token: b.token.slice(0, -1) + (b.token.endsWith('0') ? '1' : '0') })).status, 404);
  assert.equal((await pub('POST', url, {})).status, 404);
  assert.equal((await pub('POST', '/api/public/bookings/999999/paid', { token: b.token })).status, 404);
  for (const ref of ['123', '12345', 'abcd', '12a4']) assert.equal((await pub('POST', url, { token: b.token, ref })).status, 400, `ref ${ref}`);
  // bad token wins over bad ref (don't leak that the id exists)
  assert.equal((await pub('POST', url, { token: 'nope', ref: 'x' })).status, 404);

  const ok = await pub('POST', url, { token: b.token, ref: '4821' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { ok: true });
  db.prepare("UPDATE bookings SET payment_claimed_at = '2027-01-01 10:00:00' WHERE id = ?").run(b.id);
  assert.equal((await pub('POST', url, { token: b.token })).status, 200);
  let row = db.prepare('SELECT payment_claimed_at, payment_ref FROM bookings WHERE id = ?').get(b.id);
  assert.equal(row.payment_claimed_at, '2027-01-01 10:00:00');
  assert.equal(row.payment_ref, '4821'); // a repeat claim without ref keeps it

  const view = (await o.c.call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json.find((x) => x.id === b.id);
  assert.equal(view.payment_claimed, true);
  assert.equal(view.payment_ref, '4821');
  assert.equal(view.status, 'pending');
  assert.equal(view.deposit_paid, false);
});

test("I've paid: owner-added booking (empty token) can't be claimed", async () => {
  const o = await newOwner();
  const id = Number(db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, source) VALUES (?, ?, 'Facial', 800, ?, 600, 660, 'X', '9000000009', 'owner')`)
    .run(providerId(o), o.byName('Facial').id, MON).lastInsertRowid);
  assert.equal((await pub('POST', `/api/public/bookings/${id}/paid`, { token: '' })).status, 404);
});

test("I've paid is rate-limited per IP", async () => {
  const ip = '10.9.9.9';
  let last;
  for (let i = 0; i < 25; i++) last = await anonFrom(ip, 'POST', '/api/public/bookings/1/paid', { token: 'x' });
  assert.equal(last.status, 429);
});

test('hold: claimed booking keeps its slot after 60 min; unclaimed one is released', async () => {
  const o = await newOwner();
  const party = o.byName('Party makeup');
  const slots = async () => (await pub('GET', `/api/public/${o.slug}/slots?service=${party.id}&date=${MON}`)).json.slots;
  const claimed = (await book(o, party, '10:00')).json;
  const unclaimed = (await book(o, party, '15:00')).json;
  assert.equal((await pub('POST', `/api/public/bookings/${claimed.id}/paid`, { token: claimed.token })).status, 200);
  db.prepare("UPDATE bookings SET created_at = datetime('now', '-2 hours') WHERE id IN (?, ?)").run(claimed.id, unclaimed.id);
  const s = await slots();
  assert.ok(!s.includes('10:00'), 'claimed booking still holds 10:00');
  assert.ok(s.includes('15:00'), 'unclaimed expired hold is released');
  // and nobody can book over the claimed one
  assert.equal((await book(o, party, '10:00')).status, 409);
});

test("I've paid after the hold expired: ok if the slot is still free, 409 if someone took it", async () => {
  const o = await newOwner();
  const party = o.byName('Party makeup');
  const free = (await book(o, party, '10:00')).json;
  const taken = (await book(o, party, '15:00')).json;
  db.prepare("UPDATE bookings SET created_at = datetime('now', '-2 hours') WHERE id IN (?, ?)").run(free.id, taken.id);
  assert.equal((await book(o, party, '15:00')).status, 200); // someone else takes the released slot
  assert.equal((await pub('POST', `/api/public/bookings/${taken.id}/paid`, { token: taken.token })).status, 409);
  assert.equal(db.prepare('SELECT payment_claimed_at FROM bookings WHERE id = ?').get(taken.id).payment_claimed_at, null);
  assert.equal((await pub('POST', `/api/public/bookings/${free.id}/paid`, { token: free.token })).status, 200);
});

test('stats: month_earned = money collected; awaiting_confirmation', async () => {
  const o = await newOwner();
  const pid = providerId(o), sid = o.byName('Facial').id;
  const month = (await o.c.call('GET', `/api/public/${o.slug}`)).json.today.slice(0, 7);
  const lastMonth = addDays(month + '-01', -1);
  const nextMonth = addDays(month + '-01', 40);
  const ins = (date, f) => db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, deposit_amount, deposit_paid, paid_in_full, status, payment_claimed_at)
      VALUES (?, ?, 'S', ?, ?, 600, 660, 'X', '9000000001', ?, ?, ?, ?, ?)`)
    .run(pid, sid, f.price, date, f.dep ?? 0, f.dp ?? 0, f.full ?? 0, f.status ?? 'confirmed', f.claimed ?? null);
  const d = month + '-15';
  ins(d, { price: 15000, dep: 5000, dp: 1, full: 1, status: 'completed' }); // 15000
  ins(d, { price: 3000, dep: 1000, dp: 1 });                                // 1000 (deposit only)
  ins(d, { price: 800, status: 'completed' });                              // 0 (done, not marked paid)
  ins(d, { price: 2000, dep: 500, dp: 1, status: 'no_show' });              // 500 kept
  ins(d, { price: 3000, dep: 1000, dp: 1, full: 1, status: 'cancelled' });  // excluded
  ins(d, { price: 3000, dep: 1000, status: 'pending', claimed: '2027-01-01 10:00:00' }); // awaiting
  ins(d, { price: 3000, dep: 1000, dp: 1, status: 'pending', claimed: '2027-01-01 10:00:00' }); // 1000, not awaiting
  ins(lastMonth, { price: 9999, full: 1, status: 'completed' });            // other month
  ins(nextMonth, { price: 7777, full: 1 });                                 // other month
  const s = (await o.c.call('GET', '/api/stats')).json;
  assert.equal(s.month_earned, 15000 + 1000 + 500 + 1000);
  assert.equal(s.awaiting_confirmation, 1);
  assert.equal(s.month_no_shows, 1);
  assert.equal(s.deposits_kept, 500);
});

test('settings: deposit_rule + client_whatsapp validated; old deposit_percent ignored; omitted fields kept', async () => {
  const o = await newOwner();
  const base = { business: o.me.business, upi_id: o.me.upi_id, slot_minutes: 30, travel_buffer_minutes: 30, home_visit: true, hours: o.me.hours };
  const put = (b) => o.c.call('PUT', '/api/settings', { ...base, ...b });
  assert.equal((await put({ deposit_rule: 'sometimes' })).status, 400);
  assert.equal((await put({ deposit_rule: '' })).status, 400);
  assert.equal((await put({ client_whatsapp: '12345' })).status, 400);
  assert.equal((await put({ upi_id: 'not a upi' })).status, 400);

  const r = await put({ deposit_rule: 'all', client_whatsapp: '+91 91234 56789', deposit_percent: 999 });
  assert.equal(r.status, 200);
  assert.equal(r.json.deposit_rule, 'all');
  assert.equal(r.json.client_whatsapp, '9123456789');
  assert.equal(r.json.deposit_percent, undefined);

  const kept = await put({}); // fields left out keep their value
  assert.equal(kept.json.deposit_rule, 'all');
  assert.equal(kept.json.client_whatsapp, '9123456789');

  const cleared = await put({ client_whatsapp: '' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.client_whatsapp, '');
  // deposits can be configured without a UPI ID now; they just aren't collected
  assert.equal((await put({ upi_id: '', deposit_rule: 'all' })).status, 200);
});
