// Original prototype behaviour (ported from test.js). Owner: lead. Workers add their own test files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client, MON, SUN, addDays, env, worker } from './helpers.js';
import { normPhone } from '../lib/validate.js';

const owner = client();
const call = owner.call;
const anon = (m, u, b) => call(m, u, b, { anon: true });
let slug, facial;

test('signup validates input and creates provider with default services', async () => {
  assert.equal((await call('POST', '/api/signup', { name: 'Priya', business: 'Priya Beauty', phone: '123', password: 'password1' })).status, 400);
  assert.equal((await call('POST', '/api/signup', { name: 'Priya', business: 'Priya Beauty', phone: '9876543210', password: 'short' })).status, 400);
  const ok = await call('POST', '/api/signup', { name: 'Priya', business: 'Priya Beauty', phone: '+91 98765 43210', password: 'password1', upi_id: 'priya@okhdfcbank' });
  assert.equal(ok.status, 200);
  assert.equal((await anon('POST', '/api/signup', { name: 'X', business: 'Y', phone: '9876543210', password: 'password1' })).status, 409);
  const me = (await call('GET', '/api/me')).json;
  slug = me.slug;
  assert.equal(slug, 'priya-beauty');
  assert.equal(me.client_whatsapp, '9876543210'); // defaults to login phone
  assert.equal(me.deposit_rule, 'new_and_noshow');
  const services = (await call('GET', '/api/services')).json;
  assert.equal(services.length, 5);
  assert.equal(services.find((s) => s.name === 'Bridal makeup').deposit, 5000);
  facial = services.find((s) => s.name === 'Facial');
});

test('provider endpoints require login', async () => {
  assert.equal((await anon('GET', '/api/bookings')).status, 401);
  assert.equal((await anon('GET', '/api/clients')).status, 401);
});

test('public page does not leak provider login phone', async () => {
  const r = await anon('GET', `/api/public/${slug}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.phone, undefined);
  assert.equal(r.json.services.length, 5);
});

test('slots: closed Sunday, open Monday', async () => {
  assert.deepEqual((await anon('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${SUN}`)).json.slots, []);
  const mon = (await anon('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${MON}`)).json.slots;
  assert.equal(mon[0], '10:00');
  assert.equal(mon.at(-1), '18:00'); // 60-min facial must end by 19:00
});

test('booking blocks overlapping slots incl. travel buffer; double booking rejected', async () => {
  const b = await anon('POST', `/api/public/${slug}/book`, { service_id: facial.id, date: MON, time: '11:00', name: 'Anita', phone: '9000000001', address: 'HSR Layout' });
  assert.equal(b.status, 200);
  const slots = (await anon('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${MON}`)).json.slots;
  // booked 11:00-12:00 + 30 min buffer each side => 10:00..12:00 starts blocked for a 60-min job
  for (const t of ['10:00', '10:30', '11:00', '11:30', '12:00']) assert.ok(!slots.includes(t), `${t} should be blocked`);
  assert.ok(slots.includes('12:30'));
  const dup = await anon('POST', `/api/public/${slug}/book`, { service_id: facial.id, date: MON, time: '11:30', name: 'Bina', phone: '9000000002', address: 'BTM' });
  assert.equal(dup.status, 409);
});

test('booking validation: needs address for home visits, valid phone, valid date', async () => {
  const base = { service_id: facial.id, date: MON, time: '15:00', name: 'Cara', phone: '9000000003', address: 'Indiranagar' };
  assert.equal((await anon('POST', `/api/public/${slug}/book`, { ...base, address: '' })).status, 400);
  assert.equal((await anon('POST', `/api/public/${slug}/book`, { ...base, phone: '12345' })).status, 400);
  assert.equal((await anon('POST', `/api/public/${slug}/book`, { ...base, date: '2020-01-06' })).status, 409);
  assert.equal((await anon('POST', `/api/public/${slug}/book`, { ...base, date: 'nope' })).status, 400);
});

test('owner sees booking in API shape; marks deposit paid -> confirmed; cancel frees slot', async () => {
  const list = (await call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json;
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'pending');
  assert.equal(list[0].start, '11:00');
  assert.equal(list[0].source, 'link');
  assert.equal(typeof list[0].deposit_paid, 'boolean');
  await call('PATCH', `/api/bookings/${list[0].id}`, { deposit_paid: true });
  assert.equal((await call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json[0].status, 'confirmed');
  await call('PATCH', `/api/bookings/${list[0].id}`, { status: 'cancelled' });
  const slots = (await anon('GET', `/api/public/${slug}/slots?service=${facial.id}&date=${MON}`)).json.slots;
  assert.ok(slots.includes('11:00'));
});

test('no-show is counted in the clients list', async () => {
  // owner-added on a past day: no-show is only allowed on/after the appointment day
  const b = await call('POST', '/api/bookings', { service_id: facial.id, date: addDays(MON, -28), time: '14:00', name: 'Anita', phone: '9000000001', address: 'HSR' });
  await call('PATCH', `/api/bookings/${b.json.id}`, { status: 'no_show' });
  const clients = (await call('GET', '/api/clients')).json;
  assert.equal(clients.find((c) => c.phone === '9000000001').no_shows, 1);
});

test("another provider cannot touch this provider's bookings or services", async () => {
  const mine = (await call('GET', `/api/bookings?from=${MON}&to=${MON}`)).json[0];
  const other = client();
  await other.call('POST', '/api/signup', { name: 'Other', business: 'Other Salon', phone: '9111111111', password: 'password1' });
  assert.equal((await other.call('PATCH', `/api/bookings/${mine.id}`, { status: 'cancelled' })).status, 404);
  assert.equal((await other.call('DELETE', `/api/services/${facial.id}`)).status, 404);
  assert.deepEqual((await other.call('GET', '/api/bookings?from=2000-01-01&to=2100-01-01')).json, []);
});

test('settings: invalid hours rejected', async () => {
  const me = (await call('GET', '/api/me')).json;
  const base = { business: me.business, upi_id: me.upi_id, slot_minutes: 30, travel_buffer_minutes: 30, home_visit: true, hours: me.hours };
  assert.equal((await call('PUT', '/api/settings', { ...base, hours: { ...me.hours, mon: { open: '19:00', close: '10:00' } } })).status, 400);
  assert.equal((await call('PUT', '/api/settings', base)).status, 200);
});

test('555 demo numbers are rejected normally and accepted only in demo mode (DEMO=1)', async () => {
  assert.equal(normPhone('5550010001'), null);
  assert.equal(normPhone('9000010001'), '9000010001');
  assert.equal(normPhone('5550010001', true), '5550010001');
  // The worker reads DEMO from its env (wrangler.jsonc vars), not process.env.
  const signup = (e) => worker.fetch(new Request('http://localhost/api/signup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.9.9.9' },
    body: JSON.stringify({ name: 'Demo', business: 'Demo Salon', phone: '5550010001', password: 'password1' }),
  }), e);
  assert.equal((await signup(env)).status, 400);
  assert.equal((await signup({ ...env, DEMO: '1' })).status, 200);
});
