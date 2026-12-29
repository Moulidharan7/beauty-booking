// Dashboard numbers. Owner: W2 (payments).
import { nowIST } from '../lib/time.js';
import { json } from '../src/http.js';

// "This month" = bookings dated in the current IST calendar month (not later months).
async function stats({ db, providerId }) {
  const t = nowIST().date, month = t.slice(0, 7);
  const q = (sql, ...a) => db.prepare(sql).bind(providerId, ...a);
  const inMonth = 'provider_id = ? AND substr(date, 1, 7) = ?';
  const rows = await db.batch([
    q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date = ? AND status IN ('pending','confirmed')`, t),
    q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND date >= ? AND status IN ('pending','confirmed')`, t),
    // money actually collected: full price if paid in full, else the deposit if received
    q(`SELECT COALESCE(SUM(CASE WHEN paid_in_full = 1 THEN price WHEN deposit_paid = 1 THEN deposit_amount ELSE 0 END), 0) c
      FROM bookings WHERE ${inMonth} AND status != 'cancelled'`, month),
    q(`SELECT COUNT(*) c FROM bookings WHERE ${inMonth} AND status = 'no_show'`, month),
    q(`SELECT COALESCE(SUM(deposit_amount),0) c FROM bookings WHERE ${inMonth} AND status = 'no_show' AND deposit_paid = 1`, month),
    // client said "I've paid", owner hasn't marked the deposit received yet
    q(`SELECT COUNT(*) c FROM bookings WHERE provider_id = ? AND status = 'pending'
      AND payment_claimed_at IS NOT NULL AND deposit_paid = 0`),
  ]);
  const [today, upcoming, month_earned, month_no_shows, deposits_kept, awaiting_confirmation] = rows.map((r) => r.results[0].c);
  return json({ today, upcoming, month_earned, month_no_shows, deposits_kept, awaiting_confirmation });
}

export default [
  ['GET', '/api/stats', stats, { auth: true }],
];
