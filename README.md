# Glowbook (working name)

Booking and UPI deposits for home-visit and bridal beauticians in Bangalore.

- **Owners** use an installable web app (`/app/`) to see today's bookings, add WhatsApp/phone bookings, block time, track clients and send WhatsApp reminders.
- **Clients** get a booking link (`/b/<slug>`). They pick a service and a free slot and, when needed, pay a deposit by UPI **straight to the owner's own UPI ID**. No payment gateway, no commission.
- Smart deposits: the owner chooses whether everyone, only new clients / past no-shows, or nobody pays a deposit.

Runs as **one Cloudflare Worker + a D1 database** (Cloudflare's SQLite), on the free plan. The files in `public/` are
served by Workers Static Assets. Plain JavaScript (ES modules), no framework, no build step (Wrangler bundles the Worker).
See `docs/PLAN-V1.md` for the full plan and `docs/API.md` for the API.

| Path | What it is |
|---|---|
| `src/worker.js` | Worker entry: routing, security headers, `/b/` + `/p/` pages, daily cron |
| `routes/*.js`, `lib/*.js` | API handlers and shared logic (web-standard APIs only, so they also run in Node tests) |
| `migrations/` | D1 schema (`0001_init.sql`). New changes go in a new numbered file |
| `public/` | Pages, owner app, `_headers` (security headers for static files) |
| `wrangler.jsonc` | Worker, assets, D1 binding, `DEMO` var, cron |
| `tests/` | `node:test` suite: the real Worker over a D1 shim (`tests/d1-shim.js`) on in-memory `node:sqlite` |

## Setup

- **Wrangler (dev, seed, deploy) needs Node.js 22.19 or newer.** The tests alone run on Node 22.13+.
  On the dev Mac, the system Node is older; use the Node 24 that's already installed:
  `export PATH=~/Library/pnpm/nodejs/24.24.0/bin:$PATH`
- No other tools needed: `wrangler` is a dev dependency.

```bash
npm install
npm test                 # test suite (in-memory database, no Cloudflare needed)
npm run db:migrate:local # create the local D1 database (.wrangler/state), once
npm run seed:local       # demo data (optional; see below)
npm run dev              # http://localhost:8787  (same as npm start)
```

The local database lives in `.wrangler/` (gitignored). Delete that folder to start from scratch.
The "SQLite is an experimental feature" warning during `npm test` is expected on Node 22.

## Demo data

```bash
npm run seed:local
```

Writes `seed-demo.sql` (gitignored) with one demo beautician and ~2 weeks of bookings relative to today (IST), then
applies it to the local database. **It deletes every row in every table first**, so run it again any time to reset
the demo. All demo phones are 555 numbers, which can never reach a real person; they're accepted because
`wrangler.jsonc` sets `DEMO=1`.

- Owner app: http://localhost:8787/app/ (log in with **5550000000** / **demo1234**)
- Client booking page: http://localhost:8787/b/bridal-glow

## Deploy to Cloudflare (lead)

Wrangler must be logged in to the Cloudflare account (`npx wrangler login`, already done on the dev Mac).

```bash
npx wrangler d1 create glowbook-demo     # once; copy the printed database_id into wrangler.jsonc (replaces REPLACE_ME)
npm run db:migrate:remote                # apply migrations/ to the deployed database
npm run seed:remote                      # optional: demo data. WIPES ALL ROWS on the deployed database
npm run deploy                           # wrangler deploy -> https://glowbook-demo.<your-subdomain>.workers.dev
```

- Run `npm run db:migrate:remote` again whenever a new file appears in `migrations/` (before deploying the code that needs it).
- The address stays the same between deploys, so an installed owner app keeps working.
- A daily cron (03:00 IST) deletes expired sessions and old rate-limit rows. Locally it never runs by itself:
  trigger it with `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=30+21+*+*+*"`.
- Free plan limits worth knowing: 100,000 Worker requests a day, about 10 ms CPU per request, and D1 limits of
  5 million rows read and 100,000 rows written a day. Static files don't count as Worker requests. Each
  rate-limited request (login, sign-up, booking, slot lookups, pay page) writes one rate-limit row.
- For a real pilot (not a demo): remove `"DEMO": "1"` from `wrangler.jsonc` so 555 numbers are refused again.

## Passwords

Passwords are hashed with PBKDF2-SHA256 (Web Crypto), stored as `pbkdf2$<iterations>$<saltHex>$<hashHex>`.
The iteration count is `PBKDF2_ITERATIONS` in `lib/config.js`: **100,000**, which is also the most Workers allow.

- Measured under `wrangler dev` on the dev Mac: hashing takes about **6.2 ms CPU** per login (20 logins, range 6.0–6.7 ms),
  and the whole login about 8 ms wall time including local database calls. The free plan allows about 10 ms CPU per request.
- Cloudflare's servers may be slower or faster than the Mac. After deploying, check the Worker's **CPU time** in the
  Cloudflare dashboard (Workers → glowbook-demo → Metrics). If logins get close to 10 ms or fail with error 1102,
  lower `PBKDF2_ITERATIONS` (e.g. to 60000) and deploy. Existing passwords keep working, because each hash stores its own count.

## Reset an owner's password

```bash
node scripts/reset-password.js <phone> [newPassword]            # local database
node scripts/reset-password.js <phone> [newPassword] --remote   # deployed database
```

- It writes `reset-password.sql` (gitignored) and prints the `npx wrangler d1 execute ...` command to apply it. Nothing changes until you run that command.
- Without `newPassword`, a random one is generated and printed.
- The owner is logged out on all devices.
