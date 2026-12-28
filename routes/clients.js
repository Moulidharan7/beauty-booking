// Client list + per-client history. Owner: W1 (scheduling).
const express = require('express');
const db = require('../db');
const { auth } = require('../lib/auth');
const { normPhone } = require('../lib/validate');
const { nowIST } = require('../lib/time');
const { bookingView } = require('../lib/bookingView');

const r = express.Router();

r.get('/clients', auth, (req, res) => {
  res.json(db.prepare(`SELECT customer_phone AS phone, MAX(customer_name) AS name, COUNT(*) AS visits,
      SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_shows, MAX(date) AS last_visit,
      SUM(CASE WHEN status = 'completed' THEN price ELSE 0 END) AS spent
    FROM bookings WHERE provider_id = ? AND status != 'cancelled' GROUP BY customer_phone ORDER BY last_visit DESC`).all(req.providerId));
});

// One client's history with this owner. Totals match GET /clients (cancelled excluded);
// `bookings` lists everything, cancelled included, newest first.
r.get('/clients/:phone', auth, (req, res) => {
  const phone = normPhone(req.params.phone);
  const rows = phone
    ? db.prepare('SELECT * FROM bookings WHERE provider_id = ? AND customer_phone = ? ORDER BY date DESC, start_min DESC, id DESC').all(req.providerId, phone)
    : [];
  if (!rows.length) return res.status(404).json({ error: 'Client not found.' });
  const kept = rows.filter((x) => x.status !== 'cancelled');
  const today = nowIST().date;
  res.json({
    phone,
    name: rows[0].customer_name, // most recent name they gave
    visits: kept.length,
    no_shows: kept.filter((x) => x.status === 'no_show').length,
    spent: kept.reduce((sum, x) => sum + (x.status === 'completed' ? x.price : 0), 0),
    bookings: rows.map((x) => bookingView(x, today)),
  });
});

module.exports = r;
