// Public (no-login) endpoints used by the client booking page. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { MAX_DAYS_AHEAD, HOLD_MINUTES } = require('../lib/config');
const { hm, isDate, nowIST, addDays } = require('../lib/time');
const { normPhone, clean } = require('../lib/validate');
const { limit } = require('../lib/rateLimit');
const { availableSlots } = require('../lib/slots');
const { getProviderBySlug, publicProvider } = require('../lib/providers');

const r = express.Router();

r.get('/public/:slug', (req, res) => {
  const p = getProviderBySlug(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Page not found.' });
  const services = db.prepare('SELECT id, name, price, duration_minutes, deposit FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').all(p.id);
  const { phone, ...pub } = publicProvider(p); // don't expose the provider's login number
  const today = nowIST().date;
  res.json({ ...pub, services, today, max_date: addDays(today, MAX_DAYS_AHEAD) });
});

r.get('/public/:slug/slots', limit('slots', 120, 60_000), (req, res) => {
  const p = getProviderBySlug(req.params.slug);
  const s = p && db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').get(req.query.service, p.id);
  if (!s || !isDate(String(req.query.date))) return res.status(400).json({ error: 'Invalid request.' });
  res.json({ slots: availableSlots(p, s, req.query.date) });
});

// TODO(W2): deposit from service.deposit + deposit_rule; return client token; POST /public/bookings/:id/paid.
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

  // check + insert happen synchronously in one tick, so two people can't take the same slot
  if (!availableSlots(p, s, b.date).includes(b.time)) return res.status(409).json({ error: 'Sorry, that slot was just taken. Please pick another time.' });
  const start = hm(b.time);
  const deposit = p.upi_id ? Math.round((s.price * p.deposit_percent) / 100) : 0;
  const info = db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
      customer_name, customer_phone, address, notes, deposit_amount) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(p.id, s.id, s.name, s.price, b.date, start, start + s.duration_minutes, name, phone, address, notes, deposit);
  const upi = deposit > 0
    ? `upi://pay?pa=${encodeURIComponent(p.upi_id)}&pn=${encodeURIComponent(p.business)}&am=${deposit}&cu=INR&tn=${encodeURIComponent('Booking #' + info.lastInsertRowid)}`
    : null;
  res.json({ id: Number(info.lastInsertRowid), deposit_amount: deposit, upi_id: p.upi_id, upi_link: upi, hold_minutes: HOLD_MINUTES });
});

module.exports = r;
