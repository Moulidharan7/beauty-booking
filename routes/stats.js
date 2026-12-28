// Dashboard numbers. Owner: W2 (payments).
const express = require('express');
const db = require('../db');
const { nowIST } = require('../lib/time');
const { auth } = require('../lib/auth');

const r = express.Router();

// "This month" = bookings dated in the current IST calendar month (not later months).
r.get('/stats', auth, (req, res) => {
  const t = nowIST().date, month = t.slice(0, 7);
  const q = (sql, ...a) => db.prepare(sql).get(req.providerId, ...a).c;
  const inMonth = `provider_id = ? AND substr(date, 1, 7) = ?`;
  res.json({
    today: q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date = ? AND status IN ('pending','confirmed')`, t),
    upcoming: q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date >= ? AND status IN ('pending','confirmed')`, t),
    // money actually collected: full price if paid in full, else the deposit if received
    month_earned: q(`SELECT COALESCE(SUM(CASE WHEN paid_in_full = 1 THEN price WHEN deposit_paid = 1 THEN deposit_amount ELSE 0 END), 0) c
      FROM bookings WHERE ${inMonth} AND status != 'cancelled'`, month),
    month_no_shows: q(`SELECT COUNT(*) c FROM bookings WHERE ${inMonth} AND status = 'no_show'`, month),
    deposits_kept: q(`SELECT COALESCE(SUM(deposit_amount),0) c FROM bookings WHERE ${inMonth} AND status = 'no_show' AND deposit_paid = 1`, month),
    // client said "I've paid", owner hasn't marked the deposit received yet
    awaiting_confirmation: q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND status = 'pending'
      AND payment_claimed_at IS NOT NULL AND deposit_paid = 0`),
  });
});

module.exports = r;
