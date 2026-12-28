# API contract (V1 demo)

This is the **source of truth** between back-end (W1, W2) and front-end (W3, W4).
If you need to change a shape, ask the lead first. Don't change it silently.

## Conventions
- JSON in and out. Errors: `{ "error": "Human readable message" }` with status 400 / 401 / 404 / 409 / 429.
- Dates: `YYYY-MM-DD` (IST calendar date). Times: `HH:MM` 24h (`"16:00"`). Money: whole rupees (integer).
- Phones: 10-digit Indian mobile, normalised (`+91 98765 43210` → `9876543210`).
- Owner endpoints need the `sid` cookie (set by signup/login). Missing or invalid gives 401.
- Status values: `pending | confirmed | completed | cancelled | no_show`.
- Legend: ✅ exists in `main` · 🔧 to build (owner in brackets).

---

## Auth (lead) ✅
| Method & path | Body | Response |
|---|---|---|
| `POST /api/signup` | `{ name, business, phone, password (≥8), upi_id? }` | `{ ok: true }` + cookie. Seeds default working hours, the 5 default services, and `client_whatsapp = phone` |
| `POST /api/login` | `{ phone, password }` | `{ ok: true }` + cookie; 401 if wrong |
| `POST /api/logout` | none | `{ ok: true }` |
| `GET /api/me` | none | **Provider object** |

### Provider object
```json
{
  "name": "Priya", "business": "Priya Beauty", "slug": "priya-beauty", "phone": "9876543210",
  "upi_id": "priya@okhdfcbank",
  "slot_minutes": 30, "travel_buffer_minutes": 30, "home_visit": true,
  "hours": { "mon": { "open": "10:00", "close": "19:00" }, "sun": null, "...": "..." },
  "client_whatsapp": "9876543210",
  "deposit_rule": "new_and_noshow"
}
```
`deposit_percent` is still in the response today. 🔧 W2 removes it.

## Settings (W2)
`PUT /api/settings` 🔧. Body:
```json
{ "business": "...", "upi_id": "", "slot_minutes": 30, "travel_buffer_minutes": 30, "home_visit": true,
  "hours": { "mon": {"open":"10:00","close":"19:00"}, "sun": null },
  "client_whatsapp": "9876543210", "deposit_rule": "all | new_and_noshow | none" }
```
→ Provider object.

Validation:
- `slot_minutes` ∈ {15, 30, 60}
- buffer 0–180
- valid hours
- `deposit_rule` ∈ the 3 values
- `client_whatsapp` a valid phone or `""`
- valid UPI or `""`

`deposit_percent` is no longer accepted or needed. **Deposits are only collected when `upi_id` is set.**

## Services (W2)
| Method & path | Body | Response |
|---|---|---|
| `GET /api/services` ✅ | none | `[{ id, name, price, duration_minutes, deposit }]` |
| `POST /api/services` 🔧 | `{ name, price, duration_minutes, deposit }` | `{ id }` |
| `PUT /api/services/:id` 🔧 | same as POST | `{ ok: true }` |
| `DELETE /api/services/:id` ✅ | none | `{ ok: true }` (soft delete) |

Rules:
- `deposit` is an integer, 0 ≤ deposit ≤ price. 0 means no deposit.
- Defaults on signup:

| Service | Price | Duration | Deposit |
|---|---|---|---|
| Eyebrow threading | ₹50 | 15 min | 0 |
| Waxing (full arms) | ₹300 | 30 min | 0 |
| Facial | ₹800 | 60 min | 0 |
| Party makeup | ₹3000 | 90 min | ₹1000 |
| Bridal makeup | ₹15000 | 480 min | ₹5000 |

## Booking object (owner view)
Returned by every owner booking endpoint. Built by `lib/bookingView.js`.
```json
{
  "id": 12, "service_id": 3, "service_name": "Facial", "price": 800,
  "date": "2027-01-04", "start": "11:00", "end": "12:00", "start_min": 660, "end_min": 720,
  "customer_name": "Anita", "customer_phone": "9000000001", "address": "HSR", "notes": "",
  "status": "pending", "source": "link",
  "deposit_amount": 1000, "deposit_paid": false,
  "payment_claimed": true, "payment_claimed_at": "2027-01-01 10:00:00", "payment_ref": "4821",
  "paid_in_full": false,
  "balance": 800,
  "hold_expired": false,
  "needs_update": false,
  "created_at": "2027-01-01 09:55:00"
}
```
- `source`: `link` (client booked) or `owner` (added by hand).
- `balance` = `paid_in_full ? 0 : price − (deposit_paid ? deposit_amount : 0)`.
- `hold_expired`: all of these are true:
  - pending
  - deposit > 0
  - not paid
  - not claimed
  - older than 60 min

  The slot is released, but the booking is still shown.
- `needs_update`: the date is before today and the status is still `pending` or `confirmed`.

## Bookings (W1)
| Method & path | Body / query | Response |
|---|---|---|
| `GET /api/bookings` ✅🔧 | `?from&to` optional | `[Booking]` sorted by date, start. **No params (🔧 W1):** today..today+14 **plus** past `pending`/`confirmed` from the last 60 days. **With from/to:** exactly that range |
| `POST /api/bookings` 🔧 | `{ service_id, date, time, name, phone, address?, notes?, deposit_paid?: bool, force?: bool }` | `Booking` (status `confirmed`, source `owner`, deposit_amount = service.deposit). 409 on clash (below) |
| `PATCH /api/bookings/:id` ✅🔧 | `{ status?, deposit_paid?, paid_in_full?, force?: bool }` | `{ ok: true }`. 409 on clash |

Rules:
- **Owner add** ignores working hours and lead time, and allows past dates (to record walk-ins). It still checks clashes with other blocking bookings and blocks, including the travel buffer when `home_visit`.
- **PATCH:**
  - `deposit_paid: true` on a `pending` booking (and no `status` sent) makes it `confirmed`. 🔧 If that booking's slot now overlaps another blocking booking or block, return **409 + clash** unless `force: true`.
  - "Done & paid" = `{ status: "completed", paid_in_full: true }`.
- **Clash 409 body:**
  ```json
  { "error": "Clashes with Waxing 3:30 PM–4:00 PM (incl. 30 min travel)", "clash": { "type": "booking", "id": 7, "date": "2027-01-04", "start": "15:30", "end": "16:00", "label": "Waxing – Rekha" } }
  ```
  `type` is `booking` or `block`. For a block, `label` is its reason (or "Blocked").

## Blocks (W1) 🔧
| Method & path | Body / query | Response |
|---|---|---|
| `GET /api/blocks` | `?from&to` (default today..today+365) | `[{ id, date, start, end, start_min, end_min, all_day, reason }]` |
| `POST /api/blocks` | `{ date, end_date?, start?, end?, reason? }` | `{ ids: [..], clashes: [Booking] }` |
| `DELETE /api/blocks/:id` | none | `{ ok: true }` |

Rules:
- No `start`/`end` means a whole day (0–1440).
- `end_date` makes one row per day, at most 31 days.
- Existing bookings inside the block are **not** cancelled. They're returned in `clashes` so the UI can warn.
- Blocks make public slots unavailable and count as clashes for owner add.

## Clients (W1)
| Method & path | Response |
|---|---|
| `GET /api/clients` ✅ | `[{ phone, name, visits, no_shows, last_visit, spent }]` (excludes cancelled) |
| `GET /api/clients/:phone` 🔧 | `{ phone, name, visits, no_shows, spent, bookings: [Booking] }` (newest first); 404 if none |

## Stats (W2)
`GET /api/stats`:
```json
{ "today": 2, "upcoming": 9, "month_earned": 12400, "month_no_shows": 2, "deposits_kept": 1000, "awaiting_confirmation": 1 }
```
- 🔧 `month_earned` = money collected this month. For each non-cancelled booking dated this month:
  - `paid_in_full` → price
  - else if `deposit_paid` → deposit_amount
- 🔧 `awaiting_confirmation` = bookings with `payment_claimed` and not `deposit_paid`, status pending.

## Public: client booking page (W2; slots logic W1)
| Method & path | Body / query | Response |
|---|---|---|
| `GET /api/public/:slug` ✅🔧 | none | `{ name, business, slug, upi_id, slot_minutes, travel_buffer_minutes, home_visit, hours, deposit_rule, client_whatsapp, services: [{id,name,price,duration_minutes,deposit}], today, max_date }`. **Never** `phone` |
| `GET /api/public/:slug/slots` ✅ | `?service&date` | `{ slots: ["10:00", ...] }` (🔧 W1: respects blocks) |
| `POST /api/public/:slug/book` ✅🔧 | `{ service_id, date, time, name, phone, address?, notes? }` | `{ id, token, deposit_amount, upi_id, upi_link, hold_minutes, client_whatsapp }`. 409 if slot taken |
| `POST /api/public/bookings/:id/paid` 🔧 | `{ token, ref? }` | `{ ok: true }`. 404 if id/token don't match. Idempotent |

Rules:
- **🔧 W2 deposit:**
  - `deposit_amount` = `service.deposit` when `upi_id` is set **and** the rule applies:
    - `all`: always
    - `none`: never
    - `new_and_noshow`: unless this phone has ≥1 `completed` booking **and** 0 `no_show` with this owner
  - Never reveal the client's history in the response. Only the amount.
- `token`: random secret (≥16 bytes hex), stored in `bookings.client_token`. Only returned here.
- `ref`: optional, exactly 4 digits, stored in `payment_ref`.
- Claiming sets `payment_claimed_at`, and the hold then stops expiring (`lib/slots.js` BLOCKING).
- `upi_link` format: `upi://pay?pa=<upi>&pn=<business>&am=<amount>&cu=INR&tn=Booking%20%23<id>`, or `null` when no deposit.
