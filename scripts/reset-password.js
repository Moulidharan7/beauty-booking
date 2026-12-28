// Reset an owner's password and log them out everywhere.
// Usage: node scripts/reset-password.js <phone> [newPassword]
//        DEMO=1 DB_PATH=demo.db node scripts/reset-password.js 5550000000 demo1234
// If no password is given, a random one is generated and printed.
const crypto = require('crypto');

const [phoneArg, pwArg] = process.argv.slice(2);
if (!phoneArg) {
  console.error('Usage: node scripts/reset-password.js <phone> [newPassword]');
  process.exit(1);
}

const db = require('../db');
const { hashPassword } = require('../lib/auth');
const { normPhone } = require('../lib/validate');

const phone = normPhone(phoneArg);
if (!phone) { console.error(`"${phoneArg}" is not a valid 10-digit Indian mobile number.`); process.exit(1); }
const p = db.prepare('SELECT id, name, business FROM providers WHERE phone = ?').get(phone);
if (!p) { console.error(`No owner with phone ${phone} in ${process.env.DB_PATH || 'data.db'}.`); process.exit(1); }

// 10 chars, no look-alike characters, easy to read out over the phone
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const password = pwArg ?? Array.from(crypto.randomBytes(10), (b) => ALPHABET[b % ALPHABET.length]).join('');
if (password.length < 8) { console.error('Password must be at least 8 characters.'); process.exit(1); }

db.prepare('UPDATE providers SET password_hash = ? WHERE id = ?').run(hashPassword(password), p.id);
const { changes } = db.prepare('DELETE FROM sessions WHERE provider_id = ?').run(p.id);
console.log(`Password reset for ${p.name} (${p.business}), phone ${phone}. Logged out of ${changes} session(s).`);
console.log(pwArg ? 'New password set.' : `New password: ${password}`);
