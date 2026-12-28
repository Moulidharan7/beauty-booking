// Owner's bookings: list, add by hand, update status/payments. Owner: W1 (scheduling).
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { PAST_OPEN_DAYS } = require('../lib/config');
const { hm, isDate, isTime, nowIST, addDays } = require('../lib/time');
const { normPhone, clean } = require('../lib/validate');
const { auth } = require('../lib/auth');
const { bookingView } = require('../lib/bookingView');
const { findClash, isRealDate, DAY_END } = require('../lib/slots');
const { getProvider } = require('../lib/providers');

const r = express.Router();
const STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];
const getBooking = (id, providerId) => db.prepare('SELECT * FROM bookings WHERE id = ? AND provider_id = ?').get(id, providerId);

// No params: next 14 days + past pending/confirmed ("needs update") from the last PAST_OPEN_DAYS.
// With from/to: exactly that range (a missing end defaults as before: from=today, to=from+14).
r.get('/bookings', auth, (req, res) => {
  const today = nowIST().date;
  const hasFrom = isDate(String(req.query.from)), hasTo = isDate(String(req.query.to));
  let rows;
  if (hasFrom || hasTo) {
    const from = hasFrom ? req.query.from : today;
    const to = hasTo ? req.query.to : addDays(from, 14);
    rows = db.prepare('SELECT * FROM bookings WHERE provider_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min')
      .all(req.providerId, from, to);
  } else {
    rows = db.prepare(`SELECT * FROM bookings WHERE provider_id = ? AND (
        date BETWEEN ? AND ?
        OR (date >= ? AND date < ? AND status IN ('pending','confirmed'))
      ) ORDER BY date, start_min`)
      .all(req.providerId, today, addDays(today, 14), addDays(today, -PAST_OPEN_DAYS), today);
  }
  res.json(rows.map((row) => bookingView(row, today)));
});

// Owner adds a WhatsApp/phone/walk-in booking. Ignores working hours, lead time and past dates;
// still refuses clashes (bookings incl. travel buffer, blocks) unless force: true.
r.post('/bookings', auth, (req, res) => {
  const b = req.body || {};
  const p = getProvider(req.providerId);
  const s = db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').get(b.service_id, p.id);
  const name = clean(b.name, 60), phone = normPhone(b.phone), address = clean(b.address, 300), notes = clean(b.notes, 300);
  if (!s) return res.status(400).json({ error: 'Please pick a service.' });
  if (!isRealDate(String(b.date)) || !isTime(String(b.time))) return res.status(400).json({ error: 'Please pick a valid date and time.' });
  if (!name) return res.status(400).json({ error: "Please enter the client's name." });
  if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
  const start = hm(b.time), end = start + s.duration_minutes;
  if (end > DAY_END) return res.status(400).json({ error: 'The booking must end by midnight. Pick an earlier time.' });

  // check + insert in one synchronous block, so nothing can slip in between
  if (b.force !== true) {
    const clash = findClash(p, b.date, start, end);
    if (clash) return res.status(409).json(clash);
  }
  const info = db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, address, notes, deposit_amount, deposit_paid, status, source, client_token)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'confirmed','owner',?)`)
    .run(p.id, s.id, s.name, s.price, b.date, start, end, name, phone, address, notes, s.deposit, b.deposit_paid ? 1 : 0,
      crypto.randomBytes(16).toString('hex')); // for the client's pay page /p/:id?t=<token>
  res.json(bookingView(getBooking(info.lastInsertRowid, p.id)));
});

// Status / deposit / paid-in-full. Confirming a pending booking (e.g. a late deposit after the hold
// expired) or reopening a cancelled / no-show one re-checks its slot and returns 409 + clash unless force: true.
r.patch('/bookings/:id', auth, (req, res) => {
  const row = getBooking(req.params.id, req.providerId);
  if (!row) return res.status(404).json({ error: 'Not found.' });
  const b = req.body || {};
  const status = b.status ?? row.status;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const paid = b.deposit_paid === undefined ? row.deposit_paid : b.deposit_paid ? 1 : 0;
  const full = b.paid_in_full === undefined ? row.paid_in_full : b.paid_in_full ? 1 : 0;
  let st = status;
  if (b.deposit_paid && row.status === 'pending' && b.status === undefined) st = 'confirmed';
  // Completed / no-show only once the appointment day has come (stops a mis-tap on a future booking).
  // paid_in_full stays allowed any day (e.g. paid in advance).
  if ((st === 'completed' || st === 'no_show') && st !== row.status && row.date > nowIST().date)
    return res.status(400).json({ error: 'You can mark this after the appointment day.' });

  // Confirming a booking that wasn't holding its slot (pending, or reopening a cancelled / no-show one)
  // re-checks the slot.
  if (['pending', 'cancelled', 'no_show'].includes(row.status) && st === 'confirmed' && b.force !== true) {
    const clash = findClash(getProvider(req.providerId), row.date, row.start_min, row.end_min, { excludeBookingId: row.id });
    if (clash) return res.status(409).json(clash);
  }
  db.prepare('UPDATE bookings SET status = ?, deposit_paid = ?, paid_in_full = ? WHERE id = ?').run(st, paid, full, row.id);
  res.json({ ok: true });
});

module.exports = r;
