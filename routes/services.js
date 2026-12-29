// Services CRUD. Owner: W2 (payments).
import { clean, toId } from '../lib/validate.js';
import { json, error } from '../src/http.js';

// deposit: fixed ₹ amount taken up front (0 = none). Missing/empty counts as 0.
function validService(b) {
  const name = clean(b.name, 60), price = Number(b.price), dur = Number(b.duration_minutes);
  const deposit = b.deposit === undefined || b.deposit === null || b.deposit === '' ? 0 : Number(b.deposit);
  if (!name) return { error: 'Service name is required.' };
  if (!Number.isInteger(price) || price < 0 || price > 500000) return { error: 'Price must be a whole number of rupees.' };
  if (!Number.isInteger(dur) || dur < 5 || dur > 600) return { error: 'Duration must be 5–600 minutes.' };
  if (!Number.isInteger(deposit) || deposit < 0 || deposit > price) return { error: 'Deposit must be a whole number of rupees, from 0 up to the price.' };
  return { name, price, dur, deposit };
}

const list = async ({ db, providerId }) => json((await db.prepare(
  'SELECT id, name, price, duration_minutes, deposit FROM services WHERE provider_id = ? AND active = 1 ORDER BY id').bind(providerId).all()).results);

async function create({ db, body, providerId }) {
  const v = validService(body);
  if (v.error) return error(400, v.error);
  const info = await db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes, deposit) VALUES (?, ?, ?, ?, ?)')
    .bind(providerId, v.name, v.price, v.dur, v.deposit).run();
  return json({ id: info.meta.last_row_id });
}

async function update({ db, body, params, providerId }) {
  const v = validService(body);
  if (v.error) return error(400, v.error);
  const x = await db.prepare('UPDATE services SET name=?, price=?, duration_minutes=?, deposit=? WHERE id=? AND provider_id=? AND active = 1')
    .bind(v.name, v.price, v.dur, v.deposit, toId(params.id), providerId).run();
  if (!x.meta.changes) return error(404, 'Not found.');
  return json({ ok: true });
}

async function remove({ db, params, providerId }) {
  // soft delete so past bookings keep their service
  const x = await db.prepare('UPDATE services SET active = 0 WHERE id=? AND provider_id=?').bind(toId(params.id), providerId).run();
  if (!x.meta.changes) return error(404, 'Not found.');
  return json({ ok: true });
}

export default [
  ['GET', '/api/services', list, { auth: true }],
  ['POST', '/api/services', create, { auth: true }],
  ['PUT', '/api/services/:id', update, { auth: true }],
  ['DELETE', '/api/services/:id', remove, { auth: true }],
];
