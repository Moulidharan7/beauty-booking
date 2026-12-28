// Availability + clash logic. Owner: W1 (scheduling).
const db = require('../db');
const { HOLD_MINUTES, LEAD_MINUTES, MAX_DAYS_AHEAD } = require('./config');
const { hm, fmt, isDate, nowIST, addDays, dayKey } = require('./time');

// Which bookings occupy their slot. An unpaid-deposit link booking stops blocking after HOLD_MINUTES,
// unless the client has said "I've paid" (payment_claimed_at set).
const BLOCKING = `status IN ('pending','confirmed','completed')
  AND NOT (status = 'pending' AND deposit_amount > 0 AND deposit_paid = 0 AND payment_claimed_at IS NULL
           AND created_at < datetime('now', '-${HOLD_MINUTES} minutes'))`;

const DAY_END = 24 * 60;

// isDate() accepts '2027-02-30' (Date.parse rolls it over to 2 March); this also rejects such dates.
// TODO(lead): fold into lib/time.js isDate.
const isRealDate = (s) => isDate(s) && addDays(s, 0) === s;

// Travel time needed between two bookings (only for home visits).
const bufferOf = (provider) => (provider.home_visit ? provider.travel_buffer_minutes : 0);

// Everything that occupies time on one day: blocking bookings and blocked time.
function busyOn(providerId, date, { excludeBookingId } = {}) {
  const bookings = db.prepare(`SELECT id, service_name, customer_name, start_min, end_min FROM bookings
      WHERE provider_id = ? AND date = ? AND id != ? AND ${BLOCKING} ORDER BY start_min`)
    .all(providerId, date, excludeBookingId ?? -1);
  const blocks = db.prepare('SELECT id, start_min, end_min, reason FROM blocks WHERE provider_id = ? AND date = ? ORDER BY start_min')
    .all(providerId, date);
  return { bookings, blocks };
}

// Bookings get the travel buffer on both sides; blocks are taken exactly as the owner set them.
const hitsBooking = (b, s, e, buf) => s < b.end_min + buf && b.start_min < e + buf;
const hitsBlock = (bl, s, e) => s < bl.end_min && bl.start_min < e;

// "15:30" -> "3:30 PM"
function fmt12(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// Free start times for a client booking via the public link.
function availableSlots(provider, service, date) {
  const today = nowIST();
  if (date < today.date || date > addDays(today.date, MAX_DAYS_AHEAD)) return [];
  const h = JSON.parse(provider.hours_json)[dayKey(date)];
  if (!h) return [];
  const buf = bufferOf(provider);
  const { bookings, blocks } = busyOn(provider.id, date);
  const open = hm(h.open), close = hm(h.close), dur = service.duration_minutes;
  const earliest = date === today.date ? today.minutes + LEAD_MINUTES : 0;
  const out = [];
  for (let s = open; s + dur <= close; s += provider.slot_minutes) {
    if (s < earliest) continue;
    if (bookings.some((b) => hitsBooking(b, s, s + dur, buf))) continue;
    if (blocks.some((bl) => hitsBlock(bl, s, s + dur))) continue;
    out.push(fmt(s));
  }
  return out;
}

// First (earliest) blocking booking or block that a job on `date` from startMin to endMin would overlap.
// Returns null, or the 409 body from docs/API.md: { error, clash: { type, id, date, start, end, label } }.
// Working hours and lead time are NOT checked here (owner add ignores them).
function findClash(provider, date, startMin, endMin, { excludeBookingId } = {}) {
  const buf = bufferOf(provider);
  const { bookings, blocks } = busyOn(provider.id, date, { excludeBookingId });
  const hits = [
    ...bookings.filter((b) => hitsBooking(b, startMin, endMin, buf)).map((b) => ({ type: 'booking', row: b })),
    ...blocks.filter((bl) => hitsBlock(bl, startMin, endMin)).map((bl) => ({ type: 'block', row: bl })),
  ].sort((a, b) => a.row.start_min - b.row.start_min);
  if (!hits.length) return null;

  const { type, row } = hits[0];
  const clash = { type, id: row.id, date, start: fmt(row.start_min), end: fmt(row.end_min) };
  let error;
  if (type === 'booking') {
    clash.label = `${row.service_name} – ${row.customer_name}`;
    const onlyTravel = !(startMin < row.end_min && row.start_min < endMin);
    error = `Clashes with ${row.service_name} ${fmt12(row.start_min)}–${fmt12(row.end_min)}${onlyTravel ? ` (incl. ${buf} min travel)` : ''}`;
  } else {
    clash.label = row.reason || 'Blocked';
    const when = row.start_min === 0 && row.end_min === DAY_END ? 'all day' : `${fmt12(row.start_min)}–${fmt12(row.end_min)}`;
    error = `Clashes with blocked time: ${clash.label} (${when})`;
  }
  return { error, clash };
}

module.exports = { BLOCKING, DAY_END, availableSlots, findClash, fmt12, isRealDate };
