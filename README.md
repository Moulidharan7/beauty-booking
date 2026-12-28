# Glowbook (working name)

Booking and UPI deposits for home-visit and bridal beauticians in Bangalore.

- **Owners** use an installable web app (`/app/`) to see today's bookings, add WhatsApp/phone bookings, block time, track clients and send WhatsApp reminders.
- **Clients** get a booking link (`/b/<slug>`). They pick a service and a free slot and, when needed, pay a deposit by UPI **straight to the owner's own UPI ID**. No payment gateway, no commission.
- Smart deposits: the owner chooses whether everyone, only new clients / past no-shows, or nobody pays a deposit.

Plain Node.js + Express + built-in SQLite (`node:sqlite`). No build step.
See `docs/PLAN-V1.md` for the full plan and `docs/API.md` for the API.

## Setup

Needs **Node.js 22.13 or newer**.

```bash
npm install
npm test        # runs the test suite (in-memory database)
npm start       # http://localhost:3000, data in data.db
```

The "SQLite is an experimental feature" warning on start is expected on Node 22.

## Demo

```bash
npm run demo
```

This rebuilds `demo.db` with sample data (dates relative to today) and starts the app on it.
Your real `data.db` is not touched.

- Owner app: http://localhost:3000/app/ (log in with **5550000000** / **demo1234**)
- Client booking page: http://localhost:3000/b/bridal-glow

`npm run seed` only rebuilds `demo.db`, without starting the server. Run it again any time to reset the demo.

## Demo on your phone via Cloudflare tunnel

Free, no account needed. Your laptop must stay on and online while you demo.

1. Install once: `brew install cloudflared`
2. In one terminal: `npm run demo`
3. In a second terminal: `cloudflared tunnel --url http://localhost:3000`
4. It prints a link like `https://<random-words>.trycloudflare.com`. Open it on your phone. Mobile data works too, not just Wi-Fi.

Things to know:
- **Only demo data** (`demo.db`) should ever go through the tunnel. Never run the tunnel against real client data.
- The link **changes every time** you restart `cloudflared`. Open the new one before each interview.
- An installed app is tied to its web address. During interviews, **install the app only on your own phone** (and reinstall when the link changes). Don't install it on an owner's phone until the pilot has a fixed address.

## Reset an owner's password

```bash
node scripts/reset-password.js <phone> [newPassword]
```

- Without `newPassword`, a random one is generated and printed.
- The owner is logged out on all devices.
- It uses `data.db` by default. For the demo database: `DEMO=1 DB_PATH=demo.db node scripts/reset-password.js 5550000000 demo1234`
