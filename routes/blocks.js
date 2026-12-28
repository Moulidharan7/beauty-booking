// Blocked time (leave, weddings booked elsewhere). Owner: W1 (scheduling).
const express = require('express');
const db = require('../db');
const { hm, fmt, isDate, isTime, nowIST, addDays } = require('../lib/time');
const { clean } = require('../lib/validate');
const { auth } = require('../lib/auth');
const { bookingView } = require('../lib/bookingView');
const { BLOCKING, DAY_END, isRealDate } = require('../lib/slots');

const r = express.Router();
const MAX_BLOCK_DAYS = 31;

const blockView = (b) => ({
  id: b.id, date: b.date, start: fmt(b.start_min), end: fmt(b.end_min), start_min: b.start_min, end_min: b.end_min,
  all_day: b.start_min === 0 && b.end_min === DAY_END, reason: b.reason,
});

r.get('/blocks', auth, (req, res) => {
  const today = nowIST().date;
  const from = isDate(String(req.query.from)) ? req.query.from : today;
  const to = isDate(String(req.query.to)) ? req.query.to : addDays(today, 365);
  const rows = db.prepare('SELECT * FROM blocks WHERE provider_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min')
    .all(req.providerId, from, to);
  res.json(rows.map(blockView));
});

// One row per day. Bookings already inside the block are kept and returned in `clashes`.
r.post('/blocks', auth, (req, res) => {
  const b = req.body || {};
  if (!isRealDate(String(b.date))) return res.status(400).json({ error: 'Please pick a valid date.' });
  const endDate = b.end_date === undefined || b.end_date === null || b.end_date === '' ? b.date : b.end_date;
  if (!isRealDate(String(endDate)) || endDate < b.date) return res.status(400).json({ error: 'The end date must be on or after the start date.' });
  const days = [];
  for (let d = b.date; d <= endDate; d = addDays(d, 1)) {
    days.push(d);
    if (days.length > MAX_BLOCK_DAYS) return res.status(400).json({ error: `You can block at most ${MAX_BLOCK_DAYS} days at a time.` });
  }

  const hasStart = b.start !== undefined && b.start !== null && b.start !== '';
  const hasEnd = b.end !== undefined && b.end !== null && b.end !== '';
  let start = 0, end = DAY_END;
  if (hasStart || hasEnd) {
    // "24:00" is allowed as an end, meaning end of day
    const okEnd = isTime(String(b.end)) || b.end === '24:00';
    if (!isTime(String(b.start)) || !okEnd) return res.status(400).json({ error: 'Pick both a start and an end time, or neither for the whole day.' });
    start = hm(b.start); end = hm(b.end);
    if (end <= start) return res.status(400).json({ error: 'The end time must be after the start time.' });
  }
  const reason = clean(b.reason, 100);

  const insert = db.prepare('INSERT INTO blocks (provider_id, date, start_min, end_min, reason) VALUES (?,?,?,?,?)');
  const overlapping = db.prepare(`SELECT * FROM bookings WHERE provider_id = ? AND date = ? AND start_min < ? AND end_min > ?
      AND ${BLOCKING} ORDER BY start_min`);
  const ids = [], clashes = [];
  const today = nowIST().date;
  db.exec('BEGIN');
  try {
    for (const d of days) {
      ids.push(Number(insert.run(req.providerId, d, start, end, reason).lastInsertRowid));
      for (const row of overlapping.all(req.providerId, d, end, start)) clashes.push(bookingView(row, today));
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json({ ids, clashes });
});

r.delete('/blocks/:id', auth, (req, res) => {
  const info = db.prepare('DELETE FROM blocks WHERE id = ? AND provider_id = ?').run(req.params.id, req.providerId);
  if (!info.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

module.exports = r;
