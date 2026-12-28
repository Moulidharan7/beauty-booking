// Public (no-login) endpoints used by the client booking page. Owner: W2 (payments).
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { MAX_DAYS_AHEAD, HOLD_MINUTES } = require('../lib/config');
const { hm, fmt, isDate, nowIST, addDays } = require('../lib/time');
const { normPhone, clean } = require('../lib/validate');
const { limit } = require('../lib/rateLimit');
const { availableSlots, findClash } = require('../lib/slots');
const { getProviderBySlug, publicProvider } = require('../lib/providers');
const { holdExpired } = require('../lib/bookingView');

const r = express.Router();

r.get('/public/:slug', (req, res) => {
  const p = getProviderBySlug(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Page not found.' });
  const services = db.prepare('SELECT id, name, price, duration_minutes, deposit FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').all(p.id);
  const pub = publicProvider(p);
  delete pub.phone; // never expose the provider's login number
  const today = nowIST().date;
  res.json({ ...pub, services, today, max_date: addDays(today, MAX_DAYS_AHEAD) });
});

r.get('/public/:slug/slots', limit('slots', 120, 60_000), (req, res) => {
  const p = getProviderBySlug(req.params.slug);
  const s = p && db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').get(req.query.service, p.id);
  if (!s || !isDate(String(req.query.date))) return res.status(400).json({ error: 'Invalid request.' });
  res.json({ slots: availableSlots(p, s, req.query.date) });
});

// Does this client have to pay the service's deposit? Only the yes/no leaves this function.
function depositApplies(p, phone) {
  if (!p.upi_id) return false; // no UPI ID = nowhere to pay, so never ask for a deposit
  if (p.deposit_rule === 'all') return true;
  if (p.deposit_rule === 'none') return false;
  // new_and_noshow: regulars (>=1 completed, 0 no-shows with this owner) skip the deposit
  const h = db.prepare(`SELECT SUM(status = 'completed') AS done, SUM(status = 'no_show') AS noshow
    FROM bookings WHERE provider_id = ? AND customer_phone = ?`).get(p.id, phone);
  return !((h.done || 0) >= 1 && (h.noshow || 0) === 0);
}

r.post('/public/:slug/book', limit('book', 10, 60_000), (req, res) => {
  const p = getProviderBySlug(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Page not found.' });
  const b = req.body;
  const s = db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').get(b.service_id, p.id);
  const name = clean(b.name, 60), phone = normPhone(b.phone), address = clean(b.address, 300), notes = clean(b.notes, 300);
  if (!s || !isDate(String(b.date)) || !/^\d{2}:\d{2}$/.test(String(b.time))) return res.status(400).json({ error: 'Invalid request.' });
  if (!name) return res.status(400).json({ error: 'Please enter your name.' });
  if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
  if (p.home_visit && !address) return res.status(400).json({ error: 'Please enter your address for the home visit.' });

  // check + insert happen synchronously in one tick (no await), so two people can't take the same slot
  if (!availableSlots(p, s, b.date).includes(b.time)) return res.status(409).json({ error: 'Sorry, that slot was just taken. Please pick another time.' });
  const start = hm(b.time);
  const deposit = s.deposit > 0 && depositApplies(p, phone) ? s.deposit : 0;
  const token = crypto.randomBytes(16).toString('hex');
  const info = db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, address, notes, deposit_amount, source, client_token) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'link',?)`)
    .run(p.id, s.id, s.name, s.price, b.date, start, start + s.duration_minutes, name, phone, address, notes, deposit, token);
  const id = Number(info.lastInsertRowid);
  const upi = deposit > 0
    ? `upi://pay?pa=${encodeURIComponent(p.upi_id)}&pn=${encodeURIComponent(p.business)}&am=${deposit}&cu=INR&tn=${encodeURIComponent('Booking #' + id)}`
    : null;
  res.json({ id, token, deposit_amount: deposit, upi_id: p.upi_id, upi_link: upi, hold_minutes: HOLD_MINUTES, client_whatsapp: p.client_whatsapp });
});

const sameToken = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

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

// Client pay page (/p/:id?t=<token>). Only this booking's payment facts: never the client's phone,
// address, notes or other bookings.
r.get('/public/bookings/:id', limit('payview', 60, 60_000), (req, res) => {
  const notFound = () => res.status(404).json({ error: 'Booking not found.' });
  const token = req.query.t;
  if (typeof token !== 'string' || !token || !/^\d+$/.test(req.params.id)) return notFound();
  const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(req.params.id));
  if (!row || !row.client_token || !sameToken(token, row.client_token)) return notFound();
  const p = db.prepare('SELECT business, upi_id, client_whatsapp FROM providers WHERE id = ?').get(row.provider_id);
  const balance = row.paid_in_full ? 0 : row.price - (row.deposit_paid ? row.deposit_amount : 0);
  res.json({
    id: row.id, business: p.business, service_name: row.service_name, date: row.date, start: fmt(row.start_min),
    price: row.price, deposit_amount: row.deposit_amount, deposit_paid: !!row.deposit_paid, paid_in_full: !!row.paid_in_full,
    balance, status: row.status, payment_claimed: !!row.payment_claimed_at,
    upi_id: p.upi_id, client_whatsapp: p.client_whatsapp, ...amountDue(row, balance),
  });
});

// Client says "I've paid". Stops the hold from expiring; the owner still confirms the money.
r.post('/public/bookings/:id/paid', limit('paid', 20, 60_000), (req, res) => {
  const notFound = () => res.status(404).json({ error: 'Booking not found.' });
  const token = req.body?.token;
  if (typeof token !== 'string' || !/^\d+$/.test(req.params.id)) return notFound();
  const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(Number(req.params.id));
  // owner-added bookings have an empty token, so they can never match
  if (!row || !row.client_token || !sameToken(token, row.client_token)) return notFound();
  const ref = req.body.ref === undefined || req.body.ref === null ? '' : String(req.body.ref).trim();
  if (ref !== '' && !/^\d{4}$/.test(ref)) return res.status(400).json({ error: 'Reference must be the last 4 digits, or left empty.' });
  if (row.payment_claimed_at) {
    // already claimed: keep the first claim time; only add/replace the ref
    if (ref) db.prepare('UPDATE bookings SET payment_ref = ? WHERE id = ?').run(ref, row.id);
    return res.json({ ok: true });
  }
  if (row.status === 'cancelled') return res.status(409).json({ error: 'This booking was cancelled. Please message the owner on WhatsApp.' });

  // Claiming makes the booking hold its slot again. If the hold already expired and someone else has
  // booked over it (or the owner blocked that time) meanwhile, don't create a double booking: send the
  // client to the owner instead. Check + update are synchronous (no await), like booking.
  if (holdExpired(row)) {
    const p = db.prepare('SELECT * FROM providers WHERE id = ?').get(row.provider_id);
    if (findClash(p, row.date, row.start_min, row.end_min, { excludeBookingId: row.id }))
      return res.status(409).json({ error: 'Your hold expired and the slot was taken. Please message the owner on WhatsApp with your payment.' });
  }
  db.prepare("UPDATE bookings SET payment_claimed_at = datetime('now'), payment_ref = ? WHERE id = ? AND payment_claimed_at IS NULL").run(ref, row.id);
  res.json({ ok: true });
});

module.exports = r;
