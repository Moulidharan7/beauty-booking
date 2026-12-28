// Sign-up, login, logout, me. Owner: lead.
const express = require('express');
const db = require('../db');
const { DEFAULT_HOURS } = require('../lib/config');
const { normPhone, clean, isUpi } = require('../lib/validate');
const { limit } = require('../lib/rateLimit');
const { hashPassword, checkPassword, parseCookies, auth, startSession } = require('../lib/auth');
const { DEFAULT_SERVICES, getProvider, publicProvider, slugify } = require('../lib/providers');

const r = express.Router();

r.post('/signup', limit('signup', 10, 60_000), (req, res) => {
  const name = clean(req.body.name, 60), business = clean(req.body.business, 60);
  const phone = normPhone(req.body.phone), password = String(req.body.password || '');
  const upi = clean(req.body.upi_id, 60);
  if (!name || !business) return res.status(400).json({ error: 'Name and business name are required.' });
  if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (upi && !isUpi(upi)) return res.status(400).json({ error: 'UPI ID looks invalid (e.g. name@okhdfcbank).' });
  if (db.prepare('SELECT 1 FROM providers WHERE phone = ?').get(phone)) return res.status(409).json({ error: 'This number is already registered. Please log in.' });

  const info = db.prepare(`INSERT INTO providers (name, business, phone, password_hash, slug, upi_id, hours_json, client_whatsapp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(name, business, phone, hashPassword(password), slugify(business), upi, JSON.stringify(DEFAULT_HOURS), phone);
  const id = Number(info.lastInsertRowid);
  const ins = db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes, deposit) VALUES (?, ?, ?, ?, ?)');
  DEFAULT_SERVICES.forEach(([n, p, d, dep]) => ins.run(id, n, p, d, dep));
  startSession(res, id);
  res.json({ ok: true });
});

r.post('/login', limit('login', 15, 60_000), (req, res) => {
  const phone = normPhone(req.body.phone);
  const p = phone && db.prepare('SELECT * FROM providers WHERE phone = ?').get(phone);
  if (!p || !checkPassword(String(req.body.password || ''), p.password_hash)) return res.status(401).json({ error: 'Wrong number or password.' });
  startSession(res, p.id);
  res.json({ ok: true });
});

r.post('/logout', (req, res) => {
  const token = parseCookies(req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

r.get('/me', auth, (req, res) => res.json(publicProvider(getProvider(req.providerId))));

module.exports = r;
