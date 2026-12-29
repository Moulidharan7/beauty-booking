# Team conventions

## Read first
1. `docs/PLAN-V1.md`: the full plan (product, flows, design). §3 flows, §3.9 screens, §8 build list.
2. `docs/API.md`: the API contract. Front-end and back-end must match it.
3. This file.

## Setup for a worker session
Use a **separate git worktree**, so you don't disturb other sessions. From the main repo folder:
```bash
cd /Users/mkand13/beauty-booking/beauty-booking
git fetch origin && git checkout main && git pull
git worktree add ../wt-<wp> -b <branch> origin/main   # e.g. ../wt-w1  feat/scheduling
cd ../wt-<wp> && npm install && npm test
```
- Git identity and the `origin` remote (`git@github-personal:Moulidharan7/beauty-booking.git`) are inherited from the main repo. **Do not** change git config.
- Do **not** run `git config --global`.
- Do **not** use `gh` or any GitHub API tool: the machine also has an office GitHub account.
- Wrangler needs Node ≥ 22.19 and the system Node is older. Before any `npm run dev` / `wrangler` command:
  `export PATH=~/Library/pnpm/nodejs/24.24.0/bin:$PATH`. Don't install Node, Homebrew, pnpm or Docker.
- Wrangler is logged in to the owner's Cloudflare account. Workers use it for **local commands only**
  (`wrangler dev`, `wrangler d1 ... --local`). Never `wrangler deploy`, `wrangler d1 create` or anything with `--remote`: the lead does those.

## Rules
- **Only edit files you own** (table below). If you need a change in someone else's file, in `src/`, `migrations/`,
  `wrangler.jsonc`, `lib/config.js`, `lib/time.js`, `lib/validate.js`, `lib/auth.js`, `lib/rateLimit.js`,
  `tests/helpers.js` or `tests/d1-shim.js`, **stop and tell the lead** what and why.
- Follow `docs/API.md` exactly. If it's wrong or missing something, tell the lead. Don't invent shapes.
- **No new npm dependencies**, no paid services, no external accounts.
- Plain JS, no framework, no build step of our own. **ES modules** (`import`/`export`, with `.js` in import paths)
  on the server; plain `<script src>` in the browser.
- Server code (`lib/`, `routes/`, `src/`) uses **web-standard APIs only** (`crypto.subtle`, `crypto.getRandomValues`,
  `TextEncoder`, `fetch` types, `Date`, `Intl`). No `Buffer`, `fs`, `process` or `node:*` imports: it must run in Workers
  without `nodejs_compat`. Scripts in `scripts/` and tests may use Node APIs.
- Render user text with `textContent` / the `h()` helper. **Never `innerHTML`** with data.
- **No inline scripts** in pages: no `<script>` without `src`, no `onclick=` attributes. The CSP (`script-src 'self'`) blocks them.
- Every owner query must filter by `provider_id`.
- Tests: add your own `tests/<area>.test.js` using `tests/helpers.js` (`newOwner()`, `client()`, `MON`, `db`, …). `npm test` must pass before you commit.
- Small, focused commits. The message says what and why. End every commit message with:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  ```
- Push your branch: `git push -u origin <branch>`. **Never push to `main`.** The lead reviews and merges.
- When done, report to the user (who relays it to the lead):
  - the branch and last commit hash
  - what you built
  - test results (pass counts)
  - **what is untested or a guess**
  - anything you needed from another work package

## File ownership
| Owner | Branch | Files |
|---|---|---|
| Lead | `main` | `src/*`, `wrangler.jsonc`, `migrations/*`, `lib/config.js`, `lib/time.js`, `lib/validate.js`, `lib/auth.js`, `lib/rateLimit.js`, `routes/auth.js`, `tests/helpers.js`, `tests/d1-shim.js`, `tests/core.test.js`, `tests/cloudflare.test.js`, `tests/scripts.test.js`, `public/_headers`, `docs/*`, `PLAN.md` |
| W1 Scheduling back-end | `feat/scheduling` | `lib/slots.js`, `lib/bookingView.js`, `routes/bookings.js`, `routes/blocks.js`, `routes/clients.js`, `tests/scheduling.test.js` |
| W2 Payments back-end | `feat/payments` | `lib/providers.js`, `routes/public.js`, `routes/services.js`, `routes/settings.js`, `routes/stats.js`, `tests/payments.test.js` |
| W3 Owner app (PWA) | `feat/owner-app` | `public/app/**` (new), `scripts/make-icons.js` |
| W4 Client page + demo tools | `feat/client-demo` | `public/book.html`, `public/book.js`, `public/index.html`, `public/common.js`, `public/style.css`, `scripts/seed-demo.js`, `scripts/reset-password.js`, `README.md`, `package.json` |
| W5 Pay page | `feat/pay-link` | `public/pay.html`, `public/pay.js`, `tests/paylink.test.js` |

The old `public/dashboard.html` was removed after W3's app was merged; `/dashboard.html` now redirects to `/app/`.
W8 (`feat/cloudflare`) ported everything from Express + `node:sqlite` to the Worker + D1; Express, `server.js` and `db.js` are gone.

## Handy facts
- Run locally: `npm run db:migrate:local` once, `npm run seed:local` for demo data, then `npm run dev`
  (`wrangler dev`, http://localhost:8787, local D1 in `.wrangler/`). Tests: `npm test` (the real Worker over
  `tests/d1-shim.js`, an in-memory `node:sqlite` per test file, behind a local HTTP server).
- IST dates: use `nowIST()` and `addDays()` from `lib/time.js`. Never `new Date()` local time for business dates.
- A route is `[method, '/api/path/:param', handler, { auth?: true, limit?: [bucket, max, windowMs] }]`, exported as
  the default array of a `routes/*.js` file. The handler gets `{ db, body, params, query, providerId, demo, secure, ip, req, env }`
  and returns a `Response` (use `json()` / `error()` from `src/http.js`).
- **D1 is async.** Every query is `await db.prepare(sql).bind(...).first() / .all() / .run()`. Between two awaits, other
  requests run. So a "check, then insert" over two awaits **can double-book**.
  - **Clash checks live inside the write:** `INSERT ... SELECT ... WHERE <noClash>` or `UPDATE ... WHERE ... AND <noClash>`,
    using `noClash()` from `lib/slots.js`, then look at `meta.changes` (0 = clash → 409). `writeUnlessClash()` adds the
    409 clash body. `findClash()` only *explains* a refused write; it is never the guard.
  - Several writes that must succeed together: `db.batch([...])` (one transaction). D1 has no `BEGIN`/`COMMIT`.
  - Tests can force the worst interleaving with `env.DB.pauseNext(/regex/)` (see `tests/cloudflare.test.js`).
- `bind()` rejects `undefined` (and objects). Coerce user input first: `toId()` from `lib/validate.js` for ids, `String()` / `?? null` otherwise.
- New results come back as `result.meta.changes` and `result.meta.last_row_id`; `first()` returns `null` when there's no row.
- Schema changes: add `migrations/000N_name.sql` (never edit an applied one) and tell the lead, who applies it to the deployed database.
- `src/worker.js` may only have `export default`: workerd treats any other named export as an entrypoint and refuses to start.
- Workers Static Assets serve `x.html` at `/x` and redirect `/x.html` there. Link to `/app/`, `/b/<slug>`, `/p/<id>`, never to `*.html`.
- Sessions expire after 30 days. Rate-limit counters live in the `rate_limits` table; a daily cron cleans both.
