// Blocked time (leave, weddings booked elsewhere). Owner: W1 (scheduling).
import { hm, fmt, isDate, isTime, nowIST, addDays } from '../lib/time.js';
import { clean, toId } from '../lib/validate.js';
import { bookingView } from '../lib/bookingView.js';
import { BLOCKING, DAY_END, isRealDate } from '../lib/slots.js';
import { json, error } from '../src/http.js';

const MAX_BLOCK_DAYS = 31;

const blockView = (b) => ({
  id: b.id, date: b.date, start: fmt(b.start_min), end: fmt(b.end_min), start_min: b.start_min, end_min: b.end_min,
  all_day: b.start_min === 0 && b.end_min === DAY_END, reason: b.reason,
});

async function list({ db, query, providerId }) {
  const today = nowIST().date;
  const from = isDate(String(query.get('from'))) ? query.get('from') : today;
  const to = isDate(String(query.get('to'))) ? query.get('to') : addDays(today, 365);
  const { results } = await db.prepare('SELECT * FROM blocks WHERE provider_id = ? AND date BETWEEN ? AND ? ORDER BY date, start_min')
    .bind(providerId, from, to).all();
  return json(results.map(blockView));
}

// One row per day. Bookings already inside the block are kept and returned in `clashes`.
async function create({ db, body: b, providerId }) {
  if (!isRealDate(String(b.date))) return error(400, 'Please pick a valid date.');
  const endDate = b.end_date === undefined || b.end_date === null || b.end_date === '' ? b.date : b.end_date;
  if (!isRealDate(String(endDate)) || endDate < b.date) return error(400, 'The end date must be on or after the start date.');
  const days = [];
  for (let d = b.date; d <= endDate; d = addDays(d, 1)) {
    days.push(d);
    if (days.length > MAX_BLOCK_DAYS) return error(400, `You can block at most ${MAX_BLOCK_DAYS} days at a time.`);
  }

  const hasStart = b.start !== undefined && b.start !== null && b.start !== '';
  const hasEnd = b.end !== undefined && b.end !== null && b.end !== '';
  let start = 0, end = DAY_END;
  if (hasStart || hasEnd) {
    // "24:00" is allowed as an end, meaning end of day
    const okEnd = isTime(String(b.end)) || b.end === '24:00';
    if (!isTime(String(b.start)) || !okEnd) return error(400, 'Pick both a start and an end time, or neither for the whole day.');
    start = hm(b.start); end = hm(b.end);
    if (end <= start) return error(400, 'The end time must be after the start time.');
  }
  const reason = clean(b.reason, 100);

  // One batch = one transaction: per day, insert the block and list the bookings it overlaps, so the
  // `clashes` list matches exactly what the blocks were inserted over.
  const stmts = days.flatMap((d) => [
    db.prepare('INSERT INTO blocks (provider_id, date, start_min, end_min, reason) VALUES (?,?,?,?,?)').bind(providerId, d, start, end, reason),
    db.prepare(`SELECT * FROM bookings WHERE provider_id = ? AND date = ? AND start_min < ? AND end_min > ?
      AND ${BLOCKING} ORDER BY start_min`).bind(providerId, d, end, start),
  ]);
  const results = await db.batch(stmts);
  const today = nowIST().date;
  const ids = [], clashes = [];
  for (let i = 0; i < results.length; i += 2) {
    ids.push(results[i].meta.last_row_id);
    for (const row of results[i + 1].results) clashes.push(bookingView(row, today));
  }
  return json({ ids, clashes });
}

async function remove({ db, params, providerId }) {
  const info = await db.prepare('DELETE FROM blocks WHERE id = ? AND provider_id = ?').bind(toId(params.id), providerId).run();
  if (!info.meta.changes) return error(404, 'Not found.');
  return json({ ok: true });
}

export default [
  ['GET', '/api/blocks', list, { auth: true }],
  ['POST', '/api/blocks', create, { auth: true }],
  ['DELETE', '/api/blocks/:id', remove, { auth: true }],
];
