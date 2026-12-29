// scripts/seed-demo.js and scripts/reset-password.js produce SQL for `wrangler d1 execute`. Owner: lead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db, env, worker } from './helpers.js';

const ROOT = new URL('..', import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glowbook-'));
const run = (script, args, envVars) => execFileSync(process.execPath, [script, ...args], { cwd: ROOT, env: { ...process.env, ...envVars } }).toString();
const demoEnv = { ...env, DEMO: '1' };
const login = (phone, password) => worker.fetch(new Request('http://localhost/api/login', {
  method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.6.6.6' }, body: JSON.stringify({ phone, password }),
}), demoEnv);

test('seed: SQL applies cleanly, twice (it clears first), and the demo login works', async () => {
  const file = path.join(tmp, 'seed.sql');
  run('scripts/seed-demo.js', [], { SEED_OUT: file });
  const sql = fs.readFileSync(file, 'utf8');
  db.exec("INSERT INTO rate_limits (key, window_start, count) VALUES ('x', 1, 1)");
  db.exec(sql);
  db.exec(sql);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM providers').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM rate_limits').get().c, 0);
  const n = db.prepare('SELECT COUNT(*) c FROM bookings').get().c;
  assert.ok(n >= 20, `${n} bookings`);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM bookings WHERE client_token NOT GLOB '[0-9a-f]*' OR length(client_token) != 32").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM bookings WHERE customer_phone NOT LIKE '555%'").get().c, 0);
  assert.match(db.prepare('SELECT password_hash h FROM providers').get().h, /^pbkdf2\$/);

  const r = await login('5550000000', 'demo1234');
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const page = await worker.fetch(new Request('http://localhost/api/public/bridal-glow'), demoEnv);
  assert.equal((await page.json()).business, 'Bridal Glow');
  const list = await worker.fetch(new Request('http://localhost/api/bookings', { headers: { cookie } }), demoEnv);
  assert.ok((await list.json()).length > 0);
});

test('reset-password: SQL sets the new password and logs the owner out everywhere', async () => {
  const file = path.join(tmp, 'reset.sql');
  const out = run('scripts/reset-password.js', ['5550000000', 'newpass99', '--remote'], { RESET_OUT: file });
  assert.match(out, /npx wrangler d1 execute glowbook-demo --remote --file=/);
  assert.match(run('scripts/reset-password.js', ['5550000000'], { RESET_OUT: file }), /--local[\s\S]*New password: [a-z2-9]{10}/);
  run('scripts/reset-password.js', ['5550000000', 'newpass99'], { RESET_OUT: file });
  assert.ok(db.prepare('SELECT COUNT(*) c FROM sessions').get().c > 0); // from the seed test's login
  db.exec(fs.readFileSync(file, 'utf8'));
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions').get().c, 0);
  assert.equal((await login('5550000000', 'demo1234')).status, 401);
  assert.equal((await login('5550000000', 'newpass99')).status, 200);
});
