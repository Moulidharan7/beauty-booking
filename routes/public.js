// Public (no-login) endpoints used by the client booking page and pay page. Owner: W2 (payments).
import { MAX_DAYS_AHEAD, HOLD_MINUTES } from '../lib/config.js';
import { hm, fmt, isDate, nowIST, addDays } from '../lib/time.js';
import { normPhone, clean, toId } from '../lib/validate.js';
import { randomHex, safeEqual } from '../lib/auth.js';
import { availableSlots, noClash } from '../lib/slots.js';
import { getProviderBySlug, publicProvider } from '../lib/providers.js';
import { holdExpired } from '../lib/bookingView.js';
import { json, error } from '../src/http.js';

const activeService = (db, id, providerId) =>
  db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').bind(toId(id), providerId).first();

async function page({ db, params }) {
  const p = await getProviderBySlug(db, params.slug);
  if (!p) return error(404, 'Page not found.');
  const { results: services } = await db.prepare('SELECT id, name, price, duration_minutes, deposit FROM services WHERE provider_id = ? AND active = 1 ORDER BY id')
    .bind(p.id).all();
  const pub = publicProvider(p);
  delete pub.phone; // never expose the provider's login number
  const today = nowIST().date;
  return json({ ...pub, services, today, max_date: addDays(today, MAX_DAYS_AHEAD) });
}

async function slots({ db, params, query }) {
  const p = await getProviderBySlug(db, params.slug);
  const s = p && await activeService(db, query.get('service'), p.id);
  const date = query.get('date');
  if (!s || !isDate(String(date))) return error(400, 'Invalid request.');
  return json({ slots: await availableSlots(db, p, s, date) });
}

// Does this client have to pay the service's deposit? Only the yes/no leaves this function.
async function depositApplies(db, p, phone) {
  if (!p.upi_id) return false; // no UPI ID = nowhere to pay, so never ask for a deposit
  if (p.deposit_rule === 'all') return true;
  if (p.deposit_rule === 'none') return false;
  // new_and_noshow: regulars (>=1 completed, 0 no-shows with this owner) skip the deposit
  const h = await db.prepare(`SELECT SUM(status = 'completed') AS done, SUM(status = 'no_show') AS noshow
    FROM bookings WHERE provider_id = ? AND customer_phone = ?`).bind(p.id, phone).first();
  return !((h.done || 0) >= 1 && (h.noshow || 0) === 0);
}

const TAKEN = 'Sorry, that slot was just taken. Please pick another time.';

async function book({ db, params, body: b, demo }) {
  const p = await getProviderBySlug(db, params.slug);
  if (!p) return error(404, 'Page not found.');
  const s = await activeService(db, b.service_id, p.id);
  const name = clean(b.name, 60), phone = normPhone(b.phone, demo), address = clean(b.address, 300), notes = clean(b.notes, 300);
  if (!s || !isDate(String(b.date)) || !/^\d{2}:\d{2}$/.test(String(b.time))) return error(400, 'Invalid request.');
  if (!name) return error(400, 'Please enter your name.');
  if (!phone) return error(400, 'Enter a valid 10-digit mobile number.');
  if (p.home_visit && !address) return error(400, 'Please enter your address for the home visit.');

  // Working hours, lead time, date range and the slot grid come from availableSlots. That read can be stale
  // by the time we write, so the clash check is repeated inside the INSERT: two clients racing for the same
  // slot both pass the read, but only one INSERT finds the slot free; the other changes 0 rows and gets 409.
  if (!(await availableSlots(db, p, s, b.date)).includes(b.time)) return error(409, TAKEN);
  const start = hm(b.time), end = start + s.duration_minutes;
  const deposit = s.deposit > 0 && await depositApplies(db, p, phone) ? s.deposit : 0;
  const token = randomHex(16);
  const guard = noClash(p, b.date, start, end);
  const info = await db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, address, notes, deposit_amount, source, client_token)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'link',? WHERE ${guard.sql}`)
    .bind(p.id, s.id, s.name, s.price, b.date, start, end, name, phone, address, notes, deposit, token, ...guard.params).run();
  if (!info.meta.changes) return error(409, TAKEN);
  const id = info.meta.last_row_id;
  const upi = deposit > 0
    ? `upi://pay?pa=${encodeURIComponent(p.upi_id)}&pn=${encodeURIComponent(p.business)}&am=${deposit}&cu=INR&tn=${encodeURIComponent('Booking #' + id)}`
    : null;
  return json({ id, token, deposit_amount: deposit, upi_id: p.upi_id, upi_link: upi, hold_minutes: HOLD_MINUTES, client_whatsapp: p.client_whatsapp });
}

// The booking for a pay-page token, or null. Constant-time token compare; empty tokens never match.
async function byToken(db, id, token) {
  if (typeof token !== 'string' || !token || !/^\d+$/.test(id)) return null;
  const row = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(toId(id)).first();
  return row && row.client_token && safeEqual(token, row.client_token) ? row : null;
}

// What the client still owes. Cancelled or paid-in-full bookings owe nothing. ("Done & paid" sets
// paid_in_full without deposit_paid, so paid_in_full must win over an unpaid deposit.)
function amountDue(row, balance) {
  if (row.status === 'cancelled' || row.paid_in_full) return { due: 'none', amount_due: 0 };
  // Before the appointment day an unpaid deposit is what's due; from the day itself the client owes the full
  // balance (same amount as the owner's "Send balance link"), so the pay page and the WhatsApp text agree.
  if (row.deposit_amount > 0 && !row.deposit_paid && row.date > nowIST().date) return { due: 'deposit', amount_due: row.deposit_amount };
  if (balance > 0) return { due: 'balance', amount_due: balance };
  return { due: 'none', amount_due: 0 };
}

const NOT_FOUND = 'Booking not found.';

// Client pay page (/p/:id?t=<token>). Only this booking's payment facts: never the client's phone,
// address, notes or other bookings.
async function payView({ db, params, query }) {
  const row = await byToken(db, params.id, query.get('t'));
  if (!row) return error(404, NOT_FOUND);
  const p = await db.prepare('SELECT business, upi_id, client_whatsapp FROM providers WHERE id = ?').bind(row.provider_id).first();
  const balance = row.paid_in_full ? 0 : row.price - (row.deposit_paid ? row.deposit_amount : 0);
  return json({
    id: row.id, business: p.business, service_name: row.service_name, date: row.date, start: fmt(row.start_min),
    price: row.price, deposit_amount: row.deposit_amount, deposit_paid: !!row.deposit_paid, paid_in_full: !!row.paid_in_full,
    balance, status: row.status, payment_claimed: !!row.payment_claimed_at,
    upi_id: p.upi_id, client_whatsapp: p.client_whatsapp, ...amountDue(row, balance),
  });
}

// Client says "I've paid". Stops the hold from expiring; the owner still confirms the money.
async function paid({ db, params, body }) {
  const row = await byToken(db, params.id, body.token);
  if (!row) return error(404, NOT_FOUND);
  const ref = body.ref === undefined || body.ref === null ? '' : String(body.ref).trim();
  if (ref !== '' && !/^\d{4}$/.test(ref)) return error(400, 'Reference must be the last 4 digits, or left empty.');
  const setRef = () => (ref ? db.prepare('UPDATE bookings SET payment_ref = ? WHERE id = ?').bind(ref, row.id).run() : null);
  // already claimed: keep the first claim time; only add/replace the ref
  if (row.payment_claimed_at) { await setRef(); return json({ ok: true }); }
  if (row.status === 'cancelled') return error(409, 'This booking was cancelled. Please message the owner on WhatsApp.');

  // Claiming makes the booking hold its slot again. If the hold already expired and someone else has
  // booked over it (or the owner blocked that time) meanwhile, don't create a double booking: send the
  // client to the owner instead. The slot check is part of the UPDATE, so it can't race a new booking.
  let guard = { sql: '1', params: [] };
  if (holdExpired(row)) {
    const p = await db.prepare('SELECT * FROM providers WHERE id = ?').bind(row.provider_id).first();
    guard = noClash(p, row.date, row.start_min, row.end_min, row.id);
  }
  const info = await db.prepare(`UPDATE bookings SET payment_claimed_at = datetime('now'), payment_ref = ?
      WHERE id = ? AND payment_claimed_at IS NULL AND ${guard.sql}`).bind(ref, row.id, ...guard.params).run();
  if (!info.meta.changes) {
    // Either a second "I've paid" tap won the race (fine: same as already claimed) or the slot was taken.
    const now = await db.prepare('SELECT payment_claimed_at FROM bookings WHERE id = ?').bind(row.id).first();
    if (now?.payment_claimed_at) { await setRef(); return json({ ok: true }); }
    return error(409, 'Your hold expired and the slot was taken. Please message the owner on WhatsApp with your payment.');
  }
  return json({ ok: true });
}

export default [
  ['GET', '/api/public/bookings/:id', payView, { limit: ['payview', 60, 60_000] }],
  ['POST', '/api/public/bookings/:id/paid', paid, { limit: ['paid', 20, 60_000] }],
  ['GET', '/api/public/:slug', page],
  ['GET', '/api/public/:slug/slots', slots, { limit: ['slots', 120, 60_000] }],
  ['POST', '/api/public/:slug/book', book, { limit: ['book', 10, 60_000] }],
];
