// Services CRUD. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { clean } = require('../lib/validate');
const { auth } = require('../lib/auth');

const r = express.Router();

// deposit: fixed ₹ amount taken up front (0 = none). Missing/empty counts as 0.
function validService(b) {
  const name = clean(b.name, 60), price = Number(b.price), dur = Number(b.duration_minutes);
  const deposit = b.deposit === undefined || b.deposit === null || b.deposit === '' ? 0 : Number(b.deposit);
  if (!name) return { error: 'Service name is required.' };
  if (!Number.isInteger(price) || price < 0 || price > 500000) return { error: 'Price must be a whole number of rupees.' };
  if (!Number.isInteger(dur) || dur < 5 || dur > 600) return { error: 'Duration must be 5–600 minutes.' };
  if (!Number.isInteger(deposit) || deposit < 0 || deposit > price) return { error: 'Deposit must be a whole number of rupees, from 0 up to the price.' };
  return { name, price, dur, deposit };
}

r.get('/services', auth, (req, res) =>
  res.json(db.prepare('SELECT id, name, price, duration_minutes, deposit FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').all(req.providerId)));

r.post('/services', auth, (req, res) => {
  const v = validService(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const info = db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes, deposit) VALUES (?, ?, ?, ?, ?)').run(req.providerId, v.name, v.price, v.dur, v.deposit);
  res.json({ id: Number(info.lastInsertRowid) });
});

r.put('/services/:id', auth, (req, res) => {
  const v = validService(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const x = db.prepare('UPDATE services SET name=?, price=?, duration_minutes=?, deposit=? WHERE id=? AND provider_id=? AND active = 1').run(v.name, v.price, v.dur, v.deposit, req.params.id, req.providerId);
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
