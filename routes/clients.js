// Client list + per-client history. Owner: W1 (scheduling).
const express = require('express');
const db = require('../db');
const { auth } = require('../lib/auth');

const r = express.Router();

r.get('/clients', auth, (req, res) => {
  res.json(db.prepare(`SELECT customer_phone AS phone, MAX(customer_name) AS name, COUNT(*) AS visits,
      SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_shows, MAX(date) AS last_visit,
      SUM(CASE WHEN status = 'completed' THEN price ELSE 0 END) AS spent
    FROM bookings WHERE provider_id = ? AND status != 'cancelled' GROUP BY customer_phone ORDER BY last_visit DESC`).all(req.providerId));
});

// TODO(W1): GET /clients/:phone (history) per docs/API.md.

module.exports = r;
