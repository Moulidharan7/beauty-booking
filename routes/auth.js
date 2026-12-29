// Sign-up, login, logout, me. Owner: lead.
import { DEFAULT_HOURS } from '../lib/config.js';
import { normPhone, clean, isUpi } from '../lib/validate.js';
import { hashPassword, checkPassword, parseCookies, newSession, sessionCookie, clearSessionCookie } from '../lib/auth.js';
import { DEFAULT_SERVICES, getProvider, publicProvider, slugify } from '../lib/providers.js';
import { json, error } from '../src/http.js';

const ALREADY = 'This number is already registered. Please log in.';

async function signup({ db, body, demo, secure }) {
  const name = clean(body.name, 60), business = clean(body.business, 60);
  const phone = normPhone(body.phone, demo), password = String(body.password || '');
  const upi = clean(body.upi_id, 60);
  if (!name || !business) return error(400, 'Name and business name are required.');
  if (!phone) return error(400, 'Enter a valid 10-digit Indian mobile number.');
  if (password.length < 8) return error(400, 'Password must be at least 8 characters.');
  if (upi && !isUpi(upi)) return error(400, 'UPI ID looks invalid (e.g. name@okhdfcbank).');
  if (await db.prepare('SELECT 1 FROM providers WHERE phone = ?').bind(phone).first()) return error(409, ALREADY);

  const hash = await hashPassword(password);
  // Provider, default services and session in one batch (one transaction). The new provider's id is looked
  // up by phone inside each statement. Two sign-ups racing for the same phone or slug hit the UNIQUE
  // constraints: the phone gives the usual 409, the slug is picked again.
  const pid = '(SELECT id FROM providers WHERE phone = ?)';
  for (let attempt = 0; ; attempt++) {
    const session = newSession(db, pid, phone);
    try {
      await db.batch([
        db.prepare(`INSERT INTO providers (name, business, phone, password_hash, slug, upi_id, hours_json, client_whatsapp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(name, business, phone, hash, await slugify(db, business), upi, JSON.stringify(DEFAULT_HOURS), phone),
        ...DEFAULT_SERVICES.map(([n, p, d, dep]) =>
          db.prepare(`INSERT INTO services (provider_id, name, price, duration_minutes, deposit) VALUES (${pid}, ?, ?, ?, ?)`).bind(phone, n, p, d, dep)),
        session.stmt,
      ]);
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie(session.token, secure) });
    } catch (e) {
      const msg = String(e?.message || e);
      if (msg.includes('providers.phone')) return error(409, ALREADY);
      if (!msg.includes('providers.slug') || attempt >= 2) throw e;
    }
  }
}

async function login({ db, body, demo, secure }) {
  const phone = normPhone(body.phone, demo);
  const p = phone && await db.prepare('SELECT id, password_hash FROM providers WHERE phone = ?').bind(phone).first();
  if (!p || !(await checkPassword(String(body.password || ''), p.password_hash))) return error(401, 'Wrong number or password.');
  const session = newSession(db, '?', p.id);
  await session.stmt.run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(session.token, secure) });
}

async function logout({ db, req, secure }) {
  const token = parseCookies(req.headers.get('cookie')).sid;
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie(secure) });
}

const me = async ({ db, providerId }) => json(publicProvider(await getProvider(db, providerId)));

export default [
  ['POST', '/api/signup', signup, { limit: ['signup', 10, 60_000] }],
  ['POST', '/api/login', login, { limit: ['login', 15, 60_000] }],
  ['POST', '/api/logout', logout],
  ['GET', '/api/me', me, { auth: true }],
];
