// Owner's bookings: list, update status/payments, (W1) add by hand. Owner: W1 (scheduling).
const express = require('express');
const db = require('../db');
const { isDate, nowIST, addDays } = require('../lib/time');
const { auth } = require('../lib/auth');
const { bookingView } = require('../lib/bookingView');

const r = express.Router();

// TODO(W1): default view = next 14 days + past open bookings (PAST_OPEN_DAYS); POST /bookings (owner add).
r.get('/bookings', auth, (req, res) => {
  const today = nowIST().date;
  const from = isDate(String(req.query.from)) ? req.query.from : today;
  const to = isDate(String(req.query.to)) ? req.query.to : addDays(from, 14);
  const rows = db.prepare('SELECT * FROM bookings WHERE provider_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min').all(req.providerId, from, to);
  res.json(rows.map((row) => bookingView(row, today)));
});

// TODO(W1): clash check on late deposit (+ force), paid_in_full.
r.patch('/bookings/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM bookings WHERE id = ? AND provider_id = ?').get(req.params.id, req.providerId);
  if (!row) return res.status(404).json({ error: 'Not found.' });
  const status = req.body.status ?? row.status;
  if (!['pending', 'confirmed', 'completed', 'cancelled', 'no_show'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const paid = req.body.deposit_paid === undefined ? row.deposit_paid : req.body.deposit_paid ? 1 : 0;
  let st = status;
  if (req.body.deposit_paid && row.status === 'pending' && req.body.status === undefined) st = 'confirmed';
  db.prepare('UPDATE bookings SET status = ?, deposit_paid = ? WHERE id = ?').run(st, paid, row.id);
  res.json({ ok: true });
});

module.exports = r;
