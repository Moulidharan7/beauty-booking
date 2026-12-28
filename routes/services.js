// Services CRUD. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { clean } = require('../lib/validate');
const { auth } = require('../lib/auth');

const r = express.Router();

// TODO(W2): accept + validate `deposit` (0..price).
function validService(b) {
  const name = clean(b.name, 60), price = Number(b.price), dur = Number(b.duration_minutes);
  if (!name) return { error: 'Service name is required.' };
  if (!Number.isInteger(price) || price < 0 || price > 500000) return { error: 'Price must be a whole number of rupees.' };
  if (!Number.isInteger(dur) || dur < 5 || dur > 600) return { error: 'Duration must be 5–600 minutes.' };
  return { name, price, dur };
}

r.get('/services', auth, (req, res) =>
  res.json(db.prepare('SELECT id, name, price, duration_minutes, deposit FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').all(req.providerId)));

r.post('/services', auth, (req, res) => {
  const v = validService(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const info = db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes) VALUES (?, ?, ?, ?)').run(req.providerId, v.name, v.price, v.dur);
  res.json({ id: Number(info.lastInsertRowid) });
});

r.put('/services/:id', auth, (req, res) => {
  const v = validService(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const x = db.prepare('UPDATE services SET name=?, price=?, duration_minutes=? WHERE id=? AND provider_id=?').run(v.name, v.price, v.dur, req.params.id, req.providerId);
  if (!x.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

r.delete('/services/:id', auth, (req, res) => {
  // soft delete so past bookings keep their service
  const x = db.prepare('UPDATE services SET active = 0 WHERE id=? AND provider_id=?').run(req.params.id, req.providerId);
  if (!x.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

module.exports = r;
