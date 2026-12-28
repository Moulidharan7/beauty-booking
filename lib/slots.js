// Availability + clash logic. Owner: W1 (scheduling).
const db = require('../db');
const { HOLD_MINUTES, LEAD_MINUTES, MAX_DAYS_AHEAD } = require('./config');
const { hm, fmt, nowIST, addDays, dayKey } = require('./time');

// Which bookings occupy their slot. An unpaid-deposit link booking stops blocking after HOLD_MINUTES,
// unless the client has said "I've paid" (payment_claimed_at set).
const BLOCKING = `status IN ('pending','confirmed','completed')
  AND NOT (status = 'pending' AND deposit_amount > 0 AND deposit_paid = 0 AND payment_claimed_at IS NULL
           AND created_at < datetime('now', '-${HOLD_MINUTES} minutes'))`;

// Free start times for a client booking via the public link.
// TODO(W1): also treat rows in `blocks` as busy.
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

module.exports = { BLOCKING, availableSlots };
