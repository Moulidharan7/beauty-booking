const express = require('express');
const crypto = require('crypto');
const path = require('path');
const db = require('./db');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- helpers ----------
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DEFAULT_HOURS = {
  mon: { open: '10:00', close: '19:00' }, tue: { open: '10:00', close: '19:00' },
  wed: { open: '10:00', close: '19:00' }, thu: { open: '10:00', close: '19:00' },
  fri: { open: '10:00', close: '19:00' }, sat: { open: '10:00', close: '19:00' },
  sun: null,
};
const MAX_DAYS_AHEAD = 60;
const LEAD_MINUTES = 60;          // customers can't book slots starting within the next hour
const HOLD_MINUTES = 60;          // unpaid-deposit bookings release their slot after this long

const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

function nowIST() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minutes: Number(g('hour')) * 60 + Number(g('minute')) };
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const dayKey = (date) => DAYS[new Date(date + 'T00:00:00Z').getUTCDay()];

function normPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(n) ? n : null;
}
const clean = (s, max) => String(s ?? '').trim().slice(0, max);

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const h = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}

function slugify(s) {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'salon';
  let slug = base, i = 1;
  while (db.prepare('SELECT 1 FROM providers WHERE slug = ?').get(slug)) slug = `${base}-${++i}`;
  return slug;
}

// tiny in-memory rate limiter (per IP + bucket)
const hits = new Map();
function limit(bucket, max, windowMs) {
  return (req, res, next) => {
    const key = `${bucket}:${req.ip}`;
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'Too many requests, try again shortly.' });
    arr.push(now);
    hits.set(key, arr);
    next();
  };
}
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function auth(req, res, next) {
  const token = parseCookies(req).sid;
  const row = token && db.prepare('SELECT provider_id FROM sessions WHERE token = ?').get(token);
  if (!row) return res.status(401).json({ error: 'Please log in.' });
  req.providerId = row.provider_id;
  next();
}
function startSession(res, providerId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, provider_id) VALUES (?, ?)').run(token, providerId);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}${secure}`);
}

const publicProvider = (p) => ({
  name: p.name, business: p.business, slug: p.slug, upi_id: p.upi_id,
  deposit_percent: p.deposit_percent, slot_minutes: p.slot_minutes,
  travel_buffer_minutes: p.travel_buffer_minutes, home_visit: !!p.home_visit,
  hours: JSON.parse(p.hours_json), phone: p.phone,
});
const getProvider = (id) => db.prepare('SELECT * FROM providers WHERE id = ?').get(id);

// ---------- auth ----------
app.post('/api/signup', limit('signup', 10, 60_000), (req, res) => {
  const name = clean(req.body.name, 60), business = clean(req.body.business, 60);
  const phone = normPhone(req.body.phone), password = String(req.body.password || '');
  const upi = clean(req.body.upi_id, 60);
  if (!name || !business) return res.status(400).json({ error: 'Name and business name are required.' });
  if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (upi && !/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(upi)) return res.status(400).json({ error: 'UPI ID looks invalid (e.g. name@okhdfcbank).' });
  if (db.prepare('SELECT 1 FROM providers WHERE phone = ?').get(phone)) return res.status(409).json({ error: 'This number is already registered. Please log in.' });

  const info = db.prepare(`INSERT INTO providers (name, business, phone, password_hash, slug, upi_id, hours_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(name, business, phone, hashPassword(password), slugify(business), upi, JSON.stringify(DEFAULT_HOURS));
  const id = Number(info.lastInsertRowid);
  const ins = db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes) VALUES (?, ?, ?, ?)');
  [['Eyebrow threading', 50, 15], ['Waxing (full arms)', 300, 30], ['Facial', 800, 60], ['Party makeup', 3000, 90]]
    .forEach(([n, p, d]) => ins.run(id, n, p, d));
  startSession(res, id);
  res.json({ ok: true });
});

app.post('/api/login', limit('login', 15, 60_000), (req, res) => {
  const phone = normPhone(req.body.phone);
  const p = phone && db.prepare('SELECT * FROM providers WHERE phone = ?').get(phone);
  if (!p || !checkPassword(String(req.body.password || ''), p.password_hash)) return res.status(401).json({ error: 'Wrong number or password.' });
  startSession(res, p.id);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookies(req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json(publicProvider(getProvider(req.providerId))));

// ---------- settings ----------
app.put('/api/settings', auth, (req, res) => {
  const b = req.body;
  const business = clean(b.business, 60), upi = clean(b.upi_id, 60);
  const dep = Number(b.deposit_percent), slot = Number(b.slot_minutes), buf = Number(b.travel_buffer_minutes);
  if (!business) return res.status(400).json({ error: 'Business name is required.' });
  if (upi && !/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(upi)) return res.status(400).json({ error: 'UPI ID looks invalid.' });
  if (!Number.isInteger(dep) || dep < 0 || dep > 100) return res.status(400).json({ error: 'Deposit must be 0–100%.' });
  if (dep > 0 && !upi) return res.status(400).json({ error: 'Add your UPI ID to collect deposits, or set deposit to 0%.' });
  if (![15, 30, 60].includes(slot)) return res.status(400).json({ error: 'Slot size must be 15, 30 or 60 minutes.' });
  if (!Number.isInteger(buf) || buf < 0 || buf > 180) return res.status(400).json({ error: 'Travel buffer must be 0–180 minutes.' });
  const hours = {};
  for (const d of DAYS) {
    const h = b.hours?.[d];
    if (!h) { hours[d] = null; continue; }
    if (!/^\d{2}:\d{2}$/.test(h.open) || !/^\d{2}:\d{2}$/.test(h.close) || hm(h.open) >= hm(h.close) || hm(h.close) > 24 * 60)
      return res.status(400).json({ error: `Invalid hours for ${d}.` });
    hours[d] = { open: h.open, close: h.close };
  }
  db.prepare(`UPDATE providers SET business=?, upi_id=?, deposit_percent=?, slot_minutes=?, travel_buffer_minutes=?, home_visit=?, hours_json=? WHERE id=?`)
    .run(business, upi, dep, slot, buf, b.home_visit ? 1 : 0, JSON.stringify(hours), req.providerId);
  res.json(publicProvider(getProvider(req.providerId)));
});

// ---------- services ----------
function validService(b) {
  const name = clean(b.name, 60), price = Number(b.price), dur = Number(b.duration_minutes);
  if (!name) return { error: 'Service name is required.' };
  if (!Number.isInteger(price) || price < 0 || price > 500000) return { error: 'Price must be a whole number of rupees.' };
  if (!Number.isInteger(dur) || dur < 5 || dur > 600) return { error: 'Duration must be 5–600 minutes.' };
  return { name, price, dur };
}
app.get('/api/services', auth, (req, res) =>
  res.json(db.prepare('SELECT id, name, price, duration_minutes FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').all(req.providerId)));
app.post('/api/services', auth, (req, res) => {
  const v = validService(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const info = db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes) VALUES (?, ?, ?, ?)').run(req.providerId, v.name, v.price, v.dur);
  res.json({ id: Number(info.lastInsertRowid) });
});
app.put('/api/services/:id', auth, (req, res) => {
  const v = validService(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const r = db.prepare('UPDATE services SET name=?, price=?, duration_minutes=? WHERE id=? AND provider_id=?').run(v.name, v.price, v.dur, req.params.id, req.providerId);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});
app.delete('/api/services/:id', auth, (req, res) => {
  // soft delete so past bookings keep their service
  const r = db.prepare('UPDATE services SET active = 0 WHERE id=? AND provider_id=?').run(req.params.id, req.providerId);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

// ---------- availability ----------
const BLOCKING = `status IN ('pending','confirmed','completed')
  AND NOT (status = 'pending' AND deposit_amount > 0 AND deposit_paid = 0 AND created_at < datetime('now', '-${HOLD_MINUTES} minutes'))`;

function availableSlots(provider, service, date) {
  const today = nowIST();
  if (date < today.date || date > addDays(today.date, MAX_DAYS_AHEAD)) return [];
  const h = JSON.parse(provider.hours_json)[dayKey(date)];
  if (!h) return [];
  const buf = provider.home_visit ? provider.travel_buffer_minutes : 0;
  const booked = db.prepare(`SELECT start_min, end_min FROM bookings WHERE provider_id = ? AND date = ? AND ${BLOCKING}`).all(provider.id, date);
  const open = hm(h.open), close = hm(h.close), dur = service.duration_minutes;
  const earliest = date === today.date ? today.minutes + LEAD_MINUTES : 0;
  const out = [];
  for (let s = open; s + dur <= close; s += provider.slot_minutes) {
    if (s < earliest) continue;
    if (booked.some((b) => s < b.end_min + buf && b.start_min < s + dur + buf)) continue;
    out.push(fmt(s));
  }
  return out;
}

app.get('/api/public/:slug', (req, res) => {
  const p = db.prepare('SELECT * FROM providers WHERE slug = ?').get(req.params.slug);
  if (!p) return res.status(404).json({ error: 'Page not found.' });
  const services = db.prepare('SELECT id, name, price, duration_minutes FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').all(p.id);
  const { phone, ...pub } = publicProvider(p); // don't expose the provider's login number
  res.json({ ...pub, services, today: nowIST().date, max_date: addDays(nowIST().date, MAX_DAYS_AHEAD) });
});

app.get('/api/public/:slug/slots', limit('slots', 120, 60_000), (req, res) => {
  const p = db.prepare('SELECT * FROM providers WHERE slug = ?').get(req.params.slug);
  const s = p && db.prepare('SELECT * FROM services WHERE id = ? AND provider_id = ? AND active = 1').get(req.query.service, p.id);
  if (!s || !isDate(String(req.query.date))) return res.status(400).json({ error: 'Invalid request.' });
  res.json({ slots: availableSlots(p, s, req.query.date) });
});

app.post('/api/public/:slug/book', limit('book', 10, 60_000), (req, res) => {
  const p = db.prepare('SELECT * FROM providers WHERE slug = ?').get(req.params.slug);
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

// ---------- bookings (provider) ----------
app.get('/api/bookings', auth, (req, res) => {
  const from = isDate(String(req.query.from)) ? req.query.from : nowIST().date;
  const to = isDate(String(req.query.to)) ? req.query.to : addDays(from, 14);
  const rows = db.prepare(`SELECT * FROM bookings WHERE provider_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min`).all(req.providerId, from, to);
  res.json(rows.map((r) => ({ ...r, start: fmt(r.start_min), end: fmt(r.end_min) })));
});

app.patch('/api/bookings/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM bookings WHERE id = ? AND provider_id = ?').get(req.params.id, req.providerId);
  if (!row) return res.status(404).json({ error: 'Not found.' });
  const status = req.body.status ?? row.status;
  if (!['pending', 'confirmed', 'completed', 'cancelled', 'no_show'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  let paid = req.body.deposit_paid === undefined ? row.deposit_paid : req.body.deposit_paid ? 1 : 0;
  let st = status;
  if (req.body.deposit_paid && row.status === 'pending' && req.body.status === undefined) st = 'confirmed';
  db.prepare('UPDATE bookings SET status = ?, deposit_paid = ? WHERE id = ?').run(st, paid, row.id);
  res.json({ ok: true });
});

app.get('/api/clients', auth, (req, res) => {
  res.json(db.prepare(`SELECT customer_phone AS phone, MAX(customer_name) AS name, COUNT(*) AS visits,
      SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_shows, MAX(date) AS last_visit,
      SUM(CASE WHEN status = 'completed' THEN price ELSE 0 END) AS spent
    FROM bookings WHERE provider_id = ? AND status != 'cancelled' GROUP BY customer_phone ORDER BY last_visit DESC`).all(req.providerId));
});

app.get('/api/stats', auth, (req, res) => {
  const t = nowIST().date, monthStart = t.slice(0, 8) + '01';
  const q = (sql, ...a) => db.prepare(sql).get(req.providerId, ...a);
  res.json({
    today: q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date = ? AND status IN ('pending','confirmed')`, t).c,
    upcoming: q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date >= ? AND status IN ('pending','confirmed')`, t).c,
    month_earned: q(`SELECT COALESCE(SUM(price),0) c FROM bookings WHERE provider_id = ? AND date >= ? AND status = 'completed'`, monthStart).c,
    month_no_shows: q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date >= ? AND status = 'no_show'`, monthStart).c,
    deposits_kept: q(`SELECT COALESCE(SUM(deposit_amount),0) c FROM bookings WHERE provider_id = ? AND date >= ? AND status = 'no_show' AND deposit_paid = 1`, monthStart).c,
  });
});

// pretty URL: /b/<slug> -> booking page
app.get('/b/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'book.html')));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Booking app running on http://localhost:${port}`));
}
module.exports = app;
