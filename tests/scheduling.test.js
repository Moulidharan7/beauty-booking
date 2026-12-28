// Scheduling: owner add, clashes, blocks, needs-update list, late deposit, client history. Owner: W1.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newOwner, client, addDays, MON, SUN } = require('./helpers'); // must load first (sets in-memory DB)
const db = require('../db');
const { nowIST } = require('../lib/time');
const { PAST_OPEN_DAYS } = require('../lib/config');

const TUE = addDays(MON, 1), WED = addDays(MON, 2), THU = addDays(MON, 3);
const anon = client();
const slotsFor = async (slug, serviceId, date) =>
  (await anon.call('GET', `/api/public/${slug}/slots?service=${serviceId}&date=${date}`, null, { anon: true })).json.slots;

let A, B; // main owner + a second owner (signup is rate-limited to 10/min, so reuse owners)
const add = (o, body) => o.c.call('POST', '/api/bookings', body);
const person = { name: 'Anita', phone: '9000000001', address: 'HSR Layout' };

test('setup', async () => { A = await newOwner(); B = await newOwner(); });

test('owner add: outside working hours and on a closed day is allowed; returns Booking object', async () => {
  const bridal = A.byName('Bridal makeup');
  const r = await add(A, { service_id: bridal.id, date: SUN, time: '05:00', ...person, notes: 'Early start', deposit_paid: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const b = r.json;
  assert.equal(b.status, 'confirmed');
  assert.equal(b.source, 'owner');
  assert.equal(b.date, SUN);
  assert.equal(b.start, '05:00');
  assert.equal(b.end, '13:00');
  assert.equal(b.deposit_amount, 5000);
  assert.equal(b.deposit_paid, true);
  assert.equal(b.balance, 10000);
  assert.equal(b.customer_phone, '9000000001');
  assert.equal(b.notes, 'Early start');

  const r2 = await add(A, { service_id: A.byName('Facial').id, date: MON, time: '21:00', name: 'Late', phone: '9000000009' });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.deposit_paid, false);
  assert.equal(r2.json.address, '');
});

test('owner add: validates input', async () => {
  const f = A.byName('Facial');
  const base = { service_id: f.id, date: THU, time: '10:00', ...person };
  assert.equal((await add(A, { ...base, phone: '12345' })).status, 400);
  assert.equal((await add(A, { ...base, name: '  ' })).status, 400);
  assert.equal((await add(A, { ...base, time: '25:00' })).status, 400);
  assert.equal((await add(A, { ...base, time: '9:00' })).status, 400);
  assert.equal((await add(A, { ...base, date: '2027-02-30' })).status, 400);
  assert.equal((await add(A, { ...base, service_id: 999999 })).status, 400);
  assert.equal((await add(A, { ...base, time: '23:30' })).status, 400); // would run past midnight
  assert.equal((await add(A, { ...base, service_id: B.byName('Facial').id })).status, 400); // not her service
  assert.equal((await anon.call('POST', '/api/bookings', base, { anon: true })).status, 401);
});

test('owner add: clash with a booking -> 409 + clash body (incl. travel); force overrides', async () => {
  const f = A.byName('Facial'), wax = A.byName('Waxing (full arms)');
  const first = (await add(A, { service_id: f.id, date: TUE, time: '11:00', ...person })).json;

  // 12:15 doesn't overlap 11:00-12:00 itself, only the 30 min travel buffer
  const travel = await add(A, { service_id: wax.id, date: TUE, time: '12:15', name: 'Rekha', phone: '9000000002' });
  assert.equal(travel.status, 409);
  assert.deepEqual(travel.json.clash, { type: 'booking', id: first.id, date: TUE, start: '11:00', end: '12:00', label: 'Facial – Anita' });
  assert.equal(travel.json.error, 'Clashes with Facial 11:00 AM–12:00 PM (incl. 30 min travel)');

  const direct = await add(A, { service_id: wax.id, date: TUE, time: '11:30', name: 'Rekha', phone: '9000000002' });
  assert.equal(direct.status, 409);
  assert.equal(direct.json.error, 'Clashes with Facial 11:00 AM–12:00 PM');

  // exactly the buffer away is fine
  assert.equal((await add(A, { service_id: wax.id, date: TUE, time: '12:30', name: 'Rekha', phone: '9000000002' })).status, 200);

  const forced = await add(A, { service_id: wax.id, date: TUE, time: '11:30', name: 'Rekha', phone: '9000000002', force: true });
  assert.equal(forced.status, 200);
  assert.equal(forced.json.start, '11:30');
  // force must be literally true
  assert.equal((await add(A, { service_id: wax.id, date: TUE, time: '11:30', name: 'X', phone: '9000000003', force: 'yes' })).status, 409);
});

test('owner add: no travel buffer when not doing home visits; cancelled bookings never clash', async () => {
  const O = await newOwner();
  db.prepare('UPDATE providers SET home_visit = 0 WHERE slug = ?').run(O.slug);
  const f = O.byName('Facial');
  const first = (await add(O, { service_id: f.id, date: MON, time: '11:00', ...person })).json;
  assert.equal((await add(O, { service_id: f.id, date: MON, time: '12:00', name: 'B', phone: '9000000002' })).status, 200);
  assert.equal((await add(O, { service_id: f.id, date: MON, time: '10:30', name: 'C', phone: '9000000003' })).status, 409);
  await O.c.call('PATCH', `/api/bookings/${first.id}`, { status: 'cancelled' });
  assert.equal((await add(O, { service_id: f.id, date: MON, time: '10:00', name: 'C', phone: '9000000003' })).status, 200);
});

test('GET /bookings: default includes past open bookings (needs_update); from/to is exact', async () => {
  const O = await newOwner();
  const today = nowIST().date;
  const f = O.byName('Facial');
  const mk = async (date, time, status) => {
    const b = (await add(O, { service_id: f.id, date, time, ...person })).json; // owner add allows past dates
    if (status) await O.c.call('PATCH', `/api/bookings/${b.id}`, { status });
    return b.id;
  };
  const openPast = await mk(addDays(today, -3), '10:00');
  const pendingPast = await mk(addDays(today, -10), '10:00', 'pending');
  const donePast = await mk(addDays(today, -3), '15:00', 'completed');
  const tooOld = await mk(addDays(today, -(PAST_OPEN_DAYS + 1)), '10:00');
  const soon = await mk(addDays(today, 14), '10:00');
  const later = await mk(addDays(today, 15), '10:00');

  const list = (await O.c.call('GET', '/api/bookings')).json;
  const ids = list.map((b) => b.id);
  assert.deepEqual(ids, [pendingPast, openPast, soon]); // sorted by date
  assert.equal(list[0].needs_update, true);
  assert.equal(list[2].needs_update, false);
  for (const id of [donePast, tooOld, later]) assert.ok(!ids.includes(id));

  const range = (await O.c.call('GET', `/api/bookings?from=${addDays(today, -3)}&to=${addDays(today, -3)}`)).json;
  assert.deepEqual(range.map((b) => b.id), [openPast, donePast]);
});

test('blocks: whole day removes public slots, listed in GET, causes owner-add clash; delete restores', async () => {
  const f = A.byName('Facial');
  assert.ok((await slotsFor(A.slug, f.id, WED)).length > 0);
  const r = await A.c.call('POST', '/api/blocks', { date: WED, reason: 'Wedding in Mysore' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ids.length, 1);
  assert.deepEqual(r.json.clashes, []);
  assert.deepEqual(await slotsFor(A.slug, f.id, WED), []);

  const list = (await A.c.call('GET', `/api/blocks?from=${WED}&to=${WED}`)).json;
  assert.deepEqual(list, [{ id: r.json.ids[0], date: WED, start: '00:00', end: '24:00', start_min: 0, end_min: 1440, all_day: true, reason: 'Wedding in Mysore' }]);
  assert.ok((await A.c.call('GET', '/api/blocks')).json.some((b) => b.id === r.json.ids[0])); // default range

  const c = await add(A, { service_id: f.id, date: WED, time: '06:00', ...person });
  assert.equal(c.status, 409);
  assert.deepEqual(c.json.clash, { type: 'block', id: r.json.ids[0], date: WED, start: '00:00', end: '24:00', label: 'Wedding in Mysore' });
  assert.equal(c.json.error, 'Clashes with blocked time: Wedding in Mysore (all day)');
  assert.equal((await add(A, { service_id: f.id, date: WED, time: '06:00', ...person, force: true })).status, 200);

  assert.deepEqual((await A.c.call('DELETE', `/api/blocks/${r.json.ids[0]}`)).json, { ok: true });
  assert.equal((await A.c.call('DELETE', `/api/blocks/${r.json.ids[0]}`)).status, 404);
  assert.ok((await slotsFor(A.slug, f.id, WED)).includes('12:00'));
});

test('blocks: time range only hides overlapping slots; existing bookings returned as clashes, not cancelled', async () => {
  const O = await newOwner();
  const f = O.byName('Facial');
  const inside = (await add(O, { service_id: f.id, date: MON, time: '14:30', ...person })).json;
  await add(O, { service_id: f.id, date: MON, time: '10:00', name: 'Early', phone: '9000000004' });
  const r = await O.c.call('POST', '/api/blocks', { date: MON, start: '14:00', end: '16:00' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.clashes.map((b) => b.id), [inside.id]);
  assert.equal(r.json.clashes[0].status, 'confirmed');
  assert.equal(r.json.clashes[0].service_name, 'Facial'); // Booking object

  // delete the booking so only the block matters for slots
  await O.c.call('PATCH', `/api/bookings/${inside.id}`, { status: 'cancelled' });
  const slots = await slotsFor(O.slug, f.id, MON);
  assert.ok(slots.includes('13:00')); // ends 14:00, touches the block: fine (no buffer on blocks)
  assert.ok(!slots.includes('13:30'));
  assert.ok(!slots.includes('15:30'));
  assert.ok(slots.includes('16:00'));

  const c = await add(O, { service_id: f.id, date: MON, time: '15:00', ...person });
  assert.equal(c.status, 409);
  assert.equal(c.json.clash.label, 'Blocked');
  assert.equal(c.json.error, 'Clashes with blocked time: Blocked (2:00 PM–4:00 PM)');
});

test('blocks: date ranges and validation', async () => {
  const O = await newOwner();
  const r = await O.c.call('POST', '/api/blocks', { date: MON, end_date: addDays(MON, 2), reason: 'Leave' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ids.length, 3);
  const list = (await O.c.call('GET', `/api/blocks?from=${MON}&to=${addDays(MON, 5)}`)).json;
  assert.deepEqual(list.map((b) => b.date), [MON, addDays(MON, 1), addDays(MON, 2)]);

  assert.equal((await O.c.call('POST', '/api/blocks', { date: MON, end_date: addDays(MON, 30) })).status, 200); // 31 days ok
  assert.equal((await O.c.call('POST', '/api/blocks', { date: MON, end_date: addDays(MON, 31) })).status, 400); // 32 days
  assert.equal((await O.c.call('POST', '/api/blocks', { date: MON, end_date: addDays(MON, -1) })).status, 400);
  assert.equal((await O.c.call('POST', '/api/blocks', { date: 'nope' })).status, 400);
  assert.equal((await O.c.call('POST', '/api/blocks', { date: '2027-02-30' })).status, 400);
  assert.equal((await O.c.call('POST', '/api/blocks', { date: MON, start: '10:00' })).status, 400);
  assert.equal((await O.c.call('POST', '/api/blocks', { date: MON, start: '12:00', end: '11:00' })).status, 400);
  const eod = await O.c.call('POST', '/api/blocks', { date: TUE, start: '18:00', end: '24:00' });
  assert.equal(eod.status, 200);
  assert.equal((await O.c.call('GET', `/api/blocks?from=${TUE}&to=${TUE}`)).json[0].end, '24:00');
  assert.equal((await anon.call('GET', '/api/blocks', null, { anon: true })).status, 401);
});

test('late deposit after hold expired: 409 + clash if slot was taken; force confirms', async () => {
  const O = await newOwner();
  const party = O.byName('Party makeup'), f = O.byName('Facial');
  const book = await anon.call('POST', `/api/public/${O.slug}/book`,
    { service_id: party.id, date: THU, time: '11:00', name: 'Bride', phone: '9000000005', address: 'Koramangala' }, { anon: true });
  assert.equal(book.status, 200);
  const id = book.json.id;
  // make sure it has an unpaid deposit and its 60 min hold has run out
  db.prepare("UPDATE bookings SET deposit_amount = 1000, created_at = datetime('now', '-2 hours') WHERE id = ?").run(id);

  const taken = await add(O, { service_id: f.id, date: THU, time: '12:00', ...person }); // slot was freed
  assert.equal(taken.status, 200);

  const late = await O.c.call('PATCH', `/api/bookings/${id}`, { deposit_paid: true });
  assert.equal(late.status, 409);
  assert.equal(late.json.clash.type, 'booking');
  assert.equal(late.json.clash.id, taken.json.id);
  let row = (await O.c.call('GET', `/api/bookings?from=${THU}&to=${THU}`)).json.find((b) => b.id === id);
  assert.equal(row.status, 'pending');
  assert.equal(row.deposit_paid, false);
  assert.equal(row.hold_expired, true);

  assert.deepEqual((await O.c.call('PATCH', `/api/bookings/${id}`, { deposit_paid: true, force: true })).json, { ok: true });
  row = (await O.c.call('GET', `/api/bookings?from=${THU}&to=${THU}`)).json.find((b) => b.id === id);
  assert.equal(row.status, 'confirmed');
  assert.equal(row.deposit_paid, true);
  assert.equal(row.balance, 2000);
});

test('late deposit with no clash confirms normally; a block over a pending booking also clashes', async () => {
  const O = await newOwner();
  const party = O.byName('Party makeup');
  const mk = async (time, phone) => (await anon.call('POST', `/api/public/${O.slug}/book`,
    { service_id: party.id, date: MON, time, name: 'Guest', phone, address: 'BTM' }, { anon: true })).json.id;
  const free = await mk('10:00', '9000000006');
  assert.equal((await O.c.call('PATCH', `/api/bookings/${free}`, { deposit_paid: true })).status, 200);

  const blocked = await mk('15:00', '9000000007');
  const bl = await O.c.call('POST', '/api/blocks', { date: MON, start: '16:00', end: '17:00', reason: 'Doctor' });
  assert.deepEqual(bl.json.clashes.map((b) => b.id), [blocked]);
  const r = await O.c.call('PATCH', `/api/bookings/${blocked}`, { deposit_paid: true });
  assert.equal(r.status, 409);
  assert.equal(r.json.clash.type, 'block');
  assert.equal(r.json.clash.label, 'Doctor');
});

test('paid_in_full: "Done & paid" sets completed and balance 0; can be undone', async () => {
  const D = addDays(nowIST().date, -5); // completed is only allowed on/after the appointment day
  const party = A.byName('Party makeup');
  const b = (await add(A, { service_id: party.id, date: D, time: '10:00', name: 'Meera', phone: '9000000012', deposit_paid: true })).json;
  const get = async () => (await A.c.call('GET', `/api/bookings?from=${D}&to=${D}`)).json.find((x) => x.id === b.id);
  assert.equal(b.balance, 2000);
  assert.equal(b.paid_in_full, false);
  assert.deepEqual((await A.c.call('PATCH', `/api/bookings/${b.id}`, { status: 'completed', paid_in_full: true })).json, { ok: true });
  let row = await get();
  assert.equal(row.status, 'completed');
  assert.equal(row.paid_in_full, true);
  assert.equal(row.balance, 0);
  assert.equal(row.deposit_paid, true); // untouched
  await A.c.call('PATCH', `/api/bookings/${b.id}`, { paid_in_full: false });
  row = await get();
  assert.equal(row.paid_in_full, false);
  assert.equal(row.status, 'completed');
  assert.equal(row.balance, 2000);
});

test('client history: totals, Booking objects newest first, phone formats, 404', async () => {
  const O = await newOwner();
  const f = O.byName('Facial'), wax = O.byName('Waxing (full arms)');
  const D0 = addDays(nowIST().date, -10); // past days: completed / no-show are only allowed on/after the day
  const old = (await add(O, { service_id: f.id, date: D0, time: '10:00', ...person })).json;
  const mid = (await add(O, { service_id: wax.id, date: addDays(D0, 1), time: '10:00', ...person })).json;
  const cancelled = (await add(O, { service_id: f.id, date: addDays(D0, 2), time: '10:00', ...person, name: 'Anita K' })).json;
  await add(O, { service_id: f.id, date: addDays(D0, 2), time: '14:00', name: 'Someone else', phone: '9000000008' });
  await O.c.call('PATCH', `/api/bookings/${old.id}`, { status: 'completed' });
  await O.c.call('PATCH', `/api/bookings/${mid.id}`, { status: 'no_show' });
  await O.c.call('PATCH', `/api/bookings/${cancelled.id}`, { status: 'cancelled' });

  const r = await O.c.call('GET', '/api/clients/9000000001');
  assert.equal(r.status, 200);
  assert.equal(r.json.phone, '9000000001');
  assert.equal(r.json.name, 'Anita K');
  assert.equal(r.json.visits, 2);
  assert.equal(r.json.no_shows, 1);
  assert.equal(r.json.spent, 800);
  assert.deepEqual(r.json.bookings.map((b) => b.id), [cancelled.id, mid.id, old.id]);
  assert.equal(r.json.bookings[2].service_name, 'Facial');
  assert.equal(typeof r.json.bookings[0].balance, 'number');

  const listed = (await O.c.call('GET', '/api/clients')).json.find((c) => c.phone === '9000000001');
  assert.equal(listed.visits, r.json.visits);
  assert.equal(listed.spent, r.json.spent);

  assert.equal((await O.c.call('GET', `/api/clients/${encodeURIComponent('+91 90000 00001')}`)).status, 200);
  assert.equal((await O.c.call('GET', '/api/clients/9111111111')).status, 404);
  assert.equal((await O.c.call('GET', '/api/clients/abc')).status, 404);
  assert.equal((await anon.call('GET', '/api/clients/9000000001', null, { anon: true })).status, 401);
});

test("another owner can't see, delete or be affected by your blocks, bookings or client history", async () => {
  const D = addDays(MON, 8);
  const f = A.byName('Facial');
  const blk = (await A.c.call('POST', '/api/blocks', { date: D, start: '15:00', end: '17:00', reason: 'Private' })).json.ids[0];
  const bk = (await add(A, { service_id: f.id, date: D, time: '11:00', name: 'Zara', phone: '9000000013' })).json;

  assert.ok(!(await B.c.call('GET', `/api/blocks?from=${D}&to=${D}`)).json.some((b) => b.id === blk));
  assert.equal((await B.c.call('DELETE', `/api/blocks/${blk}`)).status, 404);
  assert.equal((await A.c.call('GET', `/api/blocks?from=${D}&to=${D}`)).json.length, 1); // still there
  assert.equal((await A.c.call('GET', '/api/clients/9000000013')).status, 200);
  assert.equal((await B.c.call('GET', '/api/clients/9000000013')).status, 404);
  assert.equal((await B.c.call('PATCH', `/api/bookings/${bk.id}`, { status: 'cancelled' })).status, 404);
  assert.ok(!(await B.c.call('GET', `/api/bookings?from=${D}&to=${D}`)).json.some((b) => b.id === bk.id));

  // A's block and booking don't touch B's availability or clashes
  const bf = B.byName('Facial');
  assert.ok((await slotsFor(B.slug, bf.id, D)).includes('15:00'));
  assert.equal((await add(B, { service_id: bf.id, date: D, time: '11:00', ...person })).status, 200);
  const yb = await B.c.call('POST', '/api/blocks', { date: D, start: '10:30', end: '10:45' });
  assert.ok(!yb.json.clashes.some((b) => b.id === bk.id));
});

test('PATCH: completed / no-show refused before the appointment day; paid_in_full allowed any day', async () => {
  const O = await newOwner();
  const f = O.byName('Facial');
  const today = nowIST().date;
  const future = (await add(O, { service_id: f.id, date: addDays(today, 1), time: '10:00', ...person })).json;
  for (const status of ['completed', 'no_show']) {
    const r = await O.c.call('PATCH', `/api/bookings/${future.id}`, { status });
    assert.equal(r.status, 400, status);
    assert.equal(r.json.error, 'You can mark this after the appointment day.');
  }
  assert.equal((await O.c.call('PATCH', `/api/bookings/${future.id}`, { status: 'completed', paid_in_full: true })).status, 400);
  const row = () => db.prepare('SELECT status, paid_in_full FROM bookings WHERE id = ?').get(future.id);
  assert.deepEqual({ ...row() }, { status: 'confirmed', paid_in_full: 0 }); // nothing half-saved
  assert.equal((await O.c.call('PATCH', `/api/bookings/${future.id}`, { paid_in_full: true })).status, 200);
  assert.equal(row().paid_in_full, 1);
  assert.equal((await O.c.call('PATCH', `/api/bookings/${future.id}`, { status: 'cancelled' })).status, 200);

  // today and past are fine
  for (const [date, status] of [[today, 'completed'], [addDays(today, -1), 'no_show']]) {
    const b = (await add(O, { service_id: f.id, date, time: '06:00', ...person })).json;
    assert.equal((await O.c.call('PATCH', `/api/bookings/${b.id}`, { status })).status, 200, `${date} ${status}`);
  }
});

test('PATCH: reopening a cancelled or no-show booking re-checks its slot (409 unless force)', async () => {
  const O = await newOwner();
  const f = O.byName('Facial');
  const D = addDays(nowIST().date, -3);
  const first = (await add(O, { service_id: f.id, date: D, time: '10:00', ...person })).json;
  await O.c.call('PATCH', `/api/bookings/${first.id}`, { status: 'cancelled' });
  const taker = (await add(O, { service_id: f.id, date: D, time: '10:00', name: 'Rekha', phone: '9000000002' })).json;
  const r = await O.c.call('PATCH', `/api/bookings/${first.id}`, { status: 'confirmed' });
  assert.equal(r.status, 409);
  assert.equal(r.json.clash.id, taker.id);
  assert.equal((await O.c.call('PATCH', `/api/bookings/${first.id}`, { status: 'confirmed', force: true })).status, 200);

  await O.c.call('PATCH', `/api/bookings/${taker.id}`, { status: 'no_show' });
  // first now holds the slot again, so reopening the no-show clashes too
  assert.equal((await O.c.call('PATCH', `/api/bookings/${taker.id}`, { status: 'confirmed' })).status, 409);
  // a free slot reopens fine; undoing "Done & paid" (completed -> confirmed) needs no re-check
  await O.c.call('PATCH', `/api/bookings/${first.id}`, { status: 'completed', paid_in_full: true });
  assert.equal((await O.c.call('PATCH', `/api/bookings/${first.id}`, { status: 'confirmed', paid_in_full: false })).status, 200);
});
