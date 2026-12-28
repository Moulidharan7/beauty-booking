// Pay link: every booking has a client token; GET /api/public/bookings/:id?t= for the /p/:id pay page. Owner: W5.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { client, newOwner, MON, addDays } = require('./helpers');
const db = require('../db');
const { nowIST } = require('../lib/time');

const pub = (method, url, body) => client().call(method, url, body);
let phoneSeq = 0;
const newPhone = () => `71000${String(++phoneSeq).padStart(5, '0')}`;
const ownerAdd = (o, service, time, extra = {}) => o.c.call('POST', '/api/bookings', {
  service_id: service.id, date: MON, time, name: 'Anita', phone: newPhone(), address: 'Flat 4, HSR', notes: 'gate code 12', ...extra,
});
const view = (b, t = b.pay_token) => pub('GET', `/api/public/bookings/${b.id}?t=${encodeURIComponent(t)}`);
const providerId = (o) => db.prepare('SELECT id FROM providers WHERE slug = ?').get(o.slug).id;

test('owner add gets a client token, exposed to the owner as pay_token', async () => {
  const o = await newOwner();
  const b = (await ownerAdd(o, o.byName('Facial'), '10:00')).json;
  assert.match(b.pay_token, /^[0-9a-f]{32}$/);
  assert.equal(db.prepare('SELECT client_token FROM bookings WHERE id = ?').get(b.id).client_token, b.pay_token);
  const list = (await o.c.call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json;
  assert.equal(list.find((x) => x.id === b.id).pay_token, b.pay_token);
});

test('backfill: a row stored with an empty token gets a random hex token', async () => {
  const o = await newOwner();
  const ins = () => Number(db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, source, client_token) VALUES (?, ?, 'Facial', 800, ?, 600, 660, 'X', '9000000009', 'owner', '')`)
    .run(providerId(o), o.byName('Facial').id, MON).lastInsertRowid);
  const a = ins(), b = ins();
  // db.js runs the backfill once at start-up (on this test's empty in-memory DB), so re-run the exact
  // statement read from db.js against these rows.
  const src = require('fs').readFileSync(require.resolve('../db'), 'utf8');
  const stmt = src.match(/db\.exec\("(UPDATE bookings SET client_token = [^"]+)"\)/)[1];
  db.exec(stmt);
  const ta = db.prepare('SELECT client_token FROM bookings WHERE id = ?').get(a).client_token;
  const tb = db.prepare('SELECT client_token FROM bookings WHERE id = ?').get(b).client_token;
  assert.match(ta, /^[0-9a-f]{32}$/);
  assert.match(tb, /^[0-9a-f]{32}$/);
  assert.notEqual(ta, tb);
  // existing tokens are left alone
  const other = (await ownerAdd(o, o.byName('Facial'), '13:00')).json;
  db.exec(stmt);
  assert.equal(db.prepare('SELECT client_token FROM bookings WHERE id = ?').get(other.id).client_token, other.pay_token);
});

test('public view: wrong/missing token or id gives 404; right token never shows phone, address or notes', async () => {
  const o = await newOwner();
  const b = (await ownerAdd(o, o.byName('Party makeup'), '10:00')).json;
  assert.equal((await view(b, 'nope')).status, 404);
  assert.equal((await view(b, b.pay_token.slice(0, -1) + (b.pay_token.endsWith('0') ? '1' : '0'))).status, 404);
  assert.equal((await view(b, '')).status, 404);
  assert.equal((await pub('GET', `/api/public/bookings/${b.id}`)).status, 404);
  assert.equal((await pub('GET', `/api/public/bookings/999999?t=${b.pay_token}`)).status, 404);
  assert.equal((await pub('GET', `/api/public/bookings/abc?t=${b.pay_token}`)).status, 404);

  const r = await view(b);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['amount_due', 'balance', 'business', 'client_whatsapp', 'date', 'deposit_amount',
    'deposit_paid', 'due', 'id', 'paid_in_full', 'payment_claimed', 'price', 'service_name', 'start', 'status', 'upi_id'].sort());
  const text = JSON.stringify(r.json);
  for (const secret of [b.customer_phone, 'HSR', 'gate code', b.pay_token]) {
    assert.ok(!text.includes(secret), `leaks ${secret}`);
  }
  assert.equal(r.json.business, o.me.business);
  assert.equal(r.json.start, '10:00');
  assert.equal(r.json.upi_id, 'priya@okhdfcbank');
});

test('public view is rate-limited per IP', async () => {
  const c = client();
  let last;
  for (let i = 0; i < 65; i++) last = await c.call('GET', '/api/public/bookings/1?t=x');
  assert.equal(last.status, 429);
});

test('due: deposit unpaid, deposit paid with balance, paid in full, cancelled, no deposit', async () => {
  const o = await newOwner();
  const party = o.byName('Party makeup'); // ₹3000, ₹1000 deposit
  const due = async (b) => { const j = (await view(b)).json; return [j.due, j.amount_due]; };

  const unpaid = (await ownerAdd(o, party, '10:00')).json;
  assert.deepEqual(await due(unpaid), ['deposit', 1000]);

  const depPaid = (await ownerAdd(o, party, '13:00', { deposit_paid: true })).json;
  assert.deepEqual(await due(depPaid), ['balance', 2000]);
  assert.equal((await view(depPaid)).json.balance, 2000);

  // "Done & paid" sets paid_in_full but not deposit_paid: nothing is due
  const full = (await ownerAdd(o, party, '16:00', { date: addDays(nowIST().date, -2) })).json; // done: only on/after the day
  await o.c.call('PATCH', `/api/bookings/${full.id}`, { status: 'completed', paid_in_full: true });
  assert.deepEqual(await due(full), ['none', 0]);

  const cancelled = (await ownerAdd(o, party, '10:00', { date: addDays(MON, 1) })).json;
  await o.c.call('PATCH', `/api/bookings/${cancelled.id}`, { status: 'cancelled' });
  const cj = (await view(cancelled)).json;
  assert.equal(cj.status, 'cancelled');
  assert.deepEqual([cj.due, cj.amount_due], ['none', 0]);

  const facial = (await ownerAdd(o, o.byName('Facial'), '13:00', { date: addDays(MON, 1) })).json; // no deposit
  assert.deepEqual(await due(facial), ['balance', 800]);
});

test("I've paid works for an owner-added booking with its token", async () => {
  const o = await newOwner();
  const b = (await ownerAdd(o, o.byName('Party makeup'), '10:00')).json;
  assert.equal((await pub('POST', `/api/public/bookings/${b.id}/paid`, { token: 'nope' })).status, 404);
  assert.equal((await pub('POST', `/api/public/bookings/${b.id}/paid`, { token: b.pay_token, ref: '4821' })).status, 200);
  assert.equal((await view(b)).json.payment_claimed, true);
  const mine = (await o.c.call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json.find((x) => x.id === b.id);
  assert.equal(mine.payment_claimed, true);
  assert.equal(mine.payment_ref, '4821');
  assert.equal(mine.status, 'confirmed');
});

test('link bookings: the public view works with the token returned at booking', async () => {
  const o = await newOwner();
  const r = await pub('POST', `/api/public/${o.slug}/book`, { service_id: o.byName('Bridal makeup').id, date: MON, time: '10:00', name: 'Anita', phone: newPhone(), address: 'HSR' });
  const j = (await view({ id: r.json.id }, r.json.token)).json;
  assert.deepEqual([j.due, j.amount_due, j.status], ['deposit', 5000, 'pending']);
});

test('from the appointment day, an unpaid deposit becomes the full balance due (lead decision)', async () => {
  const o = await newOwner();
  const today = nowIST().date;
  const b = (await ownerAdd(o, o.byName('Party makeup'), '06:00', { date: today })).json;
  const v = (await view(b)).json;
  assert.equal(v.due, 'balance');
  assert.equal(v.amount_due, 3000);
  const later = (await ownerAdd(o, o.byName('Party makeup'), '10:00', { date: addDays(today, 30) })).json;
  assert.equal((await view(later)).json.due, 'deposit');
});
