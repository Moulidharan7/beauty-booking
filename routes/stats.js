// Dashboard numbers. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { nowIST } = require('../lib/time');
const { auth } = require('../lib/auth');

const r = express.Router();

// TODO(W2): month_earned = money collected; add awaiting_confirmation (see docs/API.md).
r.get('/stats', auth, (req, res) => {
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

module.exports = r;
