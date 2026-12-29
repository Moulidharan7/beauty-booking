// Passwords, tokens, cookies, sessions. Web-standard APIs only (crypto.subtle), so it runs in Workers and Node.
// Owner: lead.
import { PBKDF2_ITERATIONS, SESSION_DAYS } from './config.js';

const enc = new TextEncoder();
const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => new Uint8Array((s.match(/../g) || []).map((h) => parseInt(h, 16)));

export const randomHex = (nBytes) => toHex(crypto.getRandomValues(new Uint8Array(nBytes)));

// Constant-time string compare (no early exit on the first differing character).
export function safeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

// Stored format: pbkdf2$<iterations>$<saltHex>$<hashHex>
export async function hashPassword(pw, iterations = PBKDF2_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${toHex(salt)}$${toHex(await pbkdf2(pw, salt, iterations))}`;
}
export async function checkPassword(pw, stored) {
  const [kind, it, salt, hash] = String(stored).split('$');
  const iterations = Number(it);
  // Workers refuse more than 100000 rounds, so a hash above that could never be checked there.
  if (kind !== 'pbkdf2' || !Number.isInteger(iterations) || iterations < 1 || iterations > 100000 || !salt || !hash) return false;
  return safeEqual(toHex(await pbkdf2(pw, fromHex(salt), iterations)), hash);
}

export function parseCookies(header) {
  const out = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* bad escape: skip */ }
  }
  return out;
}

// `secure` is false only on http://localhost (wrangler dev), where some browsers drop Secure cookies.
export const sessionCookie = (token, secure) =>
  `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
export const clearSessionCookie = (secure) => `sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;

// A new session token + its INSERT, so callers can batch it with other writes.
// providerIdSql is '?' or a subquery; its params follow.
export function newSession(db, providerIdSql, ...params) {
  const token = randomHex(32);
  return { token, stmt: db.prepare(`INSERT INTO sessions (token, provider_id) VALUES (?, ${providerIdSql})`).bind(token, ...params) };
}

// Provider id for a session token, or null. Sessions older than SESSION_DAYS are rejected and deleted.
export async function sessionProvider(db, token) {
  if (!token) return null;
  const row = await db.prepare(`SELECT provider_id, created_at > datetime('now', '-${SESSION_DAYS} days') AS fresh
      FROM sessions WHERE token = ?`).bind(token).first();
  if (!row) return null;
  if (!row.fresh) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }
  return row.provider_id;
}
