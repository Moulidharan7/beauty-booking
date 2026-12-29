// Availability + clash logic. Owner: W1 (scheduling).
import { HOLD_MINUTES, LEAD_MINUTES, MAX_DAYS_AHEAD } from './config.js';
import { hm, fmt, isDate, nowIST, addDays, dayKey } from './time.js';

// Which bookings occupy their slot. An unpaid-deposit link booking stops blocking after HOLD_MINUTES,
// unless the client has said "I've paid" (payment_claimed_at set).
export const BLOCKING = `status IN ('pending','confirmed','completed')
  AND NOT (status = 'pending' AND deposit_amount > 0 AND deposit_paid = 0 AND payment_claimed_at IS NULL
           AND created_at < datetime('now', '-${HOLD_MINUTES} minutes'))`;

export const DAY_END = 24 * 60;

// isDate() accepts '2027-02-30' (Date.parse rolls it over to 2 March); this also rejects such dates.
// TODO(lead): fold into lib/time.js isDate.
export const isRealDate = (s) => isDate(s) && addDays(s, 0) === s;

// Travel time needed between two bookings (only for home visits).
const bufferOf = (provider) => (provider.home_visit ? provider.travel_buffer_minutes : 0);

// D1 is async: a "check, then write" over two awaits can race with another request. So every write that must
// not double-book puts this condition in its own WHERE clause, and SQLite runs each statement atomically.
// True when nothing blocking overlaps [start, end) on `date`: no blocking booking (travel buffer on both
// sides, same rule as hitsBooking) and no block (exact times, as hitsBlock). Returns { sql, params }.
export function noClash(provider, date, start, end, excludeBookingId = -1) {
  const buf = bufferOf(provider);
  return {
    sql: `NOT EXISTS (SELECT 1 FROM bookings WHERE provider_id = ? AND date = ? AND id != ? AND ${BLOCKING}
            AND ? < end_min + ? AND start_min < ? + ?)
      AND NOT EXISTS (SELECT 1 FROM blocks WHERE provider_id = ? AND date = ? AND ? < end_min AND start_min < ?)`,
    params: [provider.id, date, excludeBookingId, start, buf, end, buf, provider.id, date, start, end],
  };
}

// Everything that occupies time on one day: blocking bookings and blocked time.
async function busyOn(db, providerId, date, { excludeBookingId } = {}) {
  const [bookings, blocks] = await db.batch([
    db.prepare(`SELECT id, service_name, customer_name, start_min, end_min FROM bookings
      WHERE provider_id = ? AND date = ? AND id != ? AND ${BLOCKING} ORDER BY start_min`).bind(providerId, date, excludeBookingId ?? -1),
    db.prepare('SELECT id, start_min, end_min, reason FROM blocks WHERE provider_id = ? AND date = ? ORDER BY start_min')
      .bind(providerId, date),
  ]);
  return { bookings: bookings.results, blocks: blocks.results };
}

// Bookings get the travel buffer on both sides; blocks are taken exactly as the owner set them.
const hitsBooking = (b, s, e, buf) => s < b.end_min + buf && b.start_min < e + buf;
const hitsBlock = (bl, s, e) => s < bl.end_min && bl.start_min < e;

// "15:30" -> "3:30 PM"
export function fmt12(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// Free start times for a client booking via the public link. (Showing slots is a read; booking one
// re-checks inside the INSERT with noClash.)
export async function availableSlots(db, provider, service, date) {
  const today = nowIST();
  if (date < today.date || date > addDays(today.date, MAX_DAYS_AHEAD)) return [];
  const h = JSON.parse(provider.hours_json)[dayKey(date)];
  if (!h) return [];
  const buf = bufferOf(provider);
  const { bookings, blocks } = await busyOn(db, provider.id, date);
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
// Used to explain a write that noClash refused; it is not the guard itself.
export async function findClash(db, provider, date, startMin, endMin, { excludeBookingId } = {}) {
  const buf = bufferOf(provider);
  const { bookings, blocks } = await busyOn(db, provider.id, date, { excludeBookingId });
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

// Runs `write()` (a statement whose WHERE includes noClash). If it changed nothing, explains why with
// findClash. If the clash vanished in between (e.g. the other booking was just cancelled), tries again.
// Returns { result } on success or { clash } (a 409 body).
export async function writeUnlessClash(db, write, provider, date, start, end, opts) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await write();
    if (result.meta.changes) return { result };
    const clash = await findClash(db, provider, date, start, end, opts);
    if (clash) return { clash };
  }
  return { clash: { error: 'That time was just taken. Please try again.' } };
}
