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

## Rules
- **Only edit files you own** (table below). If you need a change in someone else's file, `db.js`, `server.js`, `lib/config.js`, `lib/time.js`, `lib/validate.js`, `lib/auth.js`, `lib/rateLimit.js` or `tests/helpers.js`, **stop and tell the lead** what and why.
- Follow `docs/API.md` exactly. If it's wrong or missing something, tell the lead. Don't invent shapes.
- **No new npm dependencies**, no paid services, no external accounts.
- Plain JS, no build step, no framework. CommonJS on the server; plain `<script>` in the browser.
- Render user text with `textContent` / the `h()` helper. **Never `innerHTML`** with data.
- Every owner query must filter by `provider_id`.
- Tests: add your own `tests/<area>.test.js` using `tests/helpers.js` (`newOwner()`, `client()`, `MON`, …). `npm test` must pass before you commit.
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
| Lead | `main` | `server.js`, `db.js`, `lib/config.js`, `lib/time.js`, `lib/validate.js`, `lib/auth.js`, `lib/rateLimit.js`, `routes/auth.js`, `tests/helpers.js`, `tests/core.test.js`, `docs/*`, `PLAN.md` |
| W1 Scheduling back-end | `feat/scheduling` | `lib/slots.js`, `lib/bookingView.js`, `routes/bookings.js`, `routes/blocks.js`, `routes/clients.js`, `tests/scheduling.test.js` |
| W2 Payments back-end | `feat/payments` | `lib/providers.js`, `routes/public.js`, `routes/services.js`, `routes/settings.js`, `routes/stats.js`, `tests/payments.test.js` |
| W3 Owner app (PWA) | `feat/owner-app` | `public/app/**` (new), `scripts/make-icons.js` |
| W4 Client page + demo tools | `feat/client-demo` | `public/book.html`, `public/index.html`, `public/common.js`, `public/style.css`, `scripts/seed-demo.js`, `scripts/reset-password.js`, `README.md`, `package.json` |

The old `public/dashboard.html` was removed after W3's app was merged; `/dashboard.html` now redirects to `/app/`.

## Handy facts
- Run: `npm start` (port 3000, `data.db`). Tests: `npm test` (in-memory DB per test file).
- IST dates: use `nowIST()` and `addDays()` from `lib/time.js`. Never `new Date()` local time for business dates.
- `node:sqlite` is synchronous. Doing the "check + insert" in one synchronous block prevents double booking; keep it that way.
- The "experimental SQLite" warning on start is expected (Node 22).
