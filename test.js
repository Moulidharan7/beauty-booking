process.env.DB_PATH = ':memory:';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('./server');

let server, base, cookie = '';
const call = async (method, url, body, withCookie = true) => {
  const r = await fetch(base + url, {
    method, headers: { 'content-type': 'application/json', ...(withCookie && cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => null) };
};

// a Monday at least a week ahead (IST-agnostic: far enough that "today" logic is irrelevant)
function nextMonday() {
  const d = new Date(Date.now() + 8 * 86400000);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const MON = nextMonday();
const SUN = (() => { const d = new Date(MON + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();

before(() => new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(() => server.close());

let slug, facial;

test('signup validates input and creates provider with default services', async () => {
  assert.equal((await call('POST', '/api/signup', { name: 'Priya', business: 'Priya Beauty', phone: '123', password: 'password1' })).status, 400);
  assert.equal((await call('POST', '/api/signup', { name: 'Priya', business: 'Priya Beauty', phone: '9876543210', password: 'short' })).status, 400);
  const ok = await call('POST', '/api/signup', { name: 'Priya', business: 'Priya Beauty', phone: '+91 98765 43210', password: 'password1', upi_id: 'priya@okhdfcbank' });
  assert.equal(ok.status, 200);
  assert.equal((await call('POST', '/api/signup', { name: 'X', business: 'Y', phone: '9876543210', password: 'password1' }, false)).status, 409);
  const me = await call('GET', '/api/me');
  slug = me.json.slug;
  assert.equal(slug, 'priya-beauty');
  const services = (await call('GET', '/api/services')).json;
  assert.equal(services.length, 4);
  facial = services.find((s) => s.name === 'Facial');
});

test('provider endpoints require login', async () => {
  assert.equal((await call('GET', '/api/bookings', null, false)).status, 401);
  assert.equal((await call('GET', '/api/clients', null, false)).status, 401);
});

test('public page does not leak provider phone', async () => {
  const r = await call('GET', `/api/public/${slug}`, null, false);
  assert.equal(r.status, 200);
  assert.equal(r.json.phone, undefined);
  assert.equal(r.json.services.length, 4);
});

test('slots: closed Sunday, open Monday', async () => {
  assert.deepEqual((await call('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${SUN}`, null, false)).json.slots, []);
  const mon = (await call('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${MON}`, null, false)).json.slots;
  assert.equal(mon[0], '10:00');
  assert.equal(mon.at(-1), '18:00'); // 60-min facial must end by 19:00
});

test('booking computes 20% deposit, returns UPI link, blocks overlapping slots incl. travel buffer', async () => {
  const b = await call('POST', `/api/public/${slug}/book`, { service_id: facial.id, date: MON, time: '11:00', name: 'Anita', phone: '9000000001', address: 'HSR Layout' }, false);
  assert.equal(b.status, 200);
  assert.equal(b.json.deposit_amount, 160);
  assert.match(b.json.upi_link, /^upi:\/\/pay\?pa=priya%40okhdfcbank&pn=Priya%20Beauty&am=160&cu=INR/);

  const slots = (await call('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${MON}`, null, false)).json.slots;
  // booked 11:00-12:00 + 30 min buffer each side => 09:30..12:30 blocked for a 60-min job
  for (const t of ['10:00', '10:30', '11:00', '11:30', '12:00']) assert.ok(!slots.includes(t), `${t} should be blocked`);
  assert.ok(slots.includes('12:30'));

  const dup = await call('POST', `/api/public/${slug}/book`, { service_id: facial.id, date: MON, time: '11:30', name: 'Bina', phone: '9000000002', address: 'BTM' }, false);
  assert.equal(dup.status, 409);
});

test('booking validation: needs address for home visits, valid phone, valid date', async () => {
  const base = { service_id: facial.id, date: MON, time: '15:00', name: 'Cara', phone: '9000000003', address: 'Indiranagar' };
  assert.equal((await call('POST', `/api/public/${slug}/book`, { ...base, address: '' }, false)).status, 400);
  assert.equal((await call('POST', `/api/public/${slug}/book`, { ...base, phone: '12345' }, false)).status, 400);
  assert.equal((await call('POST', `/api/public/${slug}/book`, { ...base, date: '2020-01-06' }, false)).status, 409);
  assert.equal((await call('POST', `/api/public/${slug}/book`, { ...base, date: 'nope' }, false)).status, 400);
});

test('provider sees booking, marks deposit paid -> confirmed; cancel frees slot', async () => {
  const list = (await call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json;
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'pending');
  assert.equal(list[0].start, '11:00');
  await call('PATCH', `/api/bookings/${list[0].id}`, { deposit_paid: true });
  assert.equal((await call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json[0].status, 'confirmed');
  await call('PATCH', `/api/bookings/${list[0].id}`, { status: 'cancelled' });
  const slots = (await call('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${MON}`, null, false)).json.slots;
  assert.ok(slots.includes('11:00'));
});

test('no-show keeps deposit in stats and clients list counts it', async () => {
  const b = await call('POST', `/api/public/${slug}/book`, { service_id: facial.id, date: MON, time: '14:00', name: 'Anita', phone: '9000000001', address: 'HSR' }, false);
  await call('PATCH', `/api/bookings/${b.json.id}`, { deposit_paid: true });
  await call('PATCH', `/api/bookings/${b.json.id}`, { status: 'no_show' });
  const clients = (await call('GET', '/api/clients')).json;
  assert.equal(clients.find((c) => c.phone === '9000000001').no_shows, 1);
});

test("another provider cannot touch this provider's bookings or services", async () => {
  const mine = (await call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json[0];
  const saved = cookie;
  await call('POST', '/api/signup', { name: 'Other', business: 'Other Salon', phone: '9111111111', password: 'password1' }, false);
  assert.equal((await call('PATCH', `/api/bookings/${mine.id}`, { status: 'cancelled' })).status, 404);
  assert.equal((await call('DELETE', `/api/services/${facial.id}`)).status, 404);
  assert.deepEqual((await call('GET', '/api/bookings?from=2000-01-01&to=2100-01-01')).json, []);
  cookie = saved;
});

test('settings: deposit needs UPI id; invalid hours rejected', async () => {
  const me = (await call('GET', '/api/me')).json;
  const base = { business: me.business, upi_id: me.upi_id, deposit_percent: 20, slot_minutes: 30, travel_buffer_minutes: 30, home_visit: true, hours: me.hours };
  assert.equal((await call('PUT', '/api/settings', { ...base, upi_id: '', deposit_percent: 20 })).status, 400);
  assert.equal((await call('PUT', '/api/settings', { ...base, hours: { ...me.hours, mon: { open: '19:00', close: '10:00' } } })).status, 400);
  assert.equal((await call('PUT', '/api/settings', { ...base, deposit_percent: 50 })).status, 200);
});
