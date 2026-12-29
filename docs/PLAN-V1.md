# Complete Plan: booking & deposits tool for home-visit and bridal beauticians in Bangalore

Working name: **beauty-booking** (rename later).
Status: product name **Glowbook**. Demo deployed. Interviews not done yet.
Hosting: **₹0.** **[decided 29 Dec 2026, replaces the tunnel/Oracle plan in §5]** One Cloudflare Worker + D1 database on the free plan (no card). Demo: https://glowbook-demo.kc-api.workers.dev (fake data, DEMO=1). A separate production Worker + D1 comes before the pilot, with backups and a privacy note. Sections §5.1–§5.6 below still describe the old Express/tunnel/Oracle setup; see README for the current one.
App form: **[decided]**
- **Owner:** an **installable mobile app (PWA)**. She taps "Install app" from a link and gets a home-screen icon and a full-screen app. No Play Store, no website feel.
- **Clients:** book through a **link** (no install), opened from Instagram or WhatsApp.
Labels: **[fact]** checked in a source; **[guess]** my judgment or not verified; **[decided]** agreed in our chat.

---

## 1. The idea

### 1.1 Problem
Solo beauticians who travel to clients' homes run the business from WhatsApp chats, phone calls and a paper or phone diary. **[guess, to confirm in interviews]** These things probably go wrong every week:
- **Double bookings and clashes.** Two clients get promised overlapping times, or travel across Bangalore traffic isn't allowed for.
- **No-shows and late cancellations.** A wasted trip plus a lost slot. For bridal, a cancelled wedding date can cost ₹10k–50k of income that can't be rebooked.
- **Deposits are chased by hand.** "Please send ₹2,000 advance on GPay" gets typed again and again, and it's easy to lose track of who paid.
- **No client memory.** Who comes regularly, who skipped twice, who hasn't booked in 3 months.

### 1.2 What we are, and what we are not
- **We are:** software the beautician pays a flat monthly fee for, used with **her own existing clients**. **[decided]**
- **We are not:**
  - a marketplace: we don't find her customers or take commission
  - a delivery or logistics app
  - an app clients must install
- **Urban Company** sells new customers and takes a commission. We help her keep and manage the customers she already has. **[decided]** A beautician can use both.

### 1.3 Target customer **[decided]**
**Primary:** solo beautician (usually 1 person, sometimes with 1 helper) in Bangalore who:
- does **home visits** (threading, waxing, facials, cleanups, pedicures), and
- also takes **party and bridal makeup** (₹3k–50k, booked weeks or months ahead).

**Not targeted now:**
- salons with a front desk and staff (SalonBoost's market)
- pure walk-in parlours
- other professions (PG, clinics, tutors, turfs)

**First area:** one neighbourhood cluster, for example HSR / Koramangala / BTM. **[guess]** Pick the one where you can visit 10 owners easily.

### 1.4 The client's client (the end customer)
- Women in Bangalore who already know this beautician, through a referral, Instagram or a past visit.
- They don't install anything. They open a link, pick a slot and pay the deposit by UPI.

### 1.5 Competition (honest)
| Who | Price | What they do | Why a home-visit or bridal beautician might not use it |
|---|---|---|---|
| WhatsApp + diary/Excel | Free | Everything, manually | **The real competitor.** Habit, zero cost |
| EasyWeek, Cal ID, Setmore | Free for 1 person **[fact]** | Booking link, calendar; Cal ID takes deposits via Razorpay | Generic and Western-salon oriented; set up by yourself; no home-visit travel buffer; deposits go through a payment gateway **[guess]** |
| SalonBoost | ₹799–1,499/mo **[fact]** | Billing, POS, staff, WhatsApp automation | Built for salons with a front desk and staff **[fact, vendor's own words]** |
| MioSalon, Zylu, Salonist | ₹2,500–4,200/mo **[fact via SalonBoost's comparison; treat with caution]** | Full salon management | Too heavy and expensive for 1 person |
| Urban Company, Yes Madam, BookMyBeautician | Commission (7–30%) **[fact, vendor blogs]** | Find new customers | Different job; takes a cut of every booking |

Sources: [SalonBoost compare](https://salonboost.online/compare-salon-softwares), [Capterra India – SalonBoost](https://www.capterra.in/software/1074125/SalonBoost), [EasyWeek](https://easyweek.co.in/business/solutions/makeup), [Cal ID](https://cal.id/blog/best-makeup-artist-booking-software), [BookMyBeautician](https://www.bookmybeautician.com/blog/best-platforms-for-makeup-artists-to-get-bookings). Only two web searches were done, so this is **not** a full market scan.

### 1.6 Our angle (why someone would pay ₹499 when free tools exist)
English only, **[decided]** no Kannada. Without a language advantage, we have to win on **fit and service**:
1. **WhatsApp-first diary.** Most bookings will still come in on WhatsApp, and the owner adds them in a few taps. The public link is a bonus, not the core.
2. **UPI deposit straight to her own UPI ID.** No gateway, no fee, money arrives instantly.
3. **Built for home visits.** Travel buffer between jobs and the client's address on every booking.
4. **Built for bridal.** Fixed deposits on high-ticket services, booking up to a year ahead, all-day bookings.
5. **Set up in person.** You sit with her for 20 minutes, add her services, and import her regular clients. Free tools don't do this.
6. **The pitch:** "One saved no-show or one protected bridal date pays for the whole month."

**Biggest risk:** these may not be enough to beat "free + habit". The interviews in §2.4 exist to find out.

---

## 2. Business plan

### 2.1 Pricing **[guess; validate in interviews]**
| Plan | Price | Who |
|---|---|---|
| Pilot | Free for the first month (first 10 owners) | Early adopters |
| Solo | ₹499/month | Home-visit beautician |
| Solo + Bridal | ₹799/month | Takes bridal / high-ticket bookings |

- Starting with a single price, ₹499, is fine. Only split if interviews show bridal artists will pay more.
- Test ₹299 as well: for a ₹50–800 per-visit beautician, ₹499 is a real cost.
- **Billing owners in V1:** manual. She pays you by UPI each month, and you note `paid_until` in an admin table or spreadsheet. No subscription gateway until there are more than about 30 paying owners.

### 2.2 Revenue goal and costs
- **Goal (from PLAN.md):** 30–50 paying businesses, ₹15k–50k per month.

| Monthly cost **[guess, approximate; verify before buying]** | V1 | Later |
|---|---|---|
| Server | ₹0: laptop + Cloudflare tunnel (demo), then Oracle Always Free (pilot) | ₹400–2,500 if Oracle fails or you outgrow it |
| Domain | ₹0 (DuckDNS subdomain) | ~₹70/mo (₹800/yr) real domain before charging owners |
| Backups (object storage) | ~₹0–100 | ~₹200 |
| WhatsApp Business API (automated reminders) | ₹0 (manual wa.me links) | roughly ₹0.1–0.8 per message, depending on message category; check Meta's current India rates |
| Razorpay | ₹0 (not used) | per-transaction fee; check current rates |
| SMS / OTP (needs DLT registration in India) | ₹0 (not used) | small per-SMS cost |

**Break-even:** about 2 paying owners cover hosting. The rest is your time.

### 2.3 Go-to-market
1. **Area-first.** Cover one neighbourhood cluster properly. Ask each owner for 2 friends; beauticians know each other.
2. **In-person onboarding** (about 20 minutes):
   - create the account
   - add services and prices
   - put the booking link in her Instagram bio and WhatsApp Business profile
   - add her next 5 bookings by hand together
3. **Instagram:** short reels showing "client books + pays deposit in 30 seconds".
4. **Referral:** 1 free month for each owner she refers who pays. **[guess]**
5. **Support:** your own WhatsApp number, with a reply the same day.

### 2.4 Validation (before building V1 beyond the demo) **[decided: demo first, then interview]**
- **Who:** 8–10 owners in one area.
- **Show:** the demo on your phone.
- **Ask:**
  1. How do you take bookings today? Walk me through last week.
  2. What went wrong last month: clashes, no-shows, unpaid advances? What did it cost you?
  3. Do you take an advance? How much, and for which services?
  4. Have you tried any app (EasyWeek, SalonBoost, Urban Company's tools…)? Why did you stop?
  5. Of what I showed you, what would you use every day? What is useless?
  6. Would you pay ₹499 a month? ₹299? Would you pay **today** for the first month after the free one?
- **Go:** at least 3 of 10 say yes to paying, **and** at least 5 say they'd add WhatsApp bookings into it.
- **No-go:** reconsider the segment (pure bridal artists?) or the profession (PG owners was the other option in PLAN.md).

### 2.5 Success metrics
| Stage | Metric | Target **[guess]** |
|---|---|---|
| Validation | Owners who say they'd pay | ≥3/10 |
| Pilot | Owners using it in week 4 (≥3 bookings added/week) | ≥3 of 5 |
| Pilot | Share of bookings entered by owner vs via link | Track it, don't target it; tells us what matters |
| Paid | Month-2 conversion (free → paid) | ≥50% of active pilots |
| Paid | Monthly churn | <10% |
| Value | No-shows per owner per month, before vs after | Going down |

---

## 3. Product: end-to-end flows

### 3.1 Actors
- **Owner:** the beautician. Logs in, manages the diary.
- **Client:** books through the link. No account.
- **Admin:** you. Reset passwords, track who has paid, support.

### 3.2 Flow A: owner onboarding (installing the app)
1. During your visit she scans your QR code, or opens your link, on her phone.
2. **Android:** Chrome shows **"Install app"**, and the app's own Install button triggers it too. **iPhone:** the app shows "Tap Share, then Add to Home Screen".
3. The app icon appears on her home screen. From then on she opens it like any app: full-screen, no browser bar.
4. In the app she taps **Create account**: name, business name, mobile, password, UPI ID (optional).
2. The app creates her booking link `/b/<business-slug>`, default working hours (Mon–Sat 10–7), and default services:
   - threading, waxing, facial: no deposit
   - party makeup: ₹1,000 deposit
   - bridal makeup: ₹5,000 deposit
3. She edits services, prices, deposits, working hours, home-visit on/off and travel buffer.
4. She copies the link into her Instagram bio and WhatsApp Business profile.

### 3.3 Flow B: client books through the link (with deposit)
1. Client opens `/b/<slug>`. She sees the services with price and duration, and the deposit if there is one.
2. She picks a service, then a date (up to 365 days ahead), then a free time slot.
   - Slots respect working hours, existing bookings, blocked time, the travel buffer, and a 1-hour lead time.
3. She enters name, mobile, home address (for home visits) and notes, then taps **Book & pay ₹X deposit**.
4. **Smart deposit rule** decides whether a deposit is needed. The owner's setting is one of:
   - **Everyone**
   - **Only new clients and clients with a past no-show** (default)
   - **Nobody**

   Regulars are recognised by phone number: at least 1 completed visit and 0 no-shows. Nothing about their history is shown to the person booking.
5. A booking is created as **pending**, and the slot is **held for 60 minutes**.
6. She taps **Pay with UPI app**. Her UPI app opens with the payee, amount and note "Booking #123" already filled in.
   - Fallback: copy the UPI ID and pay manually.
7. Back on the page she taps **I've paid**, optionally adding the last 4 digits of the UPI reference.
   - The booking becomes **"Client says paid ₹1,000"** and **the hold stops expiring**.
   - Next she sees **Send payment screenshot on WhatsApp**, which opens WhatsApp to the owner's client-facing number with "I've paid ₹1,000 for Booking #123".
8. The owner sees the money in her UPI app, or the screenshot. The booking is at the top of Today as "Client says paid ₹1,000 – Anita – ref …4821". She taps **Mark deposit received**, and the booking becomes **confirmed**.
9. If the client neither pays nor taps "I've paid" within 60 minutes, the slot is freed. The booking stays as "Hold expired" so the owner can still confirm it if money arrives late. If the slot was taken meanwhile, she gets a clash warning.

If no deposit is needed (regulars, or ₹0-deposit services), steps 6–9 are skipped and the booking waits for the owner to confirm.

### 3.3b Flow B2: collecting the balance on the visit day
1. Each booking shows **Balance to collect**: price minus deposit received, e.g. "Balance ₹10,000" on a ₹15,000 bridal job.
2. **Send balance link** opens WhatsApp with a UPI link for the balance amount. She can also collect cash or her own QR at the door.
3. She taps **Paid in full**. Combined with **Completed**, it's one tap: "Done & paid".
4. **Earned this month** counts money actually collected: full price for bookings paid in full, otherwise any deposit received.

### 3.4 Flow C: owner adds a WhatsApp or phone booking (most common) **[guess: will be most common]**
1. A client messages on WhatsApp: "Can you come Saturday 4pm for a facial?"
2. Owner opens the dashboard and taps **+ Add booking**: service, date, time, client (search existing clients by name or phone, or type a new one), address, deposit already received yes/no.
3. The app checks for clashes, including the travel buffer and blocked time.
   - If it clashes, it shows which booking it clashes with.
   - The owner is allowed outside working hours, for example a 5am bridal start.
4. The booking is saved as **confirmed**. She can tap **Send confirmation on WhatsApp**, which opens WhatsApp with a ready-made message to the client.

### 3.5 Flow D: the day before and the day of
1. The dashboard's **Today / Tomorrow** list shows each booking with address, phone and deposit status.
2. **WhatsApp reminder** button: opens WhatsApp with the reminder text already filled in. Manual: the owner taps Send. **[decided: no automation in V1]**
3. After the visit she taps **Completed** or **No-show**. **Cancel** is available any time.
4. Anything not closed stays in **Needs update** at the top until she marks it.

### 3.6 Flow E: bridal booking
1. A bride books the "Bridal makeup" service (e.g. 480 minutes, ₹15,000, ₹5,000 deposit) months ahead, through the link or entered by the owner.
2. The deposit is collected the same way as Flow B.
3. The owner can **block** a whole day, or a range of days, for a wedding booked elsewhere, for personal leave, or for festival rush.
4. **Later (V2, if asked for):** a balance-due reminder, a trial session linked to the main booking, and multiple people (bride plus family) in one booking.

### 3.7 Flow F: client history and rebooking
1. The **Clients** tab lists each client with:
   - number of visits
   - last visit
   - total spent
   - number of no-shows (warning flag)
2. Tapping a client shows past bookings. **(V1 pilot)**
3. **Send rebooking message** opens WhatsApp with "It's been a while… book here: <link>".
4. **Later:** the owner adds private notes per client (skin type, allergies, preferred products).

### 3.8 Flow G: admin (you)
- **Reset password:** `node scripts/reset-password.js <phone>`, used when an owner forgets it. They message you on WhatsApp.
- **Subscriptions:** mark an owner `paid_until`; owners past their date see a gentle "renew" banner. Never block the client booking page.
- **Backups:** copy the database daily (see §5.6).

### 3.9 App design (screens)

**Owner app (PWA, installed)**
- Lives at `/app/`, full-screen.
- **Bottom tab bar:** Today · Calendar · Clients · More.
- **Floating "+" button:** add a booking or block time.
- Big tap targets, one column, works on a 5-inch Android phone.

```
┌──────────────────────────┐  ┌──────────────────────────┐  ┌──────────────────────────┐
│ Priya Beauty        ⋮    │  │ ← Add booking            │  │ ← Anita R.   📞  💬      │
│ ₹12,400 this month       │  │ Service  [Facial ▾]      │  │ 6 visits · ₹4,800 spent  │
│ 2 no-shows · ₹1,000 kept │  │ Date     [Sat 4 Jan ▾]   │  │ ⚠ 1 no-show              │
│──────────────────────────│  │ Time     [4:00 PM ▾]     │  │──────────────────────────│
│ ⚠ NEEDS UPDATE (1)       │  │ Client   [Anita… 🔍]     │  │ 12 Dec Facial  completed │
│ Fri 11am Facial · Rekha  │  │ Phone    [98xxxxxx01]    │  │ 20 Nov Waxing  no-show   │
│ [Completed] [No-show]    │  │ Address  [HSR Sector 2]  │  │ 02 Nov Facial  completed │
│──────────────────────────│  │ Deposit  ( ) received    │  │                          │
│ TODAY · Sat 28 Dec       │  │                          │  │ [Send rebooking msg 💬]  │
│ 11:00 Facial  CONFIRMED  │  │ ⚠ Clashes with 3:30 Wax  │  │                          │
│ Anita · HSR Sector 2  📍 │  │   (incl. 30 min travel)  │  │                          │
│ ₹800 · deposit ✓         │  │                          │  │                          │
│ [💬 Remind] [✓ Done] [⋯] │  │ [ Save booking ]         │  │                          │
│ 15:00 Party makeup PEND. │  │ [💬 Send confirmation]   │  │                          │
│ Hold expired · ₹1,000 ✗  │  │                          │  │                          │
│ [Mark deposit received]  │  │                          │  │                          │
│                    (＋)  │  │                          │  │                          │
│ Today Calendar Clients ⋯ │  │                          │  │                          │
└──────────────────────────┘  └──────────────────────────┘  └──────────────────────────┘
   Today (home)                  Add booking (from ＋)          Client detail
```

| Screen | What's on it |
|---|---|
| **Install / welcome** (`/app/` before login) | "Install app" button (Android) or Share → Add to Home Screen steps (iPhone), then Log in / Create account |
| **Today** (home tab) | Month summary (earned, no-shows, deposits kept); **Needs update** (past open bookings); today's and tomorrow's bookings with Remind / Done / No-show / Cancel / Mark deposit |
| **Calendar** | Day-by-day list for the next 14+ days, date picker to jump ahead (bridal months out), blocked time shown in grey |
| **Clients** | Search by name or phone; list with visits, spend, no-shows; tap for history and rebooking message |
| **More** | Services (price, duration, **deposit**), Working hours, Home visits + travel buffer, UPI ID, **My booking link** (copy, share on WhatsApp, QR later), Log out |
| **＋ sheet** | Add booking · Block time |
| **Offline screen** | "No internet. Your bookings will load when you're back online." (screens are cached; data isn't) |

**Client booking page (link, no install)**
- Lives at `/b/<slug>`, a single scrolling page.

```
┌──────────────────────────┐   ┌──────────────────────────┐
│ Priya Beauty             │   │ You're almost booked ✓   │
│ Home visits & bridal     │   │ Bridal makeup            │
│ 1. Choose a service      │   │ Sat 15 Feb · 6:00 AM     │
│  Threading  15m     ₹50  │   │ Booking #123             │
│  Facial     60m    ₹800  │   │──────────────────────────│
│ ▶Bridal    8h   ₹15,000  │   │ Pay ₹5,000 to confirm    │
│   ₹5,000 deposit         │   │ Slot held for 60 min     │
│ 2. Date & time           │   │ [ Pay with UPI app ]     │
│  [15 Feb ▾]  6:00 6:30.. │   │ UPI ID: priya@okhdfc 📋  │
│ 3. Your details          │   │ Note: "Booking #123"     │
│  Name / Mobile / Address │   │                          │
│ [Book & pay ₹5,000]      │   │                          │
└──────────────────────────┘   └──────────────────────────┘
```

**Look and feel:**
- One brand colour, white cards, system font (fast, no downloads).
- ₹ amounts in Indian format (₹12,400).
- Times as 4:00 PM.
- English only **[decided]**.

### 3.10 Booking status lifecycle
```
             owner marks deposit / owner confirms
 [pending] ─────────────────────────────────────▶ [confirmed]
    │  │                                             │   │   │
    │  └─ hold expires (slot freed; still visible) ──┘   │   │
    │                                                    │   │
    └────────────── cancel ─────────▶ [cancelled] ◀──────┘   │
                                                             │
           after appointment: [completed]  or  [no_show] ◀───┘
```
- **Owner-added bookings** start at `confirmed`.
- **Slot-blocking statuses:** `pending` (until the hold expires, if a deposit is unpaid), `confirmed`, `completed`.

---

## 4. Business features (feature list)

| # | Module | Feature | Demo (now) | V1 pilot | Later |
|---|---|---|---|---|---|
| 1 | Account | Sign-up / login with mobile + password | ✅ exists | ✅ | OTP login |
| 2 | Account | Password reset | ✅ admin script | ✅ | Self-service via OTP |
| 3 | Profile | Business name, UPI ID, booking link, share on WhatsApp | ✅ exists | ✅ | Profile photo, Instagram link, service-area pincodes |
| 4 | Services | Name, price, duration | ✅ exists | ✅ | Categories, add-ons |
| 5 | Services | **Deposit per service (fixed ₹)** | 🔧 build | ✅ | % deposits, balance-due tracking |
| 6 | Availability | Weekly working hours, slot size | ✅ exists | ✅ | Different hours per date |
| 7 | Availability | Travel buffer for home visits | ✅ exists | ✅ | Buffer by area or distance |
| 8 | Availability | **Block time / days off** | 🔧 build | ✅ | Recurring blocks |
| 9 | Availability | **Book up to 365 days ahead** | 🔧 build | ✅ | |
| 10 | Bookings | Client self-booking via link, no double booking | ✅ exists | ✅ | Client cancel/reschedule link |
| 11 | Bookings | **Owner adds a booking by hand** | 🔧 build | ✅ | Recurring bookings |
| 12 | Bookings | Status: confirm / complete / no-show / cancel | ✅ exists | ✅ | |
| 13 | Bookings | **Past open bookings stay until closed** | 🔧 build | ✅ | |
| 14 | Bookings | **Clash warning on late deposit** | 🔧 build | ✅ | |
| 15 | Payments | UPI payment link with amount + booking note | ✅ exists | ✅ | UPI QR code, Razorpay auto-confirm |
| 16 | Payments | Owner marks deposit received | ✅ exists | ✅ | Automatic via Razorpay webhook |
| 16a | Payments | **"I've paid" from the client** (+ optional last-4 reference); hold stops expiring; owner sees "Client says paid" | 🔧 build | ✅ | |
| 16b | Payments | **WhatsApp payment screenshot** to the owner's client-facing number (new setting) | 🔧 build | ✅ | |
| 16c | Payments | **Smart deposit rule:** everyone / new + past no-shows only / nobody | 🔧 build | ✅ | Per-service override |
| 16d | Payments | **Balance due**, balance UPI link via WhatsApp, **Paid in full**; earnings = money collected | 🔧 build | ✅ | Partial payments, cash vs UPI split |
| 17 | Reminders | One-tap WhatsApp reminder / confirmation / rebook messages (wa.me) | ✅ exists (partly) | ✅ | Automatic via WhatsApp Business API |
| 18 | Clients | List with visits, spend, no-shows | ✅ exists | ✅ + per-client history | Private notes, tags |
| 19 | Dashboard | Today, upcoming, earned this month, no-shows, deposits kept | ✅ exists | ✅ | Monthly report on WhatsApp |
| 20 | Admin | Demo data seed | 🔧 build | ✅ | |
| 21 | Admin | Subscription `paid_until` + renew banner | — | ✅ | Razorpay subscriptions |
| 22 | Ops | Hosting, HTTPS, daily backups | — (local only) **[decided]** | ✅ | Monitoring, alerts |
| 23 | Legal | Privacy note and terms page | — | ✅ | |
| 24 | App | **Installable owner app (PWA):** icon, full-screen, splash, install button / iPhone instructions | 🔧 build | ✅ | Real logo; Play Store listing (TWA) |
| 25 | App | **App-style navigation:** bottom tab bar, "+" add-booking button, offline screen | 🔧 build | ✅ | |
| 26 | App | Push notifications for new link bookings | — | — | ✅ when owners ask |

**Out of scope until owners ask for it:**
- Kannada **[decided]**, or other languages
- staff management, inventory, loyalty points, a client app, marketplace features, invoicing / GST bills

---

## 5. Technical design

### 5.1 Stack **[decided]**
| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js 22 (≥22.13) | Has `node:sqlite` built in, no extra database driver |
| Web server | Express 4 | Only runtime dependency; simple, well known |
| Database | SQLite through `node:sqlite` (WAL mode) | Zero ops, a single file, easily fast enough for hundreds of owners on one server **[guess, reasonable]** |
| Owner app | **PWA**: web app manifest + service worker + app-style screens (bottom tab bar, "+" button), installed from the browser **[decided]** | Feels and behaves like a mobile app (icon, full-screen, quick to open on weak signal) on Android + iPhone, with no Play Store and one codebase. Can be listed on the Play Store later without a rebuild (Trusted Web Activity) |
| Client booking page | Plain mobile web page at `/b/<slug>` (no install) | Clients won't install an app to book a ₹50 service |
| Front-end code | Plain HTML/CSS/JS (`h()` helper, no framework, no build step) | Fast on cheap Android phones, nothing to compile |
| Auth | Phone + password (scrypt hash), HttpOnly session cookie, rate limiting | Free; no SMS provider needed |
| Payments | UPI deep link `upi://pay?pa=…&am=…&tn=…` | Free, money goes straight to the owner |
| Messaging | `https://wa.me/91<phone>?text=…` links | Free, no WhatsApp API account |
| Tests | `node:test` + real HTTP calls against an in-memory database | No test framework dependency |
| Hosting: demo | Your laptop + **Cloudflare Quick Tunnel** (`cloudflared`, free, no account) **[decided]** | Public HTTPS link usable at any beautician's place, ₹0. Fake data only |
| Hosting: pilot | **Oracle Cloud Always Free** Ubuntu server (ARM, Mumbai or Hyderabad region) + Caddy for HTTPS + free DuckDNS name **[decided]** | ₹0 with a disk that keeps the data. Fallback: small paid VPS (~₹400–600/mo), same setup steps |

### 5.2 Architecture (V1)
```
 Client phone (browser link)    Owner phone (installed PWA, icon on home screen)
   /b/<slug> booking page         /app/  (service worker caches screens)
          │                             │
          └──────────── HTTPS ──────────┘
                         │
                 Express (server.js)
         public API  │  owner API (auth)  │  static files
                         │
                 SQLite file (data.db, WAL)
                         │
               daily backup copy → offsite

 Payments: client's UPI app ──money──▶ owner's UPI ID (we never touch money)
 Messages: owner taps wa.me link ──▶ WhatsApp on her phone
```

### 5.3 Data model
| Table | Key columns | Notes |
|---|---|---|
| `providers` | id, name, business, phone (unique), password_hash, slug (unique), upi_id, slot_minutes, travel_buffer_minutes, home_visit, hours_json, created_at, **client_whatsapp**, **deposit_rule** ('all' / 'new_and_noshow' / 'none') | Exists. Later: `paid_until`. `deposit_percent` will no longer be used |
| `sessions` | token, provider_id, created_at | Exists. Later: expire rows after 30 days |
| `services` | id, provider_id, name, price, duration_minutes, active, **deposit** | Add `deposit` (₹, 0 = none) |
| `bookings` | id, provider_id, service_id, service_name, price, date, start_min, end_min, customer_name, customer_phone, address, notes, deposit_amount, deposit_paid, status, created_at, **source**, **client_token**, **payment_claimed_at**, **payment_ref**, **paid_in_full** | New columns:<br>- `source` ('link' / 'owner')<br>- `client_token`: a random secret returned only to the person who booked, so only they can claim "I've paid"<br>- `payment_claimed_at` set: the hold doesn't expire<br><br>Service name and price are copied in, so edits don't rewrite history |
| `blocks` (new) | id, provider_id, date, start_min, end_min, reason | Time off / blocked days |

- Times are stored as IST date (`YYYY-MM-DD`) plus minutes from midnight. That's simple and avoids timezone bugs.
- The clients list is derived from bookings, grouped by phone. A separate `clients` table only when notes are added.

### 5.4 API
**Public (no login):**
- `GET /api/public/:slug`: profile and services
- `GET /api/public/:slug/slots?service&date`: free slots
- `POST /api/public/:slug/book`: create a booking (applies the deposit rule) and return the UPI link + `client_token`
- **`POST /api/public/bookings/:id/paid`** `{ token, ref? }`: client says "I've paid". Rate-limited; needs the matching `client_token`.

**Owner (login required):**
- `POST /api/signup`, `POST /api/login`, `POST /api/logout`, `GET /api/me`
- `PUT /api/settings`
- `GET/POST/PUT/DELETE /api/services`
- `GET /api/bookings` (next 14 days + past open ones), **`POST /api/bookings`** (owner add), `PATCH /api/bookings/:id` (status, deposit, `force`)
- **`GET/POST/DELETE /api/blocks`**
- `GET /api/clients`, `GET /api/stats`

### 5.5 Security and privacy
- **Already in place:**
  - Every owner query is filtered by `provider_id`, with a test that one owner can't touch another's data.
  - All text is rendered via `textContent`, so no HTML injection.
  - Passwords are hashed with scrypt.
  - Login, sign-up and booking are rate-limited.
  - The owner's login phone is hidden from the public page.
- **Add for the pilot:**
  - HTTPS (via the reverse proxy)
  - `Secure` cookies (already happens when `NODE_ENV=production`)
  - expire old sessions
  - basic security headers
- **Personal data:** we store clients' names, phone numbers and home addresses.
  - India's **DPDP Act 2023** applies. Its rules were notified in 2025 with phased deadlines. **[guess on exact obligations; get proper advice before charging money]**
  - The owner is responsible for her clients' data; we process it on her behalf.
  - Minimum to do: a plain-language privacy note, collect only what's needed, delete on request, and never sell or share data.

### 5.6 Hosting and operations

**Demo phase: laptop + Cloudflare Quick Tunnel** **[decided]**
- Install `cloudflared` (free; `brew install cloudflared`).
- Run `npm run demo`, then `cloudflared tunnel --url http://localhost:3000`. This prints a `https://<random>.trycloudflare.com` link to open on your phone or the owner's phone.
- Your laptop must stay on and online during interviews. The link changes on every restart, so open it fresh before each visit.
- Only demo data (`demo.db`) goes through the tunnel. Never real client data.
- **Code change needed:** behind a tunnel or proxy every request seems to come from `127.0.0.1`, so the rate limiter would treat all users as one. Fix with `app.set('trust proxy', 'loopback')` so the real client IP from `X-Forwarded-For` is used.

**Pilot phase: Oracle Cloud Always Free server** **[decided]**
- **You create the account** (needs card verification; Oracle says Always Free resources aren't charged). Region: Mumbai or Hyderabad.
- Server: Ampere A1 (ARM), Ubuntu, a small slice of the free allowance (e.g. 1 CPU / 6 GB). Node 22 runs on ARM64, and `node:sqlite` is built in.
- Stack on the server:
  - Node 22
  - the app run as a `systemd` service with `NODE_ENV=production` (which turns on secure cookies)
  - **Caddy** reverse proxy with automatic HTTPS
  - a free **DuckDNS** subdomain (buy a real domain, about ₹800/yr, before charging owners)
- **Known Oracle setup gotcha:** open ports 80 and 443 in **both** the network security list **and** the Ubuntu server's own firewall.
- **Deploy:** `git pull && npm ci && sudo systemctl restart beauty-booking`. No Docker.
- **Backups (before the first real owner):**
  - a nightly cron job writes a `VACUUM INTO` snapshot, kept for 30 days
  - it's copied off the server, either to Oracle Object Storage (free allowance) or pulled to your laptop weekly
  - later, **Litestream** (free, open source) for continuous backup
- **Risks [guess; verify current Oracle terms]:**
  - Free ARM capacity is sometimes "out of capacity" in a region. Retry, or use the other Indian region.
  - Oracle may **reclaim idle Always Free servers**. Our app will be mostly idle. Mitigations:
    - backups
    - optionally upgrade the account to Pay-As-You-Go, which Oracle says excludes it from idle reclaim while staying free within limits
    - the fallback paid VPS
- **Fallback:** a paid VPS (AWS Lightsail Mumbai / DigitalOcean Bangalore). The steps are identical; restore from the latest backup.
- **Monitoring:** a free uptime ping (e.g. UptimeRobot free tier; you create the account), plus app logs via `journalctl`. Enough for 50 owners.
- **Not using:** Render, Fly.io, Railway or AWS free tiers. They have no disk that keeps data, or no longer have a lasting free tier.

---

## 6. Roadmap

| Phase | Goal | Scope | Exit criteria |
|---|---|---|---|
| **0. Demo** (now) | Something real to show in interviews | §8 below; laptop + Cloudflare tunnel | Demo opens on any phone through the tunnel link |
| **1. Validate** (1–2 weeks) | Learn whether anyone will pay | 8–10 interviews (§2.4) | Go/no-go met |
| **2. Pilot V1** (4–6 weeks) | 3–5 owners use it for real, free | Oracle Always Free server + Caddy HTTPS + DuckDNS + nightly backups (§5.6), per-client history, privacy page, `paid_until`, fixes from interviews | ≥3 owners actively using it in week 4 |
| **3. Paid** | First revenue | Start charging (manual UPI), referral offer, polish what pilots used most | 10 paying owners |
| **4. Grow** | 30–50 paying owners | Add only features owners ask for repeatedly (likely candidates: automated WhatsApp reminders, UPI QR, Razorpay auto-confirm, client notes) | ₹15–50k/month revenue |
| **5. Expand** | Beyond one segment / area | New Bangalore areas, then possibly other professions on the same core | Retention stays healthy |

---

## 7. How to scale later

Scale only when a **trigger** is hit, not in advance.

### 7.1 Technical scaling
| Trigger | Change |
|---|---|
| Real customer data exists | Nightly backups now; Litestream continuous backup |
| More than ~1 booking/second sustained, or the database file is many GB **[guess: years away at 50–500 owners]** | Bigger VPS first (SQLite scales vertically well) |
| Need more than one app server, or high availability | Move to **PostgreSQL** (managed or self-hosted). The SQL is simple standard SQL, so it ports easily. Move sessions and rate limits from memory to the database or Redis |
| Automated WhatsApp reminders | A **job runner** (a simple in-process scheduler first, a queue later) plus the **WhatsApp Business API** via Meta Cloud API or a provider. Needs a Meta Business account, message templates and per-message cost. **Ask first.** |
| Automatic payment confirmation | **Razorpay** payment links/UPI with webhooks that mark the deposit paid. Note the per-transaction fees and KYC. **Ask first.** |
| OTP login | SMS provider plus DLT registration, or WhatsApp OTP. **Ask first.** |
| Front end gets heavy (multi-staff calendar etc.) | Only then consider a small framework; keep the client booking page as plain JS so it stays fast |
| Owners want "New booking!" alerts | **Web Push notifications** in the PWA. Free; works on Android and iPhone (iOS 16.4+, installed app). Needs VAPID keys and probably the free `web-push` npm library (**ask before adding**) |
| Owners want to find it on the Play Store | Wrap the same PWA as a **Trusted Web Activity** (e.g. Google's Bubblewrap tool) and list it. One-time Google Play developer fee (approx; verify). No rebuild |
| Need features a PWA can't do (rare for this product) | Only then consider a native app (e.g. Capacitor reusing the same web code) |
| Many owners, need support visibility | An admin dashboard: active owners, bookings/week, who is overdue on payment |

### 7.2 Product and business scaling
- **More areas:** repeat the area-first playbook, then hire part-time onboarding helpers paid per activated owner.
- **More segments:** about 80% of the code is common (owner, services or items, calendar, deposits via UPI, reminders, client list). A thin profession layer changes field names and default services. For example:
  - **PG owners:** rooms/beds, monthly dues, KYC
  - **clinics/tutors:** recurring slots
- Design new code so that profession-specific bits stay in one place (default services, labels, extra booking fields) rather than spread around.
- **Pricing:** consider tiers (solo / with helper / bridal) once you know what owners value.
- **Languages:** dropped for now **[decided]**. Keeping all UI text in one place makes it cheap to add later if a market needs it.

---

## 8. Immediate next step: Phase 0 demo build (what I'll code after approval)

All local, no new dependencies, no paid services.

1. **Owner adds a booking by hand:** `POST /api/bookings`.
   - Ignores working hours and lead time; still checks clashes with bookings, blocks and the travel buffer (409 says which booking).
   - Saved as `confirmed`, `source='owner'`.
   - Dashboard: "+ Add booking" form, with a client lookup from existing clients.
2. **Past open bookings stay visible:** `GET /api/bookings` returns the next 14 days plus `pending`/`confirmed` bookings from the past 60 days. Dashboard: a "Needs update" section.
3. **Late-deposit clash:** PATCH with `deposit_paid: true` checks for overlap and returns 409 unless `force: true`. Dashboard: a "Hold expired" label.
4. **Deposit per service:**
   - `services.deposit` column via a safe `ALTER TABLE` (existing `data.db` kept).
   - Booking uses it; the deposit-% setting is removed.
   - New defaults including Party makeup (₹1,000) and Bridal makeup (₹15,000 / ₹5,000 / 480 min). Prices are **[guess]**.
5. **Block time:** `blocks` table plus `GET/POST/DELETE /api/blocks`. `availableSlots()` and the clash check respect blocks. Dashboard: "Block time" (whole day or time range).
6. **`MAX_DAYS_AHEAD` = 365.**
7. **Wording:** "home visits & bridal" on the landing and booking pages; "Copy UPI ID" button on the confirmation page.
8. **Scripts:**
   - `scripts/seed-demo.js` writes to `demo.db`: a demo beautician with about 2 weeks of realistic bookings, including a bridal booking, a no-show and a hold-expired booking.
   - `npm run demo` starts the app on that database.
   - `scripts/reset-password.js <phone>`.
9. **Proxy-safe:** `app.set('trust proxy', 'loopback')` in `server.js`, so rate limiting uses real client IPs behind the Cloudflare tunnel now and Caddy later.
10. **README section "Demo via Cloudflare tunnel":** install `cloudflared`, `npm run demo`, `cloudflared tunnel --url http://localhost:3000`, open the printed link.
11. **PLAN.md:** record the decisions (beauticians: home-visit + bridal; English only; demo first; hosting = laptop + Cloudflare tunnel for the demo, Oracle Always Free for the pilot) and the interview questions from §2.4.

11b. **Payment improvements (all free, no gateway):**
    - **"I've paid":**
      - `POST /api/public/bookings/:id/paid` with `client_token` + optional 4-digit ref
      - the `BLOCKING` rule in `server.js` no longer expires holds that have `payment_claimed_at`
      - Today screen pins "Client says paid ₹X – name – ref" bookings on top
    - **WhatsApp screenshot:** new `client_whatsapp` setting (defaults to the login phone; owner can change it). The confirmation page shows a "Send payment screenshot on WhatsApp" link using `waLink()`.
    - **Smart deposit rule:** `deposit_rule` setting (default `new_and_noshow`), applied in the public booking endpoint. The booking page says "₹1,000 deposit for new clients" before booking.
    - **Balance:**
      - each booking shows `price − deposit received`
      - "Send balance link" opens WhatsApp with a UPI link for that amount
      - **Done & paid** button sets `status=completed` + `paid_in_full=1`
      - `/api/stats` "earned" becomes money collected

12. **Installable owner app (PWA):**
    - **Move owner screens into `public/app/`:** `index.html` holds the welcome/install, login and sign-up screens plus the app (one-page app). The old `/dashboard.html` redirects to `/app/`.
    - **`public/app/manifest.webmanifest`:**
      - `name`, `short_name`
      - `start_url` and `scope` set to `/app/`
      - `display: standalone`, theme and background colours
      - icons at 192 and 512 px, plus a maskable one
    - **`public/app/sw.js` service worker** (scope `/app/`):
      - caches the app screens (HTML/CSS/JS/icons) so the app opens instantly
      - **never caches `/api/` data**, so no client data is stored offline and nothing goes stale
      - shows the offline screen when there's no network
      - uses versioned cache names, so updates arrive on the next open
    - **Icons:** `scripts/make-icons.js` uses built-in `node:zlib` to write simple placeholder PNG icons (brand colour + a simple shape). No dependencies. Swap in your real logo later.
    - **iPhone support:** `apple-touch-icon` and `apple-mobile-web-app-*` meta tags, plus "Add to Home Screen" instructions shown on iOS.
    - **Install button:** captures Android's `beforeinstallprompt`; hidden once installed (`display-mode: standalone`).
    - **App-style layout:**
      - bottom tab bar (Today · Calendar · Clients · More)
      - floating ＋ button
      - safe-area padding for phone notches
      - no page bounce
      - Today screen with "Needs update" at the top
    - **Client side:** `/b/<slug>` stays a plain page. It does **not** link the manifest, so clients never get install prompts.
    - **Landing page `/`:** short pitch for owners, plus an "Open the app" button pointing to `/app/`.
13. **Tunnel caveat for the installed app.** An installed PWA is tied to its web address, and the free Quick Tunnel address changes on every restart. During interviews, **install it on your own phone** each day and demo from there. Only install it on owners' phones once the pilot has a fixed address (Oracle + DuckDNS).

The Oracle server setup (§5.6) is **not** part of this build. It comes in Phase 2, after the interviews, as a step-by-step deploy guide plus a backup script.

**Reuse:**
- in `server.js`: `availableSlots()`, `BLOCKING`, `normPhone()`, `clean()`, `limit()`, `auth`, `nowIST()`, `addDays()`, `hm()`/`fmt()`
- in `public/common.js`: `h()`, `api()`, `waLink()`, `prettyDate()`, `prettyTime()`, `rupee()`

**Files:**
- `beauty-booking/server.js`, `db.js`, `test.js`, `package.json` (scripts)
- `public/book.html`, `public/index.html` (landing), `public/style.css`, `public/common.js`
- `public/dashboard.html` → replaced by new `public/app/index.html`, plus `public/app/manifest.webmanifest`, `public/app/sw.js`, `public/app/icons/*`
- new `scripts/seed-demo.js`, `scripts/reset-password.js`, `scripts/make-icons.js`
- `PLAN.md`

### Verification
1. `npm install`, then `npm test` **before changes**, to confirm the claimed 10 passing tests. Not checked yet, because Express isn't installed in this checkout. I'll report the real result.
2. New tests:
   - owner booking outside hours succeeds, and a clash gets 409
   - past open booking is listed
   - ₹0-deposit service creates no UPI link, and the bridal deposit comes from the service
   - a block removes slots
   - late deposit clash gets 409, and `force` succeeds
   - "I've paid" with a wrong token gets rejected; with the right token, the hold no longer expires
   - deposit rule: a regular (1 completed, 0 no-shows) pays no deposit, a new client pays, a past no-show pays; `none` means no one pays
   - Done & paid counts full price in "earned"; deposit-only counts just the deposit
3. Manual:
   - `npm run demo`, then open `http://localhost:3000` on the laptop and walk through Flows B, C, D and E.
   - Then start `cloudflared tunnel --url http://localhost:3000` (if you approve installing `cloudflared`). Open the printed link on your phone on **mobile data**, not Wi-Fi, to prove it works anywhere.
   - Check that login cookies work over the tunnel's HTTPS link.
   - **PWA check:**
     - In Chrome DevTools → Application: the manifest is valid, the service worker is active, and there are no installability errors.
     - On an Android phone via the tunnel link: "Install app" appears, the icon lands on the home screen, and it opens full-screen with the bottom tabs.
     - Airplane mode shows the offline screen.
     - `/b/<slug>` shows **no** install prompt.
4. Can't be tested by me (you need to check):
   - UPI deep link on real Android and iPhone UPI apps
   - whether any UPI app warns about pre-filled amounts to personal UPI IDs
   - how reliable the tunnel is over a whole interview day
   - installing on iPhone (Share → Add to Home Screen) and on your exact Android phone/browser; Samsung Internet and others behave a bit differently

---

## 8b. Team execution: lead + parallel worker sessions

**Roles**
- **Lead:** this session. Plans, builds the foundation, writes each worker's prompt, reviews and merges pull requests (PRs), and runs the final integration.
- **Workers:** separate Claude sessions, Opus medium, one per work package.

**Repo**
- Your **personal** GitHub, private repo `beauty-booking`.
- `main` stays green (all tests pass).
- Each worker uses its own branch, in **its own folder** (separate clone or `git worktree`), and opens a PR.
- Commits use your **personal** name and email, set **per repo only**, so your work git setup is untouched.

**WP0: Foundation (lead, before any worker starts, done in order)**
1. `git init`, `.gitignore` (`node_modules`, `*.db*`, `.DS_Store`), `npm install`.
2. Run the existing tests and record the real result.
3. Commit "prototype baseline" and push.
4. Split `server.js` into modules so workers don't edit the same file:
   - `lib/` (time, phone, auth, rate limit, slots)
   - `routes/` (auth, settings, services, bookings, blocks, public, clients, stats)
5. Split `test.js` into `tests/*.test.js` (run with `node --test tests/`).
6. **All DB changes at once** in `db.js`: `blocks` table plus every new column (§5.3), using safe `ALTER TABLE`.
7. `trust proxy`, and the `BLOCKING` rule that respects `payment_claimed_at`.
8. **`docs/API.md`:** the full API contract (every endpoint, request and response, errors), so front-end and back-end work can run in parallel.
9. **`docs/CONVENTIONS.md`:** file ownership, branch names, "only touch your files", "tests must pass", "report what is untested".
10. Push to `main`.

**Work packages (run in parallel after WP0)**
| WP | Branch | Scope | Owns these files |
|---|---|---|---|
| **W1 Scheduling backend** | `feat/scheduling` | Owner add booking + clash check; past open bookings in list; late-deposit clash + `force`; blocks endpoints + slots respect blocks; 365 days ahead; `paid_in_full` / Done & paid in PATCH | `lib/slots.js`, `routes/bookings.js`, `routes/blocks.js`, `tests/scheduling.test.js` |
| **W2 Payments backend** | `feat/payments` | Per-service deposit + new default services; deposit rule; `client_token` + "I've paid" endpoint; `client_whatsapp` + settings; earnings = money collected | `routes/public.js`, `routes/services.js`, `routes/settings.js`, `routes/stats.js`, `tests/payments.test.js` |
| **W3 Owner app (PWA)** | `feat/owner-app` | `public/app/`: manifest, service worker, icons script, install button / iPhone steps, bottom tabs (Today · Calendar · Clients · More), ＋ sheet (add booking, block time), balance / Done & paid, "Client says paid" pinning, offline screen; built against `docs/API.md` | `public/app/**`, `scripts/make-icons.js` |
| **W4 Client page + demo tooling** | `feat/client-demo` | `book.html`: deposit-rule text, I've paid, WhatsApp screenshot, copy UPI ID. Landing page; `seed-demo.js`; `reset-password.js`; README with tunnel steps; npm scripts | `public/book.html`, `public/index.html`, `public/common.js`, `public/style.css`, `scripts/seed-demo.js`, `scripts/reset-password.js`, `README.md`, `package.json` |

**Merge order (lead):**
1. W1, then W2 (the back-end must be in first)
2. W4
3. W3
4. Final integration:
   - `npm test`
   - seed the demo
   - tunnel walkthrough on a phone
   - update PLAN.md
   - list what is untested

## 9. Risks and mitigations
| Risk | Likelihood | Mitigation |
|---|---|---|
| "Free + WhatsApp habit" beats us | High | Owner-first diary, in-person setup, interviews before building more |
| Clients don't use the link and just message | Medium–High | Owner-add flow is core; the link is a bonus |
| UPI links don't open on iPhone / some apps | Medium **[guess]** | Copy-UPI-ID fallback; QR later (needs a small library; ask first) |
| Owner forgets to mark deposits, so holds expire | Medium | "Hold expired" label + clash warning; later Razorpay auto-confirm |
| ₹499 too high for low-ticket beauticians | Medium | Test ₹299 in interviews; bridal tier |
| Data loss | Low now / High once live | Demo data only on the laptop; nightly off-server backups before the first real owner |
| Oracle free server unavailable or reclaimed when idle | Medium **[guess]** | Backups; Pay-As-You-Go upgrade (stays free within limits); paid VPS fallback with identical setup |
| Laptop off or tunnel down during an interview | Medium | Start the tunnel before leaving and test the link on mobile data; keep screenshots as a backup |
| Privacy / DPDP obligations | Medium | Minimal data, privacy note, delete on request; get advice before charging |
| Seasonal bridal demand | Medium | Everyday home-visit services keep it in use year-round |

## 10. Open decisions (later, not blocking the demo)
- Final price (₹299 / ₹499 / ₹799 tiers), after interviews.
- When to buy a real domain (~₹800/yr) instead of DuckDNS. Suggest: before charging the first owner.
- Whether to upgrade Oracle to Pay-As-You-Go, to avoid idle reclaim. Free within limits, but it puts a card on a billable account.
- Product name.
- Whether no-deposit link bookings are auto-confirmed or wait for the owner.
