// Cloudflare Worker + D1 specifics: races, sessions, rate limits in D1, cron cleanup, headers, cookies. Owner: lead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client, newOwner, MON, db, env, worker, baseUrl } from './helpers.js';
import { CSP } from '../src/http.js';

const pub = (method, url, body) => client().call(method, url, body);
let phoneSeq = 0;
const newPhone = () => `72000${String(++phoneSeq).padStart(5, '0')}`;
const book = (o, service, time, extra = {}) => pub('POST', `/api/public/${o.slug}/book`, {
  service_id: service.id, date: MON, time, name: 'Anita', phone: newPhone(), address: 'HSR', ...extra,
});
const statuses = (rs) => rs.map((r) => r.status).sort();
const bookingsAt = (o, startMin) => db.prepare(`SELECT COUNT(*) c FROM bookings b JOIN providers p ON p.id = b.provider_id
    WHERE p.slug = ? AND b.date = ? AND b.start_min = ? AND b.status != 'cancelled'`).get(o.slug, MON, startMin).c;

test('race: two clients book the same slot at once -> exactly one 200 and one 409', async () => {
  const o = await newOwner();
  for (let i = 0; i < 5; i++) { // several rounds, different slots, to give the race every chance
    const time = `${String(10 + i * 2).padStart(2, '0')}:00`;
    const rs = await Promise.all([book(o, o.byName('Facial'), time), book(o, o.byName('Facial'), time)]);
    assert.deepEqual(statuses(rs), [200, 409], `round ${i}`);
    assert.equal(rs.find((r) => r.status === 409).json.error, 'Sorry, that slot was just taken. Please pick another time.');
    assert.equal(bookingsAt(o, (10 + i * 2) * 60), 1);
  }
});

test('race: overlapping (not identical) slots incl. travel buffer -> only one wins', async () => {
  const o = await newOwner();
  // 11:00-12:00 and 12:00-13:00 only clash through the 30 min travel buffer
  const rs = await Promise.all([book(o, o.byName('Facial'), '11:00'), book(o, o.byName('Facial'), '12:00')]);
  assert.deepEqual(statuses(rs), [200, 409]);
});

test('race: owner adds the same slot twice at once -> one booking + one 409 with the clash body', async () => {
  const o = await newOwner();
  const add = () => o.c.call('POST', '/api/bookings', { service_id: o.byName('Facial').id, date: MON, time: '15:00', name: 'Rekha', phone: newPhone() });
  const rs = await Promise.all([add(), add()]);
  assert.deepEqual(statuses(rs), [200, 409]);
  const lost = rs.find((r) => r.status === 409).json;
  assert.equal(lost.error, 'Clashes with Facial 3:00 PM–4:00 PM');
  assert.equal(lost.clash.type, 'booking');
  assert.equal(bookingsAt(o, 15 * 60), 1);
});

test('race: owner reopens a cancelled booking while a client books its slot -> only one holds it', async () => {
  const o = await newOwner();
  for (let i = 0; i < 3; i++) {
    const time = `${String(10 + i * 3).padStart(2, '0')}:00`;
    const add = await o.c.call('POST', '/api/bookings', { service_id: o.byName('Facial').id, date: MON, time, name: 'Old', phone: newPhone() });
    await o.c.call('PATCH', `/api/bookings/${add.json.id}`, { status: 'cancelled' });
    const [reopen, booked] = await Promise.all([
      o.c.call('PATCH', `/api/bookings/${add.json.id}`, { status: 'confirmed' }),
      book(o, o.byName('Facial'), time),
    ]);
    assert.deepEqual(statuses([reopen, booked]), [200, 409], `round ${i}`);
    assert.equal(bookingsAt(o, (10 + i * 3) * 60), 1);
  }
});

test('race: a block and a booking at once -> the block either lists the booking in clashes or the booking is refused', async () => {
  const o = await newOwner();
  const [block, booked] = await Promise.all([
    o.c.call('POST', '/api/blocks', { date: MON, start: '10:00', end: '12:00', reason: 'Wedding' }),
    book(o, o.byName('Facial'), '10:00'),
  ]);
  assert.equal(block.status, 200);
  if (booked.status === 200) assert.deepEqual(block.json.clashes.map((b) => b.id), [booked.json.id]);
  else { assert.equal(booked.status, 409); assert.deepEqual(block.json.clashes, []); }
});

test('blocks: a multi-day block returns one id per day (from the batch results)', async () => {
  const o = await newOwner();
  const ok = await o.c.call('POST', '/api/blocks', { date: MON, end_date: new Date(Date.parse(MON) + 2 * 86400000).toISOString().slice(0, 10) });
  assert.equal(ok.json.ids.length, 3);
  assert.equal(new Set(ok.json.ids).size, 3);
  const dates = ok.json.ids.map((id) => db.prepare('SELECT date FROM blocks WHERE id = ?').get(id).date);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(dates[0], MON);
});

// Forced worst-case interleavings: one request has already read the slot as free and is paused right before
// its write while another request takes the slot. Only a clash check inside the write itself passes these.
const facialAt = (o, time) => o.c.call('POST', '/api/bookings', { service_id: o.byName('Facial').id, date: MON, time, name: 'Rekha', phone: newPhone() });

test('interleaved: client passed the slot check, then another client booked -> the paused INSERT gets 409', async () => {
  const o = await newOwner();
  const gate = env.DB.pauseNext(/^\s*INSERT INTO bookings/);
  const first = book(o, o.byName('Facial'), '10:00');
  await gate.arrived;
  assert.equal((await book(o, o.byName('Facial'), '10:00')).status, 200);
  gate.release();
  assert.equal((await first).status, 409);
  assert.equal(bookingsAt(o, 600), 1);
});

test('interleaved: client passed the slot check, then the owner reopened a booking there -> client 409', async () => {
  const o = await newOwner();
  const old = await facialAt(o, '16:00');
  await o.c.call('PATCH', `/api/bookings/${old.json.id}`, { status: 'cancelled' });
  const gate = env.DB.pauseNext(/^\s*INSERT INTO bookings/);
  const client1 = book(o, o.byName('Facial'), '16:00');
  await gate.arrived;
  assert.equal((await o.c.call('PATCH', `/api/bookings/${old.json.id}`, { status: 'confirmed' })).status, 200);
  gate.release();
  assert.equal((await client1).status, 409);
  assert.equal(bookingsAt(o, 960), 1);
});

test('interleaved: owner reopen passed its checks, then a client booked -> reopen gets 409 + clash', async () => {
  const o = await newOwner();
  const old = await facialAt(o, '13:00');
  await o.c.call('PATCH', `/api/bookings/${old.json.id}`, { status: 'cancelled' });
  const gate = env.DB.pauseNext(/^\s*UPDATE bookings SET status/);
  const reopen = o.c.call('PATCH', `/api/bookings/${old.json.id}`, { status: 'confirmed' });
  await gate.arrived;
  const taken = await book(o, o.byName('Facial'), '13:00');
  assert.equal(taken.status, 200);
  gate.release();
  const r = await reopen;
  assert.equal(r.status, 409);
  assert.equal(r.json.clash.type, 'booking');
  assert.equal(r.json.clash.id, taken.json.id);
  assert.equal(db.prepare('SELECT status FROM bookings WHERE id = ?').get(old.json.id).status, 'cancelled');
});

test('interleaved: owner add paused before its INSERT while a client books -> owner gets 409 + clash', async () => {
  const o = await newOwner();
  const gate = env.DB.pauseNext(/^\s*INSERT INTO bookings/);
  const add = facialAt(o, '11:00');
  await gate.arrived;
  const taken = await book(o, o.byName('Facial'), '11:00');
  assert.equal(taken.status, 200);
  gate.release();
  const r = await add;
  assert.equal(r.status, 409);
  assert.equal(r.json.clash.id, taken.json.id);
  // force: true still overrides
  assert.equal((await o.c.call('POST', '/api/bookings', { service_id: o.byName('Facial').id, date: MON, time: '11:00', name: 'R', phone: newPhone(), force: true })).status, 200);
});

test('interleaved: client passed the slot check, then the owner blocked that time -> client 409', async () => {
  const o = await newOwner();
  const gate = env.DB.pauseNext(/^\s*INSERT INTO bookings/);
  const client1 = book(o, o.byName('Facial'), '14:00');
  await gate.arrived;
  assert.equal((await o.c.call('POST', '/api/blocks', { date: MON, start: '14:30', end: '15:00' })).status, 200);
  gate.release();
  assert.equal((await client1).status, 409);
  assert.equal(bookingsAt(o, 840), 0);
});

test("interleaved: I've paid after the hold expired, paused while someone books the released slot -> 409", async () => {
  const o = await newOwner();
  const party = o.byName('Party makeup');
  const held = (await book(o, party, '10:00')).json;
  db.prepare("UPDATE bookings SET created_at = datetime('now', '-2 hours') WHERE id = ?").run(held.id);
  const gate = env.DB.pauseNext(/^\s*UPDATE bookings SET payment_claimed_at/);
  const claim = pub('POST', `/api/public/bookings/${held.id}/paid`, { token: held.token });
  await gate.arrived;
  assert.equal((await book(o, party, '10:00')).status, 200);
  gate.release();
  const r = await claim;
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'Your hold expired and the slot was taken. Please message the owner on WhatsApp with your payment.');
  assert.equal(db.prepare('SELECT payment_claimed_at FROM bookings WHERE id = ?').get(held.id).payment_claimed_at, null);
});

test('sessions: older than 30 days are rejected and deleted; 29 days is still fine', async () => {
  const o = await newOwner();
  const token = o.c.cookie.replace('sid=', '');
  db.prepare("UPDATE sessions SET created_at = datetime('now', '-29 days') WHERE token = ?").run(token);
  assert.equal((await o.c.call('GET', '/api/me')).status, 200);
  db.prepare("UPDATE sessions SET created_at = datetime('now', '-31 days') WHERE token = ?").run(token);
  const r = await o.c.call('GET', '/api/me');
  assert.equal(r.status, 401);
  assert.equal(r.json.error, 'Please log in.');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions WHERE token = ?').get(token).c, 0);
});

test('logout deletes the session and clears the cookie', async () => {
  const o = await newOwner();
  const token = o.c.cookie.replace('sid=', '');
  const r = await o.c.call('POST', '/api/logout');
  assert.match(r.headers.get('set-cookie'), /^sid=; .*Max-Age=0/);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions WHERE token = ?').get(token).c, 0);
});

test('rate limits live in D1: counted per IP + bucket and still enforced on a fresh worker call', async () => {
  const c = client();
  for (let i = 0; i < 15; i++) assert.equal((await c.call('POST', '/api/login', { phone: '9999999999', password: 'x' })).status, 401);
  const rows = db.prepare('SELECT SUM(count) n FROM rate_limits WHERE key = ?').get(`login:${c.ip}`);
  assert.equal(rows.n, 15);
  // No in-memory state: a direct call into the worker (as a new isolate would make) sees the same limit.
  const direct = await worker.fetch(new Request('http://localhost/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': c.ip }, body: '{}',
  }), env);
  assert.equal(direct.status, 429);
  assert.deepEqual(await direct.json(), { error: 'Too many requests, try again shortly.' });
  // other IPs are unaffected
  assert.equal((await client().call('POST', '/api/login', { phone: '9999999999', password: 'x' })).status, 401);
});

test('cron cleanup deletes expired sessions and old rate-limit rows, keeps current ones', async () => {
  const o = await newOwner();
  const token = o.c.cookie.replace('sid=', '');
  const pid = db.prepare('SELECT provider_id FROM sessions WHERE token = ?').get(token).provider_id;
  db.prepare("INSERT INTO sessions (token, provider_id, created_at) VALUES ('old-session', ?, datetime('now', '-31 days'))").run(pid);
  db.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES ('login:old', ?, 3), ('login:new', ?, 3)")
    .run(Date.now() - 2 * 86400000, Date.now());
  const waits = [];
  await worker.scheduled({ cron: '30 21 * * *', scheduledTime: Date.now() }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM sessions WHERE token = 'old-session'").get().c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions WHERE token = ?').get(token).c, 1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM rate_limits WHERE key = 'login:old'").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM rate_limits WHERE key = 'login:new'").get().c, 1);
});

test('passwords are stored as pbkdf2$<iterations>$<salt>$<hash>; login checks them', async () => {
  const o = await newOwner({ phone: '9800000077' });
  const hash = db.prepare('SELECT password_hash FROM providers WHERE phone = ?').get('9800000077').password_hash;
  assert.match(hash, /^pbkdf2\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  const c = client();
  assert.equal((await c.call('POST', '/api/login', { phone: '9800000077', password: 'wrong-password' })).status, 401);
  assert.equal((await c.call('POST', '/api/login', { phone: '9800000077', password: 'password1' })).status, 200);
  assert.equal((await c.call('GET', '/api/me')).json.slug, o.slug);
});

test('cookies: HttpOnly + SameSite=Lax; Secure except on http://localhost', async () => {
  const local = await client().call('POST', '/api/signup', { name: 'A', business: 'Cookie Salon', phone: '9800000088', password: 'password1' });
  const sc = local.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Lax/);
  assert.doesNotMatch(sc, /Secure/);
  const https = await worker.fetch(new Request('https://glowbook.example/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.8.8.8' },
    body: JSON.stringify({ phone: '9800000088', password: 'password1' }),
  }), env);
  assert.equal(https.status, 200);
  assert.match(https.headers.get('set-cookie'), /; Secure/);
});

test('security headers on API responses, errors, pages and redirects; pay page sends no referrer', async () => {
  const o = await newOwner();
  const check = (r, referrer = 'strict-origin-when-cross-origin') => {
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), referrer);
    assert.equal(r.headers.get('content-security-policy'), CSP);
  };
  check(await o.c.call('GET', '/api/me'));
  check(await pub('GET', '/api/nope'));
  const raw = (p) => fetch(baseUrl() + p, { redirect: 'manual' });
  const page = await raw(`/b/${o.slug}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /<script src="\/book\.js"><\/script>/);
  check(page);
  const pay = await raw('/p/12?t=abc');
  assert.equal(pay.status, 200);
  assert.match(await pay.text(), /<script src="\/pay\.js"><\/script>/);
  check(pay, 'no-referrer');
  const old = await raw('/dashboard.html');
  assert.equal(old.status, 301);
  assert.equal(new URL(old.headers.get('location'), baseUrl()).pathname, '/app/');
  check(old);
});

test('pages have no inline scripts, so script-src self is enough', async () => {
  const fs = await import('node:fs');
  for (const f of ['public/index.html', 'public/book.html', 'public/pay.html', 'public/app/index.html', 'public/app/offline.html']) {
    const html = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${f} has an inline <script>`);
    assert.doesNotMatch(html, /\son[a-z]+=/i, `${f} has an inline event handler`);
  }
  // public/_headers (for files served without the worker) must carry the same CSP
  const headers = fs.readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.ok(headers.includes(`Content-Security-Policy: ${CSP}`));
});

test('service worker precaches only URLs that answer 200 without a redirect (Workers assets drop .html)', async () => {
  const fs = await import('node:fs');
  const sw = fs.readFileSync(new URL('../public/app/sw.js', import.meta.url), 'utf8');
  const shell = [...sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(shell.includes('/app/offline'));
  for (const p of shell) {
    const r = await env.ASSETS.fetch(new Request('http://localhost' + p));
    assert.equal(r.status, 200, `${p} -> ${r.status} ${r.headers.get('location') || ''}`);
  }
});

test('unknown API route is a JSON 404; bad JSON is a 400', async () => {
  const r = await pub('GET', '/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: 'Not found.' });
  const bad = await fetch(baseUrl() + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.7.7.7' }, body: '{nope' });
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: 'Invalid JSON.' });
});
