// Client list + per-client history. Owner: W1 (scheduling).
import { normPhone } from '../lib/validate.js';
import { nowIST } from '../lib/time.js';
import { bookingView } from '../lib/bookingView.js';
import { json, error } from '../src/http.js';

const list = async ({ db, providerId }) => json((await db.prepare(`SELECT customer_phone AS phone, MAX(customer_name) AS name, COUNT(*) AS visits,
      SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_shows, MAX(date) AS last_visit,
      SUM(CASE WHEN status = 'completed' THEN price ELSE 0 END) AS spent
    FROM bookings WHERE provider_id = ? AND status != 'cancelled' GROUP BY customer_phone ORDER BY last_visit DESC`).bind(providerId).all()).results);

// One client's history with this owner. Totals match GET /clients (cancelled excluded);
// `bookings` lists everything, cancelled included, newest first.
async function one({ db, params, providerId, demo }) {
  const phone = normPhone(params.phone, demo);
  const rows = phone
    ? (await db.prepare('SELECT * FROM bookings WHERE provider_id = ? AND customer_phone = ? ORDER BY date DESC, start_min DESC, id DESC')
      .bind(providerId, phone).all()).results
    : [];
  if (!rows.length) return error(404, 'Client not found.');
  const kept = rows.filter((x) => x.status !== 'cancelled');
  const today = nowIST().date;
  return json({
    phone,
    name: rows[0].customer_name, // most recent name they gave
    visits: kept.length,
    no_shows: kept.filter((x) => x.status === 'no_show').length,
    spent: kept.reduce((sum, x) => sum + (x.status === 'completed' ? x.price : 0), 0),
    bookings: rows.map((x) => bookingView(x, today)),
  });
}

export default [
  ['GET', '/api/clients', list, { auth: true }],
  ['GET', '/api/clients/:phone', one, { auth: true }],
];
