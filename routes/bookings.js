// Owner's bookings: list, add by hand, update status/payments. Owner: W1 (scheduling).
import { PAST_OPEN_DAYS } from '../lib/config.js';
import { hm, isDate, isTime, nowIST, addDays } from '../lib/time.js';
import { normPhone, clean, toId } from '../lib/validate.js';
import { randomHex } from '../lib/auth.js';
import { bookingView } from '../lib/bookingView.js';
import { noClash, writeUnlessClash, isRealDate, DAY_END } from '../lib/slots.js';
import { getProvider } from '../lib/providers.js';
import { json, error } from '../src/http.js';

const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];
const getBooking = (db, id, providerId) => db.prepare('SELECT * FROM bookings WHERE id = ? AND provider_id = ?').bind(id, providerId).first();

// No params: next 14 days + past pending/confirmed ("needs update") from the last PAST_OPEN_DAYS.
// With from/to: exactly that range (a missing end defaults as before: from=today, to=from+14).
async function list({ db, query, providerId }) {
  const today = nowIST().date;
  const qFrom = query.get('from'), qTo = query.get('to');
  const hasFrom = isDate(String(qFrom)), hasTo = isDate(String(qTo));
  let stmt;
  if (hasFrom || hasTo) {
    const from = hasFrom ? qFrom : today;
    const to = hasTo ? qTo : addDays(from, 14);
    stmt = db.prepare('SELECT * FROM bookings WHERE provider_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min')
      .bind(providerId, from, to);
  } else {
    stmt = db.prepare(`SELECT * FROM bookings WHERE provider_id = ? AND (
        date BETWEEN ? AND ?
        OR (date >= ? AND date < ? AND status IN ('pending','confirmed'))
      ) ORDER BY date, start_min`)
      .bind(providerId, today, addDays(today, 14), addDays(today, -PAST_OPEN_DAYS), today);
  }
  return json((await stmt.all()).results.map((row) => bookingView(row, today)));
}

// Owner adds a WhatsApp/phone/walk-in booking. Ignores working hours, lead time and past dates;
// still refuses clashes (bookings incl. travel buffer, blocks) unless force: true.
async function create({ db, body: b, providerId, demo }) {
  const p = await getProvider(db, providerId);
  const s = await db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').bind(toId(b.service_id), p.id).first();
  const name = clean(b.name, 60), phone = normPhone(b.phone, demo), address = clean(b.address, 300), notes = clean(b.notes, 300);
  if (!s) return error(400, 'Please pick a service.');
  if (!isRealDate(String(b.date)) || !isTime(String(b.time))) return error(400, 'Please pick a valid date and time.');
  if (!name) return error(400, "Please enter the client's name.");
  if (!phone) return error(400, 'Enter a valid 10-digit mobile number.');
  const start = hm(b.time), end = start + s.duration_minutes;
  if (end > DAY_END) return error(400, 'The booking must end by midnight. Pick an earlier time.');

  // The clash check lives inside the INSERT (INSERT ... SELECT ... WHERE NOT EXISTS), so nothing can slip in
  // between check and write. force: true drops the condition.
  const guard = b.force === true ? { sql: '1', params: [] } : noClash(p, b.date, start, end);
  const insert = () => db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, address, notes, deposit_amount, deposit_paid, status, source, client_token)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,'confirmed','owner',? WHERE ${guard.sql}`)
    .bind(p.id, s.id, s.name, s.price, b.date, start, end, name, phone, address, notes, s.deposit, b.deposit_paid ? 1 : 0,
      randomHex(16), ...guard.params) // client token for the client's pay page /p/:id?t=<token>
    .run();
  const { result, clash } = await writeUnlessClash(db, insert, p, b.date, start, end);
  if (clash) return json(clash, 409);
  return json(bookingView(await getBooking(db, result.meta.last_row_id, p.id)));
}

// Status / deposit / paid-in-full. Confirming a pending booking (e.g. a late deposit after the hold
// expired) or reopening a cancelled / no-show one re-checks its slot and returns 409 + clash unless force: true.
async function update({ db, body: b, params, providerId }) {
  const row = await getBooking(db, toId(params.id), providerId);
  if (!row) return error(404, 'Not found.');
  const status = b.status ?? row.status;
  if (!STATUSES.includes(status)) return error(400, 'Invalid status.');
  const paid = b.deposit_paid === undefined ? row.deposit_paid : b.deposit_paid ? 1 : 0;
  const full = b.paid_in_full === undefined ? row.paid_in_full : b.paid_in_full ? 1 : 0;
  let st = status;
  if (b.deposit_paid && row.status === 'pending' && b.status === undefined) st = 'confirmed';
  // Completed / no-show only once the appointment day has come (stops a mis-tap on a future booking).
  // paid_in_full stays allowed any day (e.g. paid in advance).
  if ((st === 'completed' || st === 'no_show') && st !== row.status && row.date > nowIST().date)
    return error(400, 'You can mark this after the appointment day.');

  const set = 'UPDATE bookings SET status = ?, deposit_paid = ?, paid_in_full = ? WHERE id = ? AND provider_id = ?';
  // Confirming a booking that wasn't holding its slot (pending, or reopening a cancelled / no-show one)
  // re-checks the slot, inside the UPDATE itself.
  if (['pending', 'cancelled', 'no_show'].includes(row.status) && st === 'confirmed' && b.force !== true) {
    const p = await getProvider(db, providerId);
    const guard = noClash(p, row.date, row.start_min, row.end_min, row.id);
    const write = () => db.prepare(`${set} AND ${guard.sql}`).bind(st, paid, full, row.id, providerId, ...guard.params).run();
    const { clash } = await writeUnlessClash(db, write, p, row.date, row.start_min, row.end_min, { excludeBookingId: row.id });
    if (clash) return json(clash, 409);
  } else {
    await db.prepare(set).bind(st, paid, full, row.id, providerId).run();
  }
  return json({ ok: true });
}

export default [
  ['GET', '/api/bookings', list, { auth: true }],
  ['POST', '/api/bookings', create, { auth: true }],
  ['PATCH', '/api/bookings/:id', update, { auth: true }],
];
