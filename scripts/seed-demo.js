// Creates (or overwrites) demo.db with one demo beautician and ~2 weeks of realistic Bangalore bookings
// relative to today (IST). Only demo data: safe to show through the Cloudflare tunnel.
// Usage: npm run seed   (then: npm run demo)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_FILE = path.join(__dirname, '..', 'demo.db');
for (const f of [DB_FILE, DB_FILE + '-wal', DB_FILE + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_PATH = DB_FILE; // must be set before db.js is loaded

const db = require('../db');
const { DEFAULT_HOURS } = require('../lib/config');
const { hm, nowIST, addDays, dayKey } = require('../lib/time');
const { hashPassword } = require('../lib/auth');
const { DEFAULT_SERVICES, slugify } = require('../lib/providers');

const LOGIN = { phone: '5550000000', password: 'demo1234' };
const today = nowIST().date;

// ---- owner -------------------------------------------------------------------------------------
const business = 'Bridal Glow';
const pid = Number(db.prepare(`INSERT INTO providers (name, business, phone, password_hash, slug, upi_id, hours_json,
    client_whatsapp, deposit_rule, home_visit, travel_buffer_minutes, slot_minutes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
  .run('Lakshmi', business, LOGIN.phone, hashPassword(LOGIN.password), slugify(business), 'demo@okaxis',
    JSON.stringify(DEFAULT_HOURS), LOGIN.phone, 'new_and_noshow', 1, 30, 30).lastInsertRowid);
const slug = db.prepare('SELECT slug FROM providers WHERE id = ?').get(pid).slug;

const svc = {};
const insSvc = db.prepare('INSERT INTO services (provider_id, name, price, duration_minutes, deposit) VALUES (?,?,?,?,?)');
for (const [name, price, dur, deposit] of DEFAULT_SERVICES) {
  svc[name] = { id: Number(insSvc.run(pid, name, price, dur, deposit).lastInsertRowid), name, price, dur, deposit };
}
const THREAD = svc['Eyebrow threading'], WAX = svc['Waxing (full arms)'], FACIAL = svc['Facial'],
  PARTY = svc['Party makeup'], BRIDAL = svc['Bridal makeup'];

// ---- dates -------------------------------------------------------------------------------------
const closed = (d) => !DEFAULT_HOURS[dayKey(d)];
// n-th working day from today: 0 = today (or the next open day), 1 = the one after, ...
function future(n) { let d = today; while (closed(d)) d = addDays(d, 1); for (let i = 0; i < n; i++) { d = addDays(d, 1); while (closed(d)) d = addDays(d, 1); } return d; }
// n-th working day before today (n ≥ 1)
function past(n) { let d = today; for (let i = 0; i < n; i++) { d = addDays(d, -1); while (closed(d)) d = addDays(d, -1); } return d; }
// a working day about `offset` calendar days from today
function near(offset) { let d = addDays(today, offset); while (closed(d)) d = addDays(d, offset < 0 ? -1 : 1); return d; }
// SQLite-style UTC timestamp, like datetime('now')
const utc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const minsAgo = (m) => utc(Date.now() - m * 60000);
// created some days before the booking date (but never in the future)
const createdBefore = (date, days) => utc(Math.min(Date.now() - 3600000, Date.parse(addDays(date, -days) + 'T05:30:00Z')));

// ---- clients (555-numbers: Indian mobiles start with 6-9, so these can never reach a real person; accepted only when DEMO=1) -------------------
const C = {
  anita: ['Anita Rao', '5550010001', 'Flat 302, Sai Residency, 27th Main, HSR Layout Sector 2'],
  kavya: ['Kavya Reddy', '5550010002', '14, 12th Cross, Indiranagar 2nd Stage'],
  meera: ['Meera Iyer', '5550010003', '88, 5th Block, Koramangala'],
  divya: ['Divya Shetty', '5550010004', '41, 9th Main, Jayanagar 4th Block'],
  sneha: ['Sneha Nair', '5550010005', 'Tower B 1204, Prestige Shantiniketan, Whitefield'],
  lakshmi: ['Lakshmi Gowda', '5550010006', '7, Bull Temple Road, Basavanagudi'],
  pooja: ['Pooja Sharma', '5550010007', '23, 2nd Stage, BTM Layout'],
  rekha: ['Rekha Kumar', '5550010008', 'Flat 5A, Brigade Lakeview, Marathahalli'],
  fathima: ['Fathima Begum', '5550010009', '12, Mosque Road, Frazer Town'],
  nandini: ['Nandini Murthy', '5550010010', '19, 15th Cross, Malleshwaram'],
  ayesha: ['Ayesha Khan', '5550010011', 'Villa 9, Brigade Millennium, JP Nagar 7th Phase'],
};

const insBooking = db.prepare(`INSERT INTO bookings (provider_id, service_id, service_name, price, date, start_min, end_min,
    customer_name, customer_phone, address, notes, deposit_amount, deposit_paid, status, source, client_token,
    payment_claimed_at, payment_ref, paid_in_full, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

function book(who, s, date, time, o = {}) {
  const [name, phone, address] = C[who];
  const source = o.source || 'owner';
  const start = hm(time);
  insBooking.run(pid, s.id, s.name, s.price, date, start, start + s.dur, name, phone, address, o.notes || '',
    o.deposit ?? 0, o.deposit_paid ? 1 : 0, o.status || 'confirmed', source,
    source === 'link' ? crypto.randomBytes(16).toString('hex') : '',
    o.claimed_at || null, o.ref || '', o.paid_in_full ? 1 : 0, o.created_at || createdBefore(date, 3));
}
const doneAndPaid = { status: 'completed', paid_in_full: true };

// Regulars: Anita and Kavya have several completed visits (so they pay no deposit on the link).
book('anita', FACIAL, near(-63), '11:00', doneAndPaid);
book('anita', WAX, near(-41), '12:00', { ...doneAndPaid, source: 'link' });
book('anita', FACIAL, near(-20), '11:00', doneAndPaid);
book('anita', WAX, past(6), '11:00', doneAndPaid);
book('anita', THREAD, past(1), '11:00', doneAndPaid);
book('kavya', WAX, near(-50), '17:00', doneAndPaid);
book('kavya', THREAD, near(-28), '18:00', { ...doneAndPaid, source: 'link' });
book('kavya', FACIAL, past(3), '12:00', doneAndPaid);

// Past week
book('pooja', FACIAL, past(5), '14:00', doneAndPaid);
book('sneha', PARTY, past(4), '10:00', { ...doneAndPaid, source: 'link', deposit: PARTY.deposit, deposit_paid: true, ref: '1937', claimed_at: createdBefore(past(4), 2) });
book('lakshmi', THREAD, past(3), '16:30', { status: 'cancelled' });
book('divya', WAX, past(2), '11:00', doneAndPaid);
// No-show with the deposit kept
book('rekha', PARTY, past(2), '17:00', { status: 'no_show', source: 'link', deposit: PARTY.deposit, deposit_paid: true, ref: '5502', claimed_at: createdBefore(past(2), 4), notes: 'Engagement party, needs saree draping too' });
// Past booking still 'confirmed' -> shows under "Needs update"
book('meera', PARTY, past(1), '16:00', { deposit: PARTY.deposit, deposit_paid: true, notes: 'Sangeet function' });

// Today
book('anita', FACIAL, future(0), '11:00', { notes: 'Sensitive skin – use the mild pack' });
// Hold expired: link booking with unpaid deposit, made 3 hours ago, no "I've paid"
book('nandini', PARTY, future(0), '15:00', { status: 'pending', source: 'link', deposit: PARTY.deposit, created_at: minsAgo(180), notes: 'Reception at 7 pm' });

// Tomorrow
// Client says paid ₹1,000 – ref 4821, waiting for the owner to confirm
book('fathima', PARTY, future(1), '10:00', { status: 'pending', source: 'link', deposit: PARTY.deposit, created_at: minsAgo(25), claimed_at: minsAgo(18), ref: '4821' });
// Regular booking on the link: no deposit, waiting for confirmation
book('kavya', THREAD, future(1), '16:00', { status: 'pending', source: 'link', created_at: minsAgo(300) });

// Rest of the next two weeks
book('divya', FACIAL, future(2), '12:00');
book('meera', WAX, future(4), '11:00', { source: 'link' });
book('sneha', FACIAL, future(4), '15:00');
book('pooja', PARTY, future(6), '17:00', { source: 'link', deposit: PARTY.deposit, deposit_paid: true, ref: '2210', claimed_at: minsAgo(60 * 24 * 2) });
book('lakshmi', FACIAL, future(8), '11:30');
book('anita', THREAD, future(10), '10:30', { source: 'link' });

// Bridal, a few weeks out, deposit paid
const bridalDay = near(32);
book('ayesha', BRIDAL, bridalDay, '10:00', { source: 'link', deposit: BRIDAL.deposit, deposit_paid: true, ref: '7310', claimed_at: minsAgo(60 * 24 * 5), created_at: minsAgo(60 * 24 * 5 + 15), notes: 'Muslim bridal look, 2 extra people for family makeup' });

// One blocked day
const blockedDay = future(3);
db.prepare('INSERT INTO blocks (provider_id, date, start_min, end_min, reason) VALUES (?,?,?,?,?)').run(pid, blockedDay, 0, 1440, 'Family function');

// ---- done --------------------------------------------------------------------------------------
const n = db.prepare('SELECT COUNT(*) c FROM bookings WHERE provider_id = ?').get(pid).c;
const port = process.env.PORT || 3000;
console.log(`
Demo database written: ${DB_FILE}
  ${business}: ${n} bookings, blocked day ${blockedDay}, bridal on ${bridalDay}

  Owner login   phone ${LOGIN.phone}   password ${LOGIN.password}
  Owner app     http://localhost:${port}/app/
  Client page   http://localhost:${port}/b/${slug}

Start it with: npm run demo
`);
